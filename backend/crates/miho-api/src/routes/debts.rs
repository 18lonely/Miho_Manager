//! Công nợ phải thu (AR) / phải trả (AP) theo open item (§5.11): tổng hợp theo đối tác kèm tuổi nợ,
//! sổ chi tiết có số dư luỹ kế, danh sách chứng từ còn mở để cấn trừ, nhập công nợ đầu kỳ.
//! Số dư phải thu = Σ Nợ − Σ Có; phải trả = Σ Có − Σ Nợ. Tuổi nợ tính trên các khoản tăng nợ còn mở theo hạn thanh toán.

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::{NaiveDate, Utc};
use miho_core::debt::{add_entry, aging_bucket, NewEntry};
use miho_core::stock::vn_date;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/summary", get(summary))
        .route("/ledger", get(ledger))
        .route("/open-items", get(open_items))
        .route("/opening", post(create_opening))
        .route("/opening/{id}", delete(remove_opening))
}

/// Mốc ngày khi không lọc (trong phạm vi kiểu DATE của MySQL).
const FIRST_DAY: NaiveDate = NaiveDate::from_ymd_opt(1900, 1, 1).expect("ngày hợp lệ");
const LAST_DAY: NaiveDate = NaiveDate::from_ymd_opt(9999, 12, 31).expect("ngày hợp lệ");

fn parse_side(side: &str) -> Result<&'static str, AppError> {
    match side {
        "AR" => Ok("AR"),
        "AP" => Ok("AP"),
        _ => Err(AppError::field("side", "Phía công nợ phải là AR hoặc AP")),
    }
}

fn require_side(user: &AuthUser, side: &str) -> ApiResult<()> {
    user.require(if side == "AR" { "debt.receivable.view" } else { "debt.payable.view" })
}

/// Sales (phạm vi OWN) chỉ thấy công nợ của KH mình phụ trách.
fn push_owner_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser, side: &str) {
    if side == "AR" && user.authz.data_scope == DataScope::Own {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
}

/// Mốc nhóm tuổi nợ (`system_settings.aging_buckets`), mặc định [0, 30, 60, 90].
async fn aging_bounds(state: &AppState) -> ApiResult<Vec<i64>> {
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

async fn summary(State(state): State<AppState>, user: AuthUser, Query(q): Query<SummaryQuery>) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    // Khoản tăng nợ: phải thu là bên Nợ, phải trả là bên Có.
    let due_col = if side == "AR" { "debit" } else { "credit" };
    let balance = if side == "AR" { "SUM(e.debit) - SUM(e.credit)" } else { "SUM(e.credit) - SUM(e.debit)" };
    let build = |select: &str| {
        let mut qb = QueryBuilder::<MySql>::new(format!(
            "SELECT {select} FROM debt_entries e JOIN partners p ON p.id = e.partner_id WHERE e.side = "
        ));
        qb.push_bind(side);
        push_owner_scope(&mut qb, &user, side);
        if let Some(s) = non_empty(q.q.as_deref()) {
            let pat = like_pattern(s);
            qb.push(" AND (p.code LIKE ").push_bind(pat.clone()).push(" OR p.name LIKE ").push_bind(pat.clone())
                .push(" OR p.phone LIKE ").push_bind(pat).push(")");
        }
        qb.push(" GROUP BY p.id");
        if q.only_open {
            qb.push(format!(" HAVING {balance} <> 0 OR SUM(e.open_amount) > 0"));
        }
        qb
    };
    let mut c = build("p.id");
    let total = c.build_query_as::<(u64,)>().fetch_all(&state.db).await?.len() as i64;
    let mut qb = build(&format!(
        "p.id AS partner_id, p.code, p.name, p.phone, p.credit_limit, SUM(e.debit) AS total_debit, SUM(e.credit) AS total_credit,
         {balance} AS balance,
         SUM(CASE WHEN e.{due_col} > 0 THEN e.open_amount ELSE 0 END) AS open_due,
         SUM(CASE WHEN e.{due_col} = 0 THEN e.open_amount ELSE 0 END) AS open_advance"
    ));
    qb.push(" ORDER BY balance DESC, p.name LIMIT ").push_bind(pq.size()).push(" OFFSET ").push_bind(pq.offset());
    let mut rows: Vec<SummaryRow> = qb.build_query_as().fetch_all(&state.db).await?;

    let bounds = aging_bounds(&state).await?;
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
        let open: Vec<(u64, NaiveDate, Decimal)> = items.build_query_as().fetch_all(&state.db).await?;
        for (partner, due, amount) in open {
            let r = &mut rows[index[&partner]];
            let days = (today - due).num_days();
            r.aging[aging_bucket(days, &bounds)] += amount;
            if days > 0 {
                r.overdue += amount;
            }
        }
    }
    let page = Page::new(rows, total, &pq);
    Ok(Json(json!({ "page": page, "aging_bounds": bounds })))
}

// ---------------------------------------------------------------- sổ chi tiết

#[derive(Deserialize)]
struct LedgerQuery {
    side: String,
    partner_id: u64,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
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

async fn partner_visible(state: &AppState, user: &AuthUser, side: &str, partner: u64) -> ApiResult<Value> {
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

async fn ledger(State(state): State<AppState>, user: AuthUser, Query(q): Query<LedgerQuery>) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    let partner = partner_visible(&state, &user, side, q.partner_id).await?;
    let sign = if side == "AR" { Decimal::ONE } else { Decimal::NEGATIVE_ONE };
    let (opening,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(debit - credit), 0) FROM debt_entries WHERE partner_id = ? AND side = ? AND doc_date < ?",
    )
    .bind(q.partner_id)
    .bind(side)
    .bind(q.from.unwrap_or(FIRST_DAY))
    .fetch_one(&state.db)
    .await?;
    let mut rows: Vec<LedgerRow> = sqlx::query_as(
        "SELECT id, doc_type, doc_id, doc_code, doc_date, due_date, debit, credit, open_amount, description FROM debt_entries
          WHERE partner_id = ? AND side = ? AND doc_date >= ? AND doc_date <= ? ORDER BY doc_date, id",
    )
    .bind(q.partner_id)
    .bind(side)
    .bind(q.from.unwrap_or(FIRST_DAY))
    .bind(q.to.unwrap_or(LAST_DAY))
    .fetch_all(&state.db)
    .await?;
    let mut bal = opening * sign;
    let (mut inc, mut dec) = (Decimal::ZERO, Decimal::ZERO);
    for r in rows.iter_mut() {
        let delta = (r.debit - r.credit) * sign;
        bal += delta;
        r.balance = bal;
        if delta > Decimal::ZERO { inc += delta } else { dec -= delta }
    }
    Ok(Json(json!({
        "partner": partner, "opening": opening * sign, "increase": inc, "decrease": dec, "closing": bal, "items": rows,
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

async fn open_items(State(state): State<AppState>, user: AuthUser, Query(q): Query<OpenQuery>) -> ApiResult<Json<Value>> {
    let side = parse_side(&q.side)?;
    if !user.can("cash.voucher.create") {
        require_side(&user, side)?;
    }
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
struct OpeningReq {
    side: String,
    partner_id: u64,
    /// Dương = đối tác nợ mình (phải thu) / mình nợ đối tác (phải trả); âm = trả trước / trả thừa.
    amount: Decimal,
    doc_date: NaiveDate,
    due_date: Option<NaiveDate>,
    description: Option<String>,
}

async fn create_opening(State(state): State<AppState>, user: AuthUser, Json(req): Json<OpeningReq>) -> ApiResult<Json<Value>> {
    user.require("debt.opening.create")?;
    let side = parse_side(&req.side)?;
    let amount = req.amount.round_dp(0);
    if amount.is_zero() {
        return Err(AppError::field("amount", "Nhập số dư khác 0").into());
    }
    partner_visible(&state, &user, side, req.partner_id).await?;
    let positive = amount > Decimal::ZERO;
    // Phải thu dương → bên Nợ; phải trả dương → bên Có.
    let on_debit = (side == "AR") == positive;
    let abs = amount.abs();
    let mut tx = state.db.begin().await?;
    let code = format!("SDĐK-{}", req.doc_date.format("%d%m%Y"));
    let id = add_entry(&mut tx, NewEntry {
        partner_id: req.partner_id,
        side,
        doc_type: "OPENING",
        doc_id: 0,
        doc_code: &code,
        doc_date: req.doc_date,
        due_date: req.due_date.or(Some(req.doc_date)),
        debit: if on_debit { abs } else { Decimal::ZERO },
        credit: if on_debit { Decimal::ZERO } else { abs },
        description: non_empty(req.description.as_deref()).unwrap_or("Số dư công nợ đầu kỳ").to_string(),
        period_id: None,
    })
    .await?;
    // Mỗi dòng đầu kỳ là một chứng từ riêng để cấn trừ đích danh.
    sqlx::query("UPDATE debt_entries SET doc_id = id WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "debt", "debt_opening", id, Some(&code), None, Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn remove_opening(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("debt.opening.delete")?;
    let mut tx = state.db.begin().await?;
    let row: Option<(String, Decimal, Decimal, Decimal, u64, String)> = sqlx::query_as(
        "SELECT doc_code, debit, credit, open_amount, partner_id, side FROM debt_entries WHERE id = ? AND doc_type = 'OPENING' FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let (code, debit, credit, open, partner, side) = row.ok_or_else(|| AppError::NotFound("Không tìm thấy số dư đầu kỳ".into()))?;
    if open != debit + credit {
        return Err(AppError::business("DEBT_SETTLED", "Số dư đầu kỳ đã được cấn trừ, huỷ phiếu cấn trừ trước").into());
    }
    sqlx::query("DELETE FROM debt_entries WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "debt", "debt_opening", id, Some(&code),
        Some(json!({ "partner_id": partner, "side": side, "debit": debit, "credit": credit })), None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
