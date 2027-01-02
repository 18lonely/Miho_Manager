//! Đơn mua hàng (PO): Nháp → Chờ duyệt → Đã duyệt → Nhận một phần → Đã nhận đủ → Đóng; Huỷ khi chưa nhận.
//! Nhập kho theo PO nhiều lần (cho nhận vượt tối đa % cấu hình `purchase.over_receipt_percent`, null = không giới hạn), mỗi lần
//! tạo phiếu nhập kho đã ghi sổ (engine `miho_core::stock`) và ghi công nợ phải trả NCC
//! theo SL thực nhận × giá PO (sau chiết khấu) + VAT. Huỷ phiếu nhập bằng phiếu đảo, đảo luôn công nợ.

use std::collections::{BTreeMap, HashMap};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::{add_entry, settle, NewEntry};
use miho_core::inventory::Direction;
use miho_core::pricing::{calculate, round_dong, CalcError, LineInput};
use miho_core::purchase::{receipt_status, remaining_allowed};
use miho_core::sequence::next_number;
use miho_core::stock::{post_document, reverse_document, sequence_for, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::notify::{self, Note, Scope};
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::stock_documents::{doc_datetime, insert_lines, push_warehouse_scope, warehouse_allowed, LineReq};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/submit", post(submit))
        .route("/{id}/approve", post(approve))
        .route("/{id}/reject", post(reject))
        .route("/{id}/close", post(close))
        .route("/{id}/cancel", post(cancel))
        .route("/{id}/receive", post(receive))
        .route("/{id}/receipts/{doc_id}/cancel", post(cancel_receipt))
}

/// Xem PO: người mua hàng, hoặc thủ kho có quyền ghi sổ phiếu nhập (để nhập kho theo PO).
fn can_view(user: &AuthUser) -> bool {
    user.can("purchase.order.view") || user.can("inventory.receipt.post")
}

fn require_view(user: &AuthUser) -> ApiResult<()> {
    if can_view(user) {
        Ok(())
    } else {
        Err(AppError::Forbidden.into())
    }
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    supplier_id: Option<u64>,
    warehouse_id: Option<u64>,
    /// Một hoặc nhiều trạng thái, cách nhau dấu phẩy.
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
    supplier_id: u64,
    supplier_name: String,
    warehouse_name: String,
    order_date: NaiveDate,
    expected_date: Option<NaiveDate>,
    buyer_name: Option<String>,
    status: String,
    total_amount: Decimal,
    ordered_qty: Option<Decimal>,
    received_qty: Option<Decimal>,
}

const LIST_FROM: &str =
    " FROM purchase_orders po JOIN partners s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id
                 LEFT JOIN users u ON u.id = po.buyer_user_id";

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_warehouse_scope(qb, user, "po.warehouse_id");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (po.code LIKE ").push_bind(p.clone()).push(" OR s.name LIKE ").push_bind(p).push(")");
    }
    if let Some(v) = q.supplier_id {
        qb.push(" AND po.supplier_id = ").push_bind(v);
    }
    if let Some(v) = q.warehouse_id {
        qb.push(" AND po.warehouse_id = ").push_bind(v);
    }
    let statuses: Vec<String> = q
        .status
        .as_deref()
        .unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    if !statuses.is_empty() {
        qb.push(" AND po.status IN (");
        let mut sep = qb.separated(", ");
        for s in statuses {
            sep.push_bind(s);
        }
        qb.push(")");
    }
    if let Some(d) = q.from {
        qb.push(" AND po.order_date >= ").push_bind(d);
    }
    if let Some(d) = q.to {
        qb.push(" AND po.order_date <= ").push_bind(d);
    }
    list_filter::push(qb, "purchase-orders", q.conditions.as_deref(), user)
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT po.id, po.code, po.supplier_id, s.name AS supplier_name, w.name AS warehouse_name, po.order_date,
                po.expected_date, u.full_name AS buyer_name, po.status, po.total_amount,
                (SELECT SUM(l.qty) FROM purchase_order_lines l WHERE l.po_id = po.id) AS ordered_qty,
                (SELECT SUM(l.received_qty) FROM purchase_order_lines l WHERE l.po_id = po.id) AS received_qty{LIST_FROM}"
    ));
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by(
        "purchase-orders",
        q.sort.as_deref(),
        user,
        "po.id",
        "po.order_date DESC, po.id DESC",
    )?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    require_view(&user)?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*){LIST_FROM}"));
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "purchase.order").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                date(Some(r.order_date)),
                text(r.supplier_name),
                text(r.warehouse_name),
                date(r.expected_date),
                opt(r.buyer_name),
                names.code("PO_STATUS", &r.status),
                num(r.ordered_qty),
                num(r.received_qty),
                num(Some(r.total_amount)),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số PO",
        "Ngày đặt",
        "Nhà cung cấp",
        "Kho nhận",
        "Ngày dự kiến",
        "Người mua",
        "Trạng thái",
        "SL đặt",
        "SL đã nhận",
        "Tổng tiền",
    ];
    list_export::finish("don-mua-hang", "Đơn mua hàng", (q.from, q.to), &columns, &[7, 8, 9], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct HeaderRow {
    id: u64,
    code: String,
    supplier_id: u64,
    supplier_code: String,
    supplier_name: String,
    supplier_phone: Option<String>,
    supplier_address: Option<String>,
    supplier_tax_code: Option<String>,
    warehouse_id: u64,
    warehouse_name: String,
    order_date: NaiveDate,
    expected_date: Option<NaiveDate>,
    buyer_user_id: Option<u64>,
    buyer_name: Option<String>,
    status: String,
    payment_status: String,
    subtotal: Decimal,
    discount_amount: Decimal,
    vat_amount: Decimal,
    total_amount: Decimal,
    payment_terms: Option<String>,
    note: Option<String>,
    approved_by_name: Option<String>,
    approved_at: Option<DateTime<Utc>>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineOut {
    id: u64,
    line_no: i32,
    variant_id: u64,
    sku: String,
    variant_name: String,
    #[serde(skip)]
    image_file_id: Option<u64>,
    #[sqlx(skip)]
    image_thumb_url: Option<String>,
    tracking_type: String,
    unit_id: u64,
    unit_name: String,
    factor: Decimal,
    qty: Decimal,
    received_qty: Decimal,
    unit_price: Decimal,
    discount_amount: Decimal,
    order_discount_amount: Decimal,
    tax_rate_id: Option<u64>,
    tax_rate: Decimal,
    tax_amount: Decimal,
    line_total: Decimal,
    note: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ReceiptOut {
    id: u64,
    code: String,
    doc_date: DateTime<Utc>,
    status: String,
    total_value: Decimal,
    supplier_invoice_no: Option<String>,
    supplier_invoice_date: Option<NaiveDate>,
    reversal_of_code: Option<String>,
    line_count: i64,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: HeaderRow,
    lines: Vec<LineOut>,
    receipts: Vec<ReceiptOut>,
    /// `null` = không giới hạn nhận vượt.
    over_receipt_percent: Option<Decimal>,
}

/// % cho nhận vượt SL đặt (`purchase.over_receipt_percent`); null hoặc không khai báo = không giới hạn.
async fn over_receipt_percent<'e, E: sqlx::MySqlExecutor<'e>>(exec: E) -> ApiResult<Option<Decimal>> {
    let row: Option<(Option<Decimal>,)> = sqlx::query_as(
        "SELECT CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.over_receipt_percent')), 'null') AS DECIMAL(9,4))
           FROM system_settings WHERE setting_key = 'purchase'",
    )
    .fetch_optional(exec)
    .await?;
    Ok(row.and_then(|(v,)| v).map(|v| v.max(Decimal::ZERO)))
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    require_view(user)?;
    let header: HeaderRow = sqlx::query_as(
        "SELECT po.id, po.code, po.supplier_id, s.code AS supplier_code, s.name AS supplier_name, s.phone AS supplier_phone,
                s.address AS supplier_address, s.tax_code AS supplier_tax_code, po.warehouse_id, w.name AS warehouse_name,
                po.order_date, po.expected_date, po.buyer_user_id, bu.full_name AS buyer_name, po.status, po.payment_status,
                po.subtotal, po.discount_amount, po.vat_amount, po.total_amount, po.payment_terms, po.note,
                au.full_name AS approved_by_name, po.approved_at, cu.full_name AS created_by_name, po.created_at, po.version
           FROM purchase_orders po
           JOIN partners s ON s.id = po.supplier_id
           JOIN warehouses w ON w.id = po.warehouse_id
           LEFT JOIN users bu ON bu.id = po.buyer_user_id
           LEFT JOIN users au ON au.id = po.approved_by
           LEFT JOIN users cu ON cu.id = po.created_by
          WHERE po.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy đơn mua hàng".into()))?;
    if !warehouse_allowed(user, header.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.line_no, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, l.unit_id, u.name AS unit_name,
                l.factor, l.qty, l.received_qty, l.unit_price, l.discount_amount, l.order_discount_amount, l.tax_rate_id,
                l.tax_rate, l.tax_amount, l.line_total, l.note
           FROM purchase_order_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units u ON u.id = l.unit_id
          WHERE l.po_id = ? ORDER BY l.line_no",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for l in lines.iter_mut() {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
    }
    let receipts: Vec<ReceiptOut> = sqlx::query_as(
        "SELECT d.id, d.code, d.doc_date, d.status, d.total_value, d.supplier_invoice_no, d.supplier_invoice_date,
                r.code AS reversal_of_code,
                (SELECT COUNT(*) FROM stock_document_lines l WHERE l.document_id = d.id) AS line_count
           FROM stock_documents d LEFT JOIN stock_documents r ON r.id = d.reversal_of_id
          WHERE d.source_type = 'PO' AND d.source_id = ? ORDER BY d.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Detail { header, lines, receipts, over_receipt_percent: over_receipt_percent(&state.db).await? })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize, Serialize)]
struct PoLineReq {
    variant_id: u64,
    unit_id: u64,
    qty: Decimal,
    unit_price: Decimal,
    #[serde(default)]
    discount_amount: Decimal,
    tax_rate_id: Option<u64>,
    note: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct PoReq {
    supplier_id: u64,
    warehouse_id: u64,
    order_date: Option<NaiveDate>,
    expected_date: Option<NaiveDate>,
    buyer_user_id: Option<u64>,
    payment_terms: Option<String>,
    note: Option<String>,
    /// Chiết khấu toàn đơn (số tiền), phân bổ xuống dòng theo tiền hàng.
    #[serde(default)]
    discount_amount: Decimal,
    #[serde(default)]
    lines: Vec<PoLineReq>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

fn validate(req: &mut PoReq) -> Result<(), AppError> {
    let mut e = BTreeMap::new();
    if req.supplier_id == 0 {
        err(&mut e, "supplier_id", "Chọn nhà cung cấp");
    }
    if req.warehouse_id == 0 {
        err(&mut e, "warehouse_id", "Chọn kho nhận");
    }
    req.payment_terms = non_empty(req.payment_terms.as_deref()).map(str::to_string);
    req.note = non_empty(req.note.as_deref()).map(str::to_string);
    let order_date = *req.order_date.get_or_insert_with(|| vn_date(Utc::now()));
    if req.expected_date.is_some_and(|d| d < order_date) {
        err(&mut e, "expected_date", "Ngày dự kiến nhận không được trước ngày đặt");
    }
    if req.lines.is_empty() {
        err(&mut e, "lines", "Nhập ít nhất một dòng hàng");
    }
    for (i, l) in req.lines.iter_mut().enumerate() {
        if l.qty <= Decimal::ZERO {
            err(&mut e, &format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0");
        }
        if l.unit_price.is_sign_negative() {
            err(&mut e, &format!("lines[{i}].unit_price"), "Đơn giá không được âm");
        }
        l.note = non_empty(l.note.as_deref()).map(str::to_string);
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e))
    }
}

/// Kiểm NCC, ĐVT, thuế suất; tính tiền theo §5.1.3 rồi ghi tổng PO và các dòng.
async fn save_lines(tx: &mut Transaction<'_, MySql>, po_id: u64, req: &PoReq) -> ApiResult<()> {
    let sup: Option<(bool,)> =
        sqlx::query_as("SELECT is_supplier = 1 FROM partners WHERE id = ? AND status = 'ACTIVE'")
            .bind(req.supplier_id)
            .fetch_optional(&mut **tx)
            .await?;
    if !sup.is_some_and(|(s,)| s) {
        return Err(AppError::field("supplier_id", "Nhà cung cấp không hợp lệ").into());
    }
    let mut inputs = Vec::with_capacity(req.lines.len());
    let mut meta = Vec::with_capacity(req.lines.len());
    for (i, l) in req.lines.iter().enumerate() {
        let factor: Option<(Decimal,)> = sqlx::query_as(
            "SELECT pu.factor FROM product_variants v JOIN product_units pu ON pu.product_id = v.product_id AND pu.unit_id = ?
              WHERE v.id = ?",
        )
        .bind(l.unit_id)
        .bind(l.variant_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (factor,) = factor
            .ok_or_else(|| AppError::field(&format!("lines[{i}].unit_id"), "ĐVT không thuộc sản phẩm của SKU"))?;
        let rate = match l.tax_rate_id {
            Some(t) => {
                let r: Option<(Decimal,)> =
                    sqlx::query_as("SELECT rate FROM tax_rates WHERE id = ?").bind(t).fetch_optional(&mut **tx).await?;
                r.ok_or_else(|| AppError::field(&format!("lines[{i}].tax_rate_id"), "Thuế suất không hợp lệ"))?.0
            }
            None => Decimal::ZERO,
        };
        inputs.push(LineInput { qty: l.qty, unit_price: l.unit_price, discount: l.discount_amount, tax_rate: rate });
        meta.push((factor, rate));
    }
    let (calc, totals) = calculate(&inputs, req.discount_amount).map_err(|e| match e {
        CalcError::LineDiscount(i) => AppError::field(
            &format!("lines[{i}].discount_amount"),
            "Chiết khấu dòng không hợp lệ (âm hoặc lớn hơn thành tiền)",
        ),
        CalcError::OrderDiscount => {
            AppError::field("discount_amount", "Chiết khấu toàn đơn không hợp lệ (âm hoặc lớn hơn tạm tính)")
        }
    })?;

    sqlx::query("DELETE FROM purchase_order_lines WHERE po_id = ?").bind(po_id).execute(&mut **tx).await?;
    for (i, ((l, c), (factor, rate))) in req.lines.iter().zip(&calc).zip(&meta).enumerate() {
        sqlx::query(
            "INSERT INTO purchase_order_lines (po_id, line_no, variant_id, unit_id, factor, qty, unit_price, discount_amount,
                                               order_discount_amount, tax_rate_id, tax_rate, tax_amount, line_total, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(po_id)
        .bind(i as i32 + 1)
        .bind(l.variant_id)
        .bind(l.unit_id)
        .bind(factor)
        .bind(l.qty)
        .bind(l.unit_price)
        .bind(c.gross - c.net)
        .bind(c.order_discount)
        .bind(l.tax_rate_id)
        .bind(rate)
        .bind(c.tax)
        .bind(c.total)
        .bind(&l.note)
        .execute(&mut **tx)
        .await?;
    }
    sqlx::query(
        "UPDATE purchase_orders SET subtotal = ?, discount_amount = ?, vat_amount = ?, total_amount = ? WHERE id = ?",
    )
    .bind(totals.subtotal)
    .bind(totals.order_discount)
    .bind(totals.tax)
    .bind(totals.total)
    .bind(po_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<PoReq>) -> ApiResult<Json<Detail>> {
    user.require("purchase.order.create")?;
    validate(&mut req)?;
    if !warehouse_allowed(&user, req.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut tx = state.db.begin().await?;
    let code = next_number(&mut tx, "PURCHASE_ORDER").await?;
    let id = sqlx::query(
        "INSERT INTO purchase_orders (code, supplier_id, warehouse_id, order_date, expected_date, buyer_user_id, payment_terms,
                                      note, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.supplier_id)
    .bind(req.warehouse_id)
    .bind(req.order_date)
    .bind(req.expected_date)
    .bind(req.buyer_user_id.or(Some(user.id)))
    .bind(&req.payment_terms)
    .bind(&req.note)
    .bind(user.id)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_lines(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "purchase", "purchase_order", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Sửa khi còn Nháp / Chờ duyệt; sửa đơn đang chờ duyệt đưa về Nháp để gửi duyệt lại.
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<PoReq>,
) -> ApiResult<Json<Detail>> {
    user.require("purchase.order.update")?;
    validate(&mut req)?;
    let before = load_detail(&state, &user, id).await?;
    if !matches!(before.header.status.as_str(), "DRAFT" | "PENDING_APPROVAL") {
        return Err(AppError::Conflict(format!("Đơn {} đã duyệt, không sửa được", before.header.code)).into());
    }
    if !warehouse_allowed(&user, req.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let version = require_version(req.version)?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "UPDATE purchase_orders SET supplier_id = ?, warehouse_id = ?, order_date = ?, expected_date = ?, buyer_user_id = ?,
                payment_terms = ?, note = ?, status = 'DRAFT', updated_by = ?, version = version + 1
          WHERE id = ? AND version = ? AND status IN ('DRAFT', 'PENDING_APPROVAL')",
    )
    .bind(req.supplier_id)
    .bind(req.warehouse_id)
    .bind(req.order_date)
    .bind(req.expected_date)
    .bind(req.buyer_user_id)
    .bind(&req.payment_terms)
    .bind(&req.note)
    .bind(user.id)
    .bind(id)
    .bind(version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Đơn đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    save_lines(&mut tx, id, &req).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "purchase",
        "purchase_order",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("purchase.order.delete")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("DELETE FROM purchase_orders WHERE id = ? AND status = 'DRAFT'")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Chỉ xoá được đơn mua ở trạng thái Nháp".into()).into());
    }
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "purchase",
        "purchase_order",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- chuyển trạng thái

/// Đổi trạng thái khi PO đang ở một trong các trạng thái `from`.
async fn transition(
    state: &AppState,
    user: &AuthUser,
    id: u64,
    perm: &str,
    from: &[&str],
    to: &str,
    action: &str,
) -> ApiResult<Json<Detail>> {
    user.require(perm)?;
    let before = load_detail(state, user, id).await?;
    if !from.contains(&before.header.status.as_str()) {
        return Err(AppError::Conflict(format!(
            "Đơn {} đang ở trạng thái không cho phép thao tác này",
            before.header.code
        ))
        .into());
    }
    if to == "CANCELLED" && before.lines.iter().any(|l| l.received_qty > Decimal::ZERO) {
        return Err(AppError::business("PO_HAS_RECEIPTS", "Đơn đã nhập kho, không huỷ được; hãy đóng đơn").into());
    }
    let mut tx = state.db.begin().await?;
    let mut qb = QueryBuilder::<MySql>::new("UPDATE purchase_orders SET status = ");
    qb.push_bind(to).push(", updated_by = ").push_bind(user.id).push(", version = version + 1");
    if to == "APPROVED" {
        qb.push(", approved_by = ").push_bind(user.id).push(", approved_at = NOW(3)");
    }
    qb.push(" WHERE id = ").push_bind(id).push(" AND status = ").push_bind(before.header.status.clone());
    if qb.build().execute(&mut *tx).await?.rows_affected() == 0 {
        return Err(AppError::Conflict("Đơn đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    log_change(
        &mut *tx,
        &user.actor,
        action,
        "purchase",
        "purchase_order",
        id,
        Some(&before.header.code),
        Some(json!({ "status": before.header.status })),
        Some(json!({ "status": to })),
    )
    .await?;
    let notified = if to == "PENDING_APPROVAL" {
        let note = Note {
            kind: "PO_PENDING_APPROVAL",
            title: format!("Đơn mua {} chờ duyệt", before.header.code),
            body: None,
            link: Some(format!("/purchase/orders?open={id}")),
        };
        notify::to_permission(
            &mut tx,
            "purchase.order.approve",
            Scope::Warehouse(before.header.warehouse_id),
            true,
            Some(user.id),
            &note,
        )
        .await?
    } else {
        Vec::new()
    };
    tx.commit().await?;
    notify::publish(state, &notified).await;
    Ok(Json(load_detail(state, user, id).await?))
}

async fn submit(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    transition(&state, &user, id, "purchase.order.update", &["DRAFT"], "PENDING_APPROVAL", "SUBMIT").await
}

async fn approve(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    transition(&state, &user, id, "purchase.order.approve", &["DRAFT", "PENDING_APPROVAL"], "APPROVED", "APPROVE").await
}

async fn reject(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    transition(&state, &user, id, "purchase.order.approve", &["PENDING_APPROVAL"], "DRAFT", "REJECT").await
}

async fn close(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    transition(&state, &user, id, "purchase.order.close", &["PARTIAL", "RECEIVED"], "CLOSED", "CLOSE").await
}

async fn cancel(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    transition(
        &state,
        &user,
        id,
        "purchase.order.cancel",
        &["DRAFT", "PENDING_APPROVAL", "APPROVED"],
        "CANCELLED",
        "CANCEL",
    )
    .await
}

// ---------------------------------------------------------------- nhập kho theo PO

#[derive(Deserialize, Serialize)]
struct ReceiveLineReq {
    po_line_id: u64,
    qty: Decimal,
    lot_no: Option<String>,
    mfg_date: Option<NaiveDate>,
    exp_date: Option<NaiveDate>,
    #[serde(default)]
    serial_nos: Vec<String>,
    stock_status: Option<String>,
    note: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct ReceiveReq {
    doc_date: Option<NaiveDate>,
    supplier_invoice_no: Option<String>,
    supplier_invoice_date: Option<NaiveDate>,
    note: Option<String>,
    lines: Vec<ReceiveLineReq>,
}

#[derive(sqlx::FromRow)]
struct PoLineRow {
    id: u64,
    variant_id: u64,
    unit_id: u64,
    qty: Decimal,
    received_qty: Decimal,
    unit_price: Decimal,
    discount_amount: Decimal,
    order_discount_amount: Decimal,
    sku: String,
}

impl PoLineRow {
    /// Giá nhập theo ĐVT của dòng sau mọi chiết khấu, chưa VAT (giá vốn nhập kho).
    fn net_unit_price(&self) -> Decimal {
        ((self.qty * self.unit_price - self.discount_amount - self.order_discount_amount) / self.qty).round_dp(4)
    }
}

async fn receive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReceiveReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.receipt.create")?;
    user.require("inventory.receipt.post")?;
    require_view(&user)?;
    let doc_date = doc_datetime(req.doc_date)?;
    let today = vn_date(Utc::now());

    let mut tx = state.db.begin().await?;
    let po: Option<(String, String, u64, u64, i32)> = sqlx::query_as(
        "SELECT po.code, po.status, po.warehouse_id, po.supplier_id, s.supplier_payment_term_days
           FROM purchase_orders po JOIN partners s ON s.id = po.supplier_id WHERE po.id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let (po_code, status, wh, supplier, term_days) =
        po.ok_or_else(|| AppError::NotFound("Không tìm thấy đơn mua hàng".into()))?;
    if !warehouse_allowed(&user, wh) {
        return Err(AppError::Forbidden.into());
    }
    if !matches!(status.as_str(), "APPROVED" | "PARTIAL") {
        return Err(AppError::Conflict(format!("Đơn {po_code} chưa duyệt hoặc đã nhận đủ / đóng / huỷ")).into());
    }
    let po_lines: Vec<PoLineRow> = sqlx::query_as(
        "SELECT l.id, l.variant_id, l.unit_id, l.qty, l.received_qty, l.unit_price, l.discount_amount, l.order_discount_amount, v.sku
           FROM purchase_order_lines l JOIN product_variants v ON v.id = l.variant_id
          WHERE l.po_id = ? ORDER BY l.line_no FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let by_id: HashMap<u64, &PoLineRow> = po_lines.iter().map(|l| (l.id, l)).collect();
    let over = over_receipt_percent(&mut *tx).await?;

    let mut e = BTreeMap::new();
    let mut lines = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (i, r) in req.lines.iter().enumerate() {
        if r.qty.is_zero() {
            continue;
        }
        let f = |n: &str| format!("lines[{i}].{n}");
        let Some(pl) = by_id.get(&r.po_line_id) else {
            err(&mut e, &f("po_line_id"), "Dòng không thuộc đơn mua");
            continue;
        };
        if !seen.insert(r.po_line_id) {
            err(&mut e, &f("po_line_id"), "Dòng bị lặp");
        }
        if r.qty.is_sign_negative() {
            err(&mut e, &f("qty"), "Số lượng không được âm");
        }
        if let Some(allowed) = remaining_allowed(pl.qty, pl.received_qty, over).filter(|a| r.qty > *a) {
            err(
                &mut e,
                &f("qty"),
                format!(
                    "SKU {} chỉ được nhận thêm tối đa {} (đặt {}, đã nhận {}, cho vượt {}%)",
                    pl.sku,
                    allowed.normalize(),
                    pl.qty.normalize(),
                    pl.received_qty.normalize(),
                    over.unwrap_or_default().normalize()
                ),
            );
        }
        let status = r.stock_status.clone().unwrap_or_else(|| "GOOD".into());
        if !matches!(status.as_str(), "GOOD" | "DEFECTIVE") {
            err(&mut e, &f("stock_status"), "Tình trạng không hợp lệ");
        }
        if status == "GOOD" && r.exp_date.is_some_and(|d| d < today) {
            err(&mut e, &f("exp_date"), "Hàng đã hết hạn không nhập vào tình trạng Tốt");
        }
        lines.push(LineReq {
            variant_id: pl.variant_id,
            unit_id: pl.unit_id,
            qty: r.qty,
            lot_id: None,
            lot_no: non_empty(r.lot_no.as_deref()).map(str::to_string),
            mfg_date: r.mfg_date,
            exp_date: r.exp_date,
            serial_nos: r.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
            unit_price: Some(pl.net_unit_price()),
            stock_status: Some(status),
            note: non_empty(r.note.as_deref()).map(str::to_string),
            source_line_id: Some(pl.id),
        });
    }
    if lines.is_empty() && e.is_empty() {
        err(&mut e, "lines", "Nhập số lượng thực nhận cho ít nhất một dòng");
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }

    let code = next_number(&mut tx, sequence_for(Direction::In)).await?;
    let doc_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, warehouse_id, partner_id, source_type, source_id, doc_date, posting_date,
                                      supplier_invoice_no, supplier_invoice_date, note, created_by)
         VALUES (?, 'RECEIPT', ?, ?, 'PO', ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(wh)
    .bind(supplier)
    .bind(id)
    .bind(doc_date)
    .bind(vn_date(doc_date))
    .bind(non_empty(req.supplier_invoice_no.as_deref()))
    .bind(req.supplier_invoice_date)
    .bind(non_empty(req.note.as_deref()).map(str::to_string).unwrap_or_else(|| format!("Nhập kho theo đơn mua {po_code}")))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    insert_lines(&mut tx, doc_id, Direction::In, &lines).await?;
    post_document(&mut tx, doc_id, Some(user.id)).await?;

    for l in &lines {
        sqlx::query("UPDATE purchase_order_lines SET received_qty = received_qty + ? WHERE id = ?")
            .bind(l.qty)
            .bind(l.source_line_id)
            .execute(&mut *tx)
            .await?;
    }
    refresh_status(&mut tx, id, user.id).await?;

    // Công nợ phải trả NCC = giá trị nhập (sau chiết khấu) + VAT, làm tròn đến đồng từng dòng.
    let values: Vec<(Decimal, Decimal)> = sqlx::query_as(
        "SELECT l.total_cost, pol.tax_rate FROM stock_document_lines l
           JOIN purchase_order_lines pol ON pol.id = l.source_line_id WHERE l.document_id = ?",
    )
    .bind(doc_id)
    .fetch_all(&mut *tx)
    .await?;
    let amount: Decimal = values.iter().map(|(v, rate)| round_dong(*v) + round_dong(*v * *rate)).sum();
    let (posting_date, period_id): (NaiveDate, Option<u64>) =
        sqlx::query_as("SELECT posting_date, period_id FROM stock_documents WHERE id = ?")
            .bind(doc_id)
            .fetch_one(&mut *tx)
            .await?;
    add_entry(
        &mut tx,
        NewEntry {
            partner_id: supplier,
            side: "AP",
            doc_type: "STOCK_RECEIPT",
            doc_id,
            doc_code: &code,
            doc_date: posting_date,
            due_date: Some(posting_date + Duration::days(term_days.max(0).into())),
            debit: Decimal::ZERO,
            credit: amount,
            description: format!("Nhập kho theo đơn mua {po_code}"),
            period_id,
        },
    )
    .await?;

    log_change(
        &mut *tx,
        &user.actor,
        "RECEIVE",
        "purchase",
        "purchase_order",
        id,
        Some(&po_code),
        None,
        Some(json!({ "receipt_id": doc_id, "receipt_code": code, "payable": amount, "request": req })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Cập nhật trạng thái PO theo số đã nhận (không đụng tới đơn đã đóng / huỷ).
async fn refresh_status(tx: &mut Transaction<'_, MySql>, id: u64, user_id: u64) -> ApiResult<()> {
    let rows: Vec<(Decimal, Decimal)> =
        sqlx::query_as("SELECT qty, received_qty FROM purchase_order_lines WHERE po_id = ?")
            .bind(id)
            .fetch_all(&mut **tx)
            .await?;
    sqlx::query(
        "UPDATE purchase_orders SET status = ?, updated_by = ?, version = version + 1
          WHERE id = ? AND status IN ('APPROVED', 'PARTIAL', 'RECEIVED')",
    )
    .bind(receipt_status(&rows))
    .bind(user_id)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Huỷ một phiếu nhập theo PO: phiếu đảo kho, đảo công nợ (chỉ khi chưa trả / cấn trừ), trừ lại SL đã nhận.
async fn cancel_receipt(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, doc_id)): Path<(u64, u64)>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.receipt.cancel")?;
    require_view(&user)?;
    let mut tx = state.db.begin().await?;
    let po: Option<(String, String, u64)> =
        sqlx::query_as("SELECT code, status, warehouse_id FROM purchase_orders WHERE id = ? FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let (po_code, status, wh) = po.ok_or_else(|| AppError::NotFound("Không tìm thấy đơn mua hàng".into()))?;
    if !warehouse_allowed(&user, wh) {
        return Err(AppError::Forbidden.into());
    }
    if status == "CLOSED" {
        return Err(AppError::Conflict(format!("Đơn {po_code} đã đóng, không huỷ phiếu nhập được")).into());
    }
    let doc: Option<(String,)> = sqlx::query_as(
        "SELECT code FROM stock_documents WHERE id = ? AND source_type = 'PO' AND source_id = ? AND reversal_of_id IS NULL",
    )
    .bind(doc_id)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let (doc_code,) = doc.ok_or_else(|| AppError::NotFound("Phiếu nhập không thuộc đơn mua này".into()))?;

    let debt: Option<(u64, u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, partner_id, credit, open_amount FROM debt_entries
          WHERE side = 'AP' AND doc_type = 'STOCK_RECEIPT' AND doc_id = ? FOR UPDATE",
    )
    .bind(doc_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((_, _, credit, open)) = debt {
        if open < credit {
            return Err(AppError::business(
                "DEBT_SETTLED",
                "Công nợ của phiếu nhập đã được trả / cấn trừ, không huỷ được phiếu",
            )
            .into());
        }
    }

    let (rev_id, rev_code) = reverse_document(&mut tx, doc_id, Some(user.id)).await?;
    let received: Vec<(Option<u64>, Decimal)> =
        sqlx::query_as("SELECT source_line_id, qty FROM stock_document_lines WHERE document_id = ?")
            .bind(doc_id)
            .fetch_all(&mut *tx)
            .await?;
    for (line, qty) in received {
        sqlx::query("UPDATE purchase_order_lines SET received_qty = received_qty - ? WHERE id = ? AND po_id = ?")
            .bind(qty)
            .bind(line)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    refresh_status(&mut tx, id, user.id).await?;

    if let Some((debt_id, partner, credit, _)) = debt {
        let (posting_date, period_id): (NaiveDate, Option<u64>) =
            sqlx::query_as("SELECT posting_date, period_id FROM stock_documents WHERE id = ?")
                .bind(rev_id)
                .fetch_one(&mut *tx)
                .await?;
        // Dòng đảo bên Nợ cấn trừ hết dòng phải trả gốc (đã kiểm chưa trả / cấn trừ gì).
        let rev_debt = add_entry(
            &mut tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "STOCK_RECEIPT",
                doc_id: rev_id,
                doc_code: &rev_code,
                doc_date: posting_date,
                due_date: Some(posting_date),
                debit: credit,
                credit: Decimal::ZERO,
                description: format!("Huỷ phiếu nhập {doc_code}"),
                period_id,
            },
        )
        .await?;
        settle(&mut tx, rev_debt, debt_id, credit, posting_date).await?;
    }
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL_RECEIPT",
        "purchase",
        "purchase_order",
        id,
        Some(&po_code),
        None,
        Some(json!({ "receipt_code": doc_code, "reversal_code": rev_code })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
