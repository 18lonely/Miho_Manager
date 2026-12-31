//! Biên bản đối chiếu công nợ theo đối tác và khoảng ngày (§5.11): đầu kỳ, phát sinh, cuối kỳ, danh sách chứng từ.
//!
//! - Số liệu là bản chụp sổ công nợ lúc lập / cập nhật nháp, cùng cách tính với Sổ chi tiết công nợ. Đã gửi thì giữ nguyên;
//!   sổ thay đổi sau đó (chứng từ lùi ngày, huỷ phiếu) chỉ báo `changed`, không tự sửa biên bản.
//! - Trạng thái: Nháp → Đã gửi → Đã xác nhận | Có chênh lệch (kèm số dư theo đối tác) → Đã xác nhận. Mở lại về Nháp để
//!   lập lại số liệu; mở lại biên bản đã xác nhận cần quyền Huỷ và lý do.
//! - Chỉ là chứng từ đối chiếu: không ghi công nợ, không sinh bút toán.
//! - Xem cần thêm quyền của phía công nợ (phải thu / phải trả); Sales (phạm vi Own) chỉ thấy khách mình phụ trách.

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::sequence::next_number;
use miho_core::stock::vn_date;
use miho_core::text::amount_in_words;
use miho_core::AppError;
use rust_decimal::prelude::ToPrimitive;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::debts::{parse_side, partner_visible, push_owner_scope, require_side};
use crate::routes::report_tables::{build_xlsx, limit_export, period_label, titles, xlsx_response, Cell};
use crate::routes::reports::check_range;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/send", post(send))
        .route("/{id}/confirm", post(confirm))
        .route("/{id}/dispute", post(dispute))
        .route("/{id}/reopen", post(reopen))
        .route("/{id}/export", get(export))
}

// ---------------------------------------------------------------- số liệu

/// Một dòng phát sinh; tăng / giảm theo chiều của phía công nợ (phải thu tăng bên Nợ, phải trả tăng bên Có).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Line {
    doc_type: String,
    doc_code: String,
    doc_date: NaiveDate,
    description: Option<String>,
    increase: Decimal,
    decrease: Decimal,
    /// Số dư luỹ kế sau dòng.
    balance: Decimal,
}

#[derive(Debug, Default, PartialEq)]
struct Statement {
    opening: Decimal,
    increase: Decimal,
    decrease: Decimal,
    closing: Decimal,
    lines: Vec<Line>,
}

impl Statement {
    /// Cùng số liệu với đối tác: bỏ qua diễn giải vì chỉ là chữ nội bộ.
    fn same_figures(&self, other: &Self) -> bool {
        let key = |s: &Self| -> Vec<(String, NaiveDate, Decimal, Decimal)> {
            s.lines.iter().map(|l| (l.doc_code.clone(), l.doc_date, l.increase, l.decrease)).collect()
        };
        self.opening == other.opening && self.closing == other.closing && key(self) == key(other)
    }
}

/// (loại, số chứng từ, ngày, diễn giải, Nợ, Có)
type Entry = (String, String, NaiveDate, Option<String>, Decimal, Decimal);

/// `opening` = Nợ − Có trước kỳ.
fn build(side: &str, opening: Decimal, entries: Vec<Entry>) -> Statement {
    let sign = if side == "AR" { Decimal::ONE } else { Decimal::NEGATIVE_ONE };
    let mut s = Statement { opening: opening * sign, ..Default::default() };
    s.closing = s.opening;
    for (doc_type, doc_code, doc_date, description, debit, credit) in entries {
        let net = (debit - credit) * sign;
        let (increase, decrease) = (net.max(Decimal::ZERO), (-net).max(Decimal::ZERO));
        s.increase += increase;
        s.decrease += decrease;
        s.closing += net;
        s.lines.push(Line { doc_type, doc_code, doc_date, description, increase, decrease, balance: s.closing });
    }
    s
}

/// Đọc sổ công nợ của đối tác trong giao dịch (hai câu cùng một ảnh chụp nên đầu kỳ và phát sinh luôn khớp nhau).
async fn load_statement(
    tx: &mut Tx<'_>,
    side: &str,
    partner: u64,
    from: NaiveDate,
    to: NaiveDate,
) -> ApiResult<Statement> {
    let (opening,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(debit - credit), 0) FROM debt_entries WHERE partner_id = ? AND side = ? AND doc_date < ?",
    )
    .bind(partner)
    .bind(side)
    .bind(from)
    .fetch_one(&mut **tx)
    .await?;
    let entries: Vec<Entry> = sqlx::query_as(
        "SELECT doc_type, doc_code, doc_date, description, debit, credit FROM debt_entries
          WHERE partner_id = ? AND side = ? AND doc_date BETWEEN ? AND ? ORDER BY doc_date, id",
    )
    .bind(partner)
    .bind(side)
    .bind(from)
    .bind(to)
    .fetch_all(&mut **tx)
    .await?;
    Ok(build(side, opening, entries))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    side: Option<String>,
    status: Option<String>,
    partner_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    side: String,
    partner_id: u64,
    partner_code: String,
    partner_name: String,
    from_date: NaiveDate,
    to_date: NaiveDate,
    opening_balance: Decimal,
    increase_amount: Decimal,
    decrease_amount: Decimal,
    closing_balance: Decimal,
    partner_balance: Option<Decimal>,
    status: String,
    sent_at: Option<DateTime<Utc>>,
    confirmed_at: Option<DateTime<Utc>>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
}

/// Các phía công nợ người dùng được xem, mỗi phía kèm phạm vi khách phụ trách.
fn push_filter(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser, q: &ListQuery) {
    qb.push(" WHERE (1 = 0");
    for (side, perm) in [("AR", "debt.receivable.view"), ("AP", "debt.payable.view")] {
        if user.can(perm) {
            qb.push(" OR (r.side = ").push_bind(side);
            push_owner_scope(qb, user, side);
            qb.push(")");
        }
    }
    qb.push(")");
    if let Some(s) = non_empty(q.side.as_deref()) {
        qb.push(" AND r.side = ").push_bind(s.to_string());
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND r.status = ").push_bind(s.to_string());
    }
    if let Some(p) = q.partner_id {
        qb.push(" AND r.partner_id = ").push_bind(p);
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (r.code LIKE ").push_bind(p.clone());
        qb.push(" OR p.code LIKE ").push_bind(p.clone());
        qb.push(" OR p.name LIKE ").push_bind(p).push(")");
    }
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<Row>>> {
    user.require("debt.reconciliation.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new(
        "SELECT COUNT(*) FROM debt_reconciliations r JOIN partners p ON p.id = r.partner_id",
    );
    push_filter(&mut c, &user, &q);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT r.id, r.code, r.side, r.partner_id, p.code AS partner_code, p.name AS partner_name, r.from_date, r.to_date,
                r.opening_balance, r.increase_amount, r.decrease_amount, r.closing_balance, r.partner_balance, r.status,
                r.sent_at, r.confirmed_at, u.full_name AS created_by_name, r.created_at
           FROM debt_reconciliations r JOIN partners p ON p.id = r.partner_id LEFT JOIN users u ON u.id = r.created_by",
    );
    push_filter(&mut qb, &user, &q);
    qb.push(" ORDER BY r.id DESC LIMIT ").push_bind(paging.size()).push(" OFFSET ").push_bind(paging.offset());
    let rows: Vec<Row> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &paging)))
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    side: String,
    partner_id: u64,
    partner_code: String,
    partner_name: String,
    partner_tax_code: Option<String>,
    partner_address: Option<String>,
    partner_phone: Option<String>,
    from_date: NaiveDate,
    to_date: NaiveDate,
    opening_balance: Decimal,
    increase_amount: Decimal,
    decrease_amount: Decimal,
    closing_balance: Decimal,
    /// Số dư theo đối tác khi báo chênh lệch.
    partner_balance: Option<Decimal>,
    status: String,
    sent_at: Option<DateTime<Utc>>,
    confirmed_at: Option<DateTime<Utc>>,
    note: Option<String>,
    response_note: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
    #[serde(skip)]
    line_items: SqlJson<Vec<Line>>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<Line>,
    /// Sổ công nợ hiện tại đã khác số liệu trên biên bản.
    changed: bool,
    /// Số dư cuối kỳ tính theo sổ hiện tại.
    current_closing: Decimal,
    /// Số dư cuối kỳ (giá trị tuyệt đối) bằng chữ, để in.
    closing_in_words: String,
}

impl Header {
    fn statement(&self) -> Statement {
        Statement {
            opening: self.opening_balance,
            increase: self.increase_amount,
            decrease: self.decrease_amount,
            closing: self.closing_balance,
            lines: self.line_items.0.clone(),
        }
    }
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    let header: Header = sqlx::query_as(
        "SELECT r.id, r.code, r.side, r.partner_id, p.code AS partner_code, p.name AS partner_name, p.tax_code AS partner_tax_code,
                p.address AS partner_address, p.phone AS partner_phone, r.from_date, r.to_date, r.opening_balance,
                r.increase_amount, r.decrease_amount, r.closing_balance, r.partner_balance, r.status, r.sent_at, r.confirmed_at,
                r.note, r.response_note, u.full_name AS created_by_name, r.created_at, r.version, r.line_items
           FROM debt_reconciliations r JOIN partners p ON p.id = r.partner_id LEFT JOIN users u ON u.id = r.created_by
          WHERE r.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy biên bản đối chiếu".into()))?;
    require_side(user, parse_side(&header.side)?)?;
    partner_visible(state, user, &header.side, header.partner_id).await?;
    let mut tx = state.db.begin().await?;
    let now = load_statement(&mut tx, &header.side, header.partner_id, header.from_date, header.to_date).await?;
    tx.rollback().await?;
    let saved = header.statement();
    Ok(Detail {
        changed: !saved.same_figures(&now),
        current_closing: now.closing,
        closing_in_words: amount_in_words(saved.closing.abs().round_dp(0).to_i64().unwrap_or_default()),
        lines: saved.lines,
        header,
    })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.view")?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- lập / cập nhật nháp

fn check_dates(from: NaiveDate, to: NaiveDate) -> ApiResult<()> {
    check_range(from, to)?;
    if to > vn_date(Utc::now()) {
        return Err(AppError::field("to_date", "Ngày kết thúc không được sau hôm nay").into());
    }
    Ok(())
}

async fn save_statement(tx: &mut Tx<'_>, id: u64, s: &Statement) -> ApiResult<()> {
    sqlx::query(
        "UPDATE debt_reconciliations SET opening_balance = ?, increase_amount = ?, decrease_amount = ?, closing_balance = ?,
                line_items = ? WHERE id = ?",
    )
    .bind(s.opening)
    .bind(s.increase)
    .bind(s.decrease)
    .bind(s.closing)
    .bind(SqlJson(&s.lines))
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Deserialize, Serialize)]
struct CreateReq {
    side: String,
    partner_id: u64,
    from_date: NaiveDate,
    to_date: NaiveDate,
    note: Option<String>,
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<CreateReq>) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.create")?;
    let side = parse_side(&req.side)?;
    require_side(&user, side)?;
    check_dates(req.from_date, req.to_date)?;
    partner_visible(&state, &user, side, req.partner_id).await?;
    let mut tx = state.db.begin().await?;
    let s = load_statement(&mut tx, side, req.partner_id, req.from_date, req.to_date).await?;
    let code = next_number(&mut tx, "DEBT_RECON").await?;
    let id = sqlx::query(
        "INSERT INTO debt_reconciliations (code, partner_id, side, from_date, to_date, line_items, note, created_by)
         VALUES (?, ?, ?, ?, ?, JSON_ARRAY(), ?, ?)",
    )
    .bind(&code)
    .bind(req.partner_id)
    .bind(side)
    .bind(req.from_date)
    .bind(req.to_date)
    .bind(non_empty(req.note.as_deref()))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_statement(&mut tx, id, &s).await?;
    log(&mut tx, &user, "CREATE", id, &code, None, Some(json!({ "request": req, "closing": s.closing }))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(sqlx::FromRow)]
struct Locked {
    code: String,
    status: String,
    side: String,
    partner_id: u64,
    from_date: NaiveDate,
    to_date: NaiveDate,
    closing_balance: Decimal,
    version: u32,
}

/// Khoá biên bản, kiểm quyền phía công nợ, phạm vi và trạng thái.
async fn lock(state: &AppState, tx: &mut Tx<'_>, user: &AuthUser, id: u64, allowed: &[&str]) -> ApiResult<Locked> {
    let r: Locked = sqlx::query_as(
        "SELECT code, status, side, partner_id, from_date, to_date, closing_balance, version
           FROM debt_reconciliations WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy biên bản đối chiếu".into()))?;
    require_side(user, parse_side(&r.side)?)?;
    partner_visible(state, user, &r.side, r.partner_id).await?;
    if !allowed.contains(&r.status.as_str()) {
        return Err(
            AppError::Conflict(format!("Biên bản {} đang ở trạng thái không cho phép thao tác này", r.code)).into()
        );
    }
    Ok(r)
}

#[derive(Deserialize)]
struct UpdateReq {
    from_date: NaiveDate,
    to_date: NaiveDate,
    note: Option<String>,
    version: Option<u32>,
}

/// Sửa nháp: luôn lấy lại số liệu theo sổ hiện tại (nút "Cập nhật số liệu" gửi lại cùng khoảng ngày).
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<UpdateReq>,
) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.update")?;
    check_dates(req.from_date, req.to_date)?;
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["DRAFT"]).await?;
    if require_version(req.version)? != r.version {
        return Err(AppError::Conflict("Biên bản đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let s = load_statement(&mut tx, &r.side, r.partner_id, req.from_date, req.to_date).await?;
    sqlx::query(
        "UPDATE debt_reconciliations SET from_date = ?, to_date = ?, note = ?, version = version + 1 WHERE id = ?",
    )
    .bind(req.from_date)
    .bind(req.to_date)
    .bind(non_empty(req.note.as_deref()))
    .bind(id)
    .execute(&mut *tx)
    .await?;
    save_statement(&mut tx, id, &s).await?;
    let data = |from: NaiveDate, to: NaiveDate, closing: Decimal| json!({ "from_date": from, "to_date": to, "closing": closing });
    let before = data(r.from_date, r.to_date, r.closing_balance);
    log(&mut tx, &user, "UPDATE", id, &r.code, Some(before), Some(data(req.from_date, req.to_date, s.closing))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("debt.reconciliation.delete")?;
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["DRAFT"]).await?;
    sqlx::query("DELETE FROM attachments WHERE entity_type = 'DEBT_RECONCILIATION' AND entity_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM debt_reconciliations WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log(&mut tx, &user, "DELETE", id, &r.code, Some(json!({ "closing": r.closing_balance })), None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn log(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    action: &str,
    id: u64,
    code: &str,
    before: Option<Value>,
    after: Option<Value>,
) -> sqlx::Result<()> {
    log_change(&mut **tx, &user.actor, action, "debt", "debt_reconciliation", id, Some(code), before, after).await
}

// ---------------------------------------------------------------- gửi, phản hồi, mở lại

/// Đánh dấu đã gửi đối tác (in / xuất Excel rồi gửi ngoài hệ thống). Số liệu nháp đã cũ thì phải cập nhật trước.
async fn send(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.post")?;
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["DRAFT"]).await?;
    let (SqlJson(lines), opening): (SqlJson<Vec<Line>>, Decimal) =
        sqlx::query_as("SELECT line_items, opening_balance FROM debt_reconciliations WHERE id = ?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    let saved = Statement { opening, closing: r.closing_balance, lines, ..Default::default() };
    let now = load_statement(&mut tx, &r.side, r.partner_id, r.from_date, r.to_date).await?;
    if !saved.same_figures(&now) {
        return Err(AppError::business(
            "RECONCILIATION_OUTDATED",
            "Sổ công nợ đã thay đổi từ lúc lập biên bản, hãy cập nhật số liệu rồi gửi",
        )
        .into());
    }
    sqlx::query(
        "UPDATE debt_reconciliations SET status = 'SENT', sent_at = NOW(3), response_note = NULL, version = version + 1 WHERE id = ?",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log(&mut tx, &user, "SEND", id, &r.code, Some(json!({ "status": r.status })), Some(json!({ "status": "SENT" })))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct NoteReq {
    note: Option<String>,
}

/// Đối tác xác nhận khớp (kể cả sau khi đã giải thích xong chênh lệch).
async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<NoteReq>,
) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.post")?;
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["SENT", "DISPUTED"]).await?;
    sqlx::query(
        "UPDATE debt_reconciliations SET status = 'CONFIRMED', confirmed_at = NOW(3), partner_balance = NULL,
                response_note = COALESCE(?, response_note), version = version + 1 WHERE id = ?",
    )
    .bind(non_empty(req.note.as_deref()))
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let after = json!({ "status": "CONFIRMED", "note": req.note });
    log(&mut tx, &user, "CONFIRM", id, &r.code, Some(json!({ "status": r.status })), Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct DisputeReq {
    /// Số dư cuối kỳ theo sổ của đối tác, cùng chiều với biên bản.
    partner_balance: Decimal,
    note: Option<String>,
}

async fn dispute(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<DisputeReq>,
) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.post")?;
    let balance = req.partner_balance.round_dp(0);
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["SENT", "DISPUTED"]).await?;
    if balance == r.closing_balance {
        return Err(AppError::field(
            "partner_balance",
            "Số dư theo đối tác bằng số trên biên bản: hãy bấm Đã xác nhận",
        )
        .into());
    }
    sqlx::query(
        "UPDATE debt_reconciliations SET status = 'DISPUTED', partner_balance = ?, response_note = ?, version = version + 1 WHERE id = ?",
    )
    .bind(balance)
    .bind(non_empty(req.note.as_deref()))
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let after = json!({ "status": "DISPUTED", "partner_balance": balance, "note": req.note });
    log(&mut tx, &user, "DISPUTE", id, &r.code, Some(json!({ "status": r.status })), Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct ReopenReq {
    reason: Option<String>,
}

/// Đưa về Nháp để lập lại số liệu và gửi lại. Biên bản đã xác nhận là bằng chứng nên cần quyền Huỷ.
async fn reopen(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReopenReq>,
) -> ApiResult<Json<Detail>> {
    user.require("debt.reconciliation.update")?;
    let reason = non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do mở lại"))?;
    let mut tx = state.db.begin().await?;
    let r = lock(&state, &mut tx, &user, id, &["SENT", "DISPUTED", "CONFIRMED"]).await?;
    if r.status == "CONFIRMED" {
        user.require("debt.reconciliation.cancel")?;
    }
    sqlx::query(
        "UPDATE debt_reconciliations SET status = 'DRAFT', sent_at = NULL, confirmed_at = NULL, partner_balance = NULL,
                response_note = ?, version = version + 1 WHERE id = ?",
    )
    .bind(reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let after = json!({ "status": "DRAFT", "reason": reason });
    log(&mut tx, &user, "REOPEN", id, &r.code, Some(json!({ "status": r.status })), Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- xuất Excel

async fn export(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Response> {
    user.require("debt.reconciliation.export")?;
    let d = load_detail(&state, &user, id).await?;
    limit_export(&state, &user).await?;
    let h = &d.header;
    let columns = titles(&["Ngày", "Số chứng từ", "Diễn giải", "Phát sinh tăng", "Phát sinh giảm", "Số dư"]);
    let text = |s: &str| Cell::Text(s.to_string());
    let mut rows =
        vec![vec![text(""), text(""), text("Số dư đầu kỳ"), Cell::Empty, Cell::Empty, Cell::Num(h.opening_balance)]];
    rows.extend(d.lines.iter().map(|l| {
        vec![
            Cell::Text(l.doc_date.format("%d/%m/%Y").to_string()),
            text(&l.doc_code),
            l.description.as_deref().map_or(Cell::Empty, text),
            Cell::Num(l.increase),
            Cell::Num(l.decrease),
            Cell::Num(l.balance),
        ]
    }));
    let totals = [
        text(""),
        text(""),
        text("Cộng phát sinh / Số dư cuối kỳ"),
        Cell::Num(h.increase_amount),
        Cell::Num(h.decrease_amount),
        Cell::Num(h.closing_balance),
    ];
    let label = if h.side == "AR" { "phải thu" } else { "phải trả" };
    let title = format!(
        "Biên bản đối chiếu công nợ {label} {} - {} ({}) {}",
        h.code,
        h.partner_name,
        h.partner_code,
        period_label(h.from_date, h.to_date)
    );
    xlsx_response(&h.code, h.from_date, h.to_date, build_xlsx(&title, &columns, &rows, &totals))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn entry(code: &str, day: u32, debit: i64, credit: i64) -> Entry {
        ("X".into(), code.into(), NaiveDate::from_ymd_opt(2026, 12, day).unwrap(), None, d(debit), d(credit))
    }

    #[test]
    fn receivable_statement() {
        let s = build("AR", d(100), vec![entry("DH1", 1, 500, 0), entry("PT1", 2, 0, 300)]);
        assert_eq!((s.opening, s.increase, s.decrease, s.closing), (d(100), d(500), d(300), d(300)));
        assert_eq!(s.lines.iter().map(|l| l.balance).collect::<Vec<_>>(), vec![d(600), d(300)]);
    }

    /// Phải trả tăng ở bên Có; dòng đảo ghi số âm vẫn vào đúng cột.
    #[test]
    fn payable_statement_flips_sign() {
        let s = build("AP", d(-200), vec![entry("PN1", 1, 0, 1000), entry("PC1", 2, 400, 0), entry("PN1", 3, 0, -100)]);
        assert_eq!((s.opening, s.increase, s.decrease, s.closing), (d(200), d(1000), d(500), d(700)));
    }

    #[test]
    fn figures_ignore_description_only() {
        let a = build("AR", d(0), vec![entry("DH1", 1, 500, 0)]);
        let mut b = build("AR", d(0), vec![entry("DH1", 1, 500, 0)]);
        b.lines[0].description = Some("đổi chữ".into());
        assert!(a.same_figures(&b));
        // Cùng số dư cuối nhưng khác chứng từ vẫn là đã thay đổi.
        assert!(!a.same_figures(&build("AR", d(0), vec![entry("DH2", 1, 500, 0)])));
    }
}
