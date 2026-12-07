//! Tài khoản quỹ (§5.8.1): tiền mặt / ngân hàng / ví điện tử, gắn TK kế toán 111x / 112x / 113x.
//! Số dư hiện tại = số dư đầu + thu − chi ± chuyển quỹ của các phiếu đã ghi sổ (tính khi đọc).

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::NaiveDate;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::common::{log_change, non_empty};
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/options", get(options))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/book", get(book))
}

/// Biến động đã ghi sổ của quỹ `a.id` (thu + chuyển đến − chi − chuyển đi), tuỳ chọn trước ngày `?`.
pub fn movement_sql(before_date: bool) -> String {
    let date = if before_date { " AND v.posting_date < ?" } else { "" };
    format!(
        "(SELECT COALESCE(SUM(CASE
             WHEN v.voucher_type = 'RECEIPT' THEN v.amount
             WHEN v.voucher_type = 'TRANSFER' AND v.to_cash_account_id = a.id THEN v.amount
             ELSE -v.amount END), 0)
           FROM cash_vouchers v
          WHERE v.status = 'POSTED' AND (v.cash_account_id = a.id OR v.to_cash_account_id = a.id){date})"
    )
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    name: String,
    account_type: String,
    gl_account_id: u64,
    gl_account_code: String,
    bank_name: Option<String>,
    bank_branch: Option<String>,
    account_no: Option<String>,
    account_holder: Option<String>,
    opening_balance: Decimal,
    opening_date: Option<NaiveDate>,
    balance: Decimal,
    keeper_user_id: Option<u64>,
    keeper_name: Option<String>,
    is_default: bool,
    is_active: bool,
    version: u32,
}

fn select_sql(filter: &str) -> String {
    format!(
        "SELECT a.id, a.code, a.name, a.account_type, a.gl_account_id, g.code AS gl_account_code, a.bank_name, a.bank_branch,
                a.account_no, a.account_holder, a.opening_balance, a.opening_date, a.opening_balance + {} AS balance,
                a.keeper_user_id, u.full_name AS keeper_name, a.is_default = 1 AS is_default, a.is_active = 1 AS is_active, a.version
           FROM cash_accounts a JOIN gl_accounts g ON g.id = a.gl_account_id LEFT JOIN users u ON u.id = a.keeper_user_id
          {filter} ORDER BY a.is_default DESC, a.code",
        movement_sql(false)
    )
}

fn require_view(user: &AuthUser) -> ApiResult<()> {
    if user.can("cash.account.view") || user.can("cash.book.view") { Ok(()) } else { Err(AppError::Forbidden.into()) }
}

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    require_view(&user)?;
    let rows: Vec<Row> = sqlx::query_as(&select_sql("")).fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows })))
}

/// Ô chọn quỹ (đang dùng) cho người lập phiếu; không kèm số dư.
async fn options(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<(u64, String, String, String, bool)> = sqlx::query_as(
        "SELECT id, code, name, account_type, is_default = 1 FROM cash_accounts WHERE is_active = 1 ORDER BY is_default DESC, code",
    )
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, name, t, d)| json!({ "id": id, "code": code, "name": name, "account_type": t, "is_default": d }))
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn load(state: &AppState, id: u64) -> ApiResult<Row> {
    sqlx::query_as(&select_sql("WHERE a.id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy tài khoản quỹ".into()).into())
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Row>> {
    require_view(&user)?;
    Ok(Json(load(&state, id).await?))
}

#[derive(Deserialize, Serialize)]
struct Req {
    code: String,
    name: String,
    /// CASH | BANK | EWALLET
    account_type: String,
    gl_account_id: u64,
    bank_name: Option<String>,
    bank_branch: Option<String>,
    account_no: Option<String>,
    account_holder: Option<String>,
    #[serde(default)]
    opening_balance: Decimal,
    opening_date: Option<NaiveDate>,
    keeper_user_id: Option<u64>,
    #[serde(default)]
    is_default: bool,
    #[serde(default = "yes")]
    is_active: bool,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

fn yes() -> bool {
    true
}

async fn validate(state: &AppState, req: &mut Req, id: Option<u64>) -> ApiResult<()> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |f: &str, m: &str| e.entry(f.into()).or_default().push(m.into());
    req.code = req.code.trim().to_string();
    req.name = req.name.trim().to_string();
    if req.code.is_empty() || req.code.chars().count() > 64 {
        add("code", "Nhập mã quỹ (tối đa 64 ký tự)");
    }
    if req.name.is_empty() {
        add("name", "Nhập tên quỹ");
    }
    if !matches!(req.account_type.as_str(), "CASH" | "BANK" | "EWALLET") {
        add("account_type", "Loại quỹ không hợp lệ");
    }
    for s in [&mut req.bank_name, &mut req.bank_branch, &mut req.account_no, &mut req.account_holder] {
        *s = non_empty(s.as_deref()).map(str::to_string);
    }
    let gl: Option<(String, bool)> = sqlx::query_as("SELECT code, is_postable = 1 FROM gl_accounts WHERE id = ? AND is_active = 1")
        .bind(req.gl_account_id)
        .fetch_optional(&state.db)
        .await?;
    match gl {
        Some((code, true)) if ["111", "112", "113"].iter().any(|p| code.starts_with(p)) => {}
        _ => add("gl_account_id", "Chọn TK chi tiết thuộc 111 / 112 / 113"),
    }
    let dup: Option<(u64,)> = sqlx::query_as("SELECT id FROM cash_accounts WHERE code = ? AND id <> ?")
        .bind(&req.code)
        .bind(id.unwrap_or(0))
        .fetch_optional(&state.db)
        .await?;
    if dup.is_some() {
        add("code", "Mã quỹ đã tồn tại");
    }
    if e.is_empty() { Ok(()) } else { Err(AppError::Validation(e).into()) }
}

async fn save(state: &AppState, user: &AuthUser, id: Option<u64>, req: &Req) -> ApiResult<u64> {
    let mut tx = state.db.begin().await?;
    if req.is_default {
        sqlx::query("UPDATE cash_accounts SET is_default = 0 WHERE id <> ?").bind(id.unwrap_or(0)).execute(&mut *tx).await?;
    }
    let sql_set = "code = ?, name = ?, account_type = ?, gl_account_id = ?, bank_name = ?, bank_branch = ?, account_no = ?,
                   account_holder = ?, opening_balance = ?, opening_date = ?, keeper_user_id = ?, is_default = ?, is_active = ?";
    let q = match id {
        None => format!("INSERT INTO cash_accounts SET {sql_set}"),
        Some(_) => format!("UPDATE cash_accounts SET {sql_set}, version = version + 1 WHERE id = ? AND version = ?"),
    };
    let mut query = sqlx::query(&q)
        .bind(&req.code)
        .bind(&req.name)
        .bind(&req.account_type)
        .bind(req.gl_account_id)
        .bind(&req.bank_name)
        .bind(&req.bank_branch)
        .bind(&req.account_no)
        .bind(&req.account_holder)
        .bind(req.opening_balance)
        .bind(req.opening_date)
        .bind(req.keeper_user_id)
        .bind(req.is_default)
        .bind(req.is_active);
    if let Some(id) = id {
        query = query.bind(id).bind(req.version.unwrap_or_default());
    }
    let r = query.execute(&mut *tx).await?;
    let new_id = match id {
        Some(id) if r.rows_affected() == 0 => {
            return Err(AppError::Conflict(format!("Tài khoản quỹ #{id} đã được người khác cập nhật, vui lòng tải lại")).into())
        }
        Some(id) => id,
        None => r.last_insert_id(),
    };
    log_change(&mut *tx, &user.actor, if id.is_some() { "UPDATE" } else { "CREATE" }, "cash", "cash_account", new_id,
        Some(&req.code), None, Some(json!(req))).await?;
    tx.commit().await?;
    Ok(new_id)
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<Req>) -> ApiResult<Json<Row>> {
    user.require("cash.account.create")?;
    validate(&state, &mut req, None).await?;
    let id = save(&state, &user, None, &req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn update(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>, Json(mut req): Json<Req>) -> ApiResult<Json<Row>> {
    user.require("cash.account.update")?;
    load(&state, id).await?;
    validate(&state, &mut req, Some(id)).await?;
    save(&state, &user, Some(id), &req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("cash.account.delete")?;
    let before = load(&state, id).await?;
    let (used,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM cash_vouchers WHERE cash_account_id = ? OR to_cash_account_id = ?")
        .bind(id)
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    if used > 0 {
        return Err(AppError::business("IN_USE", "Quỹ đã có phiếu thu / chi, hãy chuyển sang Ngừng sử dụng").into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM cash_accounts WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "cash", "cash_account", id, Some(&before.code), Some(json!(before)), None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- sổ quỹ

#[derive(Deserialize)]
struct BookQuery {
    from: NaiveDate,
    to: NaiveDate,
}

#[derive(Serialize, sqlx::FromRow)]
struct BookRow {
    id: u64,
    code: String,
    voucher_type: String,
    posting_date: NaiveDate,
    reason: String,
    object_name: Option<String>,
    receipt: Decimal,
    payment: Decimal,
    #[sqlx(skip)]
    balance: Decimal,
}

/// Sổ quỹ tiền mặt / tiền gửi (S07-DN / S08-DN): số dư đầu kỳ, các phiếu đã ghi sổ kèm số dư luỹ kế, cuối kỳ.
async fn book(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>, Query(q): Query<BookQuery>) -> ApiResult<Json<Value>> {
    user.require("cash.book.view")?;
    let account = load(&state, id).await?;
    let (opening,): (Decimal,) = sqlx::query_as(&format!(
        "SELECT a.opening_balance + {} FROM cash_accounts a WHERE a.id = ?",
        movement_sql(true)
    ))
    .bind(q.from)
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    let mut rows: Vec<BookRow> = sqlx::query_as(
        "SELECT v.id, v.code, v.voucher_type, v.posting_date, v.reason,
                COALESCE(p.name, e.full_name, v.payer_receiver_name,
                         CASE WHEN v.voucher_type = 'TRANSFER' THEN CONCAT('Chuyển quỹ ', fa.name, ' → ', ta.name) END) AS object_name,
                CASE WHEN v.voucher_type = 'RECEIPT' OR (v.voucher_type = 'TRANSFER' AND v.to_cash_account_id = ?) THEN v.amount ELSE 0 END AS receipt,
                CASE WHEN v.voucher_type = 'PAYMENT' OR (v.voucher_type = 'TRANSFER' AND v.cash_account_id = ?) THEN v.amount ELSE 0 END AS payment
           FROM cash_vouchers v
           JOIN cash_accounts fa ON fa.id = v.cash_account_id
           LEFT JOIN cash_accounts ta ON ta.id = v.to_cash_account_id
           LEFT JOIN partners p ON p.id = v.partner_id
           LEFT JOIN users e ON e.id = v.employee_id
          WHERE v.status = 'POSTED' AND (v.cash_account_id = ? OR v.to_cash_account_id = ?)
            AND v.posting_date >= ? AND v.posting_date <= ?
          ORDER BY v.posting_date, v.id",
    )
    .bind(id)
    .bind(id)
    .bind(id)
    .bind(id)
    .bind(q.from)
    .bind(q.to)
    .fetch_all(&state.db)
    .await?;
    let mut bal = opening;
    let (mut total_in, mut total_out) = (Decimal::ZERO, Decimal::ZERO);
    for r in rows.iter_mut() {
        bal += r.receipt - r.payment;
        r.balance = bal;
        total_in += r.receipt;
        total_out += r.payment;
    }
    Ok(Json(json!({
        "account": account, "from": q.from, "to": q.to, "opening": opening, "total_in": total_in, "total_out": total_out,
        "closing": bal, "items": rows,
    })))
}
