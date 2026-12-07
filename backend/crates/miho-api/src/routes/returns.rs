//! Trả hàng (§5.4): khách trả hàng (UC-RET-01) và trả hàng NCC (UC-RET-03). Bắt buộc có chứng từ gốc.
//!
//! - Khách trả hàng (`CUSTOMER_RETURN`, quyền `sales.return.*`): gốc là đơn bán Đã giao / Hoàn tất. SL trả ≤ SL đơn − đã trả;
//!   lô / serial phải là lô / serial đã xuất cho dòng đơn. Giá trị trả = phần tương ứng của thành tiền dòng (sau mọi
//!   chiết khấu, gồm VAT); phí ship không hoàn. Hoàn tất (thủ kho nhập hàng): phiếu nhập hoàn RETURN_IN tình trạng Tốt / Lỗi
//!   trả về đúng lớp giá đã xuất, giá vốn = giá vốn lúc xuất (Nợ 1561, 1562 / Có 632); ghi Có công nợ phải thu của khách, bút toán Nợ 5212, 33311 / Có 131;
//!   trừ công nợ (cấn trừ khoản phải thu của đơn rồi các khoản khác, phần dư là trả trước) hoặc hoàn tiền (tự lập phiếu chi
//!   ghi sổ). Cập nhật `returned_qty` dòng đơn, `returned_amount` đơn.
//! - Trả hàng NCC (`SUPPLIER_RETURN`, quyền `purchase.return.*`): gốc là phiếu nhập kho theo PO đã ghi sổ. SL trả ≤ SL nhập
//!   − đã trả, lấy hàng Tốt hoặc Lỗi; hoàn tất: phiếu xuất trả RETURN_OUT lấy đúng lớp giá của dòng nhập gốc (Nợ 331 / Có 1561,
//!   1331), ghi Nợ công nợ phải trả; trừ công nợ (cấn trừ khoản phải trả của phiếu nhập gốc rồi các khoản khác) hoặc chờ NCC
//!   hoàn tiền (để mở, lập phiếu thu cấn trừ vào phiếu trả).
//! - Nháp → Xác nhận → Hoàn tất; huỷ khi chưa hoàn tất. Phạm vi kho theo kho của phiếu; khách trả hàng với phạm vi `Own`
//!   theo NV phụ trách đơn gốc.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::{add_entry, allocate_oldest_first, settle, NewEntry};
use miho_core::inventory::Direction;
use miho_core::journal;
use miho_core::returns::{next_status, prorate, returnable, Action};
use miho_core::sequence::next_number;
use miho_core::stock::{open_period, post_document, post_return_in, sequence_for, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::cash_vouchers::{create_in_tx, AllocReq, VoucherReq};
use crate::routes::sales_orders::refresh_payment;
use crate::routes::stock_documents::{insert_lines, vn_day_start, warehouse_allowed, LineReq};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

const CUSTOMER: &str = "CUSTOMER_RETURN";
const SUPPLIER: &str = "SUPPLIER_RETURN";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/origin", get(origin))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/confirm", post(confirm))
        .route("/{id}/complete", post(complete))
        .route("/{id}/cancel", post(cancel))
}

/// Mã quyền theo loại phiếu.
fn perm(return_type: &str, action: &str) -> ApiResult<String> {
    match return_type {
        CUSTOMER => Ok(format!("sales.return.{action}")),
        SUPPLIER => Ok(format!("purchase.return.{action}")),
        _ => Err(AppError::field("return_type", "Loại phiếu phải là CUSTOMER_RETURN hoặc SUPPLIER_RETURN").into()),
    }
}

/// Phạm vi dữ liệu: kho của phiếu; khách trả hàng với phạm vi Own theo NV phụ trách đơn gốc.
fn can_access(user: &AuthUser, warehouse_id: u64, salesperson_id: Option<u64>) -> bool {
    match user.authz.data_scope {
        DataScope::All => true,
        DataScope::Warehouse => warehouse_allowed(user, warehouse_id),
        DataScope::Own => salesperson_id == Some(user.id),
    }
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.to_string()).or_default().push(msg.into());
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    return_type: String,
    q: Option<String>,
    status: Option<String>,
    warehouse_id: Option<u64>,
    partner_id: Option<u64>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ListRow {
    id: u64,
    code: String,
    return_type: String,
    partner_id: u64,
    partner_name: String,
    origin_id: u64,
    origin_code: Option<String>,
    warehouse_name: String,
    return_date: NaiveDate,
    reason_id: Option<u64>,
    status: String,
    settlement: Option<String>,
    return_amount: Decimal,
    note: Option<String>,
    created_by_name: Option<String>,
}

/// Mã chứng từ gốc và NV phụ trách đơn gốc (khách trả hàng).
const ORIGIN_COLS: &str = "COALESCE(so.code, sd.code) AS origin_code";
const ORIGIN_JOIN: &str = " LEFT JOIN sales_orders so ON r.origin_type = 'SO' AND so.id = r.origin_id
                            LEFT JOIN stock_documents sd ON r.origin_type = 'RECEIPT' AND sd.id = r.origin_id";

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) {
    qb.push(" WHERE r.return_type = ").push_bind(q.return_type.clone());
    match user.authz.data_scope {
        DataScope::All => {}
        DataScope::Own => {
            qb.push(" AND so.salesperson_id = ").push_bind(user.id);
        }
        DataScope::Warehouse => {
            let ids = &user.authz.warehouse_ids;
            if ids.is_empty() {
                qb.push(" AND 1 = 0");
            } else {
                qb.push(" AND r.warehouse_id IN (");
                let mut sep = qb.separated(", ");
                for id in ids {
                    sep.push_bind(*id);
                }
                qb.push(")");
            }
        }
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (r.code LIKE ").push_bind(p.clone()).push(" OR so.code LIKE ").push_bind(p.clone())
            .push(" OR sd.code LIKE ").push_bind(p.clone()).push(" OR p.name LIKE ").push_bind(p).push(")");
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND r.status = ").push_bind(s.to_string());
    }
    if let Some(w) = q.warehouse_id {
        qb.push(" AND r.warehouse_id = ").push_bind(w);
    }
    if let Some(p) = q.partner_id {
        qb.push(" AND r.partner_id = ").push_bind(p);
    }
    if let Some(d) = q.from {
        qb.push(" AND r.created_at >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND r.created_at < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<ListRow>>> {
    user.require(&perm(&q.return_type, "view")?)?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let from = format!(" FROM return_orders r JOIN partners p ON p.id = r.partner_id{ORIGIN_JOIN}");
    let mut c = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*){from}"));
    push_filters(&mut c, &q, &user);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT r.id, r.code, r.return_type, r.partner_id, p.name AS partner_name, r.origin_id, {ORIGIN_COLS}, w.name AS warehouse_name,
                r.return_date, r.reason_id, r.status, r.settlement, r.return_amount, r.note, u.full_name AS created_by_name
           {from} JOIN warehouses w ON w.id = r.warehouse_id LEFT JOIN users u ON u.id = r.created_by"
    ));
    push_filters(&mut qb, &q, &user);
    qb.push(" ORDER BY r.id DESC LIMIT ").push_bind(pq.size()).push(" OFFSET ").push_bind(pq.offset());
    let rows = qb.build_query_as::<ListRow>().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    return_type: String,
    partner_id: u64,
    partner_name: String,
    origin_type: String,
    origin_id: u64,
    origin_code: Option<String>,
    salesperson_id: Option<u64>,
    warehouse_id: u64,
    warehouse_name: String,
    return_date: NaiveDate,
    reason_id: Option<u64>,
    status: String,
    settlement: Option<String>,
    refund_cash_account_id: Option<u64>,
    refund_voucher_id: Option<u64>,
    refund_voucher_code: Option<String>,
    stock_document_id: Option<u64>,
    stock_document_code: Option<String>,
    return_amount: Decimal,
    note: Option<String>,
    completed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineOut {
    id: u64,
    origin_line_id: Option<u64>,
    variant_id: u64,
    sku: String,
    variant_name: String,
    unit_id: u64,
    unit_name: String,
    qty: Decimal,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    serial_nos: Option<SqlJson<Vec<String>>>,
    item_condition: String,
    unit_price: Decimal,
    discount_alloc: Decimal,
    tax_amount: Decimal,
    line_total: Decimal,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineOut>,
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    let header: Header = sqlx::query_as(&format!(
        "SELECT r.id, r.code, r.return_type, r.partner_id, p.name AS partner_name, r.origin_type, r.origin_id, {ORIGIN_COLS},
                so.salesperson_id, r.warehouse_id, w.name AS warehouse_name, r.return_date, r.reason_id, r.status, r.settlement,
                r.refund_cash_account_id, r.refund_voucher_id, cv.code AS refund_voucher_code, r.stock_document_id,
                doc.code AS stock_document_code, r.return_amount, r.note, r.completed_at, r.created_at, u.full_name AS created_by_name,
                r.version
           FROM return_orders r JOIN partners p ON p.id = r.partner_id JOIN warehouses w ON w.id = r.warehouse_id{ORIGIN_JOIN}
           LEFT JOIN cash_vouchers cv ON cv.id = r.refund_voucher_id
           LEFT JOIN stock_documents doc ON doc.id = r.stock_document_id
           LEFT JOIN users u ON u.id = r.created_by
          WHERE r.id = ?"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu trả hàng".into()))?;
    user.require(&perm(&header.return_type, "view")?)?;
    if !can_access(user, header.warehouse_id, header.salesperson_id) {
        return Err(AppError::Forbidden.into());
    }
    let lines: Vec<LineOut> = sqlx::query_as(
        "SELECT l.id, l.origin_line_id, l.variant_id, v.sku, v.name AS variant_name, l.unit_id, un.name AS unit_name, l.qty, l.lot_id,
                lo.lot_no, l.serial_nos, l.item_condition, l.unit_price, l.discount_alloc, l.tax_amount, l.line_total
           FROM return_order_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN units un ON un.id = l.unit_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
          WHERE l.return_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Detail { header, lines })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- chứng từ gốc

/// Chứng từ gốc đã khoá / đọc: (đối tác, kho, NV phụ trách, mã).
struct Origin {
    partner_id: u64,
    warehouse_id: u64,
    salesperson_id: Option<u64>,
    code: String,
}

/// Dòng gốc: SL theo ĐVT dòng gốc, số đã trả (phiếu đã hoàn tất), thành tiền / thuế / chiết khấu dòng gốc.
#[derive(Serialize, sqlx::FromRow)]
struct OriginLine {
    id: u64,
    variant_id: u64,
    sku: String,
    variant_name: String,
    tracking_type: String,
    unit_id: u64,
    unit_name: String,
    factor: Decimal,
    qty: Decimal,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    unit_price: Decimal,
    discount: Decimal,
    tax_amount: Decimal,
    line_total: Decimal,
    returned_qty: Decimal,
    returned_total: Decimal,
    returned_tax: Decimal,
    returned_discount: Decimal,
    #[sqlx(skip)]
    returnable: Decimal,
    /// Khách trả: lô đã xuất cho dòng (id, số lô, SL theo ĐVT cơ sở). Trả NCC: lô của dòng nhập.
    #[sqlx(skip)]
    lots: Vec<(u64, String, Decimal)>,
    /// Serial có thể trả: khách trả — serial đã xuất cho dòng và đang ở ngoài kho; trả NCC — serial của dòng nhập còn trong kho.
    #[sqlx(skip)]
    serials: Vec<String>,
}

/// Tổng đã trả của dòng gốc trên các phiếu đã hoàn tất cùng loại.
const RETURNED: &str = "(SELECT COALESCE(SUM(rl.qty), 0) FROM return_order_lines rl JOIN return_orders ro ON ro.id = rl.return_id
                           WHERE ro.return_type = ? AND ro.status = 'COMPLETED' AND rl.origin_line_id = l.id) AS returned_qty,
                         (SELECT COALESCE(SUM(rl.line_total), 0) FROM return_order_lines rl JOIN return_orders ro ON ro.id = rl.return_id
                           WHERE ro.return_type = ? AND ro.status = 'COMPLETED' AND rl.origin_line_id = l.id) AS returned_total,
                         (SELECT COALESCE(SUM(rl.tax_amount), 0) FROM return_order_lines rl JOIN return_orders ro ON ro.id = rl.return_id
                           WHERE ro.return_type = ? AND ro.status = 'COMPLETED' AND rl.origin_line_id = l.id) AS returned_tax,
                         (SELECT COALESCE(SUM(rl.discount_alloc), 0) FROM return_order_lines rl JOIN return_orders ro ON ro.id = rl.return_id
                           WHERE ro.return_type = ? AND ro.status = 'COMPLETED' AND rl.origin_line_id = l.id) AS returned_discount";

/// Đọc chứng từ gốc và các dòng (khoá FOR UPDATE khi `lock`). Kiểm điều kiện của chứng từ gốc và phạm vi dữ liệu.
async fn load_origin(tx: &mut Tx<'_>, user: &AuthUser, return_type: &str, origin_id: u64, lock: bool) -> ApiResult<(Origin, Vec<OriginLine>)> {
    let fu = if lock { " FOR UPDATE" } else { "" };
    let (origin, mut lines) = if return_type == CUSTOMER {
        let row: Option<(String, String, u64, u64, u64)> = sqlx::query_as(&format!(
            "SELECT code, status, customer_id, warehouse_id, salesperson_id FROM sales_orders WHERE id = ?{fu}"
        ))
        .bind(origin_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (code, status, customer, wh, sp) = row.ok_or_else(|| AppError::field("origin_id", "Không tìm thấy đơn bán gốc"))?;
        if !matches!(status.as_str(), "DELIVERED" | "COMPLETED") {
            return Err(AppError::business("ORIGIN_NOT_RETURNABLE", format!("Đơn {code} chưa giao thành công, không lập phiếu trả được")).into());
        }
        let lines: Vec<OriginLine> = sqlx::query_as(&format!(
            "SELECT l.id, l.variant_id, v.sku, v.name AS variant_name, p.tracking_type, l.unit_id, un.name AS unit_name, l.factor, l.qty,
                    CAST(NULL AS UNSIGNED) AS lot_id, CAST(NULL AS CHAR) AS lot_no, l.unit_price, l.discount_amount + l.order_discount_alloc AS discount, l.tax_amount,
                    l.line_total, {RETURNED}
               FROM sales_order_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
               JOIN units un ON un.id = l.unit_id
              WHERE l.order_id = ? ORDER BY l.line_no, l.id{fu}"
        ))
        .bind(CUSTOMER).bind(CUSTOMER).bind(CUSTOMER).bind(CUSTOMER)
        .bind(origin_id)
        .fetch_all(&mut **tx)
        .await?;
        (Origin { partner_id: customer, warehouse_id: wh, salesperson_id: Some(sp), code }, lines)
    } else {
        let row: Option<(String, String, Option<String>, Option<u64>, u64, Option<u64>)> = sqlx::query_as(&format!(
            "SELECT code, doc_type, source_type, partner_id, warehouse_id, reversal_of_id FROM stock_documents
              WHERE id = ? AND status = 'POSTED'{fu}"
        ))
        .bind(origin_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (code, doc_type, source, partner, wh, reversal) =
            row.ok_or_else(|| AppError::field("origin_id", "Không tìm thấy phiếu nhập gốc đã ghi sổ"))?;
        let partner = match (doc_type.as_str(), source.as_deref(), partner, reversal) {
            ("RECEIPT", Some("PO"), Some(p), None) => p,
            _ => return Err(AppError::business("ORIGIN_NOT_RETURNABLE", format!("Phiếu {code} không phải phiếu nhập kho theo đơn mua")).into()),
        };
        // Giá trị dòng nhập như công nợ phải trả: giá trị làm tròn đến đồng + VAT làm tròn đến đồng.
        let lines: Vec<OriginLine> = sqlx::query_as(&format!(
            "SELECT l.id, l.variant_id, v.sku, v.name AS variant_name, p.tracking_type, l.unit_id, un.name AS unit_name, l.factor, l.qty,
                    l.lot_id, lo.lot_no, pol.unit_price, CAST(0 AS DECIMAL(19,2)) AS discount,
                    ROUND(ROUND(l.total_cost, 0) * pol.tax_rate, 0) AS tax_amount,
                    ROUND(l.total_cost, 0) + ROUND(ROUND(l.total_cost, 0) * pol.tax_rate, 0) AS line_total, {RETURNED}
               FROM stock_document_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
               JOIN units un ON un.id = l.unit_id JOIN purchase_order_lines pol ON pol.id = l.source_line_id
               LEFT JOIN lots lo ON lo.id = l.lot_id
              WHERE l.document_id = ? ORDER BY l.line_no, l.id{fu}"
        ))
        .bind(SUPPLIER).bind(SUPPLIER).bind(SUPPLIER).bind(SUPPLIER)
        .bind(origin_id)
        .fetch_all(&mut **tx)
        .await?;
        (Origin { partner_id: partner, warehouse_id: wh, salesperson_id: None, code }, lines)
    };
    if !can_access(user, origin.warehouse_id, origin.salesperson_id) {
        return Err(AppError::Forbidden.into());
    }
    for l in &mut lines {
        l.returnable = returnable(l.qty, l.returned_qty);
        if return_type == CUSTOMER {
            l.lots = sqlx::query_as(
                "SELECT dl.lot_id, lo.lot_no, SUM(dl.base_qty) FROM stock_document_lines dl
                   JOIN stock_documents d ON d.id = dl.document_id JOIN lots lo ON lo.id = dl.lot_id
                  WHERE d.source_type = 'SO' AND d.source_id = ? AND d.doc_type = 'ISSUE' AND d.status = 'POSTED' AND d.reversal_of_id IS NULL
                    AND dl.source_line_id = ? GROUP BY dl.lot_id, lo.lot_no ORDER BY lo.lot_no",
            )
            .bind(origin_id)
            .bind(l.id)
            .fetch_all(&mut **tx)
            .await?;
            if l.tracking_type == "SERIAL" {
                let rows: Vec<(String,)> = sqlx::query_as(
                    "SELECT s.serial_no FROM stock_line_serials ls JOIN serials s ON s.id = ls.serial_id
                       JOIN stock_document_lines dl ON dl.id = ls.line_id JOIN stock_documents d ON d.id = dl.document_id
                      WHERE d.source_type = 'SO' AND d.source_id = ? AND d.doc_type = 'ISSUE' AND d.status = 'POSTED'
                        AND d.reversal_of_id IS NULL AND dl.source_line_id = ? AND s.status = 'ISSUED' ORDER BY s.serial_no",
                )
                .bind(origin_id)
                .bind(l.id)
                .fetch_all(&mut **tx)
                .await?;
                l.serials = rows.into_iter().map(|r| r.0).collect();
            }
        } else {
            if let (Some(id), Some(no)) = (l.lot_id, l.lot_no.clone()) {
                l.lots = vec![(id, no, l.qty * l.factor)];
            }
            if l.tracking_type == "SERIAL" {
                let rows: Vec<(String,)> = sqlx::query_as(
                    "SELECT s.serial_no FROM stock_line_serials ls JOIN serials s ON s.id = ls.serial_id
                      WHERE ls.line_id = ? AND s.status IN ('IN_STOCK', 'DEFECTIVE') AND s.warehouse_id = ? ORDER BY s.serial_no",
                )
                .bind(l.id)
                .bind(origin.warehouse_id)
                .fetch_all(&mut **tx)
                .await?;
                l.serials = rows.into_iter().map(|r| r.0).collect();
            }
        }
    }
    Ok((origin, lines))
}

#[derive(Deserialize)]
struct OriginQuery {
    return_type: String,
    origin_id: u64,
}

#[derive(Serialize)]
struct OriginOut {
    partner_id: u64,
    partner_name: String,
    warehouse_id: u64,
    code: String,
    lines: Vec<OriginLine>,
}

/// Dòng của chứng từ gốc kèm SL còn được trả, lô / serial chọn được (để lập phiếu trả).
async fn origin(State(state): State<AppState>, user: AuthUser, Query(q): Query<OriginQuery>) -> ApiResult<Json<OriginOut>> {
    user.require(&perm(&q.return_type, "create")?)?;
    let mut tx = state.db.begin().await?;
    let (o, lines) = load_origin(&mut tx, &user, &q.return_type, q.origin_id, false).await?;
    let (partner_name,): (String,) = sqlx::query_as("SELECT name FROM partners WHERE id = ?").bind(o.partner_id).fetch_one(&mut *tx).await?;
    Ok(Json(OriginOut { partner_id: o.partner_id, partner_name, warehouse_id: o.warehouse_id, code: o.code, lines }))
}

// ---------------------------------------------------------------- tạo / sửa nháp

#[derive(Deserialize, Serialize, Clone)]
struct LineIn {
    origin_line_id: u64,
    qty: Decimal,
    /// GOOD | DEFECTIVE — khách trả: tình trạng nhập lại; trả NCC: tình trạng hàng lấy ra.
    item_condition: Option<String>,
    /// Khách trả hàng theo lô: lô đã xuất cho dòng.
    lot_id: Option<u64>,
    #[serde(default)]
    serial_nos: Vec<String>,
}

#[derive(Deserialize, Serialize)]
struct ReturnReq {
    return_type: String,
    origin_id: u64,
    reason_id: Option<u64>,
    /// REFUND | DEBT_OFFSET
    settlement: String,
    refund_cash_account_id: Option<u64>,
    note: Option<String>,
    #[serde(default)]
    lines: Vec<LineIn>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

/// Dòng phiếu trả đã kiểm và tính tiền.
struct Computed {
    origin_line_id: u64,
    variant_id: u64,
    unit_id: u64,
    factor: Decimal,
    qty: Decimal,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    serial_nos: Vec<String>,
    item_condition: String,
    unit_price: Decimal,
    discount_alloc: Decimal,
    tax_amount: Decimal,
    line_total: Decimal,
}

/// Kiểm phiếu theo chứng từ gốc và tính giá trị từng dòng (theo số đã trả ở các phiếu đã hoàn tất).
async fn compute(tx: &mut Tx<'_>, user: &AuthUser, req: &ReturnReq, lock: bool) -> ApiResult<(Origin, Vec<Computed>)> {
    let (origin, lines) = load_origin(tx, user, &req.return_type, req.origin_id, lock).await?;
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    match req.settlement.as_str() {
        "DEBT_OFFSET" => {}
        "REFUND" if req.return_type == CUSTOMER && req.refund_cash_account_id.is_none() => {
            err(&mut e, "refund_cash_account_id", "Chọn quỹ chi hoàn tiền");
        }
        "REFUND" => {}
        _ => err(&mut e, "settlement", "Chọn hình thức: hoàn tiền hoặc trừ công nợ"),
    }
    if let Some(r) = req.reason_id {
        let ok: Option<(u64,)> = sqlx::query_as(
            "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE v.id = ? AND t.code = 'RETURN_REASON'",
        )
        .bind(r)
        .fetch_optional(&mut **tx)
        .await?;
        if ok.is_none() {
            err(&mut e, "reason_id", "Lý do không hợp lệ");
        }
    }
    if req.lines.is_empty() {
        err(&mut e, "lines", "Chọn ít nhất một dòng hàng trả");
    }
    let mut out = Vec::new();
    for (i, l) in req.lines.iter().enumerate() {
        let f = |name: &str| format!("lines[{i}].{name}");
        let Some(o) = lines.iter().find(|o| o.id == l.origin_line_id) else {
            err(&mut e, &f("origin_line_id"), "Dòng không thuộc chứng từ gốc");
            continue;
        };
        if req.lines.iter().filter(|x| x.origin_line_id == l.origin_line_id).count() > 1 {
            err(&mut e, &f("origin_line_id"), format!("Dòng {} bị chọn hai lần", o.sku));
            continue;
        }
        if l.qty <= Decimal::ZERO || l.qty > o.returnable {
            err(&mut e, &f("qty"), format!("SL trả của {} từ lớn hơn 0 đến {}", o.sku, o.returnable.normalize()));
            continue;
        }
        let condition = l.item_condition.clone().unwrap_or_else(|| "GOOD".into());
        if !matches!(condition.as_str(), "GOOD" | "DEFECTIVE") {
            err(&mut e, &f("item_condition"), "Tình trạng phải là Tốt hoặc Lỗi");
        }
        let base_qty = l.qty * o.factor;
        let serials: Vec<String> = l.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        if o.tracking_type == "SERIAL" {
            if Decimal::from(serials.len()) != base_qty {
                err(&mut e, &f("serial_nos"), format!("{} theo dõi serial: chọn đúng {} serial", o.sku, base_qty.normalize()));
            } else if let Some(bad) = serials.iter().find(|s| !o.serials.contains(s)) {
                err(&mut e, &f("serial_nos"), format!("Serial {bad} không thuộc dòng gốc hoặc không còn trả được"));
            }
        }
        // Trả NCC: lô của dòng nhập; khách trả: lô đã xuất cho dòng đơn.
        let lot = if req.return_type == SUPPLIER { o.lots.first().map(|x| x.0) } else { l.lot_id };
        if o.tracking_type == "LOT" && !o.lots.iter().any(|x| Some(x.0) == lot) {
            err(&mut e, &f("lot_id"), format!("{} theo dõi lô: chọn lô đã xuất cho dòng", o.sku));
        }
        let line_total = prorate(o.line_total, o.qty, o.returned_qty, o.returned_total, l.qty);
        let tax_amount = prorate(o.tax_amount, o.qty, o.returned_qty, o.returned_tax, l.qty);
        let discount_alloc = prorate(o.discount, o.qty, o.returned_qty, o.returned_discount, l.qty);
        out.push(Computed {
            origin_line_id: o.id,
            variant_id: o.variant_id,
            unit_id: o.unit_id,
            factor: o.factor,
            qty: l.qty,
            lot_id: if o.tracking_type == "LOT" { lot } else { None },
            lot_no: o.lots.iter().find(|x| Some(x.0) == lot).map(|x| x.1.clone()),
            serial_nos: serials,
            item_condition: condition,
            unit_price: o.unit_price,
            discount_alloc,
            tax_amount,
            line_total,
        });
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok((origin, out))
}

async fn save_lines(tx: &mut Tx<'_>, id: u64, lines: &[Computed]) -> ApiResult<Decimal> {
    sqlx::query("DELETE FROM return_order_lines WHERE return_id = ?").bind(id).execute(&mut **tx).await?;
    let mut total = Decimal::ZERO;
    for l in lines {
        sqlx::query(
            "INSERT INTO return_order_lines (return_id, direction, origin_line_id, variant_id, unit_id, factor, qty, lot_id, serial_nos,
                                             unit_price, discount_alloc, tax_amount, line_total, item_condition)
             SELECT ?, IF(return_type = 'SUPPLIER_RETURN', 'OUT', 'IN'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM return_orders WHERE id = ?",
        )
        .bind(id)
        .bind(l.origin_line_id)
        .bind(l.variant_id)
        .bind(l.unit_id)
        .bind(l.factor)
        .bind(l.qty)
        .bind(l.lot_id)
        .bind((!l.serial_nos.is_empty()).then_some(SqlJson(&l.serial_nos)))
        .bind(l.unit_price)
        .bind(l.discount_alloc)
        .bind(l.tax_amount)
        .bind(l.line_total)
        .bind(&l.item_condition)
        .bind(id)
        .execute(&mut **tx)
        .await?;
        total += l.line_total;
    }
    sqlx::query("UPDATE return_orders SET return_amount = ? WHERE id = ?").bind(total).bind(id).execute(&mut **tx).await?;
    Ok(total)
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<ReturnReq>) -> ApiResult<Json<Detail>> {
    user.require(&perm(&req.return_type, "create")?)?;
    let mut tx = state.db.begin().await?;
    let (origin, lines) = compute(&mut tx, &user, &req, false).await?;
    let code = next_number(&mut tx, &req.return_type).await?;
    let id = sqlx::query(
        "INSERT INTO return_orders (code, return_type, partner_id, origin_type, origin_id, warehouse_id, return_date, reason_id, settlement,
                                    refund_cash_account_id, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(&req.return_type)
    .bind(origin.partner_id)
    .bind(if req.return_type == CUSTOMER { "SO" } else { "RECEIPT" })
    .bind(req.origin_id)
    .bind(origin.warehouse_id)
    .bind(vn_date(Utc::now()))
    .bind(req.reason_id)
    .bind(&req.settlement)
    .bind(req.refund_cash_account_id.filter(|_| req.settlement == "REFUND" && req.return_type == CUSTOMER))
    .bind(non_empty(req.note.as_deref()))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_lines(&mut tx, id, &lines).await?;
    log_change(&mut *tx, &user.actor, "CREATE", module_of(&req.return_type), "return_order", id, Some(&code), None, Some(json!(req))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

fn module_of(return_type: &str) -> &'static str {
    if return_type == CUSTOMER { "sales" } else { "purchase" }
}

/// Khoá phiếu: (số, loại, trạng thái, gốc, version).
async fn lock(tx: &mut Tx<'_>, id: u64) -> ApiResult<(String, String, String, u64, u32)> {
    sqlx::query_as("SELECT code, return_type, status, origin_id, version FROM return_orders WHERE id = ? FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu trả hàng".into()).into())
}

async fn update(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>, Json(req): Json<ReturnReq>) -> ApiResult<Json<Detail>> {
    let before = load_detail(&state, &user, id).await?;
    user.require(&perm(&before.header.return_type, "update")?)?;
    let mut tx = state.db.begin().await?;
    let (code, return_type, status, origin_id, version) = lock(&mut tx, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    if req.return_type != return_type || req.origin_id != origin_id {
        return Err(AppError::field("origin_id", "Không đổi được loại phiếu / chứng từ gốc; hãy xoá nháp và lập phiếu mới").into());
    }
    if req.version.is_some_and(|v| v != version) {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let (_, lines) = compute(&mut tx, &user, &req, false).await?;
    sqlx::query(
        "UPDATE return_orders SET reason_id = ?, settlement = ?, refund_cash_account_id = ?, note = ?, version = version + 1 WHERE id = ?",
    )
    .bind(req.reason_id)
    .bind(&req.settlement)
    .bind(req.refund_cash_account_id.filter(|_| req.settlement == "REFUND" && req.return_type == CUSTOMER))
    .bind(non_empty(req.note.as_deref()))
    .bind(id)
    .execute(&mut *tx)
    .await?;
    save_lines(&mut tx, id, &lines).await?;
    log_change(&mut *tx, &user.actor, "UPDATE", module_of(&return_type), "return_order", id, Some(&code), Some(json!(before)), Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    let before = load_detail(&state, &user, id).await?;
    user.require(&perm(&before.header.return_type, "delete")?)?;
    let mut tx = state.db.begin().await?;
    let (code, return_type, status, ..) = lock(&mut tx, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    sqlx::query("DELETE FROM return_orders WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", module_of(&return_type), "return_order", id, Some(&code), Some(json!(before)), None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- xác nhận / huỷ

#[derive(Deserialize, Serialize, Default)]
struct ReasonReq {
    reason: Option<String>,
}

async fn transition(state: &AppState, user: &AuthUser, id: u64, action: Action, perm_action: &str, reason: Option<String>) -> ApiResult<Detail> {
    let before = load_detail(state, user, id).await?;
    user.require(&perm(&before.header.return_type, perm_action)?)?;
    let mut tx = state.db.begin().await?;
    let (code, return_type, status, ..) = lock(&mut tx, id).await?;
    let next = next_status(&status, action)?;
    sqlx::query("UPDATE return_orders SET status = ?, version = version + 1 WHERE id = ?").bind(next).bind(id).execute(&mut *tx).await?;
    let verb = if action == Action::Confirm { "CONFIRM" } else { "CANCEL" };
    log_change(&mut *tx, &user.actor, verb, module_of(&return_type), "return_order", id, Some(&code), Some(json!({ "status": status })),
        Some(json!({ "status": next, "reason": reason }))).await?;
    tx.commit().await?;
    load_detail(state, user, id).await
}

async fn confirm(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(transition(&state, &user, id, Action::Confirm, "update", None).await?))
}

async fn cancel(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>, Json(body): Json<ReasonReq>) -> ApiResult<Json<Detail>> {
    let reason = non_empty(body.reason.as_deref()).map(str::to_string);
    if reason.is_none() {
        return Err(AppError::field("reason", "Nhập lý do huỷ").into());
    }
    Ok(Json(transition(&state, &user, id, Action::Cancel, "cancel", reason).await?))
}

// ---------------------------------------------------------------- hoàn tất

/// Hoàn tất: nhập hoàn / xuất trả kho, ghi công nợ, cấn trừ hoặc hoàn tiền, bút toán. Tính lại giá trị theo số đã trả
/// tới thời điểm này (chứng từ gốc bị khoá).
async fn complete(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    let before = load_detail(&state, &user, id).await?;
    let h = &before.header;
    user.require(&perm(&h.return_type, "post")?)?;
    let mut tx = state.db.begin().await?;
    let (code, return_type, status, ..) = lock(&mut tx, id).await?;
    let next = next_status(&status, Action::Complete)?;
    let req = ReturnReq {
        return_type: return_type.clone(),
        origin_id: h.origin_id,
        reason_id: h.reason_id,
        settlement: h.settlement.clone().unwrap_or_default(),
        refund_cash_account_id: h.refund_cash_account_id,
        note: h.note.clone(),
        lines: before
            .lines
            .iter()
            .map(|l| LineIn {
                origin_line_id: l.origin_line_id.unwrap_or_default(),
                qty: l.qty,
                item_condition: Some(l.item_condition.clone()),
                lot_id: l.lot_id,
                serial_nos: l.serial_nos.as_ref().map(|j| j.0.clone()).unwrap_or_default(),
            })
            .collect(),
        version: None,
    };
    let (origin, lines) = compute(&mut tx, &user, &req, true).await?;
    let amount = save_lines(&mut tx, id, &lines).await?;
    let customer = return_type == CUSTOMER;

    // Phiếu kho: khách trả → nhập hoàn theo ĐVT cơ sở về đúng lớp giá đã xuất; trả NCC → xuất trả theo dòng nhập gốc.
    let mut stock_lines = Vec::new();
    for l in &lines {
        let (unit_id, qty, source_line) = if customer {
            let (base_unit,): (u64,) = sqlx::query_as(
                "SELECT p.base_unit_id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?",
            )
            .bind(l.variant_id)
            .fetch_one(&mut *tx)
            .await?;
            // Dòng phiếu xuất bán gốc của dòng đơn (theo lô): nhập hoàn trả về đúng lớp giá đã xuất.
            let issue: Option<(u64,)> = sqlx::query_as(
                "SELECT dl.id FROM stock_document_lines dl JOIN stock_documents d ON d.id = dl.document_id
                  WHERE d.source_type = 'SO' AND d.source_id = ? AND d.doc_type = 'ISSUE' AND d.status = 'POSTED'
                    AND d.reversal_of_id IS NULL AND dl.source_line_id = ? AND dl.lot_id <=> ? ORDER BY dl.id LIMIT 1",
            )
            .bind(h.origin_id)
            .bind(l.origin_line_id)
            .bind(l.lot_id)
            .fetch_optional(&mut *tx)
            .await?;
            let issue = issue.ok_or_else(|| AppError::business("RETURN_NO_ISSUE", "Không tìm thấy phiếu xuất của dòng đơn gốc"))?.0;
            (base_unit, l.qty * l.factor, issue)
        } else {
            (l.unit_id, l.qty, l.origin_line_id)
        };
        stock_lines.push(LineReq {
            variant_id: l.variant_id,
            unit_id,
            qty,
            lot_id: l.lot_id,
            lot_no: l.lot_no.clone(),
            mfg_date: None,
            exp_date: None,
            serial_nos: l.serial_nos.clone(),
            unit_price: None,
            stock_status: Some(l.item_condition.clone()),
            note: None,
            source_line_id: Some(source_line),
        });
    }
    let (dir, doc_type) = if customer { (Direction::In, "RETURN_IN") } else { (Direction::Out, "RETURN_OUT") };
    let doc_code = next_number(&mut tx, sequence_for(dir)).await?;
    let now = Utc::now();
    let today = vn_date(now);
    let doc_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, reason_id, warehouse_id, partner_id, source_type, source_id, doc_date, posting_date,
                                      note, created_by)
         VALUES (?, ?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?)",
    )
    .bind(&doc_code)
    .bind(doc_type)
    .bind(h.reason_id)
    .bind(origin.warehouse_id)
    .bind(origin.partner_id)
    .bind(id)
    .bind(now)
    .bind(today)
    .bind(format!("{} {code} (gốc {})", if customer { "Nhập hoàn hàng khách trả" } else { "Xuất trả hàng NCC" }, origin.code))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    insert_lines(&mut tx, doc_id, dir, &stock_lines).await?;
    if customer {
        post_return_in(&mut tx, doc_id, Some(user.id)).await?;
    } else {
        post_document(&mut tx, doc_id, Some(user.id)).await?;
    }

    // SL đã trả trên dòng gốc.
    for l in &lines {
        if customer {
            sqlx::query("UPDATE sales_order_lines SET returned_qty = returned_qty + ? WHERE id = ?")
                .bind(l.qty)
                .bind(l.origin_line_id)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "UPDATE purchase_order_lines SET returned_qty = returned_qty + ?
                  WHERE id = (SELECT source_line_id FROM stock_document_lines WHERE id = ?)",
            )
            .bind(l.qty)
            .bind(l.origin_line_id)
            .execute(&mut *tx)
            .await?;
        }
    }

    // Công nợ: khách trả → Có phải thu của khách; trả NCC → Nợ phải trả NCC.
    let (period_id, _) = open_period(&mut tx, today).await?;
    let side = if customer { "AR" } else { "AP" };
    let entry = add_entry(&mut tx, NewEntry {
        partner_id: origin.partner_id,
        side,
        doc_type: if customer { CUSTOMER } else { SUPPLIER },
        doc_id: id,
        doc_code: &code,
        doc_date: today,
        due_date: None,
        debit: if customer { Decimal::ZERO } else { amount },
        credit: if customer { amount } else { Decimal::ZERO },
        description: format!("{} {code} (gốc {})", if customer { "Khách trả hàng" } else { "Trả hàng NCC" }, origin.code),
        period_id: Some(period_id),
    })
    .await?;

    let mut refund_voucher = None;
    match (h.settlement.as_deref(), customer) {
        (Some("REFUND"), true) => {
            let (category,): (u64,) = sqlx::query_as(
                "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                  WHERE t.code = 'CASH_OUT_TYPE' AND v.code = 'CUSTOMER_REFUND'",
            )
            .fetch_one(&mut *tx)
            .await?;
            let account = h.refund_cash_account_id.ok_or_else(|| AppError::field("refund_cash_account_id", "Chọn quỹ chi hoàn tiền"))?;
            refund_voucher = Some(
                create_in_tx(&mut tx, &user, VoucherReq {
                    voucher_type: "PAYMENT".into(),
                    cash_account_id: account,
                    category_id: Some(category),
                    object_type: Some("CUSTOMER".into()),
                    partner_id: Some(origin.partner_id),
                    reason: format!("Hoàn tiền khách trả hàng {code} (đơn {})", origin.code),
                    amount,
                    allocations: vec![AllocReq { doc_type: CUSTOMER.into(), doc_id: id, amount }],
                    post: true,
                    ..Default::default()
                })
                .await?,
            );
        }
        (Some("DEBT_OFFSET"), _) => {
            // Cấn trừ khoản của chứng từ gốc trước, rồi các khoản khác theo hạn cũ trước; phần dư để mở (trả trước).
            let (origin_doc_type, open_side_debit) = if customer { ("SALES_ORDER", true) } else { ("STOCK_RECEIPT", false) };
            let open: Vec<(u64, Decimal)> = sqlx::query_as(
                "SELECT id, open_amount FROM debt_entries
                  WHERE partner_id = ? AND side = ? AND open_amount > 0 AND (debit > 0) = ? AND id <> ?
                  ORDER BY (doc_type = ? AND doc_id = ?) DESC, due_date IS NULL, due_date, id FOR UPDATE",
            )
            .bind(origin.partner_id)
            .bind(side)
            .bind(open_side_debit)
            .bind(entry)
            .bind(origin_doc_type)
            .bind(h.origin_id)
            .fetch_all(&mut *tx)
            .await?;
            for (target, take) in allocate_oldest_first(&open, amount) {
                settle(&mut tx, entry, target, take, today).await?;
            }
        }
        _ => {} // Trả NCC chờ NCC hoàn tiền: để mở, lập phiếu thu cấn trừ vào phiếu trả.
    }

    sqlx::query(
        "UPDATE return_orders SET status = ?, stock_document_id = ?, refund_voucher_id = ?, return_date = ?, completed_at = ?,
                version = version + 1 WHERE id = ?",
    )
    .bind(next)
    .bind(doc_id)
    .bind(refund_voucher)
    .bind(today)
    .bind(now)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    if customer {
        sqlx::query("UPDATE sales_orders SET returned_amount = returned_amount + ? WHERE id = ?")
            .bind(amount)
            .bind(h.origin_id)
            .execute(&mut *tx)
            .await?;
        journal::post_customer_return(&mut tx, id, Some(user.id)).await?;
        refresh_payment(&mut tx, &user, h.origin_id).await?;
    }
    log_change(&mut *tx, &user.actor, "COMPLETE", module_of(&return_type), "return_order", id, Some(&code), Some(json!({ "status": status })),
        Some(json!({ "status": next, "amount": amount, "stock_document_id": doc_id, "refund_voucher_id": refund_voucher }))).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
