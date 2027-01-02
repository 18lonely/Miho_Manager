//! Đơn bán hàng (§5.1, sơ đồ §8.1): Nháp → (Chờ duyệt) → Đã xác nhận (giữ hàng) → Đã xuất hàng (phiếu xuất ghi sổ
//! qua engine kho, chốt giá vốn) → Đang vận chuyển → Đã giao (ghi công nợ phải thu theo bên thu tiền) → Hoàn tất.
//! Giao thất bại: giao lại, hoặc nhập hoàn kho (phiếu đảo phiếu xuất) rồi xuất lại / huỷ.
//! Bảng tính tiền dùng chung `miho_core::pricing`; quy tắc duyệt ở `miho_core::sales`; giữ hàng ở `miho_core::stock`.
//! Chưa có: bút toán (chờ engine hạch toán), thu tiền / hoàn tiền (chờ Sổ quỹ).

use std::collections::{BTreeMap, HashMap};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::{add_entry, payment_status, settle, NewEntry};
use miho_core::inventory::Direction;
use miho_core::journal;
use miho_core::pricing::{calculate, round_dong, CalcError, LineCalc, LineInput, Totals};
use miho_core::returns::exchange_split;
use miho_core::sales::{
    approval_reasons, discount_amount, discount_percent, ApprovalConfig, ApprovalFacts, OrderProfit,
};
use miho_core::sequence::next_number;
use miho_core::stock::{
    open_period, post_document, release, reserve, reverse_document, sequence_for, vn_date, ReserveLine,
};
use miho_core::text::normalize_phone;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{Executor, MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, prefix_pattern, require_version, Page, PageQuery, COUNT_CAP};
use crate::error::{ApiError, ApiResult};
use crate::notify::{self, Note, Scope};
use crate::routes::cash_vouchers::{cancel_in_tx, create_in_tx, AllocReq, VoucherReq};
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, num, opt, text, time, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::price_lists::resolve_price;
use crate::routes::stock_documents::{insert_lines, push_warehouse_scope, vn_day_start, warehouse_allowed, LineReq};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/confirm", post(confirm))
        .route("/{id}/approve", post(approve))
        .route("/{id}/reject", post(reject))
        .route("/{id}/reopen", post(reopen))
        .route("/{id}/ship", post(ship))
        .route("/{id}/handover", post(handover))
        .route("/{id}/deliver", post(deliver))
        .route("/{id}/fail", post(fail))
        .route("/{id}/return-to-stock", post(return_to_stock))
        .route("/{id}/cancel", post(cancel))
        .route("/{id}/costs", post(add_cost))
        .route("/{id}/costs/{cost_id}", put(update_cost).delete(remove_cost))
}

/// Xem đơn: người bán hàng, hoặc thủ kho có quyền ghi sổ phiếu xuất (để xuất kho theo đơn).
fn require_view(user: &AuthUser) -> ApiResult<()> {
    if user.can("sales.order.view") || user.can("inventory.issue.post") {
        Ok(())
    } else {
        Err(AppError::Forbidden.into())
    }
}

/// Phạm vi dữ liệu: Sales (OWN) chỉ thấy đơn mình phụ trách, thủ kho (WAREHOUSE) chỉ thấy kho được gán.
pub fn can_access(user: &AuthUser, warehouse_id: u64, salesperson_id: u64) -> bool {
    warehouse_allowed(user, warehouse_id) && (user.authz.data_scope != DataScope::Own || salesperson_id == user.id)
}

fn can_see_cost(user: &AuthUser) -> bool {
    user.can("sales.order.view_cost")
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

fn conflict() -> AppError {
    AppError::Conflict("Đơn đã được người khác cập nhật, vui lòng tải lại".into())
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    customer_id: Option<u64>,
    channel_id: Option<u64>,
    warehouse_id: Option<u64>,
    salesperson_id: Option<u64>,
    /// Một hoặc nhiều trạng thái, cách nhau dấu phẩy.
    status: Option<String>,
    payment_status: Option<String>,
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
    order_date: DateTime<Utc>,
    customer_name: String,
    shipping_phone: String,
    channel_name: String,
    carrier_name: Option<String>,
    warehouse_name: String,
    salesperson_name: Option<String>,
    status: String,
    payment_status: String,
    approval_status: String,
    collection_method: String,
    total_amount: Decimal,
    paid_amount: Decimal,
    tracking_no: Option<String>,
}

/// `customers`: id KH có tên khớp ô tìm (tra trước trên bảng đối tác, để MySQL gộp được các index khi lọc đơn).
fn push_filters(
    qb: &mut QueryBuilder<'_, MySql>,
    q: &ListQuery,
    user: &AuthUser,
    customers: &[u64],
) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_warehouse_scope(qb, user, "so.warehouse_id");
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND so.salesperson_id = ").push_bind(user.id);
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        // Mã / SĐT / mã vận đơn tìm theo tiền tố (dùng index).
        let p = prefix_pattern(s);
        qb.push(" AND (so.code LIKE ")
            .push_bind(p.clone())
            .push(" OR so.shipping_phone LIKE ")
            .push_bind(p.clone())
            .push(" OR so.tracking_no LIKE ")
            .push_bind(p);
        if !customers.is_empty() {
            qb.push(" OR so.customer_id IN (");
            let mut sep = qb.separated(", ");
            for id in customers {
                sep.push_bind(*id);
            }
            qb.push(")");
        }
        qb.push(")");
    }
    for (col, v) in [
        ("so.customer_id", q.customer_id),
        ("so.channel_id", q.channel_id),
        ("so.warehouse_id", q.warehouse_id),
        ("so.salesperson_id", q.salesperson_id),
    ] {
        if let Some(v) = v {
            qb.push(format!(" AND {col} = ")).push_bind(v);
        }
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
        qb.push(" AND so.status IN (");
        let mut sep = qb.separated(", ");
        for s in statuses {
            sep.push_bind(s);
        }
        qb.push(")");
    }
    if let Some(s) = non_empty(q.payment_status.as_deref()) {
        qb.push(" AND so.payment_status = ").push_bind(s.to_string());
    }
    if let Some(d) = q.from {
        qb.push(" AND so.order_date >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND so.order_date < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    list_filter::push(qb, "sales-orders", q.conditions.as_deref(), user)
}

/// Id khách hàng có tên khớp ô tìm.
async fn customer_ids(state: &AppState, q: &ListQuery) -> ApiResult<Vec<u64>> {
    // Tên KH tìm một phần trên bảng đối tác (nhỏ); để câu con trong OR thì MySQL quét cả bảng đơn.
    Ok(match non_empty(q.q.as_deref()) {
        Some(s) => {
            sqlx::query_scalar("SELECT id FROM partners WHERE is_customer = 1 AND name LIKE ?")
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
    customers: &[u64],
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    // Deferred join: lấy id của trang theo index trước, rồi mới join tên cho đúng các dòng đó.
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT so.id, so.code, so.order_date, c.name AS customer_name, so.shipping_phone, ch.name AS channel_name,
                sc.name AS carrier_name, w.name AS warehouse_name, u.full_name AS salesperson_name, so.status,
                so.payment_status, so.approval_status, so.collection_method, so.total_amount, so.paid_amount, so.tracking_no
         FROM (SELECT so.id FROM sales_orders so",
    );
    push_filters(&mut qb, q, user, customers)?;
    let order =
        list_filter::order_by("sales-orders", q.sort.as_deref(), user, "so.id", "so.order_date DESC, so.id DESC")?;
    qb.push(&order).push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    qb.push(
        ") p JOIN sales_orders so ON so.id = p.id JOIN partners c ON c.id = so.customer_id
         JOIN sales_channels ch ON ch.id = so.channel_id JOIN warehouses w ON w.id = so.warehouse_id
         LEFT JOIN shipping_carriers sc ON sc.id = so.carrier_id LEFT JOIN users u ON u.id = so.salesperson_id",
    );
    qb.push(&order);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    require_view(&user)?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let customers = customer_ids(&state, &q).await?;
    // Bộ lọc chỉ đụng cột của `sales_orders` nên câu đếm và câu lấy id trang không join bảng tên.
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM (SELECT 1 FROM sales_orders so");
    push_filters(&mut c, &q, &user, &customers)?;
    c.push(" LIMIT ").push_bind(COUNT_CAP + 1).push(") t");
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, &customers, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "sales.order").await?;
    let customers = customer_ids(&state, &q).await?;
    let rows = list_rows(&state, &user, &q, &customers, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                time(r.order_date),
                text(r.customer_name),
                text(r.shipping_phone),
                text(r.channel_name),
                text(r.warehouse_name),
                opt(r.salesperson_name),
                names.code("ORDER_STATUS", &r.status),
                names.code("PAYMENT_STATUS", &r.payment_status),
                names.code("COLLECTION_METHOD", &r.collection_method),
                num(Some(r.total_amount)),
                num(Some(r.paid_amount)),
                opt(r.carrier_name),
                opt(r.tracking_no),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Mã đơn",
        "Ngày đặt",
        "Khách hàng",
        "SĐT nhận",
        "Kênh bán",
        "Kho",
        "NV phụ trách",
        "Trạng thái",
        "Thanh toán",
        "Bên thu tiền",
        "Tổng tiền",
        "Đã thu",
        "ĐVVC",
        "Mã vận đơn",
    ];
    list_export::finish("don-ban-hang", "Đơn bán hàng", (q.from, q.to), &columns, &[10, 11], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct HeaderRow {
    id: u64,
    code: String,
    customer_id: u64,
    customer_code: String,
    customer_name: String,
    customer_phone: Option<String>,
    customer_tax_code: Option<String>,
    channel_id: u64,
    channel_name: String,
    carrier_id: Option<u64>,
    carrier_name: Option<String>,
    warehouse_id: u64,
    warehouse_name: String,
    salesperson_id: u64,
    salesperson_name: Option<String>,
    order_date: DateTime<Utc>,
    expected_delivery_date: Option<NaiveDate>,
    receiver_name: String,
    shipping_phone: String,
    shipping_address: String,
    collection_method: String,
    receivable_partner_id: u64,
    receivable_partner_name: String,
    cod_amount: Decimal,
    tracking_no: Option<String>,
    note: Option<String>,
    internal_note: Option<String>,
    status: String,
    payment_status: String,
    approval_status: String,
    subtotal: Decimal,
    order_discount_type: Option<String>,
    order_discount_value: Decimal,
    order_discount_amount: Decimal,
    shipping_fee: Decimal,
    vat_amount: Decimal,
    total_amount: Decimal,
    paid_amount: Decimal,
    returned_amount: Decimal,
    /// Đơn giao đổi: giá trị hàng khách đổi đã nhận về cấn trừ vào đơn.
    #[sqlx(default)]
    exchange_credit: Decimal,
    cogs_amount: Option<Decimal>,
    direct_cost_amount: Decimal,
    due_date: Option<NaiveDate>,
    confirmed_at: Option<DateTime<Utc>>,
    shipped_at: Option<DateTime<Utc>>,
    delivered_at: Option<DateTime<Utc>>,
    completed_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason_id: Option<u64>,
    cancel_note: Option<String>,
    /// Đơn giao đổi: phiếu đổi hàng sinh ra đơn.
    source_return_id: Option<u64>,
    source_return_code: Option<String>,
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
    base_unit_name: Option<String>,
    factor: Decimal,
    qty: Decimal,
    base_qty: Decimal,
    /// GOOD | DEFECTIVE (bán thanh lý hàng lỗi)
    stock_status: String,
    list_price: Decimal,
    unit_price: Decimal,
    discount_type: Option<String>,
    discount_value: Decimal,
    discount_amount: Decimal,
    order_discount_alloc: Decimal,
    taxable_amount: Decimal,
    tax_rate_id: Option<u64>,
    tax_rate: Decimal,
    tax_amount: Decimal,
    line_total: Decimal,
    shipped_qty: Decimal,
    returned_qty: Decimal,
    cogs_amount: Option<Decimal>,
    note: Option<String>,
    /// Tồn khả dụng hàng Tốt tại kho xuất (ĐVT cơ sở, bỏ lô hết hạn); chỉ tính khi đơn chưa giữ hàng.
    #[sqlx(skip)]
    available_qty: Option<Decimal>,
    /// Như `available_qty` nhưng của hàng Lỗi.
    #[sqlx(skip)]
    defective_qty: Option<Decimal>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ReservationOut {
    line_id: u64,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    qty: Decimal,
}

#[derive(Serialize, sqlx::FromRow)]
struct DocOut {
    id: u64,
    code: String,
    doc_date: DateTime<Utc>,
    status: String,
    total_value: Option<Decimal>,
    reversal_of_code: Option<String>,
    line_count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
struct EventOut {
    id: u64,
    event_type: String,
    from_status: Option<String>,
    to_status: Option<String>,
    changes: Option<SqlJson<Value>>,
    user_name: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
struct PaymentOut {
    voucher_id: u64,
    code: String,
    voucher_type: String,
    posting_date: NaiveDate,
    amount: Decimal,
    status: String,
    cash_account_name: String,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: HeaderRow,
    lines: Vec<LineOut>,
    /// Phiếu thu / chi gắn đơn (tiền đặt cọc, thu tiền, hoàn tiền).
    payments: Vec<PaymentOut>,
    reservations: Vec<ReservationOut>,
    documents: Vec<DocOut>,
    events: Vec<EventOut>,
    /// Lý do cần duyệt của lần gửi duyệt gần nhất.
    approval_reasons: Option<SqlJson<Value>>,
    /// Chi phí đơn hàng (quyền `sales.order_cost.view`).
    costs: Vec<CostOut>,
    /// Lãi gộp / lãi ròng khi đơn đã giao (quyền `sales.order.view_cost`).
    profit: Option<OrderProfit>,
}

#[derive(Serialize, sqlx::FromRow)]
struct CostOut {
    id: u64,
    cost_type_id: u64,
    cost_type_name: String,
    partner_id: Option<u64>,
    partner_name: Option<String>,
    amount: Decimal,
    vat_amount: Decimal,
    note: Option<String>,
    /// Phiếu đối soát COD / sàn sinh ra chi phí này (không sửa / xoá trên đơn).
    cod_settlement_code: Option<String>,
    /// Phiếu chi tự lập (chi phí không có đối tượng nhận).
    cash_voucher_id: Option<u64>,
    voucher_code: Option<String>,
    /// Số đã trả / cấn trừ công nợ phải trả của chi phí có đối tượng nhận.
    paid_amount: Option<Decimal>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    require_view(user)?;
    let mut header: HeaderRow = sqlx::query_as(
        "SELECT so.id, so.code, so.customer_id, c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone,
                c.tax_code AS customer_tax_code, so.channel_id, ch.name AS channel_name, so.carrier_id, sc.name AS carrier_name,
                so.warehouse_id, w.name AS warehouse_name, so.salesperson_id, su.full_name AS salesperson_name, so.order_date,
                so.expected_delivery_date, so.receiver_name, so.shipping_phone, so.shipping_address, so.collection_method,
                so.receivable_partner_id, rp.name AS receivable_partner_name, so.cod_amount, so.tracking_no, so.note,
                so.internal_note, so.status, so.payment_status, so.approval_status, so.subtotal, so.order_discount_type,
                so.order_discount_value, so.order_discount_amount, so.shipping_fee, so.vat_amount, so.total_amount,
                so.paid_amount, so.returned_amount, so.cogs_amount, so.direct_cost_amount, so.due_date, so.confirmed_at, so.shipped_at,
                so.delivered_at, so.completed_at, so.cancelled_at, so.cancel_reason_id, so.cancel_note,
                so.source_return_id, xr.code AS source_return_code, cu.full_name AS created_by_name, so.created_at, so.version
           FROM sales_orders so
           LEFT JOIN return_orders xr ON xr.id = so.source_return_id
           JOIN partners c ON c.id = so.customer_id
           JOIN partners rp ON rp.id = so.receivable_partner_id
           JOIN sales_channels ch ON ch.id = so.channel_id
           JOIN warehouses w ON w.id = so.warehouse_id
           LEFT JOIN shipping_carriers sc ON sc.id = so.carrier_id
           LEFT JOIN users su ON su.id = so.salesperson_id
           LEFT JOIN users cu ON cu.id = so.created_by
          WHERE so.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy đơn hàng".into()))?;
    if !can_access(user, header.warehouse_id, header.salesperson_id) {
        return Err(AppError::Forbidden.into());
    }
    if header.source_return_id.is_some() {
        header.exchange_credit = exchange_credit(&state.db, id, header.total_amount).await?;
    }
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.line_no, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, l.unit_id, u.name AS unit_name,
                (SELECT bu.name FROM product_units pu JOIN units bu ON bu.id = pu.unit_id
                  WHERE pu.product_id = p.id AND pu.is_base = 1 LIMIT 1) AS base_unit_name,
                l.factor, l.qty, l.base_qty, l.stock_status, l.list_price, l.unit_price, l.discount_type, l.discount_value, l.discount_amount,
                l.order_discount_alloc, l.taxable_amount, l.tax_rate_id, l.tax_rate, l.tax_amount, l.line_total, l.shipped_qty,
                l.returned_qty, l.cogs_amount, l.note
           FROM sales_order_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units u ON u.id = l.unit_id
          WHERE l.order_id = ? ORDER BY l.line_no",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for l in lines.iter_mut() {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
    }
    if matches!(header.status.as_str(), "DRAFT" | "PENDING_APPROVAL") {
        let today = vn_date(Utc::now());
        for l in lines.iter_mut() {
            let (good, defective): (Option<Decimal>, Option<Decimal>) = sqlx::query_as(
                "SELECT SUM(IF(b.stock_status = 'GOOD', b.qty_on_hand - b.qty_reserved, 0)),
                        SUM(IF(b.stock_status = 'DEFECTIVE', b.qty_on_hand - b.qty_reserved, 0))
                   FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
                  WHERE b.variant_id = ? AND b.warehouse_id = ?
                    AND (lo.exp_date IS NULL OR lo.exp_date >= ?)",
            )
            .bind(l.variant_id)
            .bind(header.warehouse_id)
            .bind(today)
            .fetch_one(&state.db)
            .await?;
            l.available_qty = Some(good.unwrap_or_default());
            l.defective_qty = Some(defective.unwrap_or_default());
        }
    }
    let reservations: Vec<ReservationOut> = sqlx::query_as(
        "SELECT r.source_line_id AS line_id, r.lot_id, lo.lot_no, lo.exp_date, r.qty
           FROM stock_reservations r LEFT JOIN lots lo ON lo.id = r.lot_id
          WHERE r.source_type = 'SO' AND r.source_id = ? AND r.status = 'ACTIVE' ORDER BY r.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let mut documents: Vec<DocOut> = sqlx::query_as(
        "SELECT d.id, d.code, d.doc_date, d.status, d.total_value, r.code AS reversal_of_code,
                (SELECT COUNT(*) FROM stock_document_lines l WHERE l.document_id = d.id) AS line_count
           FROM stock_documents d LEFT JOIN stock_documents r ON r.id = d.reversal_of_id
          WHERE d.source_type = 'SO' AND d.source_id = ? ORDER BY d.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let payments: Vec<PaymentOut> = sqlx::query_as(
        "SELECT v.id AS voucher_id, v.code, v.voucher_type, v.posting_date, a.amount, v.status, ca.name AS cash_account_name
           FROM cash_voucher_allocations a JOIN cash_vouchers v ON v.id = a.voucher_id
           JOIN cash_accounts ca ON ca.id = v.cash_account_id
          WHERE a.doc_type = 'SALES_ORDER' AND a.doc_id = ?
         UNION ALL
         SELECT o.id, o.code, 'OFFSET', o.offset_date, SUM(l.amount), o.status, 'Cấn trừ trả trước'
           FROM debt_offset_lines l JOIN debt_offsets o ON o.id = l.offset_id
           JOIN debt_entries e ON e.id = l.target_entry_id
          WHERE e.doc_type = 'SALES_ORDER' AND e.doc_id = ? GROUP BY o.id
          ORDER BY posting_date, code",
    )
    .bind(id)
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let events: Vec<EventOut> = sqlx::query_as(
        "SELECT e.id, e.event_type, e.from_status, e.to_status, e.changes, u.full_name AS user_name, e.created_at
           FROM sales_order_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.order_id = ? ORDER BY e.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let approval: Option<(SqlJson<Value>,)> = sqlx::query_as(
        "SELECT reasons FROM approval_requests WHERE doc_type = 'SO' AND doc_id = ? ORDER BY id DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    let costs: Vec<CostOut> = if user.can("sales.order_cost.view") {
        sqlx::query_as(
            "SELECT c.id, c.cost_type_id, t.name AS cost_type_name, c.partner_id, p.name AS partner_name, c.amount, c.vat_amount,
                    c.note, cs.code AS cod_settlement_code, c.cash_voucher_id, cv.code AS voucher_code,
                    (SELECT SUM(d.credit - d.open_amount) FROM debt_entries d
                      WHERE d.doc_type = 'ORDER_COST' AND d.doc_id = c.id AND d.credit > 0) AS paid_amount,
                    u.full_name AS created_by_name, c.created_at
               FROM sales_order_costs c JOIN lookup_values t ON t.id = c.cost_type_id
               LEFT JOIN partners p ON p.id = c.partner_id LEFT JOIN users u ON u.id = c.created_by
               LEFT JOIN cod_settlement_lines csl ON csl.id = c.cod_settlement_line_id
               LEFT JOIN cod_settlements cs ON cs.id = csl.settlement_id
               LEFT JOIN cash_vouchers cv ON cv.id = c.cash_voucher_id
              WHERE c.order_id = ? AND c.status = 'POSTED' ORDER BY c.id",
        )
        .bind(id)
        .fetch_all(&state.db)
        .await?
    } else {
        Vec::new()
    };
    let profit = if can_see_cost(user) && matches!(header.status.as_str(), "DELIVERED" | "COMPLETED") {
        Some(order_profit(state, &header).await?)
    } else {
        None
    };
    if !can_see_cost(user) {
        header.cogs_amount = None;
        lines.iter_mut().for_each(|l| l.cogs_amount = None);
    }
    if !can_see_cost(user) && !user.can("inventory.stock.view_value") {
        documents.iter_mut().for_each(|d| d.total_value = None);
    }
    Ok(Detail {
        header,
        lines,
        payments,
        reservations,
        documents,
        events,
        approval_reasons: approval.map(|(r,)| r),
        costs,
        profit,
    })
}

/// Lãi đơn đã giao: trừ phần khách trả / đổi lại đã hoàn tất (doanh thu chưa VAT và giá vốn của phiếu nhập hoàn).
async fn order_profit(state: &AppState, h: &HeaderRow) -> ApiResult<OrderProfit> {
    let (returned_revenue,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(rl.line_total - rl.tax_amount), 0)
           FROM return_order_lines rl JOIN return_orders r ON r.id = rl.return_id
          WHERE r.origin_type = 'SO' AND r.origin_id = ? AND r.status = 'COMPLETED' AND rl.direction = 'IN'",
    )
    .bind(h.id)
    .fetch_one(&state.db)
    .await?;
    let (returned_cogs,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(d.total_value), 0)
           FROM return_orders r JOIN stock_documents d ON d.id = r.stock_document_id
          WHERE r.origin_type = 'SO' AND r.origin_id = ? AND r.status = 'COMPLETED' AND r.return_type IN ('CUSTOMER_RETURN', 'EXCHANGE')",
    )
    .bind(h.id)
    .fetch_one(&state.db)
    .await?;
    Ok(OrderProfit::new(
        h.subtotal - h.order_discount_amount,
        h.shipping_fee,
        returned_revenue,
        h.cogs_amount.unwrap_or_default(),
        returned_cogs,
        h.direct_cost_amount,
    ))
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
struct SoLineReq {
    variant_id: u64,
    unit_id: u64,
    qty: Decimal,
    /// GOOD | DEFECTIVE: lấy hàng Lỗi để bán thanh lý (đơn luôn phải duyệt).
    #[serde(default = "good")]
    stock_status: String,
    /// Bỏ trống = giá theo bảng giá / niêm yết. Khác giá đó cần quyền `sales.order.price_override`.
    unit_price: Option<Decimal>,
    /// PERCENT | AMOUNT
    discount_type: Option<String>,
    #[serde(default)]
    discount_value: Decimal,
    tax_rate_id: Option<u64>,
    note: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct SoReq {
    customer_id: u64,
    channel_id: u64,
    carrier_id: Option<u64>,
    warehouse_id: u64,
    salesperson_id: Option<u64>,
    order_date: Option<DateTime<Utc>>,
    expected_delivery_date: Option<NaiveDate>,
    /// Bỏ trống thì lấy theo khách hàng.
    receiver_name: Option<String>,
    shipping_phone: Option<String>,
    shipping_address: Option<String>,
    /// DIRECT | COD | MARKETPLACE
    collection_method: Option<String>,
    /// Số tiền ĐVVC thu hộ; bỏ trống = tổng thanh toán.
    cod_amount: Option<Decimal>,
    tracking_no: Option<String>,
    note: Option<String>,
    internal_note: Option<String>,
    order_discount_type: Option<String>,
    #[serde(default)]
    order_discount_value: Decimal,
    #[serde(default)]
    shipping_fee: Decimal,
    #[serde(default)]
    lines: Vec<SoLineReq>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

fn good() -> String {
    "GOOD".into()
}

fn check_discount(e: &mut BTreeMap<String, Vec<String>>, field: &str, kind: &Option<String>, value: Decimal) {
    match kind.as_deref() {
        None | Some("AMOUNT") => {}
        Some("PERCENT") if value > Decimal::ONE_HUNDRED => err(e, field, "Chiết khấu không quá 100%"),
        Some("PERCENT") => {}
        Some(_) => err(e, field, "Kiểu chiết khấu không hợp lệ"),
    }
    if value.is_sign_negative() {
        err(e, field, "Chiết khấu không được âm");
    }
}

/// Kiểm tra không cần CSDL, chuẩn hoá chuỗi ngay trên request.
fn validate(req: &mut SoReq) -> Result<(), AppError> {
    let mut e = BTreeMap::new();
    if req.customer_id == 0 {
        err(&mut e, "customer_id", "Chọn khách hàng");
    }
    if req.channel_id == 0 {
        err(&mut e, "channel_id", "Chọn kênh bán");
    }
    if req.warehouse_id == 0 {
        err(&mut e, "warehouse_id", "Chọn kho xuất");
    }
    for s in
        [&mut req.receiver_name, &mut req.shipping_address, &mut req.tracking_no, &mut req.note, &mut req.internal_note]
    {
        *s = non_empty(s.as_deref()).map(str::to_string);
    }
    if let Some(p) = non_empty(req.shipping_phone.as_deref()) {
        match normalize_phone(p) {
            Some(n) => req.shipping_phone = Some(n),
            None => err(&mut e, "shipping_phone", "Số điện thoại không hợp lệ (10 số, bắt đầu bằng 0)"),
        }
    } else {
        req.shipping_phone = None;
    }
    let method = req.collection_method.get_or_insert_with(|| "DIRECT".into());
    if !matches!(method.as_str(), "DIRECT" | "COD" | "MARKETPLACE") {
        err(&mut e, "collection_method", "Bên thu tiền không hợp lệ");
    }
    if req.cod_amount.is_some_and(|c| c.is_sign_negative()) {
        err(&mut e, "cod_amount", "Tiền COD không được âm");
    }
    let order_date = *req.order_date.get_or_insert_with(Utc::now);
    if req.expected_delivery_date.is_some_and(|d| d < vn_date(order_date)) {
        err(&mut e, "expected_delivery_date", "Ngày giao dự kiến không được trước ngày đặt");
    }
    check_discount(&mut e, "order_discount_value", &req.order_discount_type, req.order_discount_value);
    if req.shipping_fee.is_sign_negative() {
        err(&mut e, "shipping_fee", "Phí vận chuyển không được âm");
    }
    if req.lines.is_empty() {
        err(&mut e, "lines", "Nhập ít nhất một dòng hàng");
    }
    for (i, l) in req.lines.iter_mut().enumerate() {
        if l.qty <= Decimal::ZERO {
            err(&mut e, &format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0");
        }
        if !matches!(l.stock_status.as_str(), "GOOD" | "DEFECTIVE") {
            err(&mut e, &format!("lines[{i}].stock_status"), "Tình trạng phải là Tốt hoặc Lỗi");
        }
        if l.unit_price.is_some_and(|p| p.is_sign_negative()) {
            err(&mut e, &format!("lines[{i}].unit_price"), "Đơn giá không được âm");
        }
        check_discount(&mut e, &format!("lines[{i}].discount_value"), &l.discount_type, l.discount_value);
        l.note = non_empty(l.note.as_deref()).map(str::to_string);
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e))
    }
}

struct PreparedLine {
    factor: Decimal,
    list_price: Decimal,
    unit_price: Decimal,
    tax_rate: Decimal,
    calc: LineCalc,
}

/// Đơn đã kiểm danh mục và tính tiền xong, sẵn sàng ghi.
struct Prepared {
    salesperson_id: u64,
    receiver_name: String,
    shipping_phone: String,
    shipping_address: String,
    receivable_partner_id: u64,
    cod_amount: Decimal,
    order_discount_amount: Decimal,
    totals: Totals,
    total: Decimal,
    lines: Vec<PreparedLine>,
}

/// Kiểm khách hàng, kênh, ĐVVC, kho, NV, ĐVT, thuế suất; lấy giá theo bảng giá; tính tiền theo §5.1.3.
async fn prepare(state: &AppState, user: &AuthUser, req: &SoReq) -> ApiResult<Prepared> {
    let db = &state.db;
    let customer: Option<(String, Option<String>, Option<String>, Option<u64>)> = sqlx::query_as(
        "SELECT name, phone, address, owner_user_id FROM partners WHERE id = ? AND is_customer = 1 AND status = 'ACTIVE'",
    )
    .bind(req.customer_id)
    .fetch_optional(db)
    .await?;
    let (c_name, c_phone, c_address, c_owner) =
        customer.ok_or_else(|| AppError::field("customer_id", "Khách hàng không hợp lệ"))?;
    let own = user.authz.data_scope == DataScope::Own;
    if own && c_owner != Some(user.id) {
        return Err(AppError::field("customer_id", "Bạn chỉ tạo đơn cho khách hàng mình phụ trách").into());
    }
    let channel: Option<(Option<u64>,)> =
        sqlx::query_as("SELECT partner_id FROM sales_channels WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
            .bind(req.channel_id)
            .fetch_optional(db)
            .await?;
    let (channel_partner,) = channel.ok_or_else(|| AppError::field("channel_id", "Kênh bán không hợp lệ"))?;
    let carrier_partner = match req.carrier_id {
        Some(cid) => {
            let r: Option<(Option<u64>,)> = sqlx::query_as(
                "SELECT partner_id FROM shipping_carriers WHERE id = ? AND is_active = 1 AND deleted_at IS NULL",
            )
            .bind(cid)
            .fetch_optional(db)
            .await?;
            r.ok_or_else(|| AppError::field("carrier_id", "Đơn vị vận chuyển không hợp lệ"))?.0
        }
        None => None,
    };
    let wh: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM warehouses WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
            .bind(req.warehouse_id)
            .fetch_optional(db)
            .await?;
    if wh.is_none() {
        return Err(AppError::field("warehouse_id", "Kho xuất không hợp lệ").into());
    }
    if !warehouse_allowed(user, req.warehouse_id) {
        return Err(AppError::field("warehouse_id", "Bạn không được gán kho này").into());
    }
    let salesperson_id = if own { user.id } else { req.salesperson_id.or(c_owner).unwrap_or(user.id) };
    let sp: Option<(u64,)> = sqlx::query_as("SELECT id FROM users WHERE id = ? AND status = 'ACTIVE'")
        .bind(salesperson_id)
        .fetch_optional(db)
        .await?;
    if sp.is_none() {
        return Err(AppError::field("salesperson_id", "Nhân viên phụ trách không hợp lệ").into());
    }

    let method = req.collection_method.as_deref().unwrap_or("DIRECT");
    let receivable_partner_id = match method {
        "COD" => carrier_partner.ok_or_else(|| {
            AppError::field("carrier_id", "Đơn COD cần chọn ĐVVC đã gắn đối tác công nợ COD (Danh mục ĐVVC)")
        })?,
        "MARKETPLACE" => channel_partner.ok_or_else(|| {
            AppError::field("channel_id", "Đơn sàn thu hộ cần kênh bán đã gắn đối tác sàn (Danh mục kênh bán)")
        })?,
        _ => req.customer_id,
    };
    let receiver_name = req.receiver_name.clone().unwrap_or(c_name);
    let shipping_phone =
        req.shipping_phone.clone().or(c_phone).ok_or_else(|| AppError::field("shipping_phone", "Nhập SĐT liên hệ"))?;
    let shipping_address = req
        .shipping_address
        .clone()
        .or(c_address)
        .ok_or_else(|| AppError::field("shipping_address", "Nhập địa chỉ giao hàng"))?;

    let order_day = vn_date(req.order_date.unwrap_or_else(Utc::now));
    let override_ok = user.can("sales.order.price_override");
    let mut inputs = Vec::with_capacity(req.lines.len());
    let mut meta = Vec::with_capacity(req.lines.len());
    for (i, l) in req.lines.iter().enumerate() {
        let factor: Option<(Decimal,)> = sqlx::query_as(
            "SELECT pu.factor FROM product_variants v JOIN product_units pu ON pu.product_id = v.product_id AND pu.unit_id = ?
              WHERE v.id = ?",
        )
        .bind(l.unit_id)
        .bind(l.variant_id)
        .fetch_optional(db)
        .await?;
        let (factor,) = factor
            .ok_or_else(|| AppError::field(&format!("lines[{i}].unit_id"), "ĐVT không thuộc sản phẩm của SKU"))?;
        let tax_rate = match l.tax_rate_id {
            Some(t) => {
                let r: Option<(Decimal,)> =
                    sqlx::query_as("SELECT rate FROM tax_rates WHERE id = ?").bind(t).fetch_optional(db).await?;
                r.ok_or_else(|| AppError::field(&format!("lines[{i}].tax_rate_id"), "Thuế suất không hợp lệ"))?.0
            }
            None => Decimal::ZERO,
        };
        let (list, _, _) = resolve_price(db, Some(req.customer_id), l.variant_id, l.unit_id, order_day).await?;
        let list_price = list.round_dp(2);
        let unit_price = l.unit_price.map(|p| p.round_dp(2)).unwrap_or(list_price);
        if unit_price != list_price && !override_ok {
            return Err(AppError::field(
                &format!("lines[{i}].unit_price"),
                "Bạn không có quyền sửa đơn giá khác bảng giá",
            )
            .into());
        }
        let gross = round_dong(l.qty * unit_price);
        let discount = discount_amount(l.discount_type.as_deref(), l.discount_value, gross);
        inputs.push(LineInput { qty: l.qty, unit_price, discount, tax_rate });
        meta.push((factor, list_price, unit_price, tax_rate));
    }
    let subtotal: Decimal = inputs.iter().map(|l| round_dong(l.qty * l.unit_price) - round_dong(l.discount)).sum();
    let order_discount_amount = discount_amount(req.order_discount_type.as_deref(), req.order_discount_value, subtotal);
    let (calc, totals) = calculate(&inputs, order_discount_amount).map_err(|e| match e {
        CalcError::LineDiscount(i) => {
            AppError::field(&format!("lines[{i}].discount_value"), "Chiết khấu dòng lớn hơn thành tiền")
        }
        CalcError::OrderDiscount => AppError::field("order_discount_value", "Chiết khấu toàn đơn lớn hơn tạm tính"),
    })?;
    let total = totals.total + round_dong(req.shipping_fee);
    let cod_amount = if method == "COD" { round_dong(req.cod_amount.unwrap_or(total)) } else { Decimal::ZERO };
    if cod_amount > total {
        return Err(AppError::field("cod_amount", "Tiền COD không được lớn hơn tổng thanh toán").into());
    }
    let lines = meta
        .into_iter()
        .zip(calc)
        .map(|((factor, list_price, unit_price, tax_rate), calc)| PreparedLine {
            factor,
            list_price,
            unit_price,
            tax_rate,
            calc,
        })
        .collect();
    Ok(Prepared {
        salesperson_id,
        receiver_name,
        shipping_phone,
        shipping_address,
        receivable_partner_id,
        cod_amount,
        order_discount_amount: totals.order_discount,
        totals,
        total,
        lines,
    })
}

/// Ghi thông tin chung, các dòng và tổng tiền của đơn nháp.
async fn write_order(tx: &mut Tx<'_>, id: u64, req: &SoReq, p: &Prepared) -> ApiResult<()> {
    sqlx::query(
        "UPDATE sales_orders SET customer_id = ?, channel_id = ?, carrier_id = ?, warehouse_id = ?, salesperson_id = ?,
                order_date = ?, expected_delivery_date = ?, receiver_name = ?, shipping_phone = ?, shipping_address = ?,
                collection_method = ?, receivable_partner_id = ?, cod_amount = ?, tracking_no = ?, note = ?, internal_note = ?,
                subtotal = ?, order_discount_type = ?, order_discount_value = ?, order_discount_amount = ?, shipping_fee = ?,
                vat_amount = ?, total_amount = ?
          WHERE id = ?",
    )
    .bind(req.customer_id)
    .bind(req.channel_id)
    .bind(req.carrier_id)
    .bind(req.warehouse_id)
    .bind(p.salesperson_id)
    .bind(req.order_date)
    .bind(req.expected_delivery_date)
    .bind(&p.receiver_name)
    .bind(&p.shipping_phone)
    .bind(&p.shipping_address)
    .bind(&req.collection_method)
    .bind(p.receivable_partner_id)
    .bind(p.cod_amount)
    .bind(&req.tracking_no)
    .bind(&req.note)
    .bind(&req.internal_note)
    .bind(p.totals.subtotal)
    .bind(&req.order_discount_type)
    .bind(req.order_discount_value)
    .bind(p.order_discount_amount)
    .bind(round_dong(req.shipping_fee))
    .bind(p.totals.tax)
    .bind(p.total)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    sqlx::query("DELETE FROM sales_order_lines WHERE order_id = ?").bind(id).execute(&mut **tx).await?;
    for (i, (l, pl)) in req.lines.iter().zip(&p.lines).enumerate() {
        sqlx::query(
            "INSERT INTO sales_order_lines (order_id, line_no, variant_id, unit_id, factor, qty, base_qty, stock_status, list_price, unit_price,
                                            discount_type, discount_value, discount_amount, order_discount_alloc, taxable_amount,
                                            tax_rate_id, tax_rate, tax_amount, line_total, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(i as i32 + 1)
        .bind(l.variant_id)
        .bind(l.unit_id)
        .bind(pl.factor)
        .bind(l.qty)
        .bind((l.qty * pl.factor).round_dp(4))
        .bind(&l.stock_status)
        .bind(pl.list_price)
        .bind(pl.unit_price)
        .bind(&l.discount_type)
        .bind(l.discount_value)
        .bind(pl.calc.gross - pl.calc.net)
        .bind(pl.calc.order_discount)
        .bind(pl.calc.taxable)
        .bind(l.tax_rate_id)
        .bind(pl.tax_rate)
        .bind(pl.calc.tax)
        .bind(pl.calc.total)
        .bind(&l.note)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

pub(crate) async fn event(
    tx: &mut Tx<'_>,
    id: u64,
    kind: &str,
    from: Option<&str>,
    to: Option<&str>,
    changes: Option<Value>,
    user: u64,
) -> ApiResult<()> {
    sqlx::query(
        "INSERT INTO sales_order_events (order_id, event_type, from_status, to_status, changes, user_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(kind)
    .bind(from)
    .bind(to)
    .bind(changes.map(SqlJson))
    .bind(user)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<SoReq>) -> ApiResult<Json<Detail>> {
    user.require("sales.order.create")?;
    validate(&mut req)?;
    let p = prepare(&state, &user, &req).await?;
    let mut tx = state.db.begin().await?;
    let code = next_number(&mut tx, "SALES_ORDER").await?;
    let id = sqlx::query(
        "INSERT INTO sales_orders (code, customer_id, channel_id, warehouse_id, salesperson_id, order_date, receiver_name,
                                   shipping_phone, shipping_address, receivable_partner_id, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, '', '', '', ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.customer_id)
    .bind(req.channel_id)
    .bind(req.warehouse_id)
    .bind(p.salesperson_id)
    .bind(req.order_date)
    .bind(p.receivable_partner_id)
    .bind(user.id)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    write_order(&mut tx, id, &req, &p).await?;
    event(&mut tx, id, "CREATE", None, Some("DRAFT"), None, user.id).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "sales", "sales_order", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Sửa khi còn Nháp / Chờ duyệt; sửa đơn đang chờ duyệt đưa về Nháp (huỷ yêu cầu duyệt).
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<SoReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.update")?;
    validate(&mut req)?;
    let before = load_detail(&state, &user, id).await?;
    if !matches!(before.header.status.as_str(), "DRAFT" | "PENDING_APPROVAL") {
        return Err(AppError::Conflict(format!("Đơn {} đã xác nhận, mở lại về Nháp để sửa", before.header.code)).into());
    }
    let p = prepare(&state, &user, &req).await?;
    let version = require_version(req.version)?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "UPDATE sales_orders SET status = 'DRAFT', approval_status = 'NONE', updated_by = ?, version = version + 1
          WHERE id = ? AND version = ? AND status IN ('DRAFT', 'PENDING_APPROVAL')",
    )
    .bind(user.id)
    .bind(id)
    .bind(version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(conflict().into());
    }
    sqlx::query(
        "UPDATE approval_requests SET status = 'CANCELLED' WHERE doc_type = 'SO' AND doc_id = ? AND status = 'PENDING'",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    write_order(&mut tx, id, &req, &p).await?;
    event(&mut tx, id, "UPDATE", Some(&before.header.status), Some("DRAFT"), None, user.id).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "sales",
        "sales_order",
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
    user.require("sales.order.delete")?;
    let before = load_detail(&state, &user, id).await?;
    if let Some(code) = &before.header.source_return_code {
        return Err(AppError::Conflict(format!(
            "Đơn giao đổi của phiếu {code} không xoá được; huỷ phiếu đổi hàng hoặc huỷ đơn"
        ))
        .into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT id FROM sales_orders WHERE id = ? FOR UPDATE").bind(id).execute(&mut *tx).await?;
    // Phiếu thu / chi (kể cả nháp) đã gắn vào đơn: xoá đơn sẽ để lại dòng cấn trừ mồ côi, phiếu không huỷ được.
    let (paid,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM cash_voucher_allocations a JOIN cash_vouchers v ON v.id = a.voucher_id
          WHERE a.doc_type = 'SALES_ORDER' AND a.doc_id = ? AND v.status <> 'CANCELLED'",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if paid > 0 {
        return Err(AppError::business(
            "ORDER_HAS_PAYMENT",
            "Đơn đã có phiếu thu / chi gắn vào, không xoá được; hãy huỷ đơn",
        )
        .into());
    }
    let n = sqlx::query("DELETE FROM sales_orders WHERE id = ? AND status = 'DRAFT'")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Chỉ xoá được đơn ở trạng thái Nháp".into()).into());
    }
    sqlx::query("DELETE FROM approval_requests WHERE doc_type = 'SO' AND doc_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "sales",
        "sales_order",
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

#[derive(sqlx::FromRow)]
struct Locked {
    code: String,
    status: String,
    customer_id: u64,
    warehouse_id: u64,
    salesperson_id: u64,
    collection_method: String,
    receivable_partner_id: u64,
    subtotal: Decimal,
    order_discount_amount: Decimal,
    total_amount: Decimal,
    cod_amount: Decimal,
    paid_amount: Decimal,
}

/// Khoá đơn trong giao dịch, kiểm phạm vi dữ liệu và trạng thái hiện tại.
async fn lock(tx: &mut Tx<'_>, user: &AuthUser, id: u64, allowed: &[&str]) -> ApiResult<Locked> {
    let o: Locked = sqlx::query_as(
        "SELECT code, status, customer_id, warehouse_id, salesperson_id, collection_method, receivable_partner_id, subtotal,
                order_discount_amount, total_amount, cod_amount, paid_amount
           FROM sales_orders WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy đơn hàng".into()))?;
    if !can_access(user, o.warehouse_id, o.salesperson_id) {
        return Err(AppError::Forbidden.into());
    }
    if !allowed.contains(&o.status.as_str()) {
        return Err(AppError::Conflict(format!("Đơn {} đang ở trạng thái không cho phép thao tác này", o.code)).into());
    }
    Ok(o)
}

/// Đổi trạng thái (kèm các cột khác trong `extra`, dạng `col = NOW(3)`), ghi lịch sử đơn và nhật ký hoạt động.
#[allow(clippy::too_many_arguments)]
async fn set_status(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    id: u64,
    o: &Locked,
    to: &str,
    extra: &str,
    action: &str,
    changes: Option<Value>,
) -> ApiResult<()> {
    sqlx::query(&format!(
        "UPDATE sales_orders SET status = ?{extra}, updated_by = ?, version = version + 1 WHERE id = ?"
    ))
    .bind(to)
    .bind(user.id)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    event(tx, id, action, Some(&o.status), Some(to), changes.clone(), user.id).await?;
    log_change(
        &mut **tx,
        &user.actor,
        action,
        "sales",
        "sales_order",
        id,
        Some(&o.code),
        Some(json!({ "status": o.status })),
        Some(json!({ "status": to, "changes": changes })),
    )
    .await?;
    Ok(())
}

/// Ngưỡng duyệt trong `system_settings.sales_approval`; giá trị null = quy tắc chưa áp dụng.
async fn approval_config(tx: &mut Tx<'_>) -> ApiResult<ApprovalConfig> {
    let row: Option<(Option<Decimal>, Option<Decimal>, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.max_discount_percent')), 'null') AS DECIMAL(19,4)),
                CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.order_amount_threshold')), 'null') AS DECIMAL(19,2)),
                JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.check_credit_limit')) <> 'false',
                JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.check_below_cost')) <> 'false'
           FROM system_settings WHERE setting_key = 'sales_approval'",
    )
    .fetch_optional(&mut **tx)
    .await?;
    let (max, threshold, credit, below) = row.unwrap_or((None, None, None, None));
    Ok(ApprovalConfig {
        max_discount_percent: max,
        order_amount_threshold: threshold,
        check_credit_limit: credit.unwrap_or(1) != 0,
        check_below_cost: below.unwrap_or(1) != 0,
    })
}

/// Các quy tắc duyệt mà đơn vi phạm (§5.1.4): bán hàng lỗi, CK vượt %, dư nợ + đơn > hạn mức, giá dưới giá vốn, tổng đơn lớn.
async fn check_approval(tx: &mut Tx<'_>, id: u64, o: &Locked) -> ApiResult<Vec<(&'static str, String)>> {
    let cfg = approval_config(tx).await?;
    // (SKU, thành tiền, CK dòng, giá tính thuế, SL cơ sở, đơn giá vốn hiện tại, lấy hàng lỗi)
    let lines: Vec<(String, Decimal, Decimal, Decimal, Decimal, Option<Decimal>, bool)> = sqlx::query_as(
        "SELECT v.sku, l.discount_amount + l.taxable_amount + l.order_discount_alloc, l.discount_amount, l.taxable_amount,
                l.base_qty, ac.unit_cost, l.stock_status = 'DEFECTIVE'
           FROM sales_order_lines l JOIN product_variants v ON v.id = l.variant_id
           LEFT JOIN avg_costs ac ON ac.variant_id = l.variant_id
          WHERE l.order_id = ? ORDER BY l.line_no",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    let mut facts = ApprovalFacts { total: o.total_amount, ..Default::default() };
    facts.max_discount_percent = discount_percent(o.order_discount_amount, o.subtotal);
    for (sku, gross, discount, taxable, base_qty, cost, defective) in &lines {
        if *defective {
            facts.defective_skus.push(sku.clone());
        }
        facts.max_discount_percent = facts.max_discount_percent.max(discount_percent(*discount, *gross));
        if let Some(cost) = cost.filter(|c| *c > Decimal::ZERO) {
            if !base_qty.is_zero() && *taxable / *base_qty < cost {
                facts.below_cost_skus.push(sku.clone());
            }
        }
    }
    if o.collection_method == "DIRECT" {
        let (limit,): (Option<Decimal>,) = sqlx::query_as("SELECT credit_limit FROM partners WHERE id = ?")
            .bind(o.customer_id)
            .fetch_one(&mut **tx)
            .await?;
        if let Some(limit) = limit {
            let (outstanding,): (Option<Decimal>,) = sqlx::query_as(
                "SELECT SUM(CASE WHEN debit > 0 THEN open_amount ELSE -open_amount END) FROM debt_entries
                  WHERE partner_id = ? AND side = 'AR'",
            )
            .bind(o.customer_id)
            .fetch_one(&mut **tx)
            .await?;
            facts.credit = Some((limit, outstanding.unwrap_or_default()));
        }
    }
    Ok(approval_reasons(&cfg, &facts))
}

/// Giữ hàng cho mọi dòng của đơn tại kho xuất.
async fn reserve_order(tx: &mut Tx<'_>, id: u64, wh: u64) -> ApiResult<()> {
    let rows: Vec<(u64, u64, Decimal, String)> = sqlx::query_as(
        "SELECT id, variant_id, base_qty, stock_status FROM sales_order_lines WHERE order_id = ? ORDER BY line_no",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    let lines: Vec<ReserveLine> = rows
        .into_iter()
        .map(|(line_id, variant_id, base_qty, stock_status)| ReserveLine {
            line_id,
            variant_id,
            base_qty,
            stock_status,
        })
        .collect();
    reserve(tx, "SO", id, wh, &lines).await?;
    Ok(())
}

/// Xác nhận đơn nháp: vi phạm quy tắc duyệt thì chuyển Chờ duyệt; không thì giữ hàng → Đã xác nhận.
async fn confirm(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.order.confirm")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["DRAFT"]).await?;
    let reasons = check_approval(&mut tx, id, &o).await?;
    let notified = if reasons.is_empty() {
        reserve_order(&mut tx, id, o.warehouse_id).await?;
        set_status(&mut tx, &user, id, &o, "CONFIRMED", ", confirmed_at = NOW(3)", "CONFIRM", None).await?;
        notify_to_issue(&mut tx, &user, id, &o).await?
    } else {
        let list: Vec<Value> = reasons.iter().map(|(code, msg)| json!({ "rule": code, "message": msg })).collect();
        sqlx::query("INSERT INTO approval_requests (doc_type, doc_id, reasons, requested_by) VALUES ('SO', ?, ?, ?)")
            .bind(id)
            .bind(SqlJson(&list))
            .bind(user.id)
            .execute(&mut *tx)
            .await?;
        set_status(
            &mut tx,
            &user,
            id,
            &o,
            "PENDING_APPROVAL",
            ", approval_status = 'PENDING'",
            "SUBMIT",
            Some(json!({ "reasons": list })),
        )
        .await?;
        let note = Note {
            kind: "SO_PENDING_APPROVAL",
            title: format!("Đơn {} chờ duyệt", o.code),
            body: Some(reasons.iter().map(|(_, msg)| msg.as_str()).collect::<Vec<_>>().join("; ")),
            link: Some(format!("/sales/orders?open={id}")),
        };
        notify::to_permission(
            &mut tx,
            "sales.order.approve",
            Scope::Warehouse(o.warehouse_id),
            true,
            Some(user.id),
            &note,
        )
        .await?
    };
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Đơn vừa xác nhận / duyệt: báo người xuất kho của kho xuất (không gửi ADMIN để tránh làm phiền).
async fn notify_to_issue(tx: &mut Tx<'_>, user: &AuthUser, id: u64, o: &Locked) -> ApiResult<Vec<u64>> {
    let note = Note {
        kind: "SO_TO_ISSUE",
        title: format!("Đơn {} chờ xuất kho", o.code),
        body: None,
        link: Some(format!("/sales/orders?open={id}")),
    };
    Ok(notify::to_permission(tx, "inventory.issue.post", Scope::Warehouse(o.warehouse_id), false, Some(user.id), &note)
        .await?)
}

/// Báo người gửi duyệt kết quả duyệt / từ chối đơn.
async fn notify_requester(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    id: u64,
    o: &Locked,
    approved: bool,
    comment: Option<&str>,
) -> ApiResult<Vec<u64>> {
    let requester: Option<(Option<u64>,)> = sqlx::query_as(
        "SELECT requested_by FROM approval_requests WHERE doc_type = 'SO' AND doc_id = ? ORDER BY id DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(to) = requester.and_then(|r| r.0).filter(|&u| u != user.id) else { return Ok(Vec::new()) };
    let note = Note {
        kind: if approved { "SO_APPROVED" } else { "SO_REJECTED" },
        title: format!("Đơn {} {}", o.code, if approved { "đã được duyệt" } else { "bị từ chối duyệt" }),
        body: comment.map(str::to_string),
        link: Some(format!("/sales/orders?open={id}")),
    };
    Ok(notify::send(tx, vec![to], &note).await?)
}

#[derive(Deserialize)]
struct CommentReq {
    comment: Option<String>,
}

async fn decide(tx: &mut Tx<'_>, id: u64, status: &str, user: u64, comment: Option<&str>) -> ApiResult<()> {
    sqlx::query(
        "UPDATE approval_requests SET status = ?, decided_by = ?, decided_at = NOW(3), comment = ?
          WHERE doc_type = 'SO' AND doc_id = ? AND status = 'PENDING'",
    )
    .bind(status)
    .bind(user)
    .bind(comment)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Duyệt đơn chờ duyệt: giữ hàng → Đã xác nhận (thiếu hàng thì không duyệt được).
async fn approve(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<CommentReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.approve")?;
    let comment = body.comment;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["PENDING_APPROVAL"]).await?;
    decide(&mut tx, id, "APPROVED", user.id, non_empty(comment.as_deref())).await?;
    reserve_order(&mut tx, id, o.warehouse_id).await?;
    let mut notified = notify_requester(&mut tx, &user, id, &o, true, non_empty(comment.as_deref())).await?;
    notified.extend(notify_to_issue(&mut tx, &user, id, &o).await?);
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "CONFIRMED",
        ", approval_status = 'APPROVED', confirmed_at = NOW(3)",
        "APPROVE",
        comment.map(|c| json!({ "comment": c })),
    )
    .await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<CommentReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.approve")?;
    let comment = body.comment;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["PENDING_APPROVAL"]).await?;
    decide(&mut tx, id, "REJECTED", user.id, non_empty(comment.as_deref())).await?;
    let notified = notify_requester(&mut tx, &user, id, &o, false, non_empty(comment.as_deref())).await?;
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "DRAFT",
        ", approval_status = 'REJECTED'",
        "REJECT",
        comment.map(|c| json!({ "comment": c })),
    )
    .await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Mở lại đơn đã xác nhận để sửa: nhả giữ hàng, về Nháp (xác nhận lại sẽ xét duyệt lại).
async fn reopen(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.order.update")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["CONFIRMED"]).await?;
    release(&mut tx, "SO", id, "RELEASED").await?;
    set_status(&mut tx, &user, id, &o, "DRAFT", ", approval_status = 'NONE', confirmed_at = NULL", "REOPEN", None)
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- xuất kho

#[derive(Deserialize, Serialize)]
struct ShipLineReq {
    order_line_id: u64,
    /// Số lượng theo ĐVT cơ sở.
    qty: Decimal,
    lot_id: Option<u64>,
    #[serde(default)]
    serial_nos: Vec<String>,
}

#[derive(Deserialize, Serialize)]
struct ShipReq {
    note: Option<String>,
    /// Lô / serial thủ kho chọn; một dòng đơn có thể tách nhiều lô. Dòng không theo dõi lô / serial có thể bỏ qua.
    #[serde(default)]
    lines: Vec<ShipLineReq>,
}

#[derive(sqlx::FromRow)]
struct ShipLine {
    id: u64,
    variant_id: u64,
    qty: Decimal,
    base_qty: Decimal,
    shipped_qty: Decimal,
    stock_status: String,
    sku: String,
    tracking_type: String,
    base_unit_id: Option<u64>,
}

async fn order_lines(tx: &mut Tx<'_>, id: u64) -> ApiResult<Vec<ShipLine>> {
    Ok(sqlx::query_as(
        "SELECT l.id, l.variant_id, l.qty, l.base_qty, l.shipped_qty, l.stock_status, v.sku, p.tracking_type,
                (SELECT pu.unit_id FROM product_units pu WHERE pu.product_id = p.id AND pu.is_base = 1 LIMIT 1) AS base_unit_id
           FROM sales_order_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
          WHERE l.order_id = ? ORDER BY l.line_no FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?)
}

/// Xuất kho cho đơn đã xác nhận (hoặc giao thất bại đã nhập hoàn kho): nhả giữ hàng, tạo phiếu xuất bán ghi sổ ngay
/// (trừ tồn, chốt giá vốn theo lô / serial thủ kho chọn), cập nhật giá vốn dòng đơn → Đã xuất hàng.
async fn ship(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ShipReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.issue.create")?;
    user.require("inventory.issue.post")?;
    require_view(&user)?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["CONFIRMED", "DELIVERY_FAILED"]).await?;
    let lines = order_lines(&mut tx, id).await?;
    if o.status == "DELIVERY_FAILED" && lines.iter().any(|l| l.shipped_qty > Decimal::ZERO) {
        return Err(AppError::business(
            "ORDER_NOT_RETURNED",
            "Hàng của đơn chưa nhập hoàn kho, hãy giao lại hoặc nhập hoàn trước",
        )
        .into());
    }

    let mut e = BTreeMap::new();
    let mut picked: HashMap<u64, Decimal> = HashMap::new();
    let mut issue: Vec<(&ShipLine, Decimal, Option<u64>, Vec<String>)> = Vec::new();
    let by_id: HashMap<u64, &ShipLine> = lines.iter().map(|l| (l.id, l)).collect();
    for (i, r) in req.lines.iter().enumerate() {
        let Some(l) = by_id.get(&r.order_line_id) else {
            err(&mut e, &format!("lines[{i}].order_line_id"), "Dòng không thuộc đơn hàng");
            continue;
        };
        if r.qty <= Decimal::ZERO {
            err(&mut e, &format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0");
            continue;
        }
        *picked.entry(l.id).or_default() += r.qty;
        issue.push((
            *l,
            r.qty,
            r.lot_id,
            r.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
        ));
    }
    for l in &lines {
        let got = picked.get(&l.id).copied().unwrap_or_default();
        if got.is_zero() && l.tracking_type == "NONE" {
            issue.push((l, l.base_qty, None, Vec::new()));
        } else if got != l.base_qty {
            err(
                &mut e,
                "lines",
                format!(
                    "SKU {}: cần xuất đúng {} (ĐVT cơ sở), đang chọn {}",
                    l.sku,
                    l.base_qty.normalize(),
                    got.normalize()
                ),
            );
        }
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    let doc_lines: Vec<LineReq> = issue
        .into_iter()
        .map(|(l, qty, lot_id, serial_nos)| LineReq {
            variant_id: l.variant_id,
            unit_id: l.base_unit_id.unwrap_or_default(),
            qty,
            lot_id,
            lot_no: None,
            mfg_date: None,
            exp_date: None,
            serial_nos,
            unit_price: None,
            stock_status: Some(l.stock_status.clone()),
            note: None,
            source_line_id: Some(l.id),
        })
        .collect();

    release(&mut tx, "SO", id, "CONSUMED").await?;
    let now = Utc::now();
    let doc_code = next_number(&mut tx, sequence_for(Direction::Out)).await?;
    let doc_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, warehouse_id, partner_id, source_type, source_id, doc_date, posting_date,
                                      note, created_by)
         VALUES (?, 'ISSUE', ?, ?, 'SO', ?, ?, ?, ?, ?)",
    )
    .bind(&doc_code)
    .bind(o.warehouse_id)
    .bind(o.customer_id)
    .bind(id)
    .bind(now)
    .bind(vn_date(now))
    .bind(non_empty(req.note.as_deref()).map(str::to_string).unwrap_or_else(|| format!("Xuất kho theo đơn bán {}", o.code)))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    insert_lines(&mut tx, doc_id, Direction::Out, &doc_lines).await?;
    post_document(&mut tx, doc_id, Some(user.id)).await?;

    for l in &lines {
        sqlx::query(
            "UPDATE sales_order_lines SET shipped_qty = ?,
                    cogs_amount = (SELECT COALESCE(SUM(total_cost), 0) FROM stock_document_lines
                                    WHERE document_id = ? AND source_line_id = ?)
              WHERE id = ?",
        )
        .bind(l.qty)
        .bind(doc_id)
        .bind(l.id)
        .bind(l.id)
        .execute(&mut *tx)
        .await?;
    }
    let extra = ", shipped_at = NOW(3), cogs_amount = (SELECT COALESCE(SUM(cogs_amount), 0) FROM sales_order_lines WHERE order_id = sales_orders.id)";
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "SHIPPED",
        extra,
        "SHIP",
        Some(json!({ "issue_id": doc_id, "issue_code": doc_code, "request": req })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- vận chuyển & giao

#[derive(Deserialize)]
struct HandoverReq {
    tracking_no: Option<String>,
    carrier_id: Option<u64>,
}

/// Bàn giao ĐVVC (hoặc giao lại sau giao thất bại khi hàng chưa về kho) → Đang vận chuyển; cần mã vận đơn.
async fn handover(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<HandoverReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.ship")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["SHIPPED", "DELIVERY_FAILED"]).await?;
    if o.status == "DELIVERY_FAILED" && order_lines(&mut tx, id).await?.iter().all(|l| l.shipped_qty.is_zero()) {
        return Err(
            AppError::business("ORDER_RETURNED", "Hàng đã nhập hoàn kho, hãy xuất kho lại trước khi giao").into()
        );
    }
    let (cur_tracking, cur_carrier): (Option<String>, Option<u64>) =
        sqlx::query_as("SELECT tracking_no, carrier_id FROM sales_orders WHERE id = ?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    let tracking = non_empty(req.tracking_no.as_deref())
        .map(str::to_string)
        .or(cur_tracking)
        .ok_or_else(|| AppError::field("tracking_no", "Nhập mã vận đơn"))?;
    let carrier =
        req.carrier_id.or(cur_carrier).ok_or_else(|| AppError::field("carrier_id", "Chọn đơn vị vận chuyển"))?;
    if o.collection_method == "COD" && Some(carrier) != cur_carrier {
        return Err(
            AppError::field("carrier_id", "Đơn COD đã gắn công nợ với ĐVVC trên đơn, không đổi ĐVVC được").into()
        );
    }
    let ok: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM shipping_carriers WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
            .bind(carrier)
            .fetch_optional(&mut *tx)
            .await?;
    if ok.is_none() {
        return Err(AppError::field("carrier_id", "Đơn vị vận chuyển không hợp lệ").into());
    }
    sqlx::query("UPDATE sales_orders SET tracking_no = ?, carrier_id = ? WHERE id = ?")
        .bind(&tracking)
        .bind(carrier)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "IN_TRANSIT",
        "",
        "HANDOVER",
        Some(json!({ "tracking_no": tracking, "carrier_id": carrier })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- đơn giao đổi hàng (UC-RET-02)

/// Dòng hàng giao mới của phiếu đổi hàng. Bỏ trống đơn giá = giá theo bảng giá hiện hành.
#[derive(Deserialize, Serialize, Clone)]
pub struct ExchangeLine {
    pub variant_id: u64,
    pub unit_id: u64,
    pub qty: Decimal,
    pub unit_price: Option<Decimal>,
}

/// Dòng hàng giao mới đã tính tiền như dòng đơn bán.
pub struct PricedLine {
    pub factor: Decimal,
    pub unit_price: Decimal,
    pub tax_amount: Decimal,
    pub line_total: Decimal,
}

/// Đơn giao đổi lấy khách, kênh, kho, NV, người nhận, ĐVVC theo đơn gốc; thuế suất bán của sản phẩm; không chiết khấu,
/// không phí ship. Đơn gốc COD vẫn thu COD (phần chênh lệch), đơn khác khách trả trực tiếp.
async fn exchange_req(tx: &mut Tx<'_>, origin_id: u64, code: &str, lines: &[ExchangeLine]) -> ApiResult<SoReq> {
    type Row = (u64, u64, Option<u64>, u64, u64, String, String, String, String);
    let (customer_id, channel_id, carrier_id, warehouse_id, salesperson_id, receiver, phone, address, method): Row = sqlx::query_as(
        "SELECT customer_id, channel_id, carrier_id, warehouse_id, salesperson_id, receiver_name, shipping_phone, shipping_address,
                collection_method FROM sales_orders WHERE id = ?",
    )
    .bind(origin_id)
    .fetch_one(&mut **tx)
    .await?;
    let mut out = Vec::with_capacity(lines.len());
    for l in lines {
        let tax: Option<(Option<u64>,)> = sqlx::query_as(
            "SELECT p.sale_tax_rate_id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?",
        )
        .bind(l.variant_id)
        .fetch_optional(&mut **tx)
        .await?;
        out.push(SoLineReq {
            variant_id: l.variant_id,
            unit_id: l.unit_id,
            qty: l.qty,
            stock_status: good(),
            unit_price: l.unit_price,
            discount_type: None,
            discount_value: Decimal::ZERO,
            tax_rate_id: tax.and_then(|t| t.0),
            note: None,
        });
    }
    let cod = method == "COD" && carrier_id.is_some();
    Ok(SoReq {
        customer_id,
        channel_id,
        carrier_id,
        warehouse_id,
        salesperson_id: Some(salesperson_id),
        order_date: None,
        expected_delivery_date: None,
        receiver_name: Some(receiver),
        shipping_phone: Some(phone),
        shipping_address: Some(address),
        collection_method: Some(if cod { "COD" } else { "DIRECT" }.into()),
        cod_amount: cod.then_some(Decimal::ZERO),
        tracking_no: None,
        note: Some(format!("Giao hàng đổi theo phiếu {code}")),
        internal_note: None,
        order_discount_type: None,
        order_discount_value: Decimal::ZERO,
        shipping_fee: Decimal::ZERO,
        lines: out,
        version: None,
    })
}

/// Lỗi theo trường của dòng đơn (`lines[i]…`) đổi thành trường của dòng hàng giao mới (`new_lines[i]…`).
fn exchange_field_errors(e: AppError) -> AppError {
    match e {
        AppError::Validation(map) => AppError::Validation(
            map.into_iter().map(|(k, v)| (if k.starts_with("lines") { format!("new_{k}") } else { k }, v)).collect(),
        ),
        other => other,
    }
}

/// Tính tiền hàng giao mới của phiếu đổi hàng như đơn bán (giá theo bảng giá hiện hành của khách); trả về dòng và tổng.
pub async fn price_exchange(
    state: &AppState,
    tx: &mut Tx<'_>,
    user: &AuthUser,
    origin_id: u64,
    lines: &[ExchangeLine],
) -> ApiResult<(Vec<PricedLine>, Decimal)> {
    let mut req = exchange_req(tx, origin_id, "", lines).await?;
    validate(&mut req).map_err(exchange_field_errors)?;
    let p = prepare(state, user, &req).await.map_err(|e| ApiError(exchange_field_errors(e.0)))?;
    let priced = p
        .lines
        .iter()
        .map(|l| PricedLine {
            factor: l.factor,
            unit_price: l.unit_price,
            tax_amount: l.calc.tax,
            line_total: l.calc.total,
        })
        .collect();
    Ok((priced, p.total))
}

/// Tạo đơn giao đổi đã xác nhận (giữ hàng) cho phiếu đổi hàng `return_id`. `returned` = giá trị hàng nhận về: đơn COD
/// chỉ thu hộ phần khách phải trả thêm. Trả về (id, số đơn).
#[allow(clippy::too_many_arguments)]
pub async fn create_exchange_order(
    state: &AppState,
    tx: &mut Tx<'_>,
    user: &AuthUser,
    origin_id: u64,
    return_id: u64,
    return_code: &str,
    lines: &[ExchangeLine],
    returned: Decimal,
) -> ApiResult<(u64, String)> {
    let mut req = exchange_req(tx, origin_id, return_code, lines).await?;
    validate(&mut req).map_err(exchange_field_errors)?;
    let mut p = prepare(state, user, &req).await.map_err(|e| ApiError(exchange_field_errors(e.0)))?;
    if req.collection_method.as_deref() == Some("COD") {
        p.cod_amount = exchange_split(returned, p.total).2;
        req.cod_amount = Some(p.cod_amount);
    }
    let code = next_number(tx, "SALES_ORDER").await?;
    let id = sqlx::query(
        "INSERT INTO sales_orders (code, customer_id, channel_id, warehouse_id, salesperson_id, order_date, receiver_name,
                                   shipping_phone, shipping_address, receivable_partner_id, source_return_id, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, '', '', '', ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.customer_id)
    .bind(req.channel_id)
    .bind(req.warehouse_id)
    .bind(p.salesperson_id)
    .bind(req.order_date)
    .bind(p.receivable_partner_id)
    .bind(return_id)
    .bind(user.id)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    write_order(tx, id, &req, &p).await?;
    event(tx, id, "CREATE", None, Some("DRAFT"), Some(json!({ "exchange": return_code })), user.id).await?;
    log_change(&mut **tx, &user.actor, "CREATE", "sales", "sales_order", id, Some(&code), None, Some(json!(req)))
        .await?;
    let o = lock(tx, user, id, &["DRAFT"]).await?;
    reserve_order(tx, id, o.warehouse_id).await?;
    set_status(
        tx,
        user,
        id,
        &o,
        "CONFIRMED",
        ", confirmed_at = NOW(3)",
        "CONFIRM",
        Some(json!({ "exchange": return_code })),
    )
    .await?;
    Ok((id, code))
}

/// Huỷ đơn giao đổi khi huỷ phiếu đổi hàng: đơn chưa xuất kho (hoặc giao thất bại đã nhập hoàn) và chưa thu tiền;
/// đơn đã huỷ thì bỏ qua.
pub async fn cancel_exchange_order(tx: &mut Tx<'_>, user: &AuthUser, id: u64, return_code: &str) -> ApiResult<()> {
    let o = lock(
        tx,
        user,
        id,
        &[
            "DRAFT",
            "PENDING_APPROVAL",
            "CONFIRMED",
            "DELIVERY_FAILED",
            "SHIPPED",
            "IN_TRANSIT",
            "DELIVERED",
            "COMPLETED",
            "CANCELLED",
        ],
    )
    .await?;
    if o.status == "CANCELLED" {
        return Ok(());
    }
    let shipped = order_lines(tx, id).await?.iter().any(|l| l.shipped_qty > Decimal::ZERO);
    if !matches!(o.status.as_str(), "DRAFT" | "PENDING_APPROVAL" | "CONFIRMED" | "DELIVERY_FAILED") || shipped {
        return Err(AppError::business("EXCHANGE_ORDER_SHIPPED", format!(
            "Đơn giao đổi {} đã xuất kho: xử lý trên đơn (giao thất bại → nhập hoàn kho → huỷ đơn) trước khi huỷ phiếu đổi", o.code
        ))
        .into());
    }
    if o.paid_amount > Decimal::ZERO {
        return Err(AppError::business(
            "EXCHANGE_ORDER_PAID",
            format!(
                "Đơn giao đổi {} đã thu tiền: huỷ đơn trên màn hình đơn bán (hoàn tiền / giữ trả trước) trước",
                o.code
            ),
        )
        .into());
    }
    release(tx, "SO", id, "RELEASED").await?;
    sqlx::query(
        "UPDATE approval_requests SET status = 'CANCELLED' WHERE doc_type = 'SO' AND doc_id = ? AND status = 'PENDING'",
    )
    .bind(id)
    .execute(&mut **tx)
    .await?;
    sqlx::query("UPDATE sales_orders SET cancel_note = ? WHERE id = ?")
        .bind(format!("Huỷ phiếu đổi hàng {return_code}"))
        .bind(id)
        .execute(&mut **tx)
        .await?;
    set_status(
        tx,
        user,
        id,
        &o,
        "CANCELLED",
        ", cancelled_at = NOW(3)",
        "CANCEL",
        Some(json!({ "exchange": return_code })),
    )
    .await
}

/// Phần giá trị hàng khách đổi (phiếu đổi đã nhận hàng về) cấn trừ vào đơn giao đổi, không quá tổng đơn.
pub async fn exchange_credit<'e, E: Executor<'e, Database = MySql>>(
    db: E,
    id: u64,
    total: Decimal,
) -> ApiResult<Decimal> {
    let (returned,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(return_amount), 0) FROM return_orders WHERE exchange_order_id = ? AND return_type = 'EXCHANGE'
            AND status = 'COMPLETED'",
    )
    .bind(id)
    .fetch_one(db)
    .await?;
    Ok(exchange_split(returned, total).0)
}

/// Ghi một dòng công nợ phải thu của đơn; trả về id dòng (không ghi khi số tiền bằng 0).
#[allow(clippy::too_many_arguments)]
async fn add_receivable(
    tx: &mut Tx<'_>,
    partner: u64,
    id: u64,
    code: &str,
    date: NaiveDate,
    due: NaiveDate,
    amount: Decimal,
    period_id: u64,
) -> ApiResult<Option<u64>> {
    if amount <= Decimal::ZERO {
        return Ok(None);
    }
    Ok(Some(
        add_entry(
            tx,
            NewEntry {
                partner_id: partner,
                side: "AR",
                doc_type: "SALES_ORDER",
                doc_id: id,
                doc_code: code,
                doc_date: date,
                due_date: Some(due),
                debit: amount,
                credit: Decimal::ZERO,
                description: format!("Bán hàng theo đơn {code}"),
                period_id: Some(period_id),
            },
        )
        .await?,
    ))
}

/// Tính lại số đã thu của đơn từ các phiếu thu / chi đã ghi sổ gắn đơn, số ĐVVC / sàn đã thu hộ trên các phiếu đối soát
/// đã nhận tiền và tiền trả trước cấn trừ vào đơn (phiếu cấn trừ công nợ); cập nhật trạng thái thanh toán
/// (so với tổng đơn trừ phần hàng khách đã trả lại và phần hàng khách đổi cấn trừ vào đơn giao đổi).
/// Đơn Đã giao thu đủ → Hoàn tất; đơn Hoàn tất mà số đã thu giảm (huỷ phiếu thu) → quay về Đã giao.
pub async fn refresh_payment(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<()> {
    let (received, refunded): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(CASE WHEN v.voucher_type = 'RECEIPT' THEN a.amount ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN v.voucher_type = 'PAYMENT' THEN a.amount ELSE 0 END), 0)
           FROM cash_voucher_allocations a JOIN cash_vouchers v ON v.id = a.voucher_id
          WHERE v.status = 'POSTED' AND a.doc_type = 'SALES_ORDER' AND a.doc_id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let (settled,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(l.collected_amount), 0) FROM cod_settlement_lines l JOIN cod_settlements s ON s.id = l.settlement_id
          WHERE l.order_id = ? AND s.status = 'RECEIVED'",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    // Khoản trả trước của khách cấn trừ vào khoản phải thu của đơn (phiếu cấn trừ công nợ).
    let (offset,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(l.amount), 0) FROM debt_offset_lines l JOIN debt_offsets o ON o.id = l.offset_id
           JOIN debt_entries e ON e.id = l.target_entry_id
          WHERE o.status = 'POSTED' AND e.doc_type = 'SALES_ORDER' AND e.doc_id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let paid = received - refunded + settled + offset;
    let o: Locked = sqlx::query_as(
        "SELECT code, status, customer_id, warehouse_id, salesperson_id, collection_method, receivable_partner_id, subtotal,
                order_discount_amount, total_amount, cod_amount, paid_amount
           FROM sales_orders WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    // Phần phải thu sau khi trừ hàng khách đã trả lại và hàng khách đổi (đơn giao đổi).
    let (returned,): (Decimal,) =
        sqlx::query_as("SELECT returned_amount FROM sales_orders WHERE id = ?").bind(id).fetch_one(&mut **tx).await?;
    let due = o.total_amount - returned - exchange_credit(&mut **tx, id, o.total_amount).await?;
    let status = if refunded > Decimal::ZERO && paid <= Decimal::ZERO { "REFUNDED" } else { payment_status(due, paid) };
    sqlx::query("UPDATE sales_orders SET paid_amount = ?, payment_status = ? WHERE id = ?")
        .bind(paid)
        .bind(status)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    if o.status == "DELIVERED" && paid >= due {
        set_status(tx, user, id, &o, "COMPLETED", ", completed_at = NOW(3)", "COMPLETE", None).await?;
    } else if o.status == "COMPLETED" && paid < due {
        set_status(
            tx,
            user,
            id,
            &o,
            "DELIVERED",
            ", completed_at = NULL",
            "UNCOMPLETE",
            Some(json!({ "note": "Số đã thu giảm do huỷ phiếu" })),
        )
        .await?;
    }
    Ok(())
}

/// Hạn thanh toán = ngày giao + số ngày được nợ của đối tác.
async fn due_date(tx: &mut Tx<'_>, partner: u64, delivered: NaiveDate) -> ApiResult<NaiveDate> {
    let (days,): (i32,) = sqlx::query_as("SELECT payment_term_days FROM partners WHERE id = ?")
        .bind(partner)
        .fetch_one(&mut **tx)
        .await?;
    Ok(delivered + Duration::days(days.max(0).into()))
}

/// Giao thành công → Đã giao: ghi công nợ phải thu theo bên thu tiền (khách / ĐVVC thu hộ COD / sàn),
/// hạn thanh toán = ngày giao + số ngày được nợ của bên phải trả. Tiền đặt cọc của đơn và giá trị hàng khách đổi
/// (đơn giao đổi) được cấn trừ ngay; đã thu đủ thì Hoàn tất.
async fn deliver(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.order.deliver")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["SHIPPED", "IN_TRANSIT"]).await?;
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(&mut tx, today).await?;
    let due = due_date(&mut tx, o.receivable_partner_id, today).await?;
    let customer_entry = match o.collection_method.as_str() {
        "COD" => {
            add_receivable(&mut tx, o.receivable_partner_id, id, &o.code, today, due, o.cod_amount, period_id).await?;
            // Phần khách không trả qua COD (vd đã đặt cọc / trả trực tiếp) ghi nợ khách.
            let customer_due = due_date(&mut tx, o.customer_id, today).await?;
            add_receivable(
                &mut tx,
                o.customer_id,
                id,
                &o.code,
                today,
                customer_due,
                o.total_amount - o.cod_amount,
                period_id,
            )
            .await?
        }
        "MARKETPLACE" => {
            add_receivable(&mut tx, o.receivable_partner_id, id, &o.code, today, due, o.total_amount, period_id)
                .await?;
            None
        }
        _ => add_receivable(&mut tx, o.customer_id, id, &o.code, today, due, o.total_amount, period_id).await?,
    };
    if let Some(entry) = customer_entry {
        // Tiền đặt cọc (phiếu thu gắn đơn khi chưa giao) cấn trừ vào khoản phải thu của khách.
        let deposits: Vec<(u64, Decimal, Decimal)> = sqlx::query_as(
            "SELECT e.id, e.open_amount, a.amount FROM cash_voucher_allocations a
               JOIN cash_vouchers v ON v.id = a.voucher_id AND v.status = 'POSTED' AND v.voucher_type = 'RECEIPT'
               JOIN debt_entries e ON e.doc_type = 'CASH_VOUCHER' AND e.doc_id = v.id
              WHERE a.doc_type = 'SALES_ORDER' AND a.doc_id = ? AND e.partner_id = ? AND e.open_amount > 0
              ORDER BY e.id FOR UPDATE",
        )
        .bind(id)
        .bind(o.customer_id)
        .fetch_all(&mut *tx)
        .await?;
        let (mut left,): (Decimal,) =
            sqlx::query_as("SELECT open_amount FROM debt_entries WHERE id = ?").bind(entry).fetch_one(&mut *tx).await?;
        for (deposit, open, allocated) in deposits {
            let take = open.min(allocated).min(left);
            settle(&mut tx, entry, deposit, take, today).await?;
            left -= take;
        }
        // Đơn giao đổi: giá trị hàng khách đổi (phiếu đổi đã nhận hàng về) cấn trừ vào khoản phải thu của khách.
        let credits: Vec<(u64, Decimal)> = sqlx::query_as(
            "SELECT e.id, e.open_amount FROM debt_entries e JOIN return_orders r ON e.doc_type = 'EXCHANGE' AND e.doc_id = r.id
              WHERE r.exchange_order_id = ? AND r.status = 'COMPLETED' AND e.partner_id = ? AND e.credit > 0 AND e.open_amount > 0
              ORDER BY e.id FOR UPDATE",
        )
        .bind(id)
        .bind(o.customer_id)
        .fetch_all(&mut *tx)
        .await?;
        for (credit, open) in credits {
            let take = open.min(left);
            if take > Decimal::ZERO {
                settle(&mut tx, entry, credit, take, today).await?;
                left -= take;
            }
        }
    }
    sqlx::query("UPDATE sales_orders SET due_date = ? WHERE id = ?").bind(due).bind(id).execute(&mut *tx).await?;
    set_status(&mut tx, &user, id, &o, "DELIVERED", ", delivered_at = NOW(3)", "DELIVER", None).await?;
    journal::post_sales_delivery(&mut tx, id, Some(user.id)).await?;
    refresh_payment(&mut tx, &user, id).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct NoteReq {
    note: Option<String>,
}

/// Giao thất bại (từ Đang vận chuyển).
async fn fail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<NoteReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.ship")?;
    let note = body.note;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["IN_TRANSIT"]).await?;
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "DELIVERY_FAILED",
        "",
        "FAIL",
        non_empty(note.as_deref()).map(|n| json!({ "note": n })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize, Serialize)]
struct ReturnReq {
    /// Phí ship chiều về do công ty chịu, ghi vào chi phí đơn hàng.
    #[serde(default)]
    return_fee: Decimal,
    note: Option<String>,
}

/// Hàng giao thất bại về kho: huỷ phiếu xuất bằng phiếu đảo (hàng về đúng lớp giá đã xuất), ghi phí ship chiều về.
/// Đơn vẫn ở Giao thất bại; sau đó xuất kho lại hoặc huỷ đơn.
async fn return_to_stock(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReturnReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.receipt.create")?;
    require_view(&user)?;
    if req.return_fee.is_sign_negative() {
        return Err(AppError::field("return_fee", "Phí ship chiều về không được âm").into());
    }
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["DELIVERY_FAILED"]).await?;
    let docs: Vec<(u64, String)> = sqlx::query_as(
        "SELECT id, code FROM stock_documents
          WHERE source_type = 'SO' AND source_id = ? AND doc_type = 'ISSUE' AND status = 'POSTED' AND reversal_of_id IS NULL",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    if docs.is_empty() {
        return Err(AppError::business("ORDER_RETURNED", "Hàng của đơn đã nhập hoàn kho").into());
    }
    let mut reversals = Vec::new();
    for (doc_id, code) in &docs {
        let (rev_id, rev_code) = reverse_document(&mut tx, *doc_id, Some(user.id)).await?;
        reversals.push(json!({ "issue_code": code, "reversal_id": rev_id, "reversal_code": rev_code }));
    }
    sqlx::query("UPDATE sales_order_lines SET shipped_qty = 0, cogs_amount = 0 WHERE order_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let fee = round_dong(req.return_fee);
    if fee > Decimal::ZERO {
        let (cost_type,): (u64,) = sqlx::query_as(
            "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
              WHERE t.code = 'ORDER_COST_TYPE' AND v.code = 'SHIP_RETURN'",
        )
        .fetch_one(&mut *tx)
        .await?;
        // Phí ship chiều về phải trả ĐVVC của đơn (Có 331 đối tác của ĐVVC).
        let (carrier_partner,): (Option<u64>,) = sqlx::query_as(
            "SELECT sc.partner_id FROM sales_orders so LEFT JOIN shipping_carriers sc ON sc.id = so.carrier_id WHERE so.id = ?",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        let partner = carrier_partner.ok_or_else(|| {
            AppError::business(
                "CARRIER_NO_PARTNER",
                "ĐVVC của đơn chưa gắn đối tác công nợ (danh mục ĐVVC) nên chưa ghi được phí ship chiều về; khai báo rồi thử lại",
            )
        })?;
        let cost = CostReq {
            cost_type_id: cost_type,
            partner_id: Some(partner),
            amount: fee,
            vat_amount: Decimal::ZERO,
            note: non_empty(req.note.as_deref()).map(str::to_string),
            cash_account_id: None,
        };
        record_cost(&mut tx, &user, id, &o, &cost).await?;
    }
    set_status(
        &mut tx,
        &user,
        id,
        &o,
        "DELIVERY_FAILED",
        &format!(", cogs_amount = 0, direct_cost_amount = direct_cost_amount + {fee}"),
        "RETURN_TO_STOCK",
        Some(json!({ "reversals": reversals, "return_fee": fee, "note": req.note })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- huỷ

#[derive(Deserialize, Serialize)]
struct CancelReq {
    reason_id: Option<u64>,
    note: Option<String>,
    /// Đơn đã thu tiền: KEEP (giữ làm tiền khách trả trước) | REFUND (lập phiếu chi hoàn tiền).
    paid_handling: Option<String>,
    refund_cash_account_id: Option<u64>,
}

/// Huỷ đơn ở Nháp / Chờ duyệt / Đã xác nhận, hoặc Giao thất bại khi hàng đã về kho; nhả giữ hàng, bắt buộc lý do.
/// Đơn đã thu tiền: hoàn tiền (phiếu chi ghi sổ ngay) hoặc giữ làm tiền trả trước (bỏ gắn phiếu thu khỏi đơn).
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order.cancel")?;
    let reason = req.reason_id.ok_or_else(|| AppError::field("reason_id", "Chọn lý do huỷ"))?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, &["DRAFT", "PENDING_APPROVAL", "CONFIRMED", "DELIVERY_FAILED"]).await?;
    if o.status == "DELIVERY_FAILED" && order_lines(&mut tx, id).await?.iter().any(|l| l.shipped_qty > Decimal::ZERO) {
        return Err(AppError::business("ORDER_NOT_RETURNED", "Hàng của đơn chưa nhập hoàn kho, không huỷ được").into());
    }
    let ok: Option<(u64,)> = sqlx::query_as(
        "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE v.id = ? AND t.code = 'CANCEL_REASON'",
    )
    .bind(reason)
    .fetch_optional(&mut *tx)
    .await?;
    if ok.is_none() {
        return Err(AppError::field("reason_id", "Lý do huỷ không hợp lệ").into());
    }
    if o.paid_amount > Decimal::ZERO {
        match req.paid_handling.as_deref() {
            Some("KEEP") => {
                sqlx::query("DELETE FROM cash_voucher_allocations WHERE doc_type = 'SALES_ORDER' AND doc_id = ?")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
            Some("REFUND") => {
                let account = req
                    .refund_cash_account_id
                    .ok_or_else(|| AppError::field("refund_cash_account_id", "Chọn quỹ chi hoàn tiền"))?;
                let (category,): (u64,) = sqlx::query_as(
                    "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                      WHERE t.code = 'CASH_OUT_TYPE' AND v.code = 'CUSTOMER_REFUND'",
                )
                .fetch_one(&mut *tx)
                .await?;
                create_in_tx(
                    &mut tx,
                    &user,
                    VoucherReq {
                        voucher_type: "PAYMENT".into(),
                        cash_account_id: account,
                        category_id: Some(category),
                        object_type: Some("CUSTOMER".into()),
                        partner_id: Some(o.customer_id),
                        reason: format!("Hoàn tiền đơn huỷ {}", o.code),
                        amount: o.paid_amount,
                        allocations: vec![AllocReq {
                            doc_type: "SALES_ORDER".into(),
                            doc_id: id,
                            amount: o.paid_amount,
                        }],
                        post: true,
                        ..Default::default()
                    },
                )
                .await?;
            }
            _ => {
                return Err(AppError::field(
                    "paid_handling",
                    format!(
                        "Đơn đã thu {}: chọn hoàn tiền hoặc giữ làm tiền khách trả trước",
                        o.paid_amount.normalize()
                    ),
                )
                .into())
            }
        }
        refresh_payment(&mut tx, &user, id).await?;
    }
    release(&mut tx, "SO", id, "RELEASED").await?;
    sqlx::query(
        "UPDATE approval_requests SET status = 'CANCELLED' WHERE doc_type = 'SO' AND doc_id = ? AND status = 'PENDING'",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE sales_orders SET cancel_reason_id = ?, cancel_note = ? WHERE id = ?")
        .bind(reason)
        .bind(non_empty(req.note.as_deref()))
        .bind(id)
        .execute(&mut *tx)
        .await?;
    set_status(&mut tx, &user, id, &o, "CANCELLED", ", cancelled_at = NOW(3)", "CANCEL", Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- chi phí đơn hàng
// Chi phí công ty tự chịu nhập tay trên đơn (§5.1.5) để tính lãi ròng đơn. Chưa hạch toán, chưa ghi công nợ / thanh toán
// (xem mục 6 kế hoạch triển khai). `sales_orders.direct_cost_amount` = tổng số tiền (chưa VAT) các chi phí của đơn.

const ALL_STATUSES: &[&str] = &[
    "DRAFT",
    "PENDING_APPROVAL",
    "CONFIRMED",
    "SHIPPED",
    "IN_TRANSIT",
    "DELIVERED",
    "COMPLETED",
    "CANCELLED",
    "DELIVERY_FAILED",
];

#[derive(Deserialize, Serialize)]
struct CostReq {
    cost_type_id: u64,
    /// Có đối tượng nhận → ghi công nợ phải trả; không có → tự lập phiếu chi từ `cash_account_id` (bỏ trống = quỹ mặc định).
    partner_id: Option<u64>,
    amount: Decimal,
    #[serde(default)]
    vat_amount: Decimal,
    note: Option<String>,
    cash_account_id: Option<u64>,
}

async fn check_cost(tx: &mut Tx<'_>, req: &mut CostReq, current_type: Option<u64>) -> ApiResult<()> {
    let mut e = BTreeMap::new();
    req.amount = round_dong(req.amount);
    req.vat_amount = round_dong(req.vat_amount);
    req.note = non_empty(req.note.as_deref()).map(str::to_string);
    if req.amount <= Decimal::ZERO {
        err(&mut e, "amount", "Số tiền phải lớn hơn 0");
    }
    if req.vat_amount < Decimal::ZERO {
        err(&mut e, "vat_amount", "Tiền VAT không được âm");
    }
    if req.note.as_ref().is_some_and(|n| n.chars().count() > 512) {
        err(&mut e, "note", "Ghi chú tối đa 512 ký tự");
    }
    // Loại đang dùng; giữ nguyên loại cũ khi sửa thì được dù loại đó đã ngừng dùng.
    let (ok,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                        WHERE v.id = ? AND t.code = 'ORDER_COST_TYPE' AND (v.is_active = 1 OR v.id = ?))",
    )
    .bind(req.cost_type_id)
    .bind(current_type)
    .fetch_one(&mut **tx)
    .await?;
    if !ok {
        err(&mut e, "cost_type_id", "Chọn loại chi phí đơn hàng");
    }
    if let Some(p) = req.partner_id {
        let (ok,): (bool,) =
            sqlx::query_as("SELECT EXISTS(SELECT 1 FROM partners WHERE id = ?)").bind(p).fetch_one(&mut **tx).await?;
        if !ok {
            err(&mut e, "partner_id", "Không tìm thấy đối tượng nhận");
        }
        req.cash_account_id = None;
    } else {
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
                sqlx::query_as::<_, (bool,)>(
                    "SELECT EXISTS(SELECT 1 FROM cash_accounts WHERE id = ? AND is_active = 1)",
                )
                .bind(a)
                .fetch_one(&mut **tx)
                .await?
                .0
            }
            None => false,
        };
        if !ok {
            err(&mut e, "cash_account_id", "Chi phí không có đối tượng nhận được chi ngay: chọn quỹ chi tiền");
        }
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(())
}

/// Cập nhật tổng chi phí đơn, ghi lịch sử đơn và nhật ký hoạt động.
#[allow(clippy::too_many_arguments)]
async fn cost_changed(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    id: u64,
    o: &Locked,
    kind: &str,
    cost_id: u64,
    before: Option<Value>,
    after: Option<Value>,
) -> ApiResult<()> {
    sqlx::query(
        "UPDATE sales_orders SET direct_cost_amount = (SELECT COALESCE(SUM(amount), 0) FROM sales_order_costs
                                                         WHERE order_id = ? AND status = 'POSTED')
          WHERE id = ?",
    )
    .bind(id)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    event(tx, id, kind, None, None, Some(json!({ "before": before, "after": after })), user.id).await?;
    log_change(&mut **tx, &user.actor, kind, "sales", "sales_order_cost", cost_id, Some(&o.code), before, after)
        .await?;
    Ok(())
}

/// (loại, đối tượng, số tiền, VAT, ghi chú, dòng đối soát COD) của một chi phí đơn.
type CostRow = (u64, Option<u64>, Decimal, Decimal, Option<String>, Option<u64>);

async fn load_cost(tx: &mut Tx<'_>, id: u64, cost_id: u64) -> ApiResult<(u64, Value)> {
    let row: Option<CostRow> = sqlx::query_as(
        "SELECT cost_type_id, partner_id, amount, vat_amount, note, cod_settlement_line_id FROM sales_order_costs
          WHERE id = ? AND order_id = ? AND status = 'POSTED' FOR UPDATE",
    )
    .bind(cost_id)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let (t, p, a, v, n, cod_line) = row.ok_or_else(|| AppError::NotFound("Không tìm thấy chi phí đơn hàng".into()))?;
    if cod_line.is_some() {
        return Err(AppError::business(
            "COST_FROM_SETTLEMENT",
            "Chi phí do phiếu đối soát COD / sàn ghi nhận; sửa bằng cách huỷ phiếu đối soát",
        )
        .into());
    }
    Ok((t, json!({ "cost_type_id": t, "partner_id": p, "amount": a, "vat_amount": v, "note": n })))
}

async fn add_cost(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<CostReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order_cost.create")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, ALL_STATUSES).await?;
    check_cost(&mut tx, &mut req, None).await?;
    let cost_id = record_cost(&mut tx, &user, id, &o, &req).await?;
    cost_changed(&mut tx, &user, id, &o, "COST_ADD", cost_id, None, Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn update_cost(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, cost_id)): Path<(u64, u64)>,
    Json(mut req): Json<CostReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order_cost.update")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, ALL_STATUSES).await?;
    let (current_type, before) = load_cost(&mut tx, id, cost_id).await?;
    check_cost(&mut tx, &mut req, Some(current_type)).await?;
    // Chi phí đã hạch toán: sửa = huỷ dòng cũ (bút toán đảo) + ghi dòng mới.
    cancel_cost(&mut tx, &user, &o, cost_id).await?;
    let new_id = record_cost(&mut tx, &user, id, &o, &req).await?;
    cost_changed(&mut tx, &user, id, &o, "COST_UPDATE", new_id, Some(before), Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove_cost(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, cost_id)): Path<(u64, u64)>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.order_cost.delete")?;
    let mut tx = state.db.begin().await?;
    let o = lock(&mut tx, &user, id, ALL_STATUSES).await?;
    let (_, before) = load_cost(&mut tx, id, cost_id).await?;
    cancel_cost(&mut tx, &user, &o, cost_id).await?;
    cost_changed(&mut tx, &user, id, &o, "COST_DELETE", cost_id, Some(before), None).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Ghi một chi phí đơn đã hạch toán: có đối tượng nhận → công nợ phải trả (hạn theo số ngày được nợ NCC);
/// không có → tự lập phiếu chi đã ghi sổ (số tiền gồm VAT, loại chi "Chi phí đơn hàng"); rồi sinh bút toán.
async fn record_cost(tx: &mut Tx<'_>, user: &AuthUser, id: u64, o: &Locked, req: &CostReq) -> ApiResult<u64> {
    let voucher = match (req.partner_id, req.cash_account_id) {
        (None, Some(account)) => {
            let (category,): (u64,) = sqlx::query_as(
                "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                  WHERE t.code = 'CASH_OUT_TYPE' AND v.code = 'ORDER_COST'",
            )
            .fetch_one(&mut **tx)
            .await?;
            Some(
                create_in_tx(
                    tx,
                    user,
                    VoucherReq {
                        voucher_type: "PAYMENT".into(),
                        cash_account_id: account,
                        category_id: Some(category),
                        reason: format!("Chi phí đơn hàng {}", o.code),
                        amount: req.amount + req.vat_amount,
                        post: true,
                        ..Default::default()
                    },
                )
                .await?,
            )
        }
        _ => None,
    };
    let cost_id = sqlx::query(
        "INSERT INTO sales_order_costs (order_id, cost_type_id, partner_id, amount, vat_amount, note, cash_voucher_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(req.cost_type_id)
    .bind(req.partner_id)
    .bind(req.amount)
    .bind(req.vat_amount)
    .bind(&req.note)
    .bind(voucher)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    if let Some(partner) = req.partner_id {
        let (days,): (i32,) = sqlx::query_as("SELECT supplier_payment_term_days FROM partners WHERE id = ?")
            .bind(partner)
            .fetch_one(&mut **tx)
            .await?;
        let today = vn_date(Utc::now());
        let (period_id, _) = open_period(tx, today).await?;
        add_entry(
            tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "ORDER_COST",
                doc_id: cost_id,
                doc_code: &o.code,
                doc_date: today,
                due_date: Some(today + Duration::days(days.max(0).into())),
                debit: Decimal::ZERO,
                credit: req.amount + req.vat_amount,
                description: format!("Chi phí đơn hàng {}", o.code),
                period_id: Some(period_id),
            },
        )
        .await?;
    }
    journal::post_order_cost(tx, cost_id, Some(user.id)).await?;
    Ok(cost_id)
}

/// Huỷ một chi phí đơn đã hạch toán: chặn khi công nợ đã trả / cấn trừ; đảo công nợ hoặc huỷ phiếu chi tự lập;
/// giữ dòng ở trạng thái CANCELLED và sinh bút toán đảo.
async fn cancel_cost(tx: &mut Tx<'_>, user: &AuthUser, o: &Locked, cost_id: u64) -> ApiResult<()> {
    let (voucher,): (Option<u64>,) =
        sqlx::query_as("SELECT cash_voucher_id FROM sales_order_costs WHERE id = ? FOR UPDATE")
            .bind(cost_id)
            .fetch_one(&mut **tx)
            .await?;
    let debts: Vec<(u64, u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, partner_id, credit, open_amount FROM debt_entries
          WHERE side = 'AP' AND doc_type = 'ORDER_COST' AND doc_id = ? AND credit > 0 FOR UPDATE",
    )
    .bind(cost_id)
    .fetch_all(&mut **tx)
    .await?;
    if debts.iter().any(|(_, _, credit, open)| open < credit) {
        return Err(
            AppError::business("DEBT_SETTLED", "Chi phí đã được trả / cấn trừ công nợ, không sửa / xoá được").into()
        );
    }
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(tx, today).await?;
    for (entry, partner, credit, _) in debts {
        let rev = add_entry(
            tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "ORDER_COST",
                doc_id: cost_id,
                doc_code: &o.code,
                doc_date: today,
                due_date: None,
                debit: credit,
                credit: Decimal::ZERO,
                description: format!("Huỷ chi phí đơn hàng {}", o.code),
                period_id: Some(period_id),
            },
        )
        .await?;
        settle(tx, rev, entry, credit, today).await?;
    }
    if let Some(v) = voucher {
        cancel_in_tx(tx, user, v, &format!("Huỷ chi phí đơn hàng {}", o.code)).await?;
    }
    sqlx::query("UPDATE sales_order_costs SET status = 'CANCELLED', cancelled_at = NOW(3) WHERE id = ?")
        .bind(cost_id)
        .execute(&mut **tx)
        .await?;
    journal::cancel_order_cost(tx, cost_id, today, Some(user.id)).await?;
    Ok(())
}
