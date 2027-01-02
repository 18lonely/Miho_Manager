//! Chi phí vận hành (§5.9): Nháp → Đã ghi sổ → (Đã huỷ).
//! - Mỗi phiếu một khoản chi: danh mục chi phí (gắn TK 641x / 642x), bộ phận, nhân viên (bắt buộc với danh mục lương),
//!   diễn giải, số tiền chưa VAT, VAT, hoá đơn.
//! - Chi ngay: ghi sổ tự lập phiếu chi đã ghi sổ từ quỹ chọn (Nợ TK chi phí cả VAT / Có quỹ) + bút toán tách VAT.
//! - Ghi nợ phải trả: công nợ phải trả NCC (hạn theo số ngày được nợ NCC), bút toán Nợ TK chi phí, 1331 / Có 331;
//!   trả bằng phiếu chi TK 331 cấn trừ vào phiếu chi phí.
//! - Huỷ (có lý do): ghi nợ thì chỉ khi công nợ chưa trả / cấn trừ; chi ngay thì huỷ luôn phiếu chi tự lập.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::{add_entry, settle, NewEntry};
use miho_core::journal;
use miho_core::pricing::round_dong;
use miho_core::sequence::next_number;
use miho_core::stock::{open_period, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::cash_vouchers::{cancel_in_tx, create_in_tx, VoucherReq};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/post", post(post_expense))
        .route("/{id}/cancel", post(cancel))
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    settle_mode: Option<String>,
    category_id: Option<u64>,
    department_id: Option<u64>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Bộ lọc nâng cao (JSON), xem `list_filter`.
    conditions: Option<String>,
    /// Cột sắp xếp: `cột` tăng dần, `-cột` giảm dần, xem `list_filter::order_by`.
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    expense_date: NaiveDate,
    category_name: String,
    department_name: Option<String>,
    employee_name: Option<String>,
    partner_name: Option<String>,
    description: String,
    amount: Decimal,
    vat_amount: Decimal,
    total_amount: Decimal,
    settle_mode: String,
    status: String,
    voucher_code: Option<String>,
    /// Số đã trả / cấn trừ công nợ phải trả (ghi nợ phải trả, đã ghi sổ).
    paid_amount: Option<Decimal>,
}

const ROW_SQL: &str = "SELECT x.id, x.code, x.expense_date, c.name AS category_name, d.name AS department_name,
        u.full_name AS employee_name, p.name AS partner_name, x.description, x.amount, x.vat_amount, x.total_amount,
        x.settle_mode, x.status, v.code AS voucher_code,
        (SELECT SUM(e.credit - e.open_amount) FROM debt_entries e
          WHERE e.doc_type = 'EXPENSE' AND e.doc_id = x.id AND e.credit > 0) AS paid_amount
   FROM expenses x JOIN expense_categories c ON c.id = x.category_id
   LEFT JOIN departments d ON d.id = x.department_id
   LEFT JOIN users u ON u.id = x.employee_id
   LEFT JOIN partners p ON p.id = x.partner_id
   LEFT JOIN cash_vouchers v ON v.id = x.cash_voucher_id";

fn push_filter(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND x.status = ").push_bind(s.to_string());
    }
    if let Some(s) = non_empty(q.settle_mode.as_deref()) {
        qb.push(" AND x.settle_mode = ").push_bind(s.to_string());
    }
    if let Some(c) = q.category_id {
        // Danh mục đã chọn hoặc danh mục con trực tiếp.
        qb.push(" AND (x.category_id = ").push_bind(c);
        qb.push(" OR c.parent_id = ").push_bind(c).push(")");
    }
    if let Some(d) = q.department_id {
        qb.push(" AND x.department_id = ").push_bind(d);
    }
    if let Some(f) = q.from {
        qb.push(" AND x.expense_date >= ").push_bind(f);
    }
    if let Some(t) = q.to {
        qb.push(" AND x.expense_date <= ").push_bind(t);
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (x.code LIKE ").push_bind(p.clone());
        qb.push(" OR x.description LIKE ").push_bind(p.clone());
        qb.push(" OR x.invoice_no LIKE ").push_bind(p.clone());
        qb.push(" OR p.name LIKE ").push_bind(p).push(")");
    }
    list_filter::push(qb, "expenses", q.conditions.as_deref(), user)
}

#[derive(Serialize)]
struct ListOut {
    #[serde(flatten)]
    page: Page<Row>,
    /// Tổng theo bộ lọc (chưa VAT, VAT, tổng) của phiếu chưa huỷ.
    sum_amount: Decimal,
    sum_vat: Decimal,
    sum_total: Decimal,
}

async fn list_rows(state: &AppState, user: &AuthUser, q: &ListQuery, limit: u32, offset: u64) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new(ROW_SQL);
    push_filter(&mut qb, q, user)?;
    qb.push(list_filter::order_by("expenses", q.sort.as_deref(), user, "x.id", "x.expense_date DESC, x.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<Row>().fetch_all(&state.db).await?)
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<ListOut>> {
    user.require("expense.expense.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT COUNT(*), COALESCE(SUM(IF(x.status <> 'CANCELLED', x.amount, 0)), 0),
                COALESCE(SUM(IF(x.status <> 'CANCELLED', x.vat_amount, 0)), 0),
                COALESCE(SUM(IF(x.status <> 'CANCELLED', x.total_amount, 0)), 0)
           FROM expenses x JOIN expense_categories c ON c.id = x.category_id LEFT JOIN partners p ON p.id = x.partner_id",
    );
    push_filter(&mut qb, &q, &user)?;
    let (total, sum_amount, sum_vat, sum_total): (i64, Decimal, Decimal, Decimal) =
        qb.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, paging.size(), paging.offset()).await?;
    Ok(Json(ListOut { page: Page::new(rows, total, &paging), sum_amount, sum_vat, sum_total }))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "expense.expense").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                date(Some(r.expense_date)),
                text(r.category_name),
                opt(r.department_name),
                opt(r.employee_name),
                opt(r.partner_name),
                text(r.description),
                num(Some(r.amount)),
                num(Some(r.vat_amount)),
                num(Some(r.total_amount)),
                text(if r.settle_mode == "PAY_NOW" { "Chi ngay" } else { "Ghi nợ phải trả" }),
                opt(r.voucher_code),
                num(r.paid_amount),
                names.code("DOC_STATUS", &r.status),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày",
        "Danh mục chi phí",
        "Bộ phận",
        "Nhân viên",
        "Nhà cung cấp",
        "Diễn giải",
        "Chưa VAT",
        "VAT",
        "Tổng tiền",
        "Thanh toán",
        "Phiếu chi",
        "Đã trả công nợ",
        "Trạng thái",
    ];
    list_export::finish("chi-phi-hoat-dong", "Chi phí hoạt động", (q.from, q.to), &columns, &[7, 8, 9, 12], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Detail {
    id: u64,
    code: String,
    expense_date: NaiveDate,
    category_id: u64,
    category_name: String,
    department_id: Option<u64>,
    department_name: Option<String>,
    employee_id: Option<u64>,
    employee_name: Option<String>,
    partner_id: Option<u64>,
    partner_name: Option<String>,
    description: String,
    amount: Decimal,
    vat_amount: Decimal,
    total_amount: Decimal,
    invoice_no: Option<String>,
    invoice_series: Option<String>,
    invoice_date: Option<NaiveDate>,
    settle_mode: String,
    cash_account_id: Option<u64>,
    cash_account_name: Option<String>,
    cash_voucher_id: Option<u64>,
    voucher_code: Option<String>,
    paid_amount: Option<Decimal>,
    status: String,
    posted_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
    /// Bút toán của phiếu (đọc từ sổ; chi ngay thì gồm bút toán của phiếu chi tự lập).
    #[sqlx(skip)]
    journal_codes: Vec<String>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let mut d: Detail = sqlx::query_as(
        "SELECT x.id, x.code, x.expense_date, x.category_id, c.name AS category_name, x.department_id, dp.name AS department_name,
                x.employee_id, u.full_name AS employee_name, x.partner_id, p.name AS partner_name, x.description, x.amount,
                x.vat_amount, x.total_amount, x.invoice_no, x.invoice_series, x.invoice_date, x.settle_mode, x.cash_account_id,
                ca.name AS cash_account_name, x.cash_voucher_id, v.code AS voucher_code,
                (SELECT SUM(e.credit - e.open_amount) FROM debt_entries e
                  WHERE e.doc_type = 'EXPENSE' AND e.doc_id = x.id AND e.credit > 0) AS paid_amount,
                x.status, x.posted_at, x.cancelled_at, x.cancel_reason, cu.full_name AS created_by_name, x.created_at, x.version
           FROM expenses x JOIN expense_categories c ON c.id = x.category_id
           LEFT JOIN departments dp ON dp.id = x.department_id
           LEFT JOIN users u ON u.id = x.employee_id
           LEFT JOIN partners p ON p.id = x.partner_id
           LEFT JOIN cash_accounts ca ON ca.id = x.cash_account_id
           LEFT JOIN cash_vouchers v ON v.id = x.cash_voucher_id
           LEFT JOIN users cu ON cu.id = x.created_by
          WHERE x.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chi phí".into()))?;
    let codes: Vec<(String,)> = sqlx::query_as(
        "SELECT code FROM journal_entries
          WHERE (source_type = 'EXPENSE' AND source_id = ?) OR (source_type = 'CASH_VOUCHER' AND source_id = ?) ORDER BY id",
    )
    .bind(id)
    .bind(d.cash_voucher_id.unwrap_or(0))
    .fetch_all(&state.db)
    .await?;
    d.journal_codes = codes.into_iter().map(|(c,)| c).collect();
    Ok(d)
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("expense.expense.view")?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize, Serialize)]
struct ExpReq {
    expense_date: NaiveDate,
    category_id: u64,
    department_id: Option<u64>,
    employee_id: Option<u64>,
    /// NCC: bắt buộc khi ghi nợ phải trả; chi ngay thì chỉ ghi tên người nhận trên phiếu chi.
    partner_id: Option<u64>,
    description: String,
    amount: Decimal,
    #[serde(default)]
    vat_amount: Decimal,
    invoice_no: Option<String>,
    invoice_series: Option<String>,
    invoice_date: Option<NaiveDate>,
    /// PAY_NOW | PAYABLE
    settle_mode: String,
    /// Quỹ chi khi chi ngay; bỏ trống = quỹ mặc định.
    cash_account_id: Option<u64>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

async fn exists(tx: &mut Tx<'_>, sql: &str, id: u64) -> ApiResult<bool> {
    let (ok,): (bool,) = sqlx::query_as(sql).bind(id).fetch_one(&mut **tx).await?;
    Ok(ok)
}

async fn validate(tx: &mut Tx<'_>, req: &mut ExpReq) -> ApiResult<()> {
    let mut e = BTreeMap::new();
    req.description = req.description.trim().chars().take(512).collect();
    if req.description.is_empty() {
        err(&mut e, "description", "Nhập diễn giải");
    }
    req.amount = round_dong(req.amount);
    req.vat_amount = round_dong(req.vat_amount);
    if req.amount <= Decimal::ZERO {
        err(&mut e, "amount", "Số tiền phải lớn hơn 0");
    }
    if req.vat_amount < Decimal::ZERO {
        err(&mut e, "vat_amount", "Tiền VAT không được âm");
    }
    req.invoice_no = non_empty(req.invoice_no.as_deref()).map(|s| s.chars().take(64).collect());
    req.invoice_series = non_empty(req.invoice_series.as_deref()).map(|s| s.chars().take(32).collect());
    let category: Option<(bool,)> = sqlx::query_as(
        "SELECT is_payroll = 1 FROM expense_categories WHERE id = ? AND is_active = 1 AND deleted_at IS NULL",
    )
    .bind(req.category_id)
    .fetch_optional(&mut **tx)
    .await?;
    match category {
        None => err(&mut e, "category_id", "Chọn danh mục chi phí đang dùng"),
        Some((true,)) if req.employee_id.is_none() => err(&mut e, "employee_id", "Chi phí lương phải chọn nhân viên"),
        _ => {}
    }
    if let Some(d) = req.department_id {
        if !exists(
            tx,
            "SELECT EXISTS(SELECT 1 FROM departments WHERE id = ? AND is_active = 1 AND deleted_at IS NULL)",
            d,
        )
        .await?
        {
            err(&mut e, "department_id", "Không tìm thấy bộ phận đang dùng");
        }
    }
    if let Some(u) = req.employee_id {
        if !exists(tx, "SELECT EXISTS(SELECT 1 FROM users WHERE id = ?)", u).await? {
            err(&mut e, "employee_id", "Không tìm thấy nhân viên");
        }
    }
    match req.settle_mode.as_str() {
        "PAYABLE" => {
            req.cash_account_id = None;
            match req.partner_id {
                None => err(&mut e, "partner_id", "Ghi nợ phải trả: chọn nhà cung cấp"),
                Some(p) => {
                    let sql =
                        "SELECT EXISTS(SELECT 1 FROM partners WHERE id = ? AND status = 'ACTIVE' AND is_supplier = 1)";
                    if !exists(tx, sql, p).await? {
                        err(&mut e, "partner_id", "Không tìm thấy nhà cung cấp đang hoạt động");
                    }
                }
            }
        }
        "PAY_NOW" => {
            if let Some(p) = req.partner_id {
                if !exists(tx, "SELECT EXISTS(SELECT 1 FROM partners WHERE id = ?)", p).await? {
                    err(&mut e, "partner_id", "Không tìm thấy đối tượng");
                }
            }
            if req.cash_account_id.is_none() {
                let row: Option<(u64,)> = sqlx::query_as(
                    "SELECT id FROM cash_accounts WHERE is_active = 1 AND is_default = 1 ORDER BY id LIMIT 1",
                )
                .fetch_optional(&mut **tx)
                .await?;
                req.cash_account_id = row.map(|(a,)| a);
            }
            let ok = match req.cash_account_id {
                Some(a) => {
                    exists(tx, "SELECT EXISTS(SELECT 1 FROM cash_accounts WHERE id = ? AND is_active = 1)", a).await?
                }
                None => false,
            };
            if !ok {
                err(&mut e, "cash_account_id", "Chi ngay: chọn quỹ chi tiền");
            }
        }
        _ => err(&mut e, "settle_mode", "Hình thức phải là chi ngay hoặc ghi nợ phải trả"),
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(())
}

/// Ghi các trường của phiếu nháp.
async fn write(tx: &mut Tx<'_>, id: u64, req: &ExpReq) -> ApiResult<()> {
    sqlx::query(
        "UPDATE expenses SET expense_date = ?, category_id = ?, department_id = ?, employee_id = ?, partner_id = ?, description = ?,
                amount = ?, vat_amount = ?, total_amount = ?, invoice_no = ?, invoice_series = ?, invoice_date = ?, settle_mode = ?,
                cash_account_id = ?
          WHERE id = ?",
    )
    .bind(req.expense_date)
    .bind(req.category_id)
    .bind(req.department_id)
    .bind(req.employee_id)
    .bind(req.partner_id)
    .bind(&req.description)
    .bind(req.amount)
    .bind(req.vat_amount)
    .bind(req.amount + req.vat_amount)
    .bind(&req.invoice_no)
    .bind(&req.invoice_series)
    .bind(req.invoice_date)
    .bind(&req.settle_mode)
    .bind(req.cash_account_id)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<ExpReq>) -> ApiResult<Json<Detail>> {
    user.require("expense.expense.create")?;
    let mut tx = state.db.begin().await?;
    validate(&mut tx, &mut req).await?;
    let code = next_number(&mut tx, "EXPENSE").await?;
    let id = sqlx::query(
        "INSERT INTO expenses (code, expense_date, category_id, description, amount, total_amount, created_by) VALUES (?, ?, ?, ?, 0, 0, ?)",
    )
    .bind(&code)
    .bind(req.expense_date)
    .bind(req.category_id)
    .bind(&req.description)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    write(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "expense", "expense", id, Some(&code), None, Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Phiếu đã khoá để thao tác.
struct Locked {
    code: String,
    expense_date: NaiveDate,
    category_id: u64,
    employee_id: Option<u64>,
    partner_id: Option<u64>,
    description: String,
    total_amount: Decimal,
    settle_mode: String,
    cash_account_id: Option<u64>,
    cash_voucher_id: Option<u64>,
    version: u32,
}

async fn lock(tx: &mut Tx<'_>, id: u64, allowed: &str) -> ApiResult<Locked> {
    type LockRow = (
        String,
        NaiveDate,
        u64,
        Option<u64>,
        Option<u64>,
        String,
        Decimal,
        String,
        Option<u64>,
        Option<u64>,
        String,
        u32,
    );
    let row: Option<LockRow> = sqlx::query_as(
        "SELECT code, expense_date, category_id, employee_id, partner_id, description, total_amount, settle_mode, cash_account_id,
                cash_voucher_id, status, version
           FROM expenses WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let (
        code,
        expense_date,
        category_id,
        employee_id,
        partner_id,
        description,
        total_amount,
        settle_mode,
        cash_account_id,
        cash_voucher_id,
        status,
        version,
    ) = row.ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chi phí".into()))?;
    if status != allowed {
        return Err(AppError::Conflict(format!("Phiếu {code} đang ở trạng thái không cho phép thao tác này")).into());
    }
    Ok(Locked {
        code,
        expense_date,
        category_id,
        employee_id,
        partner_id,
        description,
        total_amount,
        settle_mode,
        cash_account_id,
        cash_voucher_id,
        version,
    })
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<ExpReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.expense.update")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    if require_version(req.version)? != x.version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    validate(&mut tx, &mut req).await?;
    write(&mut tx, id, &req).await?;
    sqlx::query("UPDATE expenses SET version = version + 1 WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "UPDATE", "expense", "expense", id, Some(&x.code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("expense.expense.delete")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    sqlx::query("DELETE FROM expenses WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "expense", "expense", id, Some(&x.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- ghi sổ / huỷ

async fn post_expense(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("expense.expense.post")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    let (period_id, _) = open_period(&mut tx, x.expense_date).await?;
    // Kiểm TK chi phí trước khi lập phiếu chi / công nợ.
    let account = journal::expense_account(&mut tx, x.category_id).await?;
    let voucher = if x.settle_mode == "PAY_NOW" {
        let cash_account_id =
            x.cash_account_id.ok_or_else(|| AppError::field("cash_account_id", "Chi ngay: chọn quỹ chi tiền"))?;
        let (category,): (u64,) = sqlx::query_as(
            "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE t.code = 'CASH_OUT_TYPE' AND v.code = 'EXPENSE'",
        )
        .fetch_one(&mut *tx)
        .await?;
        let receiver: Option<(String,)> = match x.partner_id {
            Some(p) => {
                sqlx::query_as("SELECT name FROM partners WHERE id = ?").bind(p).fetch_optional(&mut *tx).await?
            }
            None => None,
        };
        let (object_type, employee_id) = match (x.employee_id, &receiver) {
            (Some(u), None) => ("EMPLOYEE", Some(u)),
            _ => ("OTHER", None),
        };
        Some(
            create_in_tx(
                &mut tx,
                &user,
                VoucherReq {
                    voucher_type: "PAYMENT".into(),
                    cash_account_id,
                    category_id: Some(category),
                    doc_date: Some(x.expense_date),
                    object_type: Some(object_type.into()),
                    employee_id,
                    payer_receiver_name: receiver.map(|(n,)| n),
                    reason: format!("Chi phí {}: {}", x.code, x.description).chars().take(500).collect(),
                    amount: x.total_amount,
                    counter_account_id: Some(account),
                    post: true,
                    ..Default::default()
                },
            )
            .await?,
        )
    } else {
        let partner =
            x.partner_id.ok_or_else(|| AppError::field("partner_id", "Ghi nợ phải trả: chọn nhà cung cấp"))?;
        let (days,): (i32,) = sqlx::query_as("SELECT supplier_payment_term_days FROM partners WHERE id = ?")
            .bind(partner)
            .fetch_one(&mut *tx)
            .await?;
        add_entry(
            &mut tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "EXPENSE",
                doc_id: id,
                doc_code: &x.code,
                doc_date: x.expense_date,
                due_date: Some(x.expense_date + Duration::days(days.max(0).into())),
                debit: Decimal::ZERO,
                credit: x.total_amount,
                description: format!("Chi phí {}: {}", x.code, x.description),
                period_id: Some(period_id),
            },
        )
        .await?;
        None
    };
    sqlx::query(
        "UPDATE expenses SET status = 'POSTED', period_id = ?, cash_voucher_id = ?, posted_at = NOW(3), posted_by = ?,
                version = version + 1
          WHERE id = ?",
    )
    .bind(period_id)
    .bind(voucher)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::post_expense(&mut tx, id, Some(user.id)).await?;
    log_change(&mut *tx, &user.actor, "POST", "expense", "expense", id, Some(&x.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

#[derive(Deserialize)]
struct CancelReq {
    reason: Option<String>,
}

async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.expense.cancel")?;
    let reason =
        non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?.to_string();
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "POSTED").await?;
    let debts: Vec<(u64, u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, partner_id, credit, open_amount FROM debt_entries
          WHERE side = 'AP' AND doc_type = 'EXPENSE' AND doc_id = ? AND credit > 0 FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    if debts.iter().any(|(_, _, credit, open)| open < credit) {
        return Err(AppError::business("DEBT_SETTLED", "Chi phí đã được trả / cấn trừ công nợ, không huỷ được").into());
    }
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(&mut tx, today).await?;
    for (entry, partner, credit, _) in debts {
        let rev = add_entry(
            &mut tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "EXPENSE",
                doc_id: id,
                doc_code: &x.code,
                doc_date: today,
                due_date: None,
                debit: credit,
                credit: Decimal::ZERO,
                description: format!("Huỷ chi phí {}", x.code),
                period_id: Some(period_id),
            },
        )
        .await?;
        settle(&mut tx, rev, entry, credit, today).await?;
    }
    if let Some(v) = x.cash_voucher_id {
        cancel_in_tx(&mut tx, &user, v, &format!("Huỷ chi phí {}: {reason}", x.code)).await?;
    }
    sqlx::query(
        "UPDATE expenses SET status = 'CANCELLED', cancelled_at = NOW(3), cancel_reason = ?, version = version + 1 WHERE id = ?",
    )
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::cancel_expense(&mut tx, id, today, Some(user.id)).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "expense",
        "expense",
        id,
        Some(&x.code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}
