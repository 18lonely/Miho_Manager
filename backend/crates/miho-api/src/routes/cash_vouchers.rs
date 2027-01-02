//! Phiếu thu / phiếu chi / chuyển quỹ nội bộ (§5.8.2): Nháp → Đã ghi sổ (không duyệt) → Huỷ (bắt buộc lý do).
//! TK Nợ / Có tự điền từ TK của quỹ và TK đối ứng mặc định của loại thu / chi (`lookup_values.meta.gl_account`).
//! TK đối ứng 131 / 331 thì phiếu ghi một dòng công nợ (open item) cho đối tác và cấn trừ vào các chứng từ được chọn
//! (`cash_voucher_allocations`); phần chưa cấn trừ là tiền trả trước / trả thừa. Thu tiền cho đơn bán chưa giao là
//! tiền đặt cọc của đơn, tự cấn trừ khi đơn được giao. Huỷ phiếu: bỏ cấn trừ, ghi dòng công nợ đảo.

use std::collections::{BTreeMap, BTreeSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::debt::{add_entry, allocate_oldest_first, settle, unsettle_all, NewEntry};
use miho_core::journal;
use miho_core::sequence::next_number;
use miho_core::stock::{open_period, vn_date};
use miho_core::text::amount_in_words;
use miho_core::{totals, AppError};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, prefix_pattern, require_version, Page, PageQuery, COUNT_CAP};
use crate::error::ApiResult;
use crate::routes::cod_settlements::refresh_received;
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::sales_orders::{exchange_credit, refresh_payment};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/post", post(post_one))
        .route("/{id}/cancel", post(cancel))
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

fn sequence_of(voucher_type: &str) -> &'static str {
    match voucher_type {
        "RECEIPT" => "CASH_RECEIPT",
        "PAYMENT" => "CASH_PAYMENT",
        _ => "CASH_TRANSFER",
    }
}

/// Phía công nợ theo TK đối ứng: 131 → phải thu, 331 → phải trả, khác → không ghi công nợ.
fn side_of(counter_code: &str) -> Option<&'static str> {
    if counter_code.starts_with("131") {
        Some("AR")
    } else if counter_code.starts_with("331") {
        Some("AP")
    } else {
        None
    }
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    voucher_type: Option<String>,
    cash_account_id: Option<u64>,
    partner_id: Option<u64>,
    category_id: Option<u64>,
    status: Option<String>,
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
struct ListRow {
    id: u64,
    code: String,
    voucher_type: String,
    posting_date: NaiveDate,
    cash_account_name: String,
    to_cash_account_name: Option<String>,
    category_id: Option<u64>,
    partner_name: Option<String>,
    payer_receiver_name: Option<String>,
    reason: String,
    amount: Decimal,
    payment_method: String,
    status: String,
    created_by_name: Option<String>,
}

/// Phạm vi dữ liệu: Sales (OWN) chỉ thấy phiếu của đối tác mình phụ trách hoặc do mình lập. Phiếu không gắn kho nên
/// phạm vi WAREHOUSE không lọc. Câu truy vấn chỉ cần có `v` (phiếu).
pub fn push_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND (v.partner_id IN (SELECT id FROM partners WHERE owner_user_id = ")
            .push_bind(user.id)
            .push(") OR v.created_by = ")
            .push_bind(user.id)
            .push(")");
    }
}

/// Chặn xem / thao tác phiếu ngoài phạm vi dữ liệu.
async fn ensure_scope(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    if user.authz.data_scope != DataScope::Own {
        return Ok(());
    }
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT COUNT(*) FROM cash_vouchers v LEFT JOIN partners p ON p.id = v.partner_id WHERE v.id = ",
    );
    qb.push_bind(id);
    push_scope(&mut qb, user);
    let (n,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
    if n == 0 {
        return Err(AppError::Forbidden.into());
    }
    Ok(())
}

/// Phạm vi OWN chỉ lập / sửa phiếu cho đối tác mình phụ trách (phiếu lập từ đơn bán, chi phí… không qua đây).
async fn check_partner_scope(state: &AppState, user: &AuthUser, partner_id: Option<u64>) -> ApiResult<()> {
    let (Some(p), DataScope::Own) = (partner_id, user.authz.data_scope) else { return Ok(()) };
    let owner: Option<(Option<u64>,)> =
        sqlx::query_as("SELECT owner_user_id FROM partners WHERE id = ?").bind(p).fetch_optional(&state.db).await?;
    if owner.is_some_and(|(o,)| o != Some(user.id)) {
        return Err(AppError::field("partner_id", "Đối tượng không thuộc khách hàng bạn phụ trách").into());
    }
    Ok(())
}

/// `partners`: id đối tác có tên khớp ô tìm (tra trước trên bảng đối tác, câu lọc phiếu không phải join).
fn push_filters(
    qb: &mut QueryBuilder<'_, MySql>,
    q: &ListQuery,
    user: &AuthUser,
    partners: &[u64],
) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_scope(qb, user);
    if let Some(s) = non_empty(q.q.as_deref()) {
        // Số phiếu tìm theo tiền tố; lý do (vd mã đơn bán) và người nộp / nhận vẫn tìm một phần, gói trong khoảng ngày.
        let p = like_pattern(s);
        qb.push(" AND (v.code LIKE ")
            .push_bind(prefix_pattern(s))
            .push(" OR v.reason LIKE ")
            .push_bind(p.clone())
            .push(" OR v.payer_receiver_name LIKE ")
            .push_bind(p);
        if !partners.is_empty() {
            qb.push(" OR v.partner_id IN (");
            let mut sep = qb.separated(", ");
            for id in partners {
                sep.push_bind(*id);
            }
            qb.push(")");
        }
        qb.push(")");
    }
    if let Some(t) = non_empty(q.voucher_type.as_deref()) {
        qb.push(" AND v.voucher_type = ").push_bind(t.to_string());
    }
    if let Some(a) = q.cash_account_id {
        qb.push(" AND (v.cash_account_id = ").push_bind(a).push(" OR v.to_cash_account_id = ").push_bind(a).push(")");
    }
    if let Some(p) = q.partner_id {
        qb.push(" AND v.partner_id = ").push_bind(p);
    }
    if let Some(c) = q.category_id {
        qb.push(" AND v.category_id = ").push_bind(c);
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND v.status = ").push_bind(s.to_string());
    }
    if let Some(d) = q.from {
        qb.push(" AND v.posting_date >= ").push_bind(d);
    }
    if let Some(d) = q.to {
        qb.push(" AND v.posting_date <= ").push_bind(d);
    }
    list_filter::push(qb, "cash-vouchers", q.conditions.as_deref(), user)
}

/// Id đối tác có tên khớp ô tìm.
async fn partner_ids(state: &AppState, q: &ListQuery) -> ApiResult<Vec<u64>> {
    // Tên đối tác tìm một phần trên bảng đối tác (nhỏ) rồi lọc `partner_id IN (…)`.
    Ok(match non_empty(q.q.as_deref()) {
        Some(s) => {
            sqlx::query_scalar("SELECT id FROM partners WHERE name LIKE ?")
                .bind(like_pattern(s))
                .fetch_all(&state.db)
                .await?
        }
        None => Vec::new(),
    })
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let partners = partner_ids(state, q).await?;
    // Deferred join: lấy id của trang theo index trước, rồi mới join tên cho đúng các dòng đó.
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT v.id, v.code, v.voucher_type, v.posting_date, a.name AS cash_account_name, ta.name AS to_cash_account_name,
                v.category_id, p.name AS partner_name, v.payer_receiver_name, v.reason, v.amount, v.payment_method, v.status,
                u.full_name AS created_by_name
           FROM (SELECT v.id FROM cash_vouchers v",
    );
    push_filters(&mut qb, q, user, &partners)?;
    let order =
        list_filter::order_by("cash-vouchers", q.sort.as_deref(), user, "v.id", "v.posting_date DESC, v.id DESC")?;
    qb.push(&order).push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    qb.push(
        ") pg JOIN cash_vouchers v ON v.id = pg.id JOIN cash_accounts a ON a.id = v.cash_account_id
           LEFT JOIN cash_accounts ta ON ta.id = v.to_cash_account_id LEFT JOIN partners p ON p.id = v.partner_id
           LEFT JOIN users u ON u.id = v.created_by",
    );
    qb.push(&order);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    user.require("cash.voucher.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let partners = partner_ids(&state, &q).await?;
    // Đếm có trần (§3.5 đặc tả); bộ lọc chỉ đụng cột của `cash_vouchers` nên không join bảng tên.
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM (SELECT 1 FROM cash_vouchers v");
    push_filters(&mut c, &q, &user, &partners)?;
    c.push(" LIMIT ").push_bind(COUNT_CAP + 1).push(") t");
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "cash.voucher").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                date(Some(r.posting_date)),
                text(match r.voucher_type.as_str() {
                    "RECEIPT" => "Phiếu thu",
                    "PAYMENT" => "Phiếu chi",
                    _ => "Chuyển quỹ",
                }),
                names.id(r.category_id),
                text(r.cash_account_name),
                opt(r.to_cash_account_name),
                opt(r.partner_name),
                opt(r.payer_receiver_name),
                text(r.reason),
                num((r.voucher_type == "RECEIPT").then_some(r.amount)),
                num((r.voucher_type == "PAYMENT").then_some(r.amount)),
                num((r.voucher_type == "TRANSFER").then_some(r.amount)),
                text(if r.payment_method == "CASH" { "Tiền mặt" } else { "Chuyển khoản" }),
                names.code("DOC_STATUS", &r.status),
                opt(r.created_by_name),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày hạch toán",
        "Loại phiếu",
        "Loại thu / chi",
        "Quỹ",
        "Quỹ nhận",
        "Đối tác",
        "Người nộp / nhận",
        "Lý do",
        "Số tiền thu",
        "Số tiền chi",
        "Số tiền chuyển quỹ",
        "Hình thức",
        "Trạng thái",
        "Người lập",
    ];
    list_export::finish("phieu-thu-chi", "Phiếu thu / chi", (q.from, q.to), &columns, &[9, 10, 11], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct HeaderRow {
    id: u64,
    code: String,
    voucher_type: String,
    category_id: Option<u64>,
    cash_account_id: u64,
    cash_account_name: String,
    to_cash_account_id: Option<u64>,
    to_cash_account_name: Option<String>,
    doc_date: NaiveDate,
    posting_date: NaiveDate,
    object_type: Option<String>,
    partner_id: Option<u64>,
    partner_code: Option<String>,
    partner_name: Option<String>,
    employee_id: Option<u64>,
    employee_name: Option<String>,
    payer_receiver_name: Option<String>,
    payer_receiver_address: Option<String>,
    reason: String,
    amount: Decimal,
    amount_in_words: Option<String>,
    payment_method: String,
    bank_reference: Option<String>,
    attached_doc_count: i32,
    debit_account_id: Option<u64>,
    debit_account_code: Option<String>,
    credit_account_id: Option<u64>,
    credit_account_code: Option<String>,
    status: String,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    posted_at: Option<DateTime<Utc>>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct AllocOut {
    doc_type: String,
    doc_id: u64,
    doc_code: Option<String>,
    amount: Decimal,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: HeaderRow,
    allocations: Vec<AllocOut>,
    /// Phần chưa cấn trừ của phiếu (tiền trả trước / trả thừa còn lại).
    unallocated: Option<Decimal>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let header: HeaderRow = sqlx::query_as(
        "SELECT v.id, v.code, v.voucher_type, v.category_id, v.cash_account_id, a.name AS cash_account_name, v.to_cash_account_id,
                ta.name AS to_cash_account_name, v.doc_date, v.posting_date, v.object_type, v.partner_id, p.code AS partner_code,
                p.name AS partner_name, v.employee_id, e.full_name AS employee_name, v.payer_receiver_name,
                v.payer_receiver_address, v.reason, v.amount, v.amount_in_words, v.payment_method, v.bank_reference,
                v.attached_doc_count, v.debit_account_id, dg.code AS debit_account_code, v.credit_account_id,
                cg.code AS credit_account_code, v.status, v.cancel_reason, cu.full_name AS created_by_name, v.created_at,
                v.posted_at, v.version
           FROM cash_vouchers v
           JOIN cash_accounts a ON a.id = v.cash_account_id
           LEFT JOIN cash_accounts ta ON ta.id = v.to_cash_account_id
           LEFT JOIN partners p ON p.id = v.partner_id
           LEFT JOIN users e ON e.id = v.employee_id
           LEFT JOIN gl_accounts dg ON dg.id = v.debit_account_id
           LEFT JOIN gl_accounts cg ON cg.id = v.credit_account_id
           LEFT JOIN users cu ON cu.id = v.created_by
          WHERE v.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu".into()))?;
    let allocations: Vec<AllocOut> = sqlx::query_as(
        "SELECT a.doc_type, a.doc_id,
                CASE a.doc_type WHEN 'SALES_ORDER' THEN (SELECT code FROM sales_orders WHERE id = a.doc_id)
                     ELSE (SELECT MIN(doc_code) FROM debt_entries WHERE doc_type = a.doc_type AND doc_id = a.doc_id) END AS doc_code,
                a.amount
           FROM cash_voucher_allocations a WHERE a.voucher_id = ? ORDER BY a.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let unallocated: Option<(Decimal,)> =
        sqlx::query_as("SELECT open_amount FROM debt_entries WHERE doc_type = 'CASH_VOUCHER' AND doc_id = ?")
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
    Ok(Detail { header, allocations, unallocated: unallocated.map(|(v,)| v) })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("cash.voucher.view")?;
    let detail = load_detail(&state, id).await?;
    ensure_scope(&state, &user, id).await?;
    Ok(Json(detail))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize, Serialize, Clone)]
pub struct AllocReq {
    /// Loại chứng từ công nợ: SALES_ORDER, STOCK_RECEIPT, CASH_VOUCHER, OPENING…
    pub doc_type: String,
    pub doc_id: u64,
    pub amount: Decimal,
}

#[derive(Deserialize, Serialize, Default)]
pub struct VoucherReq {
    /// RECEIPT | PAYMENT | TRANSFER
    pub voucher_type: String,
    pub cash_account_id: u64,
    pub to_cash_account_id: Option<u64>,
    /// Loại thu (CASH_IN_TYPE) / loại chi (CASH_OUT_TYPE).
    pub category_id: Option<u64>,
    pub doc_date: Option<NaiveDate>,
    /// CUSTOMER SUPPLIER CARRIER MARKETPLACE EMPLOYEE OTHER
    pub object_type: Option<String>,
    pub partner_id: Option<u64>,
    pub employee_id: Option<u64>,
    pub payer_receiver_name: Option<String>,
    pub payer_receiver_address: Option<String>,
    pub reason: String,
    pub amount: Decimal,
    /// CASH | TRANSFER
    pub payment_method: Option<String>,
    pub bank_reference: Option<String>,
    #[serde(default)]
    pub attached_doc_count: i32,
    /// TK đối ứng; bỏ trống = mặc định theo loại thu / chi.
    pub counter_account_id: Option<u64>,
    #[serde(default)]
    pub allocations: Vec<AllocReq>,
    /// Ghi sổ ngay sau khi lưu.
    #[serde(default)]
    pub post: bool,
    #[serde(skip_serializing)]
    pub version: Option<u32>,
}

fn validate(req: &mut VoucherReq) -> Result<(), AppError> {
    let mut e = BTreeMap::new();
    if !matches!(req.voucher_type.as_str(), "RECEIPT" | "PAYMENT" | "TRANSFER") {
        err(&mut e, "voucher_type", "Loại phiếu không hợp lệ");
    }
    if req.cash_account_id == 0 {
        err(&mut e, "cash_account_id", "Chọn quỹ");
    }
    req.reason = req.reason.trim().to_string();
    if req.reason.is_empty() {
        err(&mut e, "reason", "Nhập lý do");
    }
    // Làm tròn trước khi kiểm: 0,4 đồng làm tròn thành 0 không được lọt thành phiếu 0 đồng.
    req.amount = req.amount.round_dp(0);
    if req.amount <= Decimal::ZERO {
        err(&mut e, "amount", "Số tiền phải lớn hơn 0");
    }
    let method = req.payment_method.get_or_insert_with(|| "CASH".into());
    if !matches!(method.as_str(), "CASH" | "TRANSFER") {
        err(&mut e, "payment_method", "Hình thức không hợp lệ");
    }
    for s in [&mut req.payer_receiver_name, &mut req.payer_receiver_address, &mut req.bank_reference] {
        *s = non_empty(s.as_deref()).map(str::to_string);
    }
    if req.attached_doc_count < 0 {
        req.attached_doc_count = 0;
    }
    if req.voucher_type == "TRANSFER" {
        match req.to_cash_account_id {
            None => err(&mut e, "to_cash_account_id", "Chọn quỹ nhận"),
            Some(t) if t == req.cash_account_id => err(&mut e, "to_cash_account_id", "Quỹ nhận phải khác quỹ chuyển"),
            _ => {}
        }
        req.category_id = None;
        req.object_type = None;
        req.partner_id = None;
        req.employee_id = None;
        req.counter_account_id = None;
        req.allocations.clear();
    } else {
        req.to_cash_account_id = None;
        if req.category_id.is_none() {
            err(&mut e, "category_id", if req.voucher_type == "RECEIPT" { "Chọn loại thu" } else { "Chọn loại chi" });
        }
        let obj = req.object_type.get_or_insert_with(|| "OTHER".into());
        if !matches!(obj.as_str(), "CUSTOMER" | "SUPPLIER" | "CARRIER" | "MARKETPLACE" | "EMPLOYEE" | "OTHER") {
            err(&mut e, "object_type", "Đối tượng không hợp lệ");
        }
        match obj.as_str() {
            "EMPLOYEE" => {
                req.partner_id = None;
                if req.employee_id.is_none() {
                    err(&mut e, "employee_id", "Chọn nhân viên");
                }
            }
            "OTHER" => {
                req.partner_id = None;
                req.employee_id = None;
            }
            _ => {
                req.employee_id = None;
                if req.partner_id.is_none() {
                    err(&mut e, "partner_id", "Chọn đối tượng");
                }
            }
        }
    }
    req.allocations.retain(|a| !a.amount.is_zero());
    let mut total = Decimal::ZERO;
    let mut seen = BTreeSet::new();
    for (i, a) in req.allocations.iter().enumerate() {
        if a.amount.is_sign_negative() {
            err(&mut e, &format!("allocations[{i}].amount"), "Số tiền cấn trừ không được âm");
        }
        if !seen.insert((a.doc_type.clone(), a.doc_id)) {
            err(&mut e, &format!("allocations[{i}].doc_id"), "Chứng từ bị lặp");
        }
        total += a.amount;
    }
    if total > req.amount {
        err(&mut e, "allocations", "Tổng cấn trừ lớn hơn số tiền phiếu");
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e))
    }
}

/// Kiểm danh mục cần CSDL, tính TK Nợ / Có, ghi thông tin phiếu và các dòng cấn trừ.
async fn write_voucher(tx: &mut Tx<'_>, id: u64, req: &VoucherReq) -> ApiResult<()> {
    let cash: Option<(u64,)> = sqlx::query_as("SELECT gl_account_id FROM cash_accounts WHERE id = ? AND is_active = 1")
        .bind(req.cash_account_id)
        .fetch_optional(&mut **tx)
        .await?;
    let (cash_gl,) = cash.ok_or_else(|| AppError::field("cash_account_id", "Quỹ không hợp lệ"))?;
    let (debit, credit) = if req.voucher_type == "TRANSFER" {
        let to: Option<(u64,)> =
            sqlx::query_as("SELECT gl_account_id FROM cash_accounts WHERE id = ? AND is_active = 1")
                .bind(req.to_cash_account_id)
                .fetch_optional(&mut **tx)
                .await?;
        (to.ok_or_else(|| AppError::field("to_cash_account_id", "Quỹ nhận không hợp lệ"))?.0, cash_gl)
    } else {
        let type_code = if req.voucher_type == "RECEIPT" { "CASH_IN_TYPE" } else { "CASH_OUT_TYPE" };
        let cat: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(v.meta, '$.gl_account')) AS CHAR(32)) FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
              WHERE v.id = ? AND t.code = ?",
        )
        .bind(req.category_id)
        .bind(type_code)
        .fetch_optional(&mut **tx)
        .await?;
        let (default_code,) = cat.ok_or_else(|| AppError::field("category_id", "Loại thu / chi không hợp lệ"))?;
        let counter: Option<(u64,)> = match req.counter_account_id {
            Some(c) => {
                sqlx::query_as("SELECT id FROM gl_accounts WHERE id = ? AND is_postable = 1 AND is_active = 1")
                    .bind(c)
                    .fetch_optional(&mut **tx)
                    .await?
            }
            None => {
                sqlx::query_as("SELECT id FROM gl_accounts WHERE code = ? AND is_postable = 1 AND is_active = 1")
                    .bind(default_code)
                    .fetch_optional(&mut **tx)
                    .await?
            }
        };
        let (counter,) =
            counter.ok_or_else(|| AppError::field("counter_account_id", "Chọn TK đối ứng (TK chi tiết)"))?;
        if req.voucher_type == "RECEIPT" {
            (cash_gl, counter)
        } else {
            (counter, cash_gl)
        }
    };
    if let Some(p) = req.partner_id {
        let flag = match req.object_type.as_deref() {
            Some("CUSTOMER") => "is_customer",
            Some("SUPPLIER") => "is_supplier",
            Some("CARRIER") => "is_carrier",
            _ => "is_marketplace",
        };
        let ok: Option<(u64,)> = sqlx::query_as(&format!("SELECT id FROM partners WHERE id = ? AND {flag} = 1"))
            .bind(p)
            .fetch_optional(&mut **tx)
            .await?;
        if ok.is_none() {
            return Err(AppError::field("partner_id", "Đối tượng không đúng loại đã chọn").into());
        }
    }
    let counter_code: (String,) = sqlx::query_as("SELECT code FROM gl_accounts WHERE id = ?")
        .bind(if req.voucher_type == "RECEIPT" { credit } else { debit })
        .fetch_one(&mut **tx)
        .await?;
    if !req.allocations.is_empty() && (req.voucher_type == "TRANSFER" || side_of(&counter_code.0).is_none()) {
        return Err(AppError::field("allocations", "Chỉ cấn trừ chứng từ khi TK đối ứng là 131 / 331").into());
    }
    let doc_date = req.doc_date.unwrap_or_else(|| vn_date(Utc::now()));
    let amount_i64: i64 = req.amount.trunc().try_into().unwrap_or(0);
    sqlx::query(
        "UPDATE cash_vouchers SET voucher_type = ?, category_id = ?, cash_account_id = ?, to_cash_account_id = ?, doc_date = ?,
                posting_date = ?, object_type = ?, partner_id = ?, employee_id = ?, payer_receiver_name = ?,
                payer_receiver_address = ?, reason = ?, amount = ?, amount_in_words = ?, payment_method = ?, bank_reference = ?,
                attached_doc_count = ?, debit_account_id = ?, credit_account_id = ?
          WHERE id = ?",
    )
    .bind(&req.voucher_type)
    .bind(req.category_id)
    .bind(req.cash_account_id)
    .bind(req.to_cash_account_id)
    .bind(doc_date)
    .bind(doc_date)
    .bind(&req.object_type)
    .bind(req.partner_id)
    .bind(req.employee_id)
    .bind(&req.payer_receiver_name)
    .bind(&req.payer_receiver_address)
    .bind(&req.reason)
    .bind(req.amount)
    .bind(amount_in_words(amount_i64))
    .bind(&req.payment_method)
    .bind(&req.bank_reference)
    .bind(req.attached_doc_count)
    .bind(debit)
    .bind(credit)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    sqlx::query("DELETE FROM cash_voucher_allocations WHERE voucher_id = ?").bind(id).execute(&mut **tx).await?;
    for a in &req.allocations {
        sqlx::query("INSERT INTO cash_voucher_allocations (voucher_id, doc_type, doc_id, amount) VALUES (?, ?, ?, ?)")
            .bind(id)
            .bind(&a.doc_type)
            .bind(a.doc_id)
            .bind(a.amount)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

/// Tạo phiếu (và ghi sổ nếu `req.post`) trong giao dịch có sẵn; dùng chung cho màn phiếu thu / chi và đơn bán.
pub async fn create_in_tx(tx: &mut Tx<'_>, user: &AuthUser, mut req: VoucherReq) -> ApiResult<u64> {
    user.require("cash.voucher.create")?;
    if req.post {
        user.require("cash.voucher.post")?;
    }
    validate(&mut req)?;
    let code = next_number(tx, sequence_of(&req.voucher_type)).await?;
    // Ngày theo giờ Việt Nam (MySQL chạy UTC nên không dùng CURDATE()); write_voucher ghi lại ngày chứng từ ngay sau.
    let today = vn_date(Utc::now());
    let id = sqlx::query(
        "INSERT INTO cash_vouchers (code, voucher_type, cash_account_id, doc_date, posting_date, reason, amount, cashier_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(&req.voucher_type)
    .bind(req.cash_account_id)
    .bind(today)
    .bind(today)
    .bind(&req.reason)
    .bind(req.amount)
    .bind(user.id)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    write_voucher(tx, id, &req).await?;
    log_change(&mut **tx, &user.actor, "CREATE", "cash", "cash_voucher", id, Some(&code), None, Some(json!(req)))
        .await?;
    if req.post {
        post_voucher(tx, user, id).await?;
    }
    Ok(id)
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<VoucherReq>) -> ApiResult<Json<Detail>> {
    check_partner_scope(&state, &user, req.partner_id).await?;
    let mut tx = state.db.begin().await?;
    let id = create_in_tx(&mut tx, &user, req).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<VoucherReq>,
) -> ApiResult<Json<Detail>> {
    user.require("cash.voucher.update")?;
    if req.post {
        user.require("cash.voucher.post")?;
    }
    validate(&mut req)?;
    let before = load_detail(&state, id).await?;
    ensure_scope(&state, &user, id).await?;
    check_partner_scope(&state, &user, req.partner_id).await?;
    let mut tx = state.db.begin().await?;
    let n =
        sqlx::query("UPDATE cash_vouchers SET version = version + 1 WHERE id = ? AND status = 'DRAFT' AND version = ?")
            .bind(id)
            .bind(require_version(req.version)?)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!(
            "Phiếu {} đã ghi sổ hoặc được người khác cập nhật, vui lòng tải lại",
            before.header.code
        ))
        .into());
    }
    if before.header.voucher_type != req.voucher_type {
        return Err(AppError::field("voucher_type", "Không đổi loại phiếu sau khi tạo").into());
    }
    write_voucher(&mut tx, id, &req).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "cash",
        "cash_voucher",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    if req.post {
        post_voucher(&mut tx, &user, id).await?;
    }
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("cash.voucher.delete")?;
    let before = load_detail(&state, id).await?;
    ensure_scope(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("DELETE FROM cash_vouchers WHERE id = ? AND status = 'DRAFT'")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Chỉ xoá được phiếu nháp".into()).into());
    }
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "cash",
        "cash_voucher",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- ghi sổ / huỷ

#[derive(sqlx::FromRow)]
struct Posting {
    code: String,
    voucher_type: String,
    posting_date: NaiveDate,
    partner_id: Option<u64>,
    amount: Decimal,
    status: String,
    counter_code: Option<String>,
    reason: String,
}

async fn lock_voucher(tx: &mut Tx<'_>, id: u64) -> ApiResult<Posting> {
    Ok(sqlx::query_as(
        "SELECT v.code, v.voucher_type, v.posting_date, v.partner_id, v.amount, v.status,
                g.code AS counter_code, v.reason
           FROM cash_vouchers v
           LEFT JOIN gl_accounts g ON g.id = CASE v.voucher_type WHEN 'RECEIPT' THEN v.credit_account_id
                                                                  WHEN 'PAYMENT' THEN v.debit_account_id END
          WHERE v.id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu".into()))?)
}

/// Ghi sổ phiếu nháp: kỳ phải mở; TK đối ứng 131 / 331 thì ghi công nợ và cấn trừ các chứng từ đã chọn.
pub async fn post_voucher(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<()> {
    let v = lock_voucher(tx, id).await?;
    if v.status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {} không còn ở trạng thái nháp", v.code)).into());
    }
    let (period_id, _) = open_period(tx, v.posting_date).await?;
    let side = v.counter_code.as_deref().and_then(side_of);
    let mut orders = BTreeSet::new();
    let mut settlements = BTreeSet::new();
    if let Some(side) = side {
        let partner =
            v.partner_id.ok_or_else(|| AppError::field("partner_id", "Phiếu ghi công nợ cần chọn đối tượng"))?;
        let receipt = v.voucher_type == "RECEIPT";
        let entry = add_entry(
            tx,
            NewEntry {
                partner_id: partner,
                side,
                doc_type: "CASH_VOUCHER",
                doc_id: id,
                doc_code: &v.code,
                doc_date: v.posting_date,
                due_date: None,
                debit: if receipt { Decimal::ZERO } else { v.amount },
                credit: if receipt { v.amount } else { Decimal::ZERO },
                description: v.reason.clone(),
                period_id: Some(period_id),
            },
        )
        .await?;
        let allocs: Vec<(String, u64, Decimal)> = sqlx::query_as(
            "SELECT doc_type, doc_id, amount FROM cash_voucher_allocations WHERE voucher_id = ? ORDER BY id",
        )
        .bind(id)
        .fetch_all(&mut **tx)
        .await?;
        for (doc_type, doc_id, amount) in allocs {
            // Phiếu thu cấn trừ khoản bên Nợ (khoản phải thu / trả trước cho NCC); phiếu chi cấn trừ khoản bên Có.
            let open: Vec<(u64, Decimal)> = if doc_type == "SALES_ORDER" && !receipt {
                // Hoàn tiền của đơn: cấn trừ phần còn mở của các phiếu thu đã gắn đơn.
                sqlx::query_as(
                    "SELECT e.id, e.open_amount FROM cash_voucher_allocations a
                       JOIN cash_vouchers v ON v.id = a.voucher_id AND v.status = 'POSTED' AND v.voucher_type = 'RECEIPT'
                       JOIN debt_entries e ON e.doc_type = 'CASH_VOUCHER' AND e.doc_id = v.id
                      WHERE a.doc_type = 'SALES_ORDER' AND a.doc_id = ? AND e.partner_id = ? AND e.side = ? AND e.open_amount > 0
                      ORDER BY e.id FOR UPDATE",
                )
                .bind(doc_id)
                .bind(partner)
                .bind(side)
                .fetch_all(&mut **tx)
                .await?
            } else {
                sqlx::query_as(
                    "SELECT id, open_amount FROM debt_entries
                      WHERE partner_id = ? AND side = ? AND doc_type = ? AND doc_id = ? AND open_amount > 0 AND (debit > 0) = ?
                      ORDER BY due_date IS NULL, due_date, id FOR UPDATE",
                )
                .bind(partner)
                .bind(side)
                .bind(&doc_type)
                .bind(doc_id)
                .bind(receipt)
                .fetch_all(&mut **tx)
                .await?
            };
            let available: Decimal = open.iter().map(|(_, o)| *o).sum();
            if doc_type == "SALES_ORDER" {
                orders.insert(doc_id);
            }
            if doc_type == "COD_SETTLEMENT" {
                settlements.insert(doc_id);
            }
            if open.is_empty() && doc_type == "SALES_ORDER" && receipt {
                // Thu trước khi giao (đặt cọc): giữ trên phiếu, cấn trừ khi đơn được giao.
                check_prepayment(tx, doc_id, partner, amount).await?;
                continue;
            }
            if amount > available {
                return Err(AppError::business(
                    "DEBT_OVER_SETTLE",
                    format!(
                        "Chứng từ {doc_type} #{doc_id} chỉ còn {} chưa cấn trừ với đối tượng này",
                        available.normalize()
                    ),
                )
                .into());
            }
            for (target, take) in allocate_oldest_first(&open, amount) {
                settle(tx, entry, target, take, v.posting_date).await?;
            }
        }
    } else if v.voucher_type != "TRANSFER" {
        let (n,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM cash_voucher_allocations WHERE voucher_id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
        if n > 0 {
            return Err(AppError::field("allocations", "Chỉ cấn trừ chứng từ khi TK đối ứng là 131 / 331").into());
        }
    }
    sqlx::query("UPDATE cash_vouchers SET status = 'POSTED', period_id = ?, posted_at = NOW(3), version = version + 1 WHERE id = ?")
        .bind(period_id)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    journal::post_cash_voucher(tx, id, Some(user.id)).await?;
    log_change(&mut **tx, &user.actor, "POST", "cash", "cash_voucher", id, Some(&v.code), None, None).await?;
    for o in orders {
        refresh_payment(tx, user, o).await?;
    }
    for s in settlements {
        refresh_received(tx, user, s).await?;
    }
    Ok(())
}

/// Đặt cọc cho đơn chưa giao: đúng khách của đơn, đơn chưa huỷ, không vượt số còn phải thu.
async fn check_prepayment(tx: &mut Tx<'_>, order: u64, partner: u64, amount: Decimal) -> ApiResult<()> {
    let row: Option<(String, String, u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT code, status, customer_id, total_amount, paid_amount FROM sales_orders WHERE id = ? FOR UPDATE",
    )
    .bind(order)
    .fetch_optional(&mut **tx)
    .await?;
    let (code, status, customer, total, paid) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy đơn hàng".into()))?;
    if matches!(status.as_str(), "CANCELLED" | "DELIVERED" | "COMPLETED") {
        return Err(AppError::business(
            "ORDER_NOT_RECEIVABLE",
            format!("Đơn {code} không còn khoản phải thu với đối tượng này"),
        )
        .into());
    }
    if customer != partner {
        return Err(AppError::business(
            "ORDER_NOT_RECEIVABLE",
            format!("Tiền đặt cọc của đơn {code} phải thu từ khách hàng của đơn"),
        )
        .into());
    }
    let left = total - paid - exchange_credit(&mut **tx, order, total).await?;
    if amount > left {
        return Err(AppError::business(
            "DEBT_OVER_SETTLE",
            format!("Đơn {code} chỉ còn phải thu {}", left.normalize()),
        )
        .into());
    }
    Ok(())
}

async fn post_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("cash.voucher.post")?;
    ensure_scope(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    post_voucher(&mut tx, &user, id).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

#[derive(Deserialize)]
struct CancelReq {
    reason: Option<String>,
}

/// Huỷ phiếu đã ghi sổ: bỏ mọi cấn trừ, ghi dòng công nợ đảo; đơn bán liên quan tính lại số đã thu.
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelReq>,
) -> ApiResult<Json<Detail>> {
    user.require("cash.voucher.cancel")?;
    let reason =
        non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?.to_string();
    ensure_scope(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (order,): (Option<String>,) = sqlx::query_as(
        "SELECT MIN(so.code) FROM sales_order_costs c JOIN sales_orders so ON so.id = c.order_id
          WHERE c.cash_voucher_id = ? AND c.status = 'POSTED'",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(code) = order {
        return Err(AppError::business(
            "VOUCHER_FROM_ORDER_COST",
            format!("Phiếu chi trả chi phí của đơn {code}; huỷ bằng cách xoá chi phí trên đơn"),
        )
        .into());
    }
    let (expense,): (Option<String>,) =
        sqlx::query_as("SELECT MIN(code) FROM expenses WHERE cash_voucher_id = ? AND status = 'POSTED'")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    if let Some(code) = expense {
        return Err(AppError::business(
            "VOUCHER_FROM_EXPENSE",
            format!("Phiếu chi trả chi phí {code}; huỷ bằng cách huỷ phiếu chi phí"),
        )
        .into());
    }
    let (payroll,): (Option<String>,) = sqlx::query_as(
        "SELECT MIN(x.code) FROM payroll_lines l JOIN payrolls x ON x.id = l.payroll_id WHERE l.cash_voucher_id = ?",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(code) = payroll {
        return Err(AppError::business(
            "VOUCHER_FROM_PAYROLL",
            format!("Phiếu chi trả lương của {code}; huỷ bằng cách huỷ đợt chi trên bảng lương"),
        )
        .into());
    }
    cancel_in_tx(&mut tx, &user, id, &reason).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Huỷ phiếu đã ghi sổ trong giao dịch có sẵn: bỏ cấn trừ, ghi dòng công nợ đảo, bút toán đảo ngày huỷ.
pub async fn cancel_in_tx(tx: &mut Tx<'_>, user: &AuthUser, id: u64, reason: &str) -> ApiResult<()> {
    let v = lock_voucher(tx, id).await?;
    if v.status != "POSTED" {
        return Err(AppError::Conflict(format!("Phiếu {} chưa ghi sổ hoặc đã huỷ", v.code)).into());
    }
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(tx, today).await?;
    let entry: Option<(u64, u64, String, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, partner_id, side, debit, credit FROM debt_entries WHERE doc_type = 'CASH_VOUCHER' AND doc_id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some((entry, partner, side, debit, credit)) = entry {
        let (offset,): (Option<String>,) = sqlx::query_as(
            "SELECT MIN(o.code) FROM debt_offset_lines l JOIN debt_offsets o ON o.id = l.offset_id
              WHERE o.status = 'POSTED' AND (l.source_entry_id = ? OR l.target_entry_id = ?)",
        )
        .bind(entry)
        .bind(entry)
        .fetch_one(&mut **tx)
        .await?;
        if let Some(code) = offset {
            return Err(AppError::business(
                "DEBT_OFFSET_EXISTS",
                format!("Phiếu {} đã được cấn trừ công nợ ở phiếu {code}; huỷ phiếu cấn trừ trước", v.code),
            )
            .into());
        }
        unsettle_all(tx, entry).await?;
        let rev = add_entry(
            tx,
            NewEntry {
                partner_id: partner,
                side: &side,
                doc_type: "CASH_VOUCHER_CANCEL",
                doc_id: id,
                doc_code: &v.code,
                doc_date: today,
                due_date: None,
                debit: credit,
                credit: debit,
                description: format!("Huỷ phiếu {}: {reason}", v.code),
                period_id: Some(period_id),
            },
        )
        .await?;
        settle(tx, entry, rev, v.amount, today).await?;
    }
    sqlx::query(
        "UPDATE cash_vouchers SET status = 'CANCELLED', cancel_reason = ?, cancelled_at = NOW(3), version = version + 1 WHERE id = ?",
    )
    .bind(reason)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    totals::cancel_cash(tx, id).await?;
    journal::cancel_cash_voucher(tx, id, today, Some(user.id)).await?;
    log_change(
        &mut **tx,
        &user.actor,
        "CANCEL",
        "cash",
        "cash_voucher",
        id,
        Some(&v.code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    let orders: Vec<(u64,)> = sqlx::query_as(
        "SELECT DISTINCT doc_id FROM cash_voucher_allocations WHERE voucher_id = ? AND doc_type = 'SALES_ORDER'",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    for (o,) in orders {
        refresh_payment(tx, user, o).await?;
    }
    let settlements: Vec<(u64,)> = sqlx::query_as(
        "SELECT DISTINCT doc_id FROM cash_voucher_allocations WHERE voucher_id = ? AND doc_type = 'COD_SETTLEMENT'",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    for (s,) in settlements {
        refresh_received(tx, user, s).await?;
    }
    Ok(())
}
