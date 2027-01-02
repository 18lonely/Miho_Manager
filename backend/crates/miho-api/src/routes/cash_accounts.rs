//! Tài khoản quỹ (§5.8.1): tiền mặt / ngân hàng / ví điện tử, gắn TK kế toán 111x / 112x / 113x.
//! Số dư hiện tại = số dư đầu + thu − chi ± chuyển quỹ của các phiếu đã ghi sổ (tính khi đọc).

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::NaiveDate;
use miho_core::stock::ensure_not_closed_from;
use miho_core::totals::{cash_amounts, FIRST_DAY, LAST_DAY};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, Transaction};

use crate::auth::AuthUser;
use crate::common::{log_change, non_empty, require_version, CursorPage};
use crate::error::ApiResult;
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::report_tables::Cell;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/options", get(options))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/book", get(book))
        .route("/{id}/book/export", get(export_book))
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
                a.account_no, a.account_holder, a.opening_balance, a.opening_date, a.opening_balance AS balance,
                a.keeper_user_id, u.full_name AS keeper_name, a.is_default = 1 AS is_default, a.is_active = 1 AS is_active, a.version
           FROM cash_accounts a JOIN gl_accounts g ON g.id = a.gl_account_id LEFT JOIN users u ON u.id = a.keeper_user_id
          {filter} ORDER BY a.is_default DESC, a.code"
    )
}

/// Số dư hiện tại = số dư đầu + biến động đã ghi sổ từ đầu sổ.
async fn select_rows(tx: &mut Tx<'_>, id: Option<u64>) -> ApiResult<Vec<Row>> {
    let sql = select_sql(if id.is_some() { "WHERE a.id = ?" } else { "" });
    let mut query = sqlx::query_as::<_, Row>(&sql);
    if let Some(id) = id {
        query = query.bind(id);
    }
    let mut rows = query.fetch_all(&mut **tx).await?;
    let moves = cash_amounts(tx, FIRST_DAY, LAST_DAY, id).await?;
    for r in rows.iter_mut() {
        r.balance += moves.get(&r.id).map_or(Decimal::ZERO, |m| m.receipt - m.payment);
    }
    Ok(rows)
}

fn require_view(user: &AuthUser) -> ApiResult<()> {
    if user.can("cash.account.view") || user.can("cash.book.view") {
        Ok(())
    } else {
        Err(AppError::Forbidden.into())
    }
}

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    require_view(&user)?;
    let mut tx = state.db.begin().await?;
    let rows = select_rows(&mut tx, None).await?;
    tx.rollback().await?;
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
    let mut tx = state.db.begin().await?;
    let rows = select_rows(&mut tx, Some(id)).await?;
    tx.rollback().await?;
    rows.into_iter().next().ok_or_else(|| AppError::NotFound("Không tìm thấy tài khoản quỹ".into()).into())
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
    let gl: Option<(String, bool)> =
        sqlx::query_as("SELECT code, is_postable = 1 FROM gl_accounts WHERE id = ? AND is_active = 1")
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
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e).into())
    }
}

async fn save(state: &AppState, user: &AuthUser, id: Option<u64>, req: &Req) -> ApiResult<u64> {
    let mut tx = state.db.begin().await?;
    // Số dư đầu quỹ có mặt trong sổ quỹ mọi kỳ từ ngày đầu kỳ: đổi số dư / ngày khi đã có kỳ khoá từ đó trở đi sẽ đổi
    // số liệu đã khoá.
    if let Some(id) = id {
        let old: Option<(Decimal, Option<NaiveDate>)> =
            sqlx::query_as("SELECT opening_balance, opening_date FROM cash_accounts WHERE id = ? FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some((balance, date)) = old {
            if balance != req.opening_balance || date != req.opening_date {
                // Không có ngày đầu kỳ = tính từ đầu sổ.
                let first = NaiveDate::from_ymd_opt(1900, 1, 1).expect("ngày hợp lệ");
                let from = [date, req.opening_date].into_iter().map(|d| d.unwrap_or(first)).min().unwrap_or(first);
                ensure_not_closed_from(&mut tx, from).await?;
            }
        }
    }
    if req.is_default {
        sqlx::query("UPDATE cash_accounts SET is_default = 0 WHERE id <> ?")
            .bind(id.unwrap_or(0))
            .execute(&mut *tx)
            .await?;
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
        query = query.bind(id).bind(require_version(req.version)?);
    }
    let r = query.execute(&mut *tx).await?;
    let new_id = match id {
        Some(id) if r.rows_affected() == 0 => {
            return Err(AppError::Conflict(format!(
                "Tài khoản quỹ #{id} đã được người khác cập nhật, vui lòng tải lại"
            ))
            .into())
        }
        Some(id) => id,
        None => r.last_insert_id(),
    };
    log_change(
        &mut *tx,
        &user.actor,
        if id.is_some() { "UPDATE" } else { "CREATE" },
        "cash",
        "cash_account",
        new_id,
        Some(&req.code),
        None,
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(new_id)
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<Req>) -> ApiResult<Json<Row>> {
    user.require("cash.account.create")?;
    validate(&state, &mut req, None).await?;
    let id = save(&state, &user, None, &req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<Req>,
) -> ApiResult<Json<Row>> {
    user.require("cash.account.update")?;
    load(&state, id).await?;
    validate(&state, &mut req, Some(id)).await?;
    save(&state, &user, Some(id), &req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("cash.account.delete")?;
    let before = load(&state, id).await?;
    let (used,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM cash_vouchers WHERE cash_account_id = ? OR to_cash_account_id = ?")
            .bind(id)
            .bind(id)
            .fetch_one(&state.db)
            .await?;
    if used > 0 {
        return Err(AppError::business("IN_USE", "Quỹ đã có phiếu thu / chi, hãy chuyển sang Ngừng sử dụng").into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM cash_accounts WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "cash",
        "cash_account",
        id,
        Some(&before.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- sổ quỹ

#[derive(Deserialize)]
struct BookQuery {
    from: NaiveDate,
    to: NaiveDate,
    /// Con trỏ keyset: id phiếu cuối trang trước (sổ sắp theo `(posting_date, id)` tăng dần).
    after: Option<u64>,
    page_size: Option<u32>,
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

#[derive(Serialize)]
struct Book {
    account: Row,
    from: NaiveDate,
    to: NaiveDate,
    opening: Decimal,
    total_in: Decimal,
    total_out: Decimal,
    closing: Decimal,
    #[serde(flatten)]
    page: CursorPage<BookRow>,
}

/// Số tiền thu / chi của phiếu `v` với quỹ `?` (chuyển quỹ: thu ở quỹ đến, chi ở quỹ đi).
const RECEIPT_SQL: &str =
    "CASE WHEN v.voucher_type = 'RECEIPT' OR (v.voucher_type = 'TRANSFER' AND v.to_cash_account_id = ?) THEN v.amount ELSE 0 END";
const PAYMENT_SQL: &str =
    "CASE WHEN v.voucher_type = 'PAYMENT' OR (v.voucher_type = 'TRANSFER' AND v.cash_account_id = ?) THEN v.amount ELSE 0 END";

/// Sổ quỹ tiền mặt / tiền gửi (S07-DN / S08-DN): số dư đầu kỳ, các phiếu đã ghi sổ kèm số dư luỹ kế, cuối kỳ.
/// Phân trang keyset (§3.5 đặc tả): `after` là id phiếu cuối trang trước, `LIMIT n + 1`, không đếm tổng;
/// số dư đầu trang = số dư đầu kỳ + biến động trong kỳ tới hết phiếu con trỏ.
async fn book_page(state: &AppState, id: u64, q: &BookQuery, size: u32) -> ApiResult<Book> {
    let account = load(state, id).await?;
    let cursor: Option<(NaiveDate, u64)> = match q.after {
        Some(after) => {
            let date: Option<NaiveDate> = sqlx::query_scalar(
                "SELECT posting_date FROM cash_vouchers
                  WHERE id = ? AND status = 'POSTED' AND (cash_account_id = ? OR to_cash_account_id = ?)",
            )
            .bind(after)
            .bind(id)
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
            let date = date.ok_or_else(|| {
                AppError::business("CURSOR_INVALID", "Con trỏ trang không hợp lệ, hãy tải lại sổ quỹ")
            })?;
            Some((date, after))
        }
        None => None,
    };

    // Kỳ đã đóng lấy số cộng sẵn, phần còn lại cộng trực tiếp, trong một ảnh chụp. Biến động trước con trỏ = tới hết ngày
    // liền trước ngày con trỏ + các phiếu trong ngày đó tới hết phiếu con trỏ.
    let mut tx = state.db.begin().await?;
    let t = cash_amounts(&mut tx, q.from, q.to, Some(id)).await?.remove(&id).unwrap_or_default();
    let upto = match cursor {
        Some((date, after)) => {
            let before = match date.pred_opt().filter(|d| *d >= q.from) {
                Some(prev) => {
                    let b = cash_amounts(&mut tx, q.from, prev, Some(id)).await?.remove(&id).unwrap_or_default();
                    b.receipt - b.payment
                }
                None => Decimal::ZERO,
            };
            let (day,): (Decimal,) = sqlx::query_as(&format!(
                "SELECT COALESCE(SUM({RECEIPT_SQL} - {PAYMENT_SQL}), 0) FROM cash_vouchers v
                  WHERE v.status = 'POSTED' AND (v.cash_account_id = ? OR v.to_cash_account_id = ?) AND v.posting_date = ? AND v.id <= ?"
            ))
            .bind(id)
            .bind(id)
            .bind(id)
            .bind(id)
            .bind(date)
            .bind(after)
            .fetch_one(&mut *tx)
            .await?;
            before + day
        }
        None => Decimal::ZERO,
    };
    tx.rollback().await?;
    let opening = account.opening_balance + t.before;

    // Chọn trước các phiếu của trang theo index (quỹ, ngày), mỗi chiều quỹ đi / quỹ đến một nhánh, rồi mới ghép thông tin.
    let cursor_sql = if cursor.is_some() { " AND (posting_date > ? OR (posting_date = ? AND id > ?))" } else { "" };
    let pick = |col: &str| {
        format!(
            "(SELECT id FROM cash_vouchers WHERE {col} = ? AND status = 'POSTED' AND posting_date >= ? AND posting_date <= ?{cursor_sql}
               ORDER BY posting_date, id LIMIT ?)"
        )
    };
    let sql = format!(
        "SELECT v.id, v.code, v.voucher_type, v.posting_date, v.reason,
                COALESCE(p.name, e.full_name, v.payer_receiver_name,
                         CASE WHEN v.voucher_type = 'TRANSFER' THEN CONCAT('Chuyển quỹ ', fa.name, ' → ', ta.name) END) AS object_name,
                {RECEIPT_SQL} AS receipt, {PAYMENT_SQL} AS payment
           FROM ({} UNION {}) pick JOIN cash_vouchers v ON v.id = pick.id
           JOIN cash_accounts fa ON fa.id = v.cash_account_id
           LEFT JOIN cash_accounts ta ON ta.id = v.to_cash_account_id
           LEFT JOIN partners p ON p.id = v.partner_id
           LEFT JOIN users e ON e.id = v.employee_id
          ORDER BY v.posting_date, v.id LIMIT ?",
        pick("cash_account_id"),
        pick("to_cash_account_id")
    );
    let mut query = sqlx::query_as::<_, BookRow>(&sql).bind(id).bind(id);
    for _ in 0..2 {
        query = query.bind(id).bind(cursor.map_or(q.from, |c| c.0)).bind(q.to);
        if let Some((date, after)) = cursor {
            query = query.bind(date).bind(date).bind(after);
        }
        query = query.bind(size as i64 + 1);
    }
    let rows = query.bind(size as i64 + 1).fetch_all(&state.db).await?;
    let mut page = CursorPage::new(rows, size, |r| r.id);
    let mut bal = opening + upto;
    for r in page.items.iter_mut() {
        bal += r.receipt - r.payment;
        r.balance = bal;
    }
    Ok(Book {
        account,
        from: q.from,
        to: q.to,
        opening,
        total_in: t.receipt,
        total_out: t.payment,
        closing: opening + t.receipt - t.payment,
        page,
    })
}

async fn book(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(q): Query<BookQuery>,
) -> ApiResult<Json<Book>> {
    user.require("cash.book.view")?;
    Ok(Json(book_page(&state, id, &q, q.page_size.unwrap_or(100).clamp(1, 500)).await?))
}

/// Cả sổ trong kỳ: dòng đầu là số dư đầu kỳ, dòng cuối là cộng phát sinh và số dư cuối kỳ.
async fn export_book(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(mut q): Query<BookQuery>,
) -> ApiResult<Response> {
    list_export::begin(&state, &user, "cash.book").await?;
    q.after = None;
    let b = book_page(&state, id, &q, EXPORT_MAX + 1).await?;
    let sum = |label: &str, receipt: Option<Decimal>, payment: Option<Decimal>, balance: Decimal| {
        vec![Cell::Empty, Cell::Empty, text(label), Cell::Empty, num(receipt), num(payment), num(Some(balance))]
    };
    let mut lines: Vec<Line> = b
        .page
        .items
        .into_iter()
        .map(|r| {
            Line::new(vec![
                date(Some(r.posting_date)),
                text(r.code),
                text(r.reason),
                opt(r.object_name),
                num(Some(r.receipt)),
                num(Some(r.payment)),
                num(Some(r.balance)),
            ])
        })
        .collect();
    list_export::check_size(lines.len())?;
    lines.insert(0, Line::new(sum("Số dư đầu kỳ", None, None, b.opening)));
    let totals = sum("Cộng phát sinh, số dư cuối kỳ", Some(b.total_in), Some(b.total_out), b.closing);
    let title = format!("Sổ quỹ {}", b.account.name);
    let columns = ["Ngày", "Số phiếu", "Diễn giải", "Đối tượng", "Thu", "Chi", "Tồn quỹ"];
    list_export::finish_with("so-quy", &title, (Some(q.from), Some(q.to)), &columns, totals, lines)
}
