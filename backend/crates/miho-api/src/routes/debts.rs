//! Công nợ phải thu (AR) / phải trả (AP) theo open item (§5.11): tổng hợp theo đối tác kèm tuổi nợ,
//! sổ chi tiết có số dư luỹ kế, danh sách chứng từ còn mở để cấn trừ, nhập công nợ đầu kỳ, cấn trừ tiền trả trước.
//! Số dư phải thu = Σ Nợ − Σ Có; phải trả = Σ Có − Σ Nợ. Tuổi nợ tính trên các khoản tăng nợ còn mở theo hạn thanh toán.

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::{NaiveDate, Utc};
use miho_core::debt::{add_entry, aging_bucket, pair_oldest_first, settle, unsettle, NewEntry};
use miho_core::sequence::next_number;
use miho_core::stock::{ensure_not_closed_from, vn_date};
use miho_core::totals::{closed_through, FIRST_DAY, LAST_DAY};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, CursorPage, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::list_export::{self, num, opt, text, Line, EXPORT_MAX};
use crate::routes::sales_orders::refresh_payment;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/summary", get(summary))
        .route("/summary/export", get(export_summary))
        .route("/ledger", get(ledger))
        .route("/open-items", get(open_items))
        .route("/opening", post(create_opening))
        .route("/opening/{id}", delete(remove_opening))
        .route("/offsets", get(list_offsets).post(create_offset))
        .route("/offsets/available", get(offset_available))
        .route("/offsets/{id}/cancel", post(cancel_offset))
}

pub fn parse_side(side: &str) -> Result<&'static str, AppError> {
    match side {
        "AR" => Ok("AR"),
        "AP" => Ok("AP"),
        _ => Err(AppError::field("side", "Phía công nợ phải là AR hoặc AP")),
    }
}

pub fn require_side(user: &AuthUser, side: &str) -> ApiResult<()> {
    user.require(if side == "AR" { "debt.receivable.view" } else { "debt.payable.view" })
}

/// Sales (phạm vi OWN) chỉ thấy công nợ của KH mình phụ trách.
pub fn push_owner_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser, side: &str) {
    if side == "AR" && user.authz.data_scope == DataScope::Own {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
}

/// Mốc nhóm tuổi nợ (`system_settings.aging_buckets`), mặc định [0, 30, 60, 90].
pub async fn aging_bounds(state: &AppState) -> ApiResult<Vec<i64>> {
    let row: Option<(SqlJson<Vec<i64>>,)> =
        sqlx::query_as("SELECT setting_value FROM system_settings WHERE setting_key = 'aging_buckets'")
            .fetch_optional(&state.db)
            .await?;
    Ok(row.map(|(b,)| b.0).filter(|b| !b.is_empty()).unwrap_or_else(|| vec![0, 30, 60, 90]))
}

// ---------------------------------------------------------------- tổng hợp & tuổi nợ

#[derive(Deserialize)]
struct SummaryQuery {
    side: String,
    q: Option<String>,
    /// Chỉ đối tác còn số dư hoặc còn khoản mở.
    #[serde(default)]
    only_open: bool,
    /// Chỉ một đối tác (màn chi tiết KH / NCC).
    partner_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct SummaryRow {
    partner_id: u64,
    code: String,
    name: String,
    phone: Option<String>,
    credit_limit: Option<Decimal>,
    total_debit: Decimal,
    total_credit: Decimal,
    balance: Decimal,
    /// Khoản tăng nợ còn mở (chưa thu / chưa trả).
    open_due: Decimal,
    /// Khoản giảm nợ chưa cấn trừ (trả trước / trả thừa).
    open_advance: Decimal,
    #[sqlx(skip)]
    overdue: Decimal,
    #[sqlx(skip)]
    aging: Vec<Decimal>,
}

/// Tổng theo đối tác `e` (Nợ, Có, khoản còn mở) ghép với `partners p`. Kỳ đã đóng (tới ngày `through`) lấy số cộng sẵn,
/// sau đó cộng trực tiếp; khoản còn mở luôn đọc từ sổ.
fn summary_query<'a>(
    select: &str,
    user: &AuthUser,
    side: &'static str,
    q: &SummaryQuery,
    through: NaiveDate,
) -> QueryBuilder<'a, MySql> {
    // Khoản tăng nợ: phải thu là bên Nợ, phải trả là bên Có.
    let due_col = if side == "AR" { "debit" } else { "credit" };
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT {select} FROM (SELECT partner_id, SUM(debit) AS debit, SUM(credit) AS credit, SUM(due) AS due, SUM(advance) AS advance FROM ("
    ));
    let open = format!("0, 0, IF({due_col} > 0, open_amount, 0), IF({due_col} > 0, 0, open_amount) FROM debt_entries");
    let parts = [
        ("debit, credit, 0 AS due, 0 AS advance FROM period_debt_totals", ""),
        ("debit, credit, 0, 0 FROM debt_entries", " AND doc_date > "),
        (open.as_str(), " AND open_amount > 0"),
    ];
    for (i, (part, cond)) in parts.into_iter().enumerate() {
        if i > 0 {
            qb.push(" UNION ALL ");
        }
        qb.push(format!("SELECT partner_id, {part} WHERE side = ")).push_bind(side).push(cond);
        if i == 1 {
            qb.push_bind(through);
        }
        if let Some(id) = q.partner_id {
            qb.push(" AND partner_id = ").push_bind(id);
        }
    }
    qb.push(") u GROUP BY partner_id) e JOIN partners p ON p.id = e.partner_id WHERE 1 = 1");
    push_owner_scope(&mut qb, user, side);
    if let Some(s) = non_empty(q.q.as_deref()) {
        let pat = like_pattern(s);
        qb.push(" AND (p.code LIKE ")
            .push_bind(pat.clone())
            .push(" OR p.name LIKE ")
            .push_bind(pat.clone())
            .push(" OR p.phone LIKE ")
            .push_bind(pat)
            .push(")");
    }
    if q.only_open {
        qb.push(" AND (e.debit <> e.credit OR e.due + e.advance > 0)");
    }
    qb
}

/// Các dòng tổng hợp kèm tuổi nợ theo mốc `bounds`.
async fn summary_rows(
    tx: &mut Transaction<'_, MySql>,
    bounds: &[i64],
    user: &AuthUser,
    side: &'static str,
    q: &SummaryQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<SummaryRow>> {
    // Khoản tăng nợ: phải thu là bên Nợ, phải trả là bên Có.
    let due_col = if side == "AR" { "debit" } else { "credit" };
    // Số dư nợ: phải thu là Nợ − Có, phải trả là Có − Nợ.
    let balance = if side == "AR" { "e.debit - e.credit" } else { "e.credit - e.debit" };
    let select = format!(
        "p.id AS partner_id, p.code, p.name, p.phone, p.credit_limit, e.debit AS total_debit, e.credit AS total_credit,
         {balance} AS balance, e.due AS open_due, e.advance AS open_advance"
    );
    let through = closed_through(tx).await?;
    let mut qb = summary_query(&select, user, side, q, through);
    qb.push(" ORDER BY balance DESC, p.name LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    let mut rows: Vec<SummaryRow> = qb.build_query_as().fetch_all(&mut **tx).await?;

    let today = vn_date(Utc::now());
    let index: HashMap<u64, usize> = rows.iter().enumerate().map(|(i, r)| (r.partner_id, i)).collect();
    for r in rows.iter_mut() {
        r.aging = vec![Decimal::ZERO; bounds.len() + 1];
    }
    if !rows.is_empty() {
        let mut items = QueryBuilder::<MySql>::new(format!(
            "SELECT partner_id, COALESCE(due_date, doc_date), open_amount FROM debt_entries
              WHERE open_amount > 0 AND {due_col} > 0 AND side = "
        ));
        items.push_bind(side).push(" AND partner_id IN (");
        let mut sep = items.separated(", ");
        for id in index.keys() {
            sep.push_bind(*id);
        }
        items.push(")");
        let open: Vec<(u64, NaiveDate, Decimal)> = items.build_query_as().fetch_all(&mut **tx).await?;
        for (partner, due, amount) in open {
            let r = &mut rows[index[&partner]];
            let days = (today - due).num_days();
            r.aging[aging_bucket(days, bounds)] += amount;
            if days > 0 {
                r.overdue += amount;
            }
        }
    }
    Ok(rows)
}

async fn summary(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SummaryQuery>,
) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let bounds = aging_bounds(&state).await?;
    let mut tx = state.db.begin().await?;
    let through = closed_through(&mut tx).await?;
    let mut c = summary_query("COUNT(*)", &user, side, &q, through);
    let (total,): (i64,) = c.build_query_as().fetch_one(&mut *tx).await?;
    let rows = summary_rows(&mut tx, &bounds, &user, side, &q, pq.size(), pq.offset()).await?;
    tx.rollback().await?;
    let page = Page::new(rows, total, &pq);
    Ok(Json(json!({ "page": page, "aging_bounds": bounds })))
}

async fn export_summary(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SummaryQuery>,
) -> ApiResult<Response> {
    let side = parse_side(&q.side)?;
    let (feature, file, title) = if side == "AR" {
        ("debt.receivable", "cong-no-phai-thu", "Công nợ phải thu")
    } else {
        ("debt.payable", "cong-no-phai-tra", "Công nợ phải trả")
    };
    list_export::begin(&state, &user, feature).await?;
    let bounds = aging_bounds(&state).await?;
    let mut tx = state.db.begin().await?;
    let rows = summary_rows(&mut tx, &bounds, &user, side, &q, EXPORT_MAX + 1, 0).await?;
    tx.rollback().await?;
    let mut columns: Vec<String> = [
        "Mã",
        "Đối tác",
        "SĐT",
        "Hạn mức nợ",
        "Tổng Nợ",
        "Tổng Có",
        "Số dư",
        "Còn phải thu / trả",
        "Trả trước",
        "Quá hạn",
        "Chưa đến hạn",
    ]
    .map(String::from)
    .into();
    columns.extend(bounds.iter().enumerate().map(|(i, b)| match bounds.get(i + 1) {
        Some(next) => format!("Quá hạn {}–{next} ngày", b + 1),
        None => format!("Quá hạn trên {b} ngày"),
    }));
    let columns: Vec<&str> = columns.iter().map(String::as_str).collect();
    let sums: Vec<usize> = (4..columns.len()).collect();
    let lines = rows
        .into_iter()
        .map(|r| {
            let mut cells = vec![text(r.code), text(r.name), opt(r.phone), num(r.credit_limit)];
            let amounts = [r.total_debit, r.total_credit, r.balance, r.open_due, r.open_advance, r.overdue];
            cells.extend(amounts.into_iter().chain(r.aging).map(|v| num(Some(v))));
            Line::new(cells)
        })
        .collect();
    list_export::finish(file, title, (None, None), &columns, &sums, lines)
}

// ---------------------------------------------------------------- sổ chi tiết

#[derive(Deserialize)]
struct LedgerQuery {
    side: String,
    partner_id: u64,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Con trỏ keyset: id dòng cuối trang trước.
    after: Option<u64>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct LedgerRow {
    id: u64,
    doc_type: String,
    doc_id: u64,
    doc_code: String,
    doc_date: NaiveDate,
    due_date: Option<NaiveDate>,
    debit: Decimal,
    credit: Decimal,
    open_amount: Decimal,
    description: Option<String>,
    #[sqlx(skip)]
    balance: Decimal,
}

pub async fn partner_visible(state: &AppState, user: &AuthUser, side: &str, partner: u64) -> ApiResult<Value> {
    let row: Option<(String, String, Option<String>, Option<u64>, Option<Decimal>)> =
        sqlx::query_as("SELECT code, name, phone, owner_user_id, credit_limit FROM partners WHERE id = ?")
            .bind(partner)
            .fetch_optional(&state.db)
            .await?;
    let (code, name, phone, owner, limit) = row.ok_or_else(|| AppError::NotFound("Không tìm thấy đối tác".into()))?;
    if side == "AR" && user.authz.data_scope == DataScope::Own && owner != Some(user.id) {
        return Err(AppError::Forbidden.into());
    }
    Ok(json!({ "id": partner, "code": code, "name": name, "phone": phone, "credit_limit": limit }))
}

/// Sổ chi tiết công nợ một đối tác. Phân trang keyset (§3.5 đặc tả): `after` là id dòng cuối trang trước,
/// sắp `(doc_date, id)`, `LIMIT n + 1`, không đếm tổng; số dư đầu trang = đầu kỳ + phát sinh trong kỳ tới hết dòng con trỏ.
async fn ledger(State(state): State<AppState>, user: AuthUser, Query(q): Query<LedgerQuery>) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    let partner = partner_visible(&state, &user, side, q.partner_id).await?;
    let sign = if side == "AR" { Decimal::ONE } else { Decimal::NEGATIVE_ONE };
    let (from, to) = (q.from.unwrap_or(FIRST_DAY), q.to.unwrap_or(LAST_DAY));
    let size = q.page_size.unwrap_or(100).clamp(1, 500);
    let cursor: Option<(NaiveDate, u64)> = match q.after {
        Some(after) => {
            let date: Option<NaiveDate> =
                sqlx::query_scalar("SELECT doc_date FROM debt_entries WHERE id = ? AND partner_id = ? AND side = ?")
                    .bind(after)
                    .bind(q.partner_id)
                    .bind(side)
                    .fetch_optional(&state.db)
                    .await?;
            let date = date.ok_or_else(|| {
                AppError::business("CURSOR_INVALID", "Con trỏ trang không hợp lệ, hãy tải lại sổ công nợ")
            })?;
            Some((date, after))
        }
        None => None,
    };
    let (cur_date, cur_id) = (cursor.map(|c| c.0), cursor.map(|c| c.1));
    // Một lượt quét tới cuối kỳ: số dư trước kỳ, phát sinh Nợ ròng / Có ròng từng dòng trong kỳ, phát sinh trong kỳ
    // tới hết dòng con trỏ (con trỏ NULL làm điều kiện CASE sai, tổng = 0). Số theo Nợ − Có, đổi dấu cho phải trả.
    let (opening, net_debit, net_credit, upto): (Decimal, Decimal, Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(CASE WHEN doc_date < ? THEN debit - credit END), 0),
                COALESCE(SUM(CASE WHEN doc_date >= ? THEN GREATEST(debit - credit, 0) END), 0),
                COALESCE(SUM(CASE WHEN doc_date >= ? THEN GREATEST(credit - debit, 0) END), 0),
                COALESCE(SUM(CASE WHEN doc_date >= ? AND (doc_date < ? OR (doc_date = ? AND id <= ?)) THEN debit - credit END), 0)
           FROM debt_entries WHERE partner_id = ? AND side = ? AND doc_date <= ?",
    )
    .bind(from)
    .bind(from)
    .bind(from)
    .bind(from)
    .bind(cur_date)
    .bind(cur_date)
    .bind(cur_id)
    .bind(q.partner_id)
    .bind(side)
    .bind(to)
    .fetch_one(&state.db)
    .await?;
    let (inc, dec) = if side == "AR" { (net_debit, net_credit) } else { (net_credit, net_debit) };

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT id, doc_type, doc_id, doc_code, doc_date, due_date, debit, credit, open_amount, description FROM debt_entries WHERE partner_id = ",
    );
    qb.push_bind(q.partner_id).push(" AND side = ").push_bind(side);
    qb.push(" AND doc_date >= ").push_bind(from).push(" AND doc_date <= ").push_bind(to);
    if let Some((date, after)) = cursor {
        qb.push(" AND (doc_date > ").push_bind(date);
        qb.push(" OR (doc_date = ").push_bind(date).push(" AND id > ").push_bind(after).push("))");
    }
    qb.push(" ORDER BY doc_date, id LIMIT ").push_bind(size as i64 + 1);
    let rows = qb.build_query_as::<LedgerRow>().fetch_all(&state.db).await?;
    let mut page = CursorPage::new(rows, size, |r| r.id);
    let mut bal = (opening + if cursor.is_some() { upto } else { Decimal::ZERO }) * sign;
    for r in page.items.iter_mut() {
        bal += (r.debit - r.credit) * sign;
        r.balance = bal;
    }
    Ok(Json(json!({
        "partner": partner, "opening": opening * sign, "increase": inc, "decrease": dec,
        "closing": opening * sign + inc - dec, "items": page.items, "next_cursor": page.next_cursor,
    })))
}

// ---------------------------------------------------------------- khoản còn mở (để cấn trừ)

#[derive(Deserialize)]
struct OpenQuery {
    side: String,
    partner_id: u64,
    /// debit = khoản bên Nợ còn mở (phiếu thu cấn trừ), credit = khoản bên Có (phiếu chi cấn trừ).
    kind: String,
}

async fn open_items(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<OpenQuery>,
) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    // Người lập phiếu thu / chi cần khoản mở để cấn trừ (cả hai phía: thu từ NCC, chi trả KH),
    // nhưng vẫn theo phạm vi dữ liệu: Sales (OWN) chỉ thấy KH mình phụ trách.
    if !user.can("cash.voucher.create") {
        require_side(&user, side)?;
    }
    partner_visible(&state, &user, side, q.partner_id).await?;
    let col = if q.kind == "credit" { "credit" } else { "debit" };
    let rows: Vec<LedgerRow> = sqlx::query_as(&format!(
        "SELECT id, doc_type, doc_id, doc_code, doc_date, due_date, debit, credit, open_amount, description FROM debt_entries
          WHERE partner_id = ? AND side = ? AND open_amount > 0 AND {col} > 0
          ORDER BY due_date IS NULL, due_date, doc_date, id"
    ))
    .bind(q.partner_id)
    .bind(side)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "items": rows })))
}

// ---------------------------------------------------------------- công nợ đầu kỳ

#[derive(Deserialize, Serialize)]
pub(crate) struct OpeningReq {
    pub side: String,
    pub partner_id: u64,
    /// Dương = đối tác nợ mình (phải thu) / mình nợ đối tác (phải trả); âm = trả trước / trả thừa.
    pub amount: Decimal,
    pub doc_date: NaiveDate,
    pub due_date: Option<NaiveDate>,
    pub description: Option<String>,
}

async fn create_opening(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<OpeningReq>,
) -> ApiResult<Json<Value>> {
    user.require("debt.opening.create")?;
    let side = parse_side(&req.side)?;
    if req.amount.round_dp(0).is_zero() {
        return Err(AppError::field("amount", "Nhập số dư khác 0").into());
    }
    partner_visible(&state, &user, side, req.partner_id).await?;
    let mut tx = state.db.begin().await?;
    let id = insert_opening(&mut tx, &user, &req).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

/// (Nợ, Có, diễn giải) của dòng công nợ đầu kỳ; dùng chung cho ghi sổ và kiểm dòng trùng khi import Excel.
pub(crate) fn opening_entry(side: &str, req: &OpeningReq) -> (Decimal, Decimal, String) {
    let amount = req.amount.round_dp(0);
    // Phải thu dương → bên Nợ; phải trả dương → bên Có.
    let on_debit = (side == "AR") == (amount > Decimal::ZERO);
    let abs = amount.abs();
    let description = non_empty(req.description.as_deref()).unwrap_or("Số dư công nợ đầu kỳ").to_string();
    if on_debit {
        (abs, Decimal::ZERO, description)
    } else {
        (Decimal::ZERO, abs, description)
    }
}

/// Ghi một dòng công nợ đầu kỳ (đã kiểm phía, số dư khác 0 sau làm tròn, quyền xem đối tác); dùng chung cho form và import Excel.
pub(crate) async fn insert_opening(
    tx: &mut Transaction<'_, MySql>,
    user: &AuthUser,
    req: &OpeningReq,
) -> ApiResult<u64> {
    let side = parse_side(&req.side)?;
    ensure_not_closed_from(tx, req.doc_date).await?;
    let (debit, credit, description) = opening_entry(side, req);
    let code = format!("SDĐK-{}", req.doc_date.format("%d%m%Y"));
    let id = add_entry(
        tx,
        NewEntry {
            partner_id: req.partner_id,
            side,
            doc_type: "OPENING",
            doc_id: 0,
            doc_code: &code,
            doc_date: req.doc_date,
            due_date: req.due_date.or(Some(req.doc_date)),
            debit,
            credit,
            description,
            period_id: None,
        },
    )
    .await?;
    // Mỗi dòng đầu kỳ là một chứng từ riêng để cấn trừ đích danh.
    sqlx::query("UPDATE debt_entries SET doc_id = id WHERE id = ?").bind(id).execute(&mut **tx).await?;
    log_change(&mut **tx, &user.actor, "CREATE", "debt", "debt_opening", id, Some(&code), None, Some(json!(req)))
        .await?;
    Ok(id)
}

async fn remove_opening(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("debt.opening.delete")?;
    let mut tx = state.db.begin().await?;
    let row: Option<(String, Decimal, Decimal, Decimal, u64, String, NaiveDate)> = sqlx::query_as(
        "SELECT doc_code, debit, credit, open_amount, partner_id, side, doc_date FROM debt_entries
          WHERE id = ? AND doc_type = 'OPENING' FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let (code, debit, credit, open, partner, side, doc_date) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy số dư đầu kỳ".into()))?;
    ensure_not_closed_from(&mut tx, doc_date).await?;
    if open != debit + credit {
        return Err(AppError::business("DEBT_SETTLED", "Số dư đầu kỳ đã được cấn trừ, huỷ phiếu cấn trừ trước").into());
    }
    sqlx::query("DELETE FROM debt_entries WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "debt",
        "debt_opening",
        id,
        Some(&code),
        Some(json!({ "partner_id": partner, "side": side, "debit": debit, "credit": credit })),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- cấn trừ tiền trả trước

/// Khoản trả trước (giảm nợ còn mở) cấn trừ vào khoản nợ (tăng nợ còn mở) của cùng đối tác, cùng phía; không lập phiếu
/// thu / chi, không sinh bút toán (cùng TK 131 / 331 của một đối tượng). Không dùng: dòng đối soát COD / sàn (trạng thái
/// nhận tiền theo phiếu thu), tiền đặt cọc của đơn chưa giao và giá trị hàng đổi chờ đơn giao đổi (dành cho đơn đó).
const OFFSET_EXCLUDE: &str = "e.doc_type <> 'COD_SETTLEMENT'
   AND NOT (e.doc_type = 'CASH_VOUCHER' AND EXISTS (
        SELECT 1 FROM cash_voucher_allocations a JOIN sales_orders so ON so.id = a.doc_id
         WHERE a.voucher_id = e.doc_id AND a.doc_type = 'SALES_ORDER' AND so.status NOT IN ('DELIVERED', 'COMPLETED', 'CANCELLED')))
   AND NOT (e.doc_type = 'EXCHANGE' AND EXISTS (
        SELECT 1 FROM return_orders r JOIN sales_orders so ON so.id = r.exchange_order_id
         WHERE r.id = e.doc_id AND so.status NOT IN ('DELIVERED', 'COMPLETED', 'CANCELLED')))";

/// Câu lấy khoản trả trước (`source`) hoặc khoản nợ còn mở dùng được để cấn trừ, theo thứ tự cấn trừ (cũ trước).
/// Tham số: đối tác, phía.
fn offset_sql(side: &str, source: bool, select: &str) -> String {
    // Phải thu: trả trước nằm bên Có, nợ bên Nợ; phải trả ngược lại.
    let col = if (side == "AR") == source { "credit" } else { "debit" };
    let order = if source { "e.doc_date, e.id" } else { "e.due_date IS NULL, e.due_date, e.doc_date, e.id" };
    format!(
        "SELECT {select} FROM debt_entries e WHERE e.partner_id = ? AND e.side = ? AND e.open_amount > 0 AND e.{col} > 0
           AND {OFFSET_EXCLUDE} ORDER BY {order}"
    )
}

const ENTRY_COLS: &str =
    "e.id, e.doc_type, e.doc_id, e.doc_code, e.doc_date, e.due_date, e.debit, e.credit, e.open_amount, e.description";

#[derive(Deserialize)]
struct PartnerQuery {
    side: String,
    partner_id: u64,
}

/// Khoản trả trước và khoản nợ còn mở dùng được để cấn trừ; `max` = số cấn trừ được tối đa.
async fn offset_available(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PartnerQuery>,
) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    partner_visible(&state, &user, side, q.partner_id).await?;
    let mut lists = Vec::new();
    for source in [true, false] {
        let rows: Vec<LedgerRow> = sqlx::query_as(&offset_sql(side, source, ENTRY_COLS))
            .bind(q.partner_id)
            .bind(side)
            .fetch_all(&state.db)
            .await?;
        lists.push(rows);
    }
    let total = |rows: &[LedgerRow]| rows.iter().map(|r| r.open_amount).sum::<Decimal>();
    let max = total(&lists[0]).min(total(&lists[1]));
    let targets = lists.pop();
    Ok(Json(json!({ "sources": lists.pop(), "targets": targets, "max": max })))
}

#[derive(Serialize, sqlx::FromRow)]
struct OffsetRow {
    id: u64,
    code: String,
    offset_date: NaiveDate,
    amount: Decimal,
    note: Option<String>,
    status: String,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    #[sqlx(skip)]
    lines: Vec<OffsetLineRow>,
}

#[derive(Serialize, sqlx::FromRow)]
struct OffsetLineRow {
    offset_id: u64,
    source_code: String,
    target_code: String,
    amount: Decimal,
}

async fn list_offsets(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PartnerQuery>,
) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    partner_visible(&state, &user, side, q.partner_id).await?;
    let mut rows: Vec<OffsetRow> = sqlx::query_as(
        "SELECT o.id, o.code, o.offset_date, o.amount, o.note, o.status, o.cancel_reason, u.full_name AS created_by_name
           FROM debt_offsets o LEFT JOIN users u ON u.id = o.created_by
          WHERE o.partner_id = ? AND o.side = ? ORDER BY o.id DESC",
    )
    .bind(q.partner_id)
    .bind(side)
    .fetch_all(&state.db)
    .await?;
    let lines: Vec<OffsetLineRow> = sqlx::query_as(
        "SELECT l.offset_id, s.doc_code AS source_code, t.doc_code AS target_code, l.amount
           FROM debt_offset_lines l JOIN debt_offsets o ON o.id = l.offset_id
           JOIN debt_entries s ON s.id = l.source_entry_id JOIN debt_entries t ON t.id = l.target_entry_id
          WHERE o.partner_id = ? AND o.side = ? ORDER BY l.id",
    )
    .bind(q.partner_id)
    .bind(side)
    .fetch_all(&state.db)
    .await?;
    let index: HashMap<u64, usize> = rows.iter().enumerate().map(|(i, r)| (r.id, i)).collect();
    // Hai câu đọc không cùng ảnh chụp: phiếu cấn trừ tạo giữa hai câu chỉ có dòng, không có đầu phiếu — bỏ qua.
    for l in lines {
        if let Some(&i) = index.get(&l.offset_id) {
            rows[i].lines.push(l);
        }
    }
    Ok(Json(json!({ "items": rows })))
}

#[derive(Deserialize, Serialize)]
struct OffsetReq {
    side: String,
    partner_id: u64,
    /// Bỏ trống = cấn trừ tối đa.
    amount: Option<Decimal>,
    note: Option<String>,
}

/// Đơn bán có khoản phải thu nằm trong phiếu cấn trừ: tính lại số đã thu / trạng thái thanh toán.
async fn refresh_offset_orders(tx: &mut Transaction<'_, MySql>, user: &AuthUser, id: u64) -> ApiResult<()> {
    let orders: Vec<(u64,)> = sqlx::query_as(
        "SELECT DISTINCT e.doc_id FROM debt_offset_lines l JOIN debt_entries e ON e.id = l.target_entry_id
          WHERE l.offset_id = ? AND e.doc_type = 'SALES_ORDER'",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    for (o,) in orders {
        refresh_payment(tx, user, o).await?;
    }
    Ok(())
}

/// Cấn trừ khoản trả trước vào khoản nợ: trả trước cũ trước vào khoản nợ hạn cũ trước, tới số tiền yêu cầu.
async fn create_offset(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<OffsetReq>,
) -> ApiResult<Json<Value>> {
    user.require("debt.offset.create")?;
    let side = parse_side(&req.side)?;
    require_side(&user, side)?;
    partner_visible(&state, &user, side, req.partner_id).await?;
    if req.amount.is_some_and(|a| a <= Decimal::ZERO) {
        return Err(AppError::field("amount", "Số tiền cấn trừ phải lớn hơn 0").into());
    }
    let mut tx = state.db.begin().await?;
    // Khoá đối tác: hai lượt cấn trừ cùng đối tác chạy lần lượt.
    sqlx::query("SELECT id FROM partners WHERE id = ? FOR UPDATE").bind(req.partner_id).execute(&mut *tx).await?;
    let mut lists = Vec::new();
    for source in [true, false] {
        let rows: Vec<(u64, Decimal)> =
            sqlx::query_as(&format!("{} FOR UPDATE", offset_sql(side, source, "e.id, e.open_amount")))
                .bind(req.partner_id)
                .bind(side)
                .fetch_all(&mut *tx)
                .await?;
        lists.push(rows);
    }
    let pairs = pair_oldest_first(&lists[0], &lists[1], req.amount.unwrap_or(Decimal::MAX));
    let total: Decimal = pairs.iter().map(|p| p.2).sum();
    if total.is_zero() {
        return Err(AppError::business(
            "DEBT_NOTHING_TO_OFFSET",
            "Đối tác không có cả khoản trả trước và khoản nợ còn mở để cấn trừ",
        )
        .into());
    }
    if let Some(a) = req.amount.filter(|a| *a > total) {
        return Err(AppError::field(
            "amount",
            format!("Chỉ cấn trừ được tối đa {} (yêu cầu {})", total.normalize(), a.normalize()),
        )
        .into());
    }
    let today = vn_date(Utc::now());
    let code = next_number(&mut tx, "DEBT_OFFSET").await?;
    let id = sqlx::query(
        "INSERT INTO debt_offsets (code, partner_id, side, offset_date, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.partner_id)
    .bind(side)
    .bind(today)
    .bind(total)
    .bind(non_empty(req.note.as_deref()))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    for (source, target, amount) in pairs {
        let settlement = settle(&mut tx, source, target, amount, today).await?;
        sqlx::query("INSERT INTO debt_offset_lines (offset_id, source_entry_id, target_entry_id, settlement_id, amount) VALUES (?, ?, ?, ?, ?)")
            .bind(id)
            .bind(source)
            .bind(target)
            .bind(settlement)
            .bind(amount)
            .execute(&mut *tx)
            .await?;
    }
    refresh_offset_orders(&mut tx, &user, id).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "debt",
        "debt_offset",
        id,
        Some(&code),
        None,
        Some(json!({ "side": side, "partner_id": req.partner_id, "amount": total, "note": req.note })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "code": code, "amount": total })))
}

#[derive(Deserialize)]
struct CancelReq {
    reason: Option<String>,
}

/// Huỷ phiếu cấn trừ: bỏ đúng các lần cấn trừ của phiếu, khoản trả trước và khoản nợ mở lại.
async fn cancel_offset(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelReq>,
) -> ApiResult<Json<Value>> {
    user.require("debt.offset.cancel")?;
    let reason =
        non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?.to_string();
    let mut tx = state.db.begin().await?;
    let row: Option<(String, String, String, u64)> =
        sqlx::query_as("SELECT code, status, side, partner_id FROM debt_offsets WHERE id = ? FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let (code, status, side, partner) = row.ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu cấn trừ".into()))?;
    require_side(&user, &side)?;
    partner_visible(&state, &user, &side, partner).await?;
    if status != "POSTED" {
        return Err(AppError::Conflict(format!("Phiếu {code} đã huỷ")).into());
    }
    let settlements: Vec<(Option<u64>,)> =
        sqlx::query_as("SELECT settlement_id FROM debt_offset_lines WHERE offset_id = ? ORDER BY id")
            .bind(id)
            .fetch_all(&mut *tx)
            .await?;
    for s in settlements.into_iter().filter_map(|(s,)| s) {
        unsettle(&mut tx, s).await?;
    }
    sqlx::query("UPDATE debt_offset_lines SET settlement_id = NULL WHERE offset_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE debt_offsets SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW(3) WHERE id = ?",
    )
    .bind(&reason)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    refresh_offset_orders(&mut tx, &user, id).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "debt",
        "debt_offset",
        id,
        Some(&code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
