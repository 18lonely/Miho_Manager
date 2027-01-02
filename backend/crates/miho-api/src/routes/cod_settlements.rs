//! Đối soát COD / tiền sàn (§5.11.1, UC-DEBT-06): Nháp → Đã xác nhận → Đã nhận tiền; huỷ khi chưa nhận tiền.
//! - Phiếu theo một ĐVVC / sàn; mỗi dòng là một đơn đã giao còn phải thu đối tác đó: số đã thu hộ, phí ship, phí COD,
//!   phí sàn, phí khác (theo bảng kê, phí đã gồm VAT nên ghi cả vào chi phí), thực nhận = thu hộ − phí.
//! - Xác nhận: số đã thu hộ cấn trừ khoản phải thu của từng đơn (phần thu thiếu vẫn là công nợ của đối tác trên đơn),
//!   phần thực nhận thành một khoản phải thu của phiếu đối soát; phí thành chi phí đơn hàng và bút toán Nợ 6417 / Có 131.
//! - Tiền về: phiếu thu TK 131 cấn trừ vào phiếu đối soát; thu đủ thực nhận → Đã nhận tiền, số đã thu hộ tính vào
//!   số đã thu của đơn (đơn thu đủ → Hoàn tất). Huỷ phiếu thu → phiếu về Đã xác nhận.

use std::collections::{BTreeMap, BTreeSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::cod::{received_status, CodLine};
use miho_core::debt::{add_entry, allocate_oldest_first, settle, unsettle_all, NewEntry};
use miho_core::journal;
use miho_core::pricing::round_dong;
use miho_core::sequence::next_number;
use miho_core::stock::{open_period, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::cash_vouchers::{create_in_tx, AllocReq, VoucherReq};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::sales_orders::{can_access, event, refresh_payment};
use crate::routes::stock_documents::{push_warehouse_scope, vn_day_start};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/orders", get(orders))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/confirm", post(confirm))
        .route("/{id}/receive", post(receive))
        .route("/{id}/cancel", post(cancel))
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

/// Các khoản phải thu còn mở của đơn: (id dòng công nợ, còn mở).
type OpenItems = Vec<(u64, Decimal)>;

/// Loại chi phí đơn hàng ghi nhận từ từng loại phí đối soát.
const FEE_TYPES: [&str; 4] = ["SHIP_ACTUAL", "COD_FEE", "MARKETPLACE_FEE", "OTHER"];

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    partner_id: Option<u64>,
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
struct Row {
    id: u64,
    code: String,
    doc_date: Option<NaiveDate>,
    partner_name: String,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
    partner_statement_no: Option<String>,
    order_count: i64,
    total_collected: Decimal,
    total_fees: Decimal,
    total_net: Decimal,
    received_amount: Decimal,
    status: String,
    note: Option<String>,
}

/// Phạm vi dữ liệu: phạm vi WAREHOUSE chỉ thấy phiếu mà mọi đơn thuộc kho được gán, OWN chỉ thấy phiếu mà mọi đơn
/// do mình phụ trách (phiếu có đơn của người khác thì không thấy, để không lộ đơn ngoài phạm vi).
pub fn push_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    const OUTSIDE: &str =
        " AND NOT EXISTS (SELECT 1 FROM cod_settlement_lines sl JOIN sales_orders sso ON sso.id = sl.order_id
                            WHERE sl.settlement_id = s.id AND ";
    match user.authz.data_scope {
        DataScope::All => {}
        DataScope::Warehouse if user.authz.warehouse_ids.is_empty() => {
            qb.push(" AND 1 = 0");
        }
        DataScope::Warehouse => {
            qb.push(OUTSIDE).push("sso.warehouse_id NOT IN (");
            let mut sep = qb.separated(", ");
            for id in &user.authz.warehouse_ids {
                sep.push_bind(*id);
            }
            qb.push("))");
        }
        DataScope::Own => {
            qb.push(OUTSIDE).push("sso.salesperson_id <> ").push_bind(user.id).push(")");
        }
    }
}

/// Chặn xem / thao tác phiếu ngoài phạm vi dữ liệu.
async fn ensure_scope<'e>(db: impl sqlx::Executor<'e, Database = MySql>, user: &AuthUser, id: u64) -> ApiResult<()> {
    if user.authz.data_scope == DataScope::All {
        return Ok(());
    }
    let mut qb = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM cod_settlements s WHERE s.id = ");
    qb.push_bind(id);
    push_scope(&mut qb, user);
    let (n,): (i64,) = qb.build_query_as().fetch_one(db).await?;
    if n == 0 {
        return Err(AppError::Forbidden.into());
    }
    Ok(())
}

fn push_filter(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_scope(qb, user);
    if let Some(p) = q.partner_id {
        qb.push(" AND s.partner_id = ").push_bind(p);
    }
    if let Some(st) = non_empty(q.status.as_deref()) {
        qb.push(" AND s.status = ").push_bind(st.to_string());
    }
    if let Some(f) = q.from {
        qb.push(" AND s.doc_date >= ").push_bind(f);
    }
    if let Some(t) = q.to {
        qb.push(" AND s.doc_date <= ").push_bind(t);
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (s.code LIKE ")
            .push_bind(p.clone())
            .push(" OR s.partner_statement_no LIKE ")
            .push_bind(p.clone());
        qb.push(" OR pt.name LIKE ").push_bind(p.clone());
        qb.push(
            " OR EXISTS (SELECT 1 FROM cod_settlement_lines l JOIN sales_orders so ON so.id = l.order_id
                              WHERE l.settlement_id = s.id AND (so.code LIKE ",
        )
        .push_bind(p.clone())
        .push(" OR l.tracking_no LIKE ")
        .push_bind(p)
        .push(")))");
    }
    list_filter::push(qb, "cod-settlements", q.conditions.as_deref(), user)
}

async fn list_rows(state: &AppState, user: &AuthUser, q: &ListQuery, limit: u32, offset: u64) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT s.id, s.code, s.doc_date, pt.name AS partner_name, s.from_date, s.to_date, s.partner_statement_no,
                (SELECT COUNT(*) FROM cod_settlement_lines l WHERE l.settlement_id = s.id) AS order_count,
                s.total_collected, s.total_fees, s.total_net, s.received_amount, s.status, s.note
           FROM cod_settlements s JOIN partners pt ON pt.id = s.partner_id",
    );
    push_filter(&mut qb, q, user)?;
    qb.push(list_filter::order_by("cod-settlements", q.sort.as_deref(), user, "s.id", "s.doc_date DESC, s.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<Row>().fetch_all(&state.db).await?)
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<Row>>> {
    user.require("sales.cod.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut qb =
        QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM cod_settlements s JOIN partners pt ON pt.id = s.partner_id");
    push_filter(&mut qb, &q, &user)?;
    let (total,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, paging.size(), paging.offset()).await?;
    Ok(Json(Page::new(rows, total, &paging)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let _ = list_export::begin(&state, &user, "sales.cod").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                date(r.doc_date),
                text(r.partner_name),
                opt(r.partner_statement_no),
                date(r.from_date),
                date(r.to_date),
                num(Some(r.order_count.into())),
                num(Some(r.total_collected)),
                num(Some(r.total_fees)),
                num(Some(r.total_net)),
                num(Some(r.received_amount)),
                text(match r.status.as_str() {
                    "DRAFT" => "Nháp",
                    "CONFIRMED" => "Đã xác nhận",
                    "RECEIVED" => "Đã nhận tiền",
                    _ => "Đã huỷ",
                }),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày",
        "Đối tác",
        "Số bảng kê",
        "Từ ngày",
        "Đến ngày",
        "Số đơn",
        "Đã thu hộ",
        "Tổng phí",
        "Thực nhận",
        "Đã nhận tiền",
        "Trạng thái",
        "Ghi chú",
    ];
    list_export::finish("doi-soat-cod", "Đối soát COD / sàn", (q.from, q.to), &columns, &[6, 7, 8, 9, 10], lines)
}

#[derive(Deserialize)]
struct OrdersQuery {
    partner_id: u64,
    q: Option<String>,
    /// Ngày giao từ / đến.
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Phiếu đang sửa (đơn đã nằm trong phiếu này vẫn được liệt kê).
    settlement_id: Option<u64>,
}

#[derive(Serialize, sqlx::FromRow)]
struct OrderOut {
    order_id: u64,
    order_code: String,
    tracking_no: Option<String>,
    customer_name: String,
    delivered_at: Option<DateTime<Utc>>,
    expected_amount: Decimal,
}

/// Đơn đã giao còn phải thu đối tác, chưa nằm trong phiếu đối soát nháp khác.
async fn orders(State(state): State<AppState>, user: AuthUser, Query(q): Query<OrdersQuery>) -> ApiResult<Json<Value>> {
    user.require("sales.cod.view")?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT so.id AS order_id, so.code AS order_code, so.tracking_no, c.name AS customer_name, so.delivered_at,
                SUM(e.open_amount) AS expected_amount
           FROM debt_entries e JOIN sales_orders so ON so.id = e.doc_id JOIN partners c ON c.id = so.customer_id
          WHERE e.side = 'AR' AND e.doc_type = 'SALES_ORDER' AND e.debit > 0 AND e.open_amount > 0 AND e.partner_id = ",
    );
    qb.push_bind(q.partner_id);
    qb.push(
        " AND NOT EXISTS (SELECT 1 FROM cod_settlement_lines l JOIN cod_settlements s ON s.id = l.settlement_id
                           WHERE l.order_id = so.id AND s.status = 'DRAFT' AND s.id <> ",
    )
    .push_bind(q.settlement_id.unwrap_or(0))
    .push(")");
    push_warehouse_scope(&mut qb, &user, "so.warehouse_id");
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND so.salesperson_id = ").push_bind(user.id);
    }
    if let Some(f) = q.from {
        qb.push(" AND so.delivered_at >= ").push_bind(vn_day_start(f));
    }
    if let Some(t) = q.to {
        qb.push(" AND so.delivered_at < ").push_bind(vn_day_start(t + Duration::days(1)));
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (so.code LIKE ").push_bind(p.clone()).push(" OR so.tracking_no LIKE ").push_bind(p).push(")");
    }
    qb.push(
        " GROUP BY so.id, so.code, so.tracking_no, c.name, so.delivered_at ORDER BY so.delivered_at, so.id LIMIT 500",
    );
    let rows: Vec<OrderOut> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows })))
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    partner_id: u64,
    partner_name: String,
    doc_date: Option<NaiveDate>,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
    partner_statement_no: Option<String>,
    total_collected: Decimal,
    total_fees: Decimal,
    total_net: Decimal,
    received_amount: Decimal,
    status: String,
    note: Option<String>,
    confirmed_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineOut {
    id: u64,
    order_id: u64,
    order_code: String,
    order_status: String,
    customer_name: String,
    tracking_no: Option<String>,
    expected_amount: Decimal,
    collected_amount: Decimal,
    shipping_fee: Decimal,
    cod_fee: Decimal,
    marketplace_fee: Decimal,
    other_fee: Decimal,
    net_amount: Decimal,
    difference: Decimal,
    note: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ReceiptOut {
    id: u64,
    code: String,
    posting_date: NaiveDate,
    amount: Decimal,
    status: String,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineOut>,
    /// Phiếu thu cấn trừ vào phiếu đối soát.
    receipts: Vec<ReceiptOut>,
    journal_codes: Vec<String>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let header: Header = sqlx::query_as(
        "SELECT s.id, s.code, s.partner_id, pt.name AS partner_name, s.doc_date, s.from_date, s.to_date, s.partner_statement_no,
                s.total_collected, s.total_fees, s.total_net, s.received_amount, s.status, s.note, s.confirmed_at, s.cancelled_at,
                s.cancel_reason, u.full_name AS created_by_name, s.created_at, s.version
           FROM cod_settlements s JOIN partners pt ON pt.id = s.partner_id LEFT JOIN users u ON u.id = s.created_by
          WHERE s.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu đối soát".into()))?;
    let lines: Vec<LineOut> = sqlx::query_as(
        "SELECT l.id, l.order_id, so.code AS order_code, so.status AS order_status, c.name AS customer_name, l.tracking_no,
                l.expected_amount, l.collected_amount, l.shipping_fee, l.cod_fee, l.marketplace_fee, l.other_fee, l.net_amount,
                l.difference, l.note
           FROM cod_settlement_lines l JOIN sales_orders so ON so.id = l.order_id JOIN partners c ON c.id = so.customer_id
          WHERE l.settlement_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let receipts: Vec<ReceiptOut> = sqlx::query_as(
        "SELECT v.id, v.code, v.posting_date, a.amount, v.status
           FROM cash_voucher_allocations a JOIN cash_vouchers v ON v.id = a.voucher_id
          WHERE a.doc_type = 'COD_SETTLEMENT' AND a.doc_id = ? ORDER BY v.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let journal_codes: Vec<(String,)> = sqlx::query_as(
        "SELECT code FROM journal_entries WHERE source_type = 'COD_SETTLEMENT' AND source_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Detail { header, lines, receipts, journal_codes: journal_codes.into_iter().map(|(c,)| c).collect() })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.view")?;
    let detail = load_detail(&state, id).await?;
    ensure_scope(&state.db, &user, id).await?;
    Ok(Json(detail))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize, Serialize)]
struct LineReq {
    order_id: u64,
    #[serde(default)]
    collected_amount: Decimal,
    #[serde(default)]
    shipping_fee: Decimal,
    #[serde(default)]
    cod_fee: Decimal,
    #[serde(default)]
    marketplace_fee: Decimal,
    #[serde(default)]
    other_fee: Decimal,
    note: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct CodReq {
    partner_id: u64,
    doc_date: NaiveDate,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
    partner_statement_no: Option<String>,
    note: Option<String>,
    #[serde(default)]
    lines: Vec<LineReq>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

/// Dòng đã kiểm: số liệu và mã vận đơn của đơn.
struct Checked {
    order_id: u64,
    tracking_no: Option<String>,
    line: CodLine,
    note: Option<String>,
}

fn line_of(l: &LineReq, expected: Decimal) -> CodLine {
    CodLine {
        expected,
        collected: round_dong(l.collected_amount),
        shipping_fee: round_dong(l.shipping_fee),
        cod_fee: round_dong(l.cod_fee),
        marketplace_fee: round_dong(l.marketplace_fee),
        other_fee: round_dong(l.other_fee),
    }
}

async fn validate(tx: &mut Tx<'_>, user: &AuthUser, req: &mut CodReq, id: Option<u64>) -> ApiResult<Vec<Checked>> {
    let mut e = BTreeMap::new();
    let (ok,): (bool,) =
        sqlx::query_as("SELECT EXISTS(SELECT 1 FROM partners WHERE id = ? AND (is_carrier = 1 OR is_marketplace = 1))")
            .bind(req.partner_id)
            .fetch_one(&mut **tx)
            .await?;
    if !ok {
        err(&mut e, "partner_id", "Chọn ĐVVC hoặc sàn thu hộ");
    }
    if let (Some(f), Some(t)) = (req.from_date, req.to_date) {
        if f > t {
            err(&mut e, "to_date", "Kỳ đối soát: ngày đến phải sau ngày từ");
        }
    }
    req.partner_statement_no = non_empty(req.partner_statement_no.as_deref()).map(|s| s.chars().take(64).collect());
    req.note = non_empty(req.note.as_deref()).map(str::to_string);
    if req.lines.is_empty() {
        err(&mut e, "lines", "Thêm ít nhất một đơn");
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for (i, l) in req.lines.iter_mut().enumerate() {
        l.note = non_empty(l.note.as_deref()).map(|s| s.chars().take(512).collect());
        if !seen.insert(l.order_id) {
            err(&mut e, &format!("lines.{i}.order_id"), "Đơn bị lặp");
            continue;
        }
        let row: Option<(String, Option<String>, u64, u64, Decimal)> = sqlx::query_as(
            "SELECT so.code, so.tracking_no, so.warehouse_id, so.salesperson_id,
                    (SELECT COALESCE(SUM(e.open_amount), 0) FROM debt_entries e
                      WHERE e.side = 'AR' AND e.doc_type = 'SALES_ORDER' AND e.doc_id = so.id AND e.partner_id = ? AND e.debit > 0)
               FROM sales_orders so WHERE so.id = ?",
        )
        .bind(req.partner_id)
        .bind(l.order_id)
        .fetch_optional(&mut **tx)
        .await?;
        let Some((code, tracking_no, warehouse_id, salesperson_id, expected)) = row else {
            err(&mut e, &format!("lines.{i}.order_id"), "Không tìm thấy đơn hàng");
            continue;
        };
        if !can_access(user, warehouse_id, salesperson_id) {
            err(&mut e, &format!("lines.{i}.order_id"), format!("Đơn {code} ngoài phạm vi dữ liệu của bạn"));
            continue;
        }
        if expected <= Decimal::ZERO {
            err(&mut e, &format!("lines.{i}.order_id"), format!("Đơn {code} không còn khoản phải thu với đối tác này"));
            continue;
        }
        let other: Option<(String,)> = sqlx::query_as(
            "SELECT s.code FROM cod_settlement_lines l JOIN cod_settlements s ON s.id = l.settlement_id
              WHERE l.order_id = ? AND s.status = 'DRAFT' AND s.id <> ? LIMIT 1",
        )
        .bind(l.order_id)
        .bind(id.unwrap_or(0))
        .fetch_optional(&mut **tx)
        .await?;
        if let Some((s,)) = other {
            err(&mut e, &format!("lines.{i}.order_id"), format!("Đơn {code} đang nằm trong phiếu đối soát nháp {s}"));
        }
        let line = line_of(l, expected);
        for (field, msg) in line.errors() {
            err(&mut e, &format!("lines.{i}.{field}"), format!("Đơn {code}: {msg}"));
        }
        out.push(Checked { order_id: l.order_id, tracking_no, line, note: l.note.clone() });
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(out)
}

/// Ghi lại các dòng và tổng tiền của phiếu.
async fn save_lines(tx: &mut Tx<'_>, id: u64, lines: &[Checked]) -> ApiResult<()> {
    sqlx::query("DELETE FROM cod_settlement_lines WHERE settlement_id = ?").bind(id).execute(&mut **tx).await?;
    for c in lines {
        let l = &c.line;
        sqlx::query(
            "INSERT INTO cod_settlement_lines (settlement_id, order_id, tracking_no, expected_amount, collected_amount, shipping_fee,
                                               cod_fee, marketplace_fee, other_fee, net_amount, difference, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(c.order_id)
        .bind(&c.tracking_no)
        .bind(l.expected)
        .bind(l.collected)
        .bind(l.shipping_fee)
        .bind(l.cod_fee)
        .bind(l.marketplace_fee)
        .bind(l.other_fee)
        .bind(l.net())
        .bind(l.difference())
        .bind(&c.note)
        .execute(&mut **tx)
        .await?;
    }
    let collected: Decimal = lines.iter().map(|c| c.line.collected).sum();
    let fees: Decimal = lines.iter().map(|c| c.line.fees()).sum();
    sqlx::query("UPDATE cod_settlements SET total_collected = ?, total_fees = ?, total_net = ? WHERE id = ?")
        .bind(collected)
        .bind(fees)
        .bind(collected - fees)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<CodReq>) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.create")?;
    let mut tx = state.db.begin().await?;
    let lines = validate(&mut tx, &user, &mut req, None).await?;
    let code = next_number(&mut tx, "COD_SETTLEMENT").await?;
    let id = sqlx::query(
        "INSERT INTO cod_settlements (code, partner_id, doc_date, from_date, to_date, partner_statement_no, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.partner_id)
    .bind(req.doc_date)
    .bind(req.from_date)
    .bind(req.to_date)
    .bind(&req.partner_statement_no)
    .bind(&req.note)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_lines(&mut tx, id, &lines).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "sales", "cod_settlement", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

#[derive(sqlx::FromRow)]
struct Locked {
    code: String,
    partner_id: u64,
    doc_date: Option<NaiveDate>,
    status: String,
    total_net: Decimal,
    received_amount: Decimal,
    version: u32,
}

/// Khoá phiếu, kiểm trạng thái.
async fn lock(tx: &mut Tx<'_>, user: &AuthUser, id: u64, allowed: &[&str]) -> ApiResult<Locked> {
    let s: Locked = sqlx::query_as(
        "SELECT code, partner_id, doc_date, status, total_net, received_amount, version FROM cod_settlements WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu đối soát".into()))?;
    ensure_scope(&mut **tx, user, id).await?;
    if !allowed.contains(&s.status.as_str()) {
        return Err(
            AppError::Conflict(format!("Phiếu {} đang ở trạng thái không cho phép thao tác này", s.code)).into()
        );
    }
    Ok(s)
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<CodReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.update")?;
    let mut tx = state.db.begin().await?;
    let s = lock(&mut tx, &user, id, &["DRAFT"]).await?;
    if require_version(req.version)? != s.version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let lines = validate(&mut tx, &user, &mut req, Some(id)).await?;
    sqlx::query(
        "UPDATE cod_settlements SET partner_id = ?, doc_date = ?, from_date = ?, to_date = ?, partner_statement_no = ?, note = ?,
                version = version + 1
          WHERE id = ?",
    )
    .bind(req.partner_id)
    .bind(req.doc_date)
    .bind(req.from_date)
    .bind(req.to_date)
    .bind(&req.partner_statement_no)
    .bind(&req.note)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    save_lines(&mut tx, id, &lines).await?;
    log_change(&mut *tx, &user.actor, "UPDATE", "sales", "cod_settlement", id, Some(&s.code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("sales.cod.delete")?;
    let mut tx = state.db.begin().await?;
    let s = lock(&mut tx, &user, id, &["DRAFT"]).await?;
    sqlx::query("DELETE FROM cod_settlements WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "sales", "cod_settlement", id, Some(&s.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- xác nhận / nhận tiền / huỷ

/// Tính lại chi phí đơn hàng của đơn và ghi lịch sử đơn.
async fn order_costs_changed(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    order: u64,
    kind: &str,
    changes: Value,
) -> ApiResult<()> {
    sqlx::query(
        "UPDATE sales_orders SET direct_cost_amount = (SELECT COALESCE(SUM(amount), 0) FROM sales_order_costs
                                                         WHERE order_id = ? AND status = 'POSTED')
          WHERE id = ?",
    )
    .bind(order)
    .bind(order)
    .execute(&mut **tx)
    .await?;
    event(tx, order, kind, None, None, Some(changes), user.id).await
}

async fn refresh_orders(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<()> {
    let orders: Vec<(u64,)> =
        sqlx::query_as("SELECT DISTINCT order_id FROM cod_settlement_lines WHERE settlement_id = ?")
            .bind(id)
            .fetch_all(&mut **tx)
            .await?;
    for (o,) in orders {
        refresh_payment(tx, user, o).await?;
    }
    Ok(())
}

/// Xác nhận: kiểm lại số còn phải thu của từng đơn, cấn trừ số đã thu hộ, ghi khoản thực nhận phải thu,
/// chi phí đơn hàng từ các khoản phí và bút toán phí.
async fn confirm(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.post")?;
    let mut tx = state.db.begin().await?;
    let s = lock(&mut tx, &user, id, &["DRAFT"]).await?;
    let date = s.doc_date.ok_or_else(|| AppError::field("doc_date", "Chọn ngày đối soát"))?;
    let (period_id, _) = open_period(&mut tx, date).await?;
    type LineRow = (u64, u64, Decimal, Decimal, Decimal, Decimal, Decimal, Option<String>);
    let rows: Vec<LineRow> = sqlx::query_as(
        "SELECT id, order_id, collected_amount, shipping_fee, cod_fee, marketplace_fee, other_fee, note
           FROM cod_settlement_lines WHERE settlement_id = ? ORDER BY order_id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    if rows.is_empty() {
        return Err(AppError::business("COD_EMPTY", "Phiếu đối soát chưa có đơn nào").into());
    }
    // (dòng, đơn, số liệu, các khoản phải thu còn mở của đơn)
    let mut checked: Vec<(u64, u64, CodLine, OpenItems)> = Vec::new();
    for (line_id, order, collected, ship, cod, mkt, other, note) in rows {
        let (code, status): (String, String) =
            sqlx::query_as("SELECT code, status FROM sales_orders WHERE id = ? FOR UPDATE")
                .bind(order)
                .fetch_one(&mut *tx)
                .await?;
        if !matches!(status.as_str(), "DELIVERED" | "COMPLETED") {
            return Err(
                AppError::business("ORDER_NOT_DELIVERED", format!("Đơn {code} chưa ở trạng thái đã giao")).into()
            );
        }
        let open: Vec<(u64, Decimal)> = sqlx::query_as(
            "SELECT id, open_amount FROM debt_entries
              WHERE side = 'AR' AND doc_type = 'SALES_ORDER' AND doc_id = ? AND partner_id = ? AND debit > 0 AND open_amount > 0
              ORDER BY id FOR UPDATE",
        )
        .bind(order)
        .bind(s.partner_id)
        .fetch_all(&mut *tx)
        .await?;
        let expected: Decimal = open.iter().map(|(_, o)| *o).sum();
        let line =
            CodLine { expected, collected, shipping_fee: ship, cod_fee: cod, marketplace_fee: mkt, other_fee: other };
        if expected <= Decimal::ZERO {
            return Err(AppError::business(
                "ORDER_NOT_RECEIVABLE",
                format!("Đơn {code} không còn khoản phải thu với đối tác này"),
            )
            .into());
        }
        if let Some((_, msg)) = line.errors().first() {
            return Err(AppError::business(
                "COD_LINE_INVALID",
                format!("Đơn {code}: {msg} ({})", expected.normalize()),
            )
            .into());
        }
        if !line.difference().is_zero() && note.is_none() {
            return Err(AppError::business(
                "COD_DIFF_NOTE",
                format!("Đơn {code} lệch {} so với số phải thu: nhập ghi chú lý do", line.difference().normalize()),
            )
            .into());
        }
        sqlx::query("UPDATE cod_settlement_lines SET expected_amount = ?, net_amount = ?, difference = ? WHERE id = ?")
            .bind(expected)
            .bind(line.net())
            .bind(line.difference())
            .bind(line_id)
            .execute(&mut *tx)
            .await?;
        checked.push((line_id, order, line, open));
    }
    let collected: Decimal = checked.iter().map(|c| c.2.collected).sum();
    let fees: Decimal = checked.iter().map(|c| c.2.fees()).sum();
    let net = collected - fees;
    if net < Decimal::ZERO {
        return Err(AppError::business("COD_NET_NEGATIVE", "Tổng phí lớn hơn tổng số đã thu hộ, thực nhận âm").into());
    }
    // Công nợ: số đã thu hộ cấn trừ khoản phải thu của từng đơn; phần thực nhận là khoản phải thu của phiếu.
    let entry = |debit: Decimal, credit: Decimal, description: String| NewEntry {
        partner_id: s.partner_id,
        side: "AR",
        doc_type: "COD_SETTLEMENT",
        doc_id: id,
        doc_code: &s.code,
        doc_date: date,
        due_date: (debit > Decimal::ZERO).then_some(date),
        debit,
        credit,
        description,
        period_id: Some(period_id),
    };
    if collected > Decimal::ZERO {
        let credit =
            add_entry(&mut tx, entry(Decimal::ZERO, collected, format!("Đối soát {}: đối tác đã thu hộ", s.code)))
                .await?;
        for (_, _, line, open) in &checked {
            for (target, take) in allocate_oldest_first(open, line.collected) {
                settle(&mut tx, credit, target, take, date).await?;
            }
        }
    }
    if net > Decimal::ZERO {
        add_entry(&mut tx, entry(net, Decimal::ZERO, format!("Đối soát {}: thực nhận phải thu", s.code))).await?;
    }
    // Phí bị trừ → chi phí đơn hàng (đã gồm VAT, ghi cả vào chi phí).
    let mut types = BTreeMap::new();
    for t in FEE_TYPES {
        let row: Option<(u64,)> = sqlx::query_as(
            "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE t.code = 'ORDER_COST_TYPE' AND v.code = ?",
        )
        .bind(t)
        .fetch_optional(&mut *tx)
        .await?;
        let (type_id,) = row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("thiếu loại chi phí đơn hàng {t}")))?;
        types.insert(t, type_id);
    }
    for (line_id, order, line, _) in &checked {
        let amounts = [line.shipping_fee, line.cod_fee, line.marketplace_fee, line.other_fee];
        if amounts.iter().all(|f| f.is_zero()) {
            continue;
        }
        for (t, amount) in FEE_TYPES.iter().zip(amounts) {
            if amount.is_zero() {
                continue;
            }
            sqlx::query(
                "INSERT INTO sales_order_costs (order_id, cost_type_id, partner_id, amount, vat_amount, cod_settlement_line_id, note, created_by)
                 VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
            )
            .bind(order)
            .bind(types[t])
            .bind(s.partner_id)
            .bind(amount)
            .bind(line_id)
            .bind(format!("Đối soát {}", s.code))
            .bind(user.id)
            .execute(&mut *tx)
            .await?;
        }
        order_costs_changed(&mut tx, &user, *order, "COD_SETTLE", json!({ "settlement": s.code, "fees": line.fees() }))
            .await?;
    }
    let status = received_status(net, Decimal::ZERO);
    sqlx::query(
        "UPDATE cod_settlements SET status = ?, period_id = ?, total_collected = ?, total_fees = ?, total_net = ?, confirmed_at = NOW(3),
                confirmed_by = ?, version = version + 1
          WHERE id = ?",
    )
    .bind(status)
    .bind(period_id)
    .bind(collected)
    .bind(fees)
    .bind(net)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::post_cod_settlement(&mut tx, id, Some(user.id)).await?;
    log_change(&mut *tx, &user.actor, "CONFIRM", "sales", "cod_settlement", id, Some(&s.code), None, None).await?;
    if status == "RECEIVED" {
        refresh_orders(&mut tx, &user, id).await?;
    }
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Tính lại số đã nhận của phiếu từ các phiếu thu đã ghi sổ cấn trừ vào phiếu (gọi khi ghi sổ / huỷ phiếu thu);
/// đổi trạng thái Đã xác nhận ↔ Đã nhận tiền thì tính lại số đã thu của các đơn.
pub async fn refresh_received(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<()> {
    let (status, net): (String, Decimal) =
        sqlx::query_as("SELECT status, total_net FROM cod_settlements WHERE id = ? FOR UPDATE")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    if !matches!(status.as_str(), "CONFIRMED" | "RECEIVED") {
        return Ok(());
    }
    let (received,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(a.amount), 0) FROM cash_voucher_allocations a
           JOIN cash_vouchers v ON v.id = a.voucher_id AND v.status = 'POSTED' AND v.voucher_type = 'RECEIPT'
          WHERE a.doc_type = 'COD_SETTLEMENT' AND a.doc_id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let to = received_status(net, received);
    sqlx::query("UPDATE cod_settlements SET received_amount = ?, status = ? WHERE id = ?")
        .bind(received)
        .bind(to)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    if to != status {
        refresh_orders(tx, user, id).await?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct ReceiveReq {
    cash_account_id: u64,
    /// Bỏ trống = toàn bộ phần thực nhận còn lại.
    amount: Option<Decimal>,
    doc_date: Option<NaiveDate>,
    bank_reference: Option<String>,
}

/// Tiền đối soát về: lập và ghi sổ phiếu thu (loại "Thu tiền đối soát COD/sàn", TK 131) cấn trừ vào phiếu.
async fn receive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReceiveReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.view")?;
    let mut tx = state.db.begin().await?;
    let s = lock(&mut tx, &user, id, &["CONFIRMED"]).await?;
    let left = s.total_net - s.received_amount;
    let amount = round_dong(req.amount.unwrap_or(left));
    if amount <= Decimal::ZERO || amount > left {
        return Err(
            AppError::field("amount", format!("Số tiền phải lớn hơn 0 và không quá {}", left.normalize())).into()
        );
    }
    let category: Option<(u64,)> = sqlx::query_as(
        "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE t.code = 'CASH_IN_TYPE' AND v.code = 'COD_SETTLEMENT'",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let (is_carrier,): (bool,) =
        sqlx::query_as("SELECT is_carrier FROM partners WHERE id = ?").bind(s.partner_id).fetch_one(&mut *tx).await?;
    let voucher = VoucherReq {
        voucher_type: "RECEIPT".into(),
        cash_account_id: req.cash_account_id,
        category_id: category.map(|c| c.0),
        doc_date: req.doc_date,
        object_type: Some(if is_carrier { "CARRIER" } else { "MARKETPLACE" }.into()),
        partner_id: Some(s.partner_id),
        reason: format!("Thu tiền đối soát {}", s.code),
        amount,
        payment_method: Some("TRANSFER".into()),
        bank_reference: req.bank_reference,
        allocations: vec![AllocReq { doc_type: "COD_SETTLEMENT".into(), doc_id: id, amount }],
        post: true,
        ..Default::default()
    };
    create_in_tx(&mut tx, &user, voucher).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

#[derive(Deserialize)]
struct CancelReq {
    reason: Option<String>,
}

/// Huỷ phiếu đã xác nhận khi chưa có phiếu thu: bỏ cấn trừ các đơn, đảo công nợ, xoá chi phí đơn đã ghi, bút toán đảo.
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CancelReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.cod.cancel")?;
    let reason =
        non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?.to_string();
    let mut tx = state.db.begin().await?;
    let s = lock(&mut tx, &user, id, &["CONFIRMED", "RECEIVED"]).await?;
    if s.received_amount > Decimal::ZERO {
        return Err(AppError::business(
            "COD_RECEIVED",
            format!("Phiếu {} đã có phiếu thu tiền đối soát: huỷ phiếu thu trước", s.code),
        )
        .into());
    }
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(&mut tx, today).await?;
    let entries: Vec<(u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, debit, credit FROM debt_entries WHERE doc_type = 'COD_SETTLEMENT' AND doc_id = ? ORDER BY id FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for (entry, debit, credit) in entries {
        unsettle_all(&mut tx, entry).await?;
        let rev = add_entry(
            &mut tx,
            NewEntry {
                partner_id: s.partner_id,
                side: "AR",
                doc_type: "COD_SETTLEMENT",
                doc_id: id,
                doc_code: &s.code,
                doc_date: today,
                due_date: None,
                debit: credit,
                credit: debit,
                description: format!("Huỷ đối soát {}: {reason}", s.code),
                period_id: Some(period_id),
            },
        )
        .await?;
        settle(&mut tx, entry, rev, debit + credit, today).await?;
    }
    let costs: Vec<(u64,)> = sqlx::query_as(
        "SELECT DISTINCT c.order_id FROM sales_order_costs c JOIN cod_settlement_lines l ON l.id = c.cod_settlement_line_id
          WHERE l.settlement_id = ?",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query(
        "DELETE c FROM sales_order_costs c JOIN cod_settlement_lines l ON l.id = c.cod_settlement_line_id WHERE l.settlement_id = ?",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    for (order,) in costs {
        order_costs_changed(&mut tx, &user, order, "COD_UNSETTLE", json!({ "settlement": s.code, "reason": reason }))
            .await?;
    }
    sqlx::query(
        "UPDATE cod_settlements SET status = 'CANCELLED', cancelled_at = NOW(3), cancel_reason = ?, version = version + 1 WHERE id = ?",
    )
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::cancel_cod_settlement(&mut tx, id, today, Some(user.id)).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "sales",
        "cod_settlement",
        id,
        Some(&s.code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    if s.status == "RECEIVED" {
        refresh_orders(&mut tx, &user, id).await?;
    }
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}
