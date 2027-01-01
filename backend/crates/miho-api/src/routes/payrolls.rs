//! Bảng lương tháng (§5.9): Nháp → Đã ghi sổ → (Đã huỷ); mỗi tháng một bảng lương còn hiệu lực.
//! - Mỗi dòng một nhân viên: lương, phụ cấp, thưởng, khấu trừ nhập tay (không tự tính BHXH / TNCN), thực lĩnh máy tính.
//!   Danh mục chi phí lương của dòng quyết định TK Nợ (LUONG → 6421, LUONG_BH → 6411).
//! - Ghi sổ: Nợ TK chi phí / Có 334 theo thực lĩnh, ngày cuối tháng lương.
//! - Chi lương: một phiếu chi (Nợ 334 / Có quỹ) cho các dòng chọn, chi được nhiều đợt; huỷ đợt chi thì huỷ phiếu chi.
//! - Huỷ (có lý do): chỉ khi chưa chi. Bút toán đảo ghi vào chính tháng lương nếu kỳ còn mở, không thì ghi ngày huỷ.
//! - Nhật ký hoạt động chỉ ghi số người và tổng, không ghi lương từng người (người xem nhật ký có thể không được xem lương).

use std::collections::{BTreeMap, BTreeSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Months, NaiveDate, Utc};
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
use crate::common::{log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::cash_vouchers::{cancel_in_tx, create_in_tx, VoucherReq};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/suggest", get(suggest))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/post", post(post_payroll))
        .route("/{id}/pay", post(pay))
        .route("/{id}/cancel-payment", post(cancel_payment))
        .route("/{id}/cancel", post(cancel))
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

/// "YYYY-MM" → ngày cuối tháng (ngày hạch toán của bảng lương).
fn month_end(month: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d")
        .ok()
        .and_then(|d| d.checked_add_months(Months::new(1)))
        .and_then(|d| d.pred_opt())
        .ok_or_else(|| AppError::field("month", "Tháng lương phải có dạng YYYY-MM"))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    year: Option<i32>,
    status: Option<String>,
    payment_status: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    month: String,
    posting_date: NaiveDate,
    employees: i64,
    total_net: Decimal,
    paid_amount: Decimal,
    status: String,
    payment_status: String,
    note: Option<String>,
}

fn push_filter(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery) {
    qb.push(" WHERE 1 = 1");
    if let Some(y) = q.year {
        qb.push(" AND YEAR(x.posting_date) = ").push_bind(y);
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND x.status = ").push_bind(s.to_string());
    }
    if let Some(s) = non_empty(q.payment_status.as_deref()) {
        qb.push(" AND x.payment_status = ").push_bind(s.to_string());
    }
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<Row>>> {
    user.require("expense.payroll.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM payrolls x");
    push_filter(&mut c, &q);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT x.id, x.code, DATE_FORMAT(x.posting_date, '%Y-%m') AS month, x.posting_date,
                (SELECT COUNT(*) FROM payroll_lines l WHERE l.payroll_id = x.id) AS employees, x.total_net,
                (SELECT COALESCE(SUM(l.net_amount), 0) FROM payroll_lines l
                  WHERE l.payroll_id = x.id AND l.cash_voucher_id IS NOT NULL) AS paid_amount,
                x.status, x.payment_status, x.note
           FROM payrolls x",
    );
    push_filter(&mut qb, &q);
    qb.push(" ORDER BY x.posting_date DESC, x.id DESC LIMIT ")
        .push_bind(paging.size())
        .push(" OFFSET ")
        .push_bind(paging.offset());
    let rows: Vec<Row> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &paging)))
}

#[derive(sqlx::FromRow)]
struct ExportRow {
    code: String,
    month: String,
    posting_date: NaiveDate,
    status: String,
    employee_name: String,
    department_name: Option<String>,
    category_name: String,
    base_salary: Decimal,
    allowance: Decimal,
    bonus: Decimal,
    deduction: Decimal,
    net_amount: Decimal,
    voucher_code: Option<String>,
    note: Option<String>,
}

/// Mỗi nhân viên trên các bảng lương khớp bộ lọc là một dòng.
async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "expense.payroll").await?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT x.code, DATE_FORMAT(x.posting_date, '%m/%Y') AS month, x.posting_date, x.status, u.full_name AS employee_name,
                d.name AS department_name, c.name AS category_name, l.base_salary, l.allowance, l.bonus, l.deduction,
                l.net_amount, v.code AS voucher_code, l.note
           FROM payrolls x JOIN payroll_lines l ON l.payroll_id = x.id JOIN users u ON u.id = l.employee_id
           JOIN expense_categories c ON c.id = l.category_id LEFT JOIN departments d ON d.id = l.department_id
           LEFT JOIN cash_vouchers v ON v.id = l.cash_voucher_id",
    );
    push_filter(&mut qb, &q);
    qb.push(" ORDER BY x.posting_date DESC, x.id DESC, l.id LIMIT ").push_bind(EXPORT_MAX + 1);
    let rows = qb.build_query_as::<ExportRow>().fetch_all(&state.db).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                text(r.month),
                date(Some(r.posting_date)),
                text(r.employee_name),
                opt(r.department_name),
                text(r.category_name),
                num(Some(r.base_salary)),
                num(Some(r.allowance)),
                num(Some(r.bonus)),
                num(Some(r.deduction)),
                num(Some(r.net_amount)),
                opt(r.voucher_code),
                names.code("DOC_STATUS", &r.status),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số bảng lương",
        "Tháng",
        "Ngày hạch toán",
        "Nhân viên",
        "Bộ phận",
        "Danh mục lương",
        "Lương cơ bản",
        "Phụ cấp",
        "Thưởng",
        "Khấu trừ",
        "Thực lĩnh",
        "Phiếu chi",
        "Trạng thái",
        "Ghi chú",
    ];
    list_export::finish("bang-luong", "Bảng lương", (None, None), &columns, &[6, 7, 8, 9, 10], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    month: String,
    posting_date: NaiveDate,
    total_net: Decimal,
    status: String,
    payment_status: String,
    note: Option<String>,
    posted_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineRow {
    id: u64,
    employee_id: u64,
    employee_name: String,
    department_id: Option<u64>,
    department_name: Option<String>,
    category_id: u64,
    category_name: String,
    base_salary: Decimal,
    allowance: Decimal,
    bonus: Decimal,
    deduction: Decimal,
    net_amount: Decimal,
    note: Option<String>,
    cash_voucher_id: Option<u64>,
    voucher_code: Option<String>,
    paid_date: Option<NaiveDate>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineRow>,
    paid_amount: Decimal,
    journal_codes: Vec<String>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let header: Header = sqlx::query_as(
        "SELECT x.id, x.code, DATE_FORMAT(x.posting_date, '%Y-%m') AS month, x.posting_date, x.total_net, x.status,
                x.payment_status, x.note, x.posted_at, x.cancelled_at, x.cancel_reason, u.full_name AS created_by_name,
                x.created_at, x.version
           FROM payrolls x LEFT JOIN users u ON u.id = x.created_by WHERE x.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy bảng lương".into()))?;
    let lines: Vec<LineRow> = sqlx::query_as(
        "SELECT l.id, l.employee_id, u.full_name AS employee_name, l.department_id, d.name AS department_name, l.category_id,
                c.name AS category_name, l.base_salary, l.allowance, l.bonus, l.deduction, l.net_amount, l.note,
                l.cash_voucher_id, v.code AS voucher_code, v.posting_date AS paid_date
           FROM payroll_lines l JOIN users u ON u.id = l.employee_id JOIN expense_categories c ON c.id = l.category_id
           LEFT JOIN departments d ON d.id = l.department_id LEFT JOIN cash_vouchers v ON v.id = l.cash_voucher_id
          WHERE l.payroll_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let codes: Vec<(String,)> =
        sqlx::query_as("SELECT code FROM journal_entries WHERE source_type = 'PAYROLL' AND source_id = ? ORDER BY id")
            .bind(id)
            .fetch_all(&state.db)
            .await?;
    let paid_amount = lines.iter().filter(|l| l.cash_voucher_id.is_some()).map(|l| l.net_amount).sum();
    Ok(Detail { header, lines, paid_amount, journal_codes: codes.into_iter().map(|c| c.0).collect() })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.view")?;
    Ok(Json(load_detail(&state, id).await?))
}

// ---------------------------------------------------------------- gợi ý dòng

#[derive(Deserialize)]
struct SuggestQuery {
    month: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct SuggestRow {
    employee_id: u64,
    employee_name: String,
    department_id: Option<u64>,
    department_name: Option<String>,
    category_id: Option<u64>,
    base_salary: Decimal,
    allowance: Decimal,
}

/// Dòng gợi ý để nhập nhanh: mọi người dùng đang hoạt động; lương, phụ cấp, danh mục lấy theo bảng lương đã ghi sổ gần
/// nhất trước tháng này (chưa có thì 0 và danh mục LUONG). Thưởng, khấu trừ phát sinh từng tháng nên không gợi ý.
async fn suggest(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SuggestQuery>,
) -> ApiResult<Json<Value>> {
    user.require("expense.payroll.create")?;
    let date = month_end(&q.month)?;
    let rows: Vec<SuggestRow> = sqlx::query_as(
        "SELECT u.id AS employee_id, u.full_name AS employee_name, u.department_id, d.name AS department_name,
                COALESCE(l.category_id, (SELECT c.id FROM expense_categories c
                                          WHERE c.code = 'LUONG' AND c.is_active = 1 AND c.deleted_at IS NULL)) AS category_id,
                COALESCE(l.base_salary, 0) AS base_salary, COALESCE(l.allowance, 0) AS allowance
           FROM users u LEFT JOIN departments d ON d.id = u.department_id
           LEFT JOIN payroll_lines l ON l.employee_id = u.id AND l.payroll_id =
                (SELECT x.id FROM payrolls x WHERE x.status = 'POSTED' AND x.posting_date < ?
                  ORDER BY x.posting_date DESC LIMIT 1)
          WHERE u.status = 'ACTIVE' ORDER BY d.name IS NULL, d.name, u.full_name, u.id",
    )
    .bind(date)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "items": rows })))
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize)]
struct LineReq {
    employee_id: u64,
    category_id: u64,
    #[serde(default)]
    base_salary: Decimal,
    #[serde(default)]
    allowance: Decimal,
    #[serde(default)]
    bonus: Decimal,
    #[serde(default)]
    deduction: Decimal,
    note: Option<String>,
}

impl LineReq {
    fn net(&self) -> Decimal {
        self.base_salary + self.allowance + self.bonus - self.deduction
    }
}

#[derive(Deserialize)]
struct PayrollReq {
    /// YYYY-MM; chỉ dùng khi thêm (đổi tháng thì xoá nháp lập lại).
    month: Option<String>,
    note: Option<String>,
    lines: Vec<LineReq>,
    version: Option<u32>,
}

/// Làm tròn đồng và kiểm phần không cần CSDL. Trả về tổng thực lĩnh.
fn check_lines(lines: &mut [LineReq]) -> Result<Decimal, AppError> {
    let mut e = BTreeMap::new();
    if lines.is_empty() {
        err(&mut e, "lines", "Bảng lương cần ít nhất một nhân viên");
    }
    let mut seen = BTreeSet::new();
    let mut total = Decimal::ZERO;
    for (i, l) in lines.iter_mut().enumerate() {
        if !seen.insert(l.employee_id) {
            err(&mut e, &format!("lines[{i}].employee_id"), "Nhân viên bị lặp");
        }
        for (field, v) in [
            ("base_salary", &mut l.base_salary),
            ("allowance", &mut l.allowance),
            ("bonus", &mut l.bonus),
            ("deduction", &mut l.deduction),
        ] {
            *v = round_dong(*v);
            if v.is_sign_negative() && !v.is_zero() {
                err(&mut e, &format!("lines[{i}].{field}"), "Số tiền không được âm");
            }
        }
        if l.net() <= Decimal::ZERO {
            err(&mut e, &format!("lines[{i}].deduction"), "Thực lĩnh phải lớn hơn 0; bỏ dòng nếu không trả lương");
        }
        total += l.net();
    }
    if e.is_empty() {
        Ok(total)
    } else {
        Err(AppError::Validation(e))
    }
}

/// Thay toàn bộ dòng của bảng lương nháp; bộ phận lấy theo hồ sơ nhân viên lúc lưu.
async fn write_lines(tx: &mut Tx<'_>, id: u64, lines: &[LineReq]) -> ApiResult<()> {
    sqlx::query("DELETE FROM payroll_lines WHERE payroll_id = ?").bind(id).execute(&mut **tx).await?;
    let mut e = BTreeMap::new();
    for (i, l) in lines.iter().enumerate() {
        let employee: Option<(Option<u64>,)> = sqlx::query_as("SELECT department_id FROM users WHERE id = ?")
            .bind(l.employee_id)
            .fetch_optional(&mut **tx)
            .await?;
        let (category_ok,): (bool,) = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM expense_categories
                            WHERE id = ? AND is_payroll = 1 AND is_active = 1 AND deleted_at IS NULL)",
        )
        .bind(l.category_id)
        .fetch_one(&mut **tx)
        .await?;
        if !category_ok {
            err(&mut e, &format!("lines[{i}].category_id"), "Chọn danh mục chi phí lương đang dùng");
        }
        let Some((department,)) = employee else {
            err(&mut e, &format!("lines[{i}].employee_id"), "Không tìm thấy nhân viên");
            continue;
        };
        if !e.is_empty() {
            continue;
        }
        sqlx::query(
            "INSERT INTO payroll_lines (payroll_id, employee_id, department_id, category_id, base_salary, allowance, bonus,
                                        deduction, net_amount, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(l.employee_id)
        .bind(department)
        .bind(l.category_id)
        .bind(l.base_salary)
        .bind(l.allowance)
        .bind(l.bonus)
        .bind(l.deduction)
        .bind(l.net())
        .bind(non_empty(l.note.as_deref()).map(|s| s.chars().take(512).collect::<String>()))
        .execute(&mut **tx)
        .await?;
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e).into())
    }
}

fn note_of(req: &PayrollReq) -> Option<String> {
    non_empty(req.note.as_deref()).map(|s| s.chars().take(512).collect())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<PayrollReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.create")?;
    let date = month_end(req.month.as_deref().unwrap_or_default())?;
    let total = check_lines(&mut req.lines)?;
    let mut tx = state.db.begin().await?;
    // Cấp số trước: khoá dòng đánh số nên hai người cùng lập thì người sau thấy bảng lương của người trước.
    let code = next_number(&mut tx, "PAYROLL").await?;
    let existing: Option<(String,)> =
        sqlx::query_as("SELECT code FROM payrolls WHERE posting_date = ? AND status <> 'CANCELLED' LIMIT 1 FOR UPDATE")
            .bind(date)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some((c,)) = existing {
        return Err(AppError::business(
            "PAYROLL_EXISTS",
            format!("Tháng {} đã có bảng lương {c}; sửa bảng đó hoặc huỷ trước khi lập lại", date.format("%m/%Y")),
        )
        .into());
    }
    let (period_id, _) = open_period(&mut tx, date).await?;
    let id = sqlx::query(
        "INSERT INTO payrolls (code, period_id, posting_date, total_net, note, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(period_id)
    .bind(date)
    .bind(total)
    .bind(note_of(&req))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    write_lines(&mut tx, id, &req.lines).await?;
    let after = json!({ "month": req.month, "employees": req.lines.len(), "total_net": total });
    log_change(&mut *tx, &user.actor, "CREATE", "expense", "payroll", id, Some(&code), None, Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

struct Locked {
    code: String,
    posting_date: NaiveDate,
    total_net: Decimal,
    version: u32,
}

async fn lock(tx: &mut Tx<'_>, id: u64, allowed: &str) -> ApiResult<Locked> {
    let row: Option<(String, NaiveDate, Decimal, String, u32)> =
        sqlx::query_as("SELECT code, posting_date, total_net, status, version FROM payrolls WHERE id = ? FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?;
    let (code, posting_date, total_net, status, version) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy bảng lương".into()))?;
    if status != allowed {
        return Err(
            AppError::Conflict(format!("Bảng lương {code} đang ở trạng thái không cho phép thao tác này")).into()
        );
    }
    Ok(Locked { code, posting_date, total_net, version })
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<PayrollReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.update")?;
    let total = check_lines(&mut req.lines)?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    if require_version(req.version)? != x.version {
        return Err(AppError::Conflict("Bảng lương đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    write_lines(&mut tx, id, &req.lines).await?;
    sqlx::query("UPDATE payrolls SET total_net = ?, note = ?, version = version + 1 WHERE id = ?")
        .bind(total)
        .bind(note_of(&req))
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let before = json!({ "total_net": x.total_net });
    let after = json!({ "employees": req.lines.len(), "total_net": total });
    log_change(&mut *tx, &user.actor, "UPDATE", "expense", "payroll", id, Some(&x.code), Some(before), Some(after))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("expense.payroll.delete")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    sqlx::query("DELETE FROM payrolls WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "expense", "payroll", id, Some(&x.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- ghi sổ / chi lương / huỷ

async fn post_payroll(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.post")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "DRAFT").await?;
    let (period_id, _) = open_period(&mut tx, x.posting_date).await?;
    sqlx::query(
        "UPDATE payrolls SET status = 'POSTED', period_id = ?, posted_at = NOW(3), posted_by = ?, version = version + 1
          WHERE id = ?",
    )
    .bind(period_id)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::post_payroll(&mut tx, id, Some(user.id)).await?;
    log_change(&mut *tx, &user.actor, "POST", "expense", "payroll", id, Some(&x.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Tính lại trạng thái chi lương theo các dòng đã có phiếu chi.
async fn refresh_payment(tx: &mut Tx<'_>, id: u64) -> ApiResult<()> {
    let (lines, paid): (i64, i64) =
        sqlx::query_as("SELECT COUNT(*), COUNT(cash_voucher_id) FROM payroll_lines WHERE payroll_id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    sqlx::query("UPDATE payrolls SET payment_status = ?, version = version + 1 WHERE id = ?")
        .bind(payment_status(lines, paid))
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

fn payment_status(lines: i64, paid: i64) -> &'static str {
    match paid {
        0 => "UNPAID",
        p if p < lines => "PARTIAL",
        _ => "PAID",
    }
}

#[derive(Deserialize)]
struct PayReq {
    cash_account_id: u64,
    /// Ngày chi; bỏ trống = hôm nay.
    doc_date: Option<NaiveDate>,
    /// Dòng cần chi; bỏ trống = mọi dòng chưa chi.
    line_ids: Option<Vec<u64>>,
    payment_method: Option<String>,
    bank_reference: Option<String>,
}

async fn pay(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<PayReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.post")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "POSTED").await?;
    let unpaid: Vec<(u64, u64, Decimal)> = sqlx::query_as(
        "SELECT id, employee_id, net_amount FROM payroll_lines
          WHERE payroll_id = ? AND cash_voucher_id IS NULL ORDER BY id FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let chosen: Vec<(u64, u64, Decimal)> = match &req.line_ids {
        None => unpaid,
        Some(ids) => {
            let ids: BTreeSet<u64> = ids.iter().copied().collect();
            let chosen: Vec<_> = unpaid.into_iter().filter(|l| ids.contains(&l.0)).collect();
            if chosen.len() != ids.len() {
                return Err(AppError::field("line_ids", "Có dòng đã chi hoặc không thuộc bảng lương này").into());
            }
            chosen
        }
    };
    if chosen.is_empty() {
        return Err(AppError::business("PAYROLL_PAID", "Không còn dòng lương nào để chi").into());
    }
    let (category,): (u64,) = sqlx::query_as(
        "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE t.code = 'CASH_OUT_TYPE' AND v.code = 'PAYROLL'",
    )
    .fetch_one(&mut *tx)
    .await?;
    // Luôn ghi vào đúng TK Có của bút toán lương, kể cả khi TK mặc định của loại chi "Chi lương" đã bị đổi.
    let payable = journal::payroll_payable_account(&mut tx, id).await?;
    let month = x.posting_date.format("%m/%Y");
    let single = (chosen.len() == 1).then(|| chosen[0].1);
    let voucher = create_in_tx(
        &mut tx,
        &user,
        VoucherReq {
            voucher_type: "PAYMENT".into(),
            cash_account_id: req.cash_account_id,
            category_id: Some(category),
            doc_date: req.doc_date,
            object_type: Some(if single.is_some() { "EMPLOYEE" } else { "OTHER" }.into()),
            employee_id: single,
            payer_receiver_name: single.is_none().then(|| format!("{} nhân viên", chosen.len())),
            reason: format!("Chi lương tháng {month} ({}, {} người)", x.code, chosen.len()),
            amount: chosen.iter().map(|l| l.2).sum(),
            payment_method: req.payment_method,
            bank_reference: req.bank_reference,
            counter_account_id: Some(payable),
            post: true,
            ..Default::default()
        },
    )
    .await?;
    for (line, _, _) in &chosen {
        sqlx::query("UPDATE payroll_lines SET cash_voucher_id = ? WHERE id = ?")
            .bind(voucher)
            .bind(line)
            .execute(&mut *tx)
            .await?;
    }
    refresh_payment(&mut tx, id).await?;
    let after = json!({ "cash_voucher_id": voucher, "employees": chosen.len() });
    log_change(&mut *tx, &user.actor, "PAY", "expense", "payroll", id, Some(&x.code), None, Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

fn require_reason(reason: Option<&str>) -> Result<String, AppError> {
    non_empty(reason).map(|r| r.chars().take(400).collect()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))
}

#[derive(Deserialize)]
struct CancelPaymentReq {
    cash_voucher_id: u64,
    reason: Option<String>,
}

/// Huỷ một đợt chi lương: huỷ phiếu chi, các dòng của đợt trở lại chưa chi.
async fn cancel_payment(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelPaymentReq>,
) -> ApiResult<Json<Detail>> {
    user.require("expense.payroll.cancel")?;
    user.require("cash.voucher.cancel")?;
    let reason = require_reason(req.reason.as_deref())?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "POSTED").await?;
    let cleared =
        sqlx::query("UPDATE payroll_lines SET cash_voucher_id = NULL WHERE payroll_id = ? AND cash_voucher_id = ?")
            .bind(id)
            .bind(req.cash_voucher_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if cleared == 0 {
        return Err(AppError::field("cash_voucher_id", "Phiếu chi không thuộc bảng lương này").into());
    }
    cancel_in_tx(&mut tx, &user, req.cash_voucher_id, &format!("Huỷ chi lương {}: {reason}", x.code)).await?;
    refresh_payment(&mut tx, id).await?;
    let after = json!({ "cash_voucher_id": req.cash_voucher_id, "reason": reason });
    log_change(&mut *tx, &user.actor, "CANCEL_PAYMENT", "expense", "payroll", id, Some(&x.code), None, Some(after))
        .await?;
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
    user.require("expense.payroll.cancel")?;
    let reason = require_reason(req.reason.as_deref())?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, "POSTED").await?;
    let (paid,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM payroll_lines WHERE payroll_id = ? AND cash_voucher_id IS NOT NULL)",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if paid {
        return Err(AppError::business("PAYROLL_PAID", "Bảng lương đã chi; huỷ các đợt chi lương trước").into());
    }
    // Kỳ còn mở thì đảo ngay trong tháng lương, để lập lại bảng lương không làm chi phí hai tháng cùng lệch.
    let (open,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM fiscal_periods WHERE ? BETWEEN start_date AND end_date AND status = 'OPEN')",
    )
    .bind(x.posting_date)
    .fetch_one(&mut *tx)
    .await?;
    let date = if open { x.posting_date } else { vn_date(Utc::now()) };
    sqlx::query(
        "UPDATE payrolls SET status = 'CANCELLED', cancelled_at = NOW(3), cancel_date = ?, cancel_reason = ?,
                version = version + 1 WHERE id = ?",
    )
    .bind(date)
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::cancel_payroll(&mut tx, id, date, Some(user.id)).await?;
    let after = json!({ "reason": reason });
    log_change(&mut *tx, &user.actor, "CANCEL", "expense", "payroll", id, Some(&x.code), None, Some(after)).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(employee_id: u64, base: &str, deduction: &str) -> LineReq {
        LineReq {
            employee_id,
            category_id: 1,
            base_salary: base.parse().unwrap(),
            allowance: Decimal::from(500),
            bonus: Decimal::from(100),
            deduction: deduction.parse().unwrap(),
            note: None,
        }
    }

    #[test]
    fn month_end_dates() {
        assert_eq!(month_end("2026-12").unwrap().to_string(), "2026-12-31");
        assert_eq!(month_end("2028-02").unwrap().to_string(), "2028-02-29");
        assert!(month_end("2026-13").is_err() && month_end("").is_err());
    }

    #[test]
    fn lines_rounded_and_summed() {
        let mut lines = vec![line(1, "1000.4", "0"), line(2, "2000", "600")];
        assert_eq!(check_lines(&mut lines).unwrap(), Decimal::from(1600 + 2000));
        assert_eq!(lines[0].base_salary, Decimal::from(1000));
    }

    #[test]
    fn invalid_lines_rejected() {
        assert!(check_lines(&mut []).is_err());
        let fields = |mut lines: Vec<LineReq>| match check_lines(&mut lines) {
            Err(AppError::Validation(e)) => e.into_keys().collect::<Vec<_>>(),
            _ => vec![],
        };
        assert_eq!(fields(vec![line(1, "1000", "0"), line(1, "1000", "0")]), ["lines[1].employee_id"]);
        assert_eq!(fields(vec![line(1, "1000", "1600")]), ["lines[0].deduction"]);
        assert_eq!(fields(vec![line(1, "1000", "-5")]), ["lines[0].deduction"]);
    }

    #[test]
    fn payment_status_by_lines() {
        assert_eq!(payment_status(3, 0), "UNPAID");
        assert_eq!(payment_status(3, 2), "PARTIAL");
        assert_eq!(payment_status(3, 3), "PAID");
    }
}
