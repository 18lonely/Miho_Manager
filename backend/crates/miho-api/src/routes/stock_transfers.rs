//! Chuyển kho 2 bước (§5.6, UC-INV-04): Nháp → Xuất chuyển (Đang chuyển) → Nhận hàng (Đã nhận); huỷ được khi còn
//! Nháp hoặc Đang chuyển (hàng về lại kho nguồn bằng phiếu đảo).
//!
//! - Xuất chuyển: phiếu TRANSFER_OUT ở kho nguồn, hàng sang tình trạng "Đang chuyển" ở kho đích (`stock::post_transfer_out`).
//! - Nhận hàng: thủ kho kho đích nhập SL thực nhận từng dòng (không vượt SL chuyển); phần nhận → phiếu TRANSFER_IN
//!   (Đang chuyển → Tốt); phần thiếu → phiếu xuất kho nguồn gốc TRANSFER ở kho đích, tính giá vốn và hạch toán
//!   Nợ 1381 (hàng thiếu chờ xử lý). Hàng serial phải nhận đủ.
//! - Giá vốn không đổi (tính chung toàn công ty), xuất / nhận chuyển không sinh bút toán.
//! - Phạm vi kho: người phạm vi WAREHOUSE thấy phiếu có kho nguồn hoặc kho đích được gán; xuất / huỷ cần kho nguồn,
//!   nhận cần kho đích.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::inventory::Direction;
use miho_core::sequence::next_number;
use miho_core::stock::{post_document, post_transfer_in, post_transfer_out, reverse_transfer_out, sequence_for};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::notify::{self, Note, Scope};
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, num, opt, text, time, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::report_tables::Cell;
use crate::routes::stock_documents::{insert_lines, vn_day_start, warehouse_allowed, LineReq};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/ship", post(ship))
        .route("/{id}/receive", post(receive))
        .route("/{id}/cancel", post(cancel))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    from_warehouse_id: Option<u64>,
    to_warehouse_id: Option<u64>,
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
    from_warehouse_id: u64,
    from_warehouse_name: String,
    to_warehouse_id: u64,
    to_warehouse_name: String,
    status: String,
    line_count: i64,
    has_shortage: bool,
    shipped_at: Option<DateTime<Utc>>,
    received_at: Option<DateTime<Utc>>,
    note: Option<String>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
}

/// Phạm vi kho: thấy phiếu có kho nguồn hoặc kho đích được gán.
pub fn push_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    if user.authz.data_scope == DataScope::Warehouse {
        let ids = &user.authz.warehouse_ids;
        if ids.is_empty() {
            qb.push(" AND 1 = 0");
            return;
        }
        for (i, col) in ["t.from_warehouse_id", "t.to_warehouse_id"].iter().enumerate() {
            qb.push(if i == 0 { " AND (" } else { " OR " }).push(*col).push(" IN (");
            let mut sep = qb.separated(", ");
            for id in ids {
                sep.push_bind(*id);
            }
            qb.push(")");
        }
        qb.push(")");
    }
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_scope(qb, user);
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (t.code LIKE ").push_bind(p.clone()).push(" OR t.note LIKE ").push_bind(p).push(")");
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND t.status = ").push_bind(s.to_string());
    }
    if let Some(w) = q.from_warehouse_id {
        qb.push(" AND t.from_warehouse_id = ").push_bind(w);
    }
    if let Some(w) = q.to_warehouse_id {
        qb.push(" AND t.to_warehouse_id = ").push_bind(w);
    }
    if let Some(d) = q.from {
        qb.push(" AND t.created_at >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND t.created_at < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    list_filter::push(qb, "stock-transfers", q.conditions.as_deref(), user)
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT t.id, t.code, t.from_warehouse_id, fw.name AS from_warehouse_name, t.to_warehouse_id, tw.name AS to_warehouse_name,
                t.status, (SELECT COUNT(*) FROM stock_transfer_lines l WHERE l.transfer_id = t.id) AS line_count,
                t.shortage_document_id IS NOT NULL AS has_shortage, t.shipped_at, t.received_at, t.note, t.created_at,
                u.full_name AS created_by_name
           FROM stock_transfers t
           JOIN warehouses fw ON fw.id = t.from_warehouse_id
           JOIN warehouses tw ON tw.id = t.to_warehouse_id
           LEFT JOIN users u ON u.id = t.created_by",
    );
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by("stock-transfers", q.sort.as_deref(), user, "t.id", "t.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    user.require("inventory.transfer.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM stock_transfers t");
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let _ = list_export::begin(&state, &user, "inventory.transfer").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                time(r.created_at),
                text(r.from_warehouse_name),
                text(r.to_warehouse_name),
                text(match r.status.as_str() {
                    "DRAFT" => "Nháp",
                    "IN_TRANSIT" => "Đang chuyển",
                    "RECEIVED" => "Đã nhận",
                    _ => "Đã huỷ",
                }),
                num(Some(r.line_count.into())),
                text(if r.has_shortage { "Có" } else { "" }),
                r.shipped_at.map_or(Cell::Empty, time),
                r.received_at.map_or(Cell::Empty, time),
                opt(r.created_by_name),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày lập",
        "Kho xuất",
        "Kho nhận",
        "Trạng thái",
        "Số dòng",
        "Nhận thiếu",
        "Ngày xuất",
        "Ngày nhận",
        "Người lập",
        "Ghi chú",
    ];
    list_export::finish("chuyen-kho", "Chuyển kho", (q.from, q.to), &columns, &[], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    from_warehouse_id: u64,
    from_warehouse_name: String,
    to_warehouse_id: u64,
    to_warehouse_name: String,
    status: String,
    out_document_id: Option<u64>,
    out_document_code: Option<String>,
    in_document_id: Option<u64>,
    in_document_code: Option<String>,
    shortage_document_id: Option<u64>,
    shortage_document_code: Option<String>,
    return_document_id: Option<u64>,
    return_document_code: Option<String>,
    shipped_at: Option<DateTime<Utc>>,
    received_at: Option<DateTime<Utc>>,
    note: Option<String>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineOut {
    id: u64,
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
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    qty_sent: Decimal,
    qty_received: Option<Decimal>,
    serial_nos: Option<SqlJson<Vec<String>>>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineOut>,
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    user.require("inventory.transfer.view")?;
    let header: Header = sqlx::query_as(
        "SELECT t.id, t.code, t.from_warehouse_id, fw.name AS from_warehouse_name, t.to_warehouse_id, tw.name AS to_warehouse_name,
                t.status, t.out_document_id, od.code AS out_document_code, t.in_document_id, idoc.code AS in_document_code,
                t.shortage_document_id, sd.code AS shortage_document_code, rd.id AS return_document_id, rd.code AS return_document_code,
                t.shipped_at, t.received_at, t.note, t.created_at, u.full_name AS created_by_name, t.version
           FROM stock_transfers t
           JOIN warehouses fw ON fw.id = t.from_warehouse_id
           JOIN warehouses tw ON tw.id = t.to_warehouse_id
           LEFT JOIN stock_documents od ON od.id = t.out_document_id
           LEFT JOIN stock_documents idoc ON idoc.id = t.in_document_id
           LEFT JOIN stock_documents sd ON sd.id = t.shortage_document_id
           LEFT JOIN stock_documents rd ON rd.reversal_of_id = t.out_document_id
           LEFT JOIN users u ON u.id = t.created_by
          WHERE t.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chuyển kho".into()))?;
    if !warehouse_allowed(user, header.from_warehouse_id) && !warehouse_allowed(user, header.to_warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, l.unit_id, u.name AS unit_name, l.factor,
                l.lot_id, lo.lot_no, lo.exp_date, l.qty_sent, l.qty_received, l.serial_nos
           FROM stock_transfer_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units u ON u.id = l.unit_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
          WHERE l.transfer_id = ? ORDER BY l.id",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for l in lines.iter_mut() {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
    }
    Ok(Detail { header, lines })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Kiểm quyền và phạm vi xem chứng từ, đúng như mở chi tiết (dùng cho file đính kèm).
pub async fn ensure_view(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
    get_one(State(state.clone()), user.clone(), Path(id)).await.map(|_| ())
}

// ---------------------------------------------------------------- tạo / sửa nháp

#[derive(Deserialize, Serialize)]
struct LineIn {
    variant_id: u64,
    unit_id: u64,
    qty: Decimal,
    lot_id: Option<u64>,
    #[serde(default)]
    serial_nos: Vec<String>,
}

#[derive(Deserialize, Serialize)]
struct TransferReq {
    from_warehouse_id: u64,
    to_warehouse_id: u64,
    note: Option<String>,
    #[serde(default)]
    lines: Vec<LineIn>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

async fn validate(tx: &mut Tx<'_>, user: &AuthUser, req: &mut TransferReq) -> ApiResult<()> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |f: String, m: String| e.entry(f).or_default().push(m);
    if req.from_warehouse_id == req.to_warehouse_id {
        add("to_warehouse_id".into(), "Kho đích phải khác kho nguồn".into());
    }
    if !warehouse_allowed(user, req.from_warehouse_id) {
        add("from_warehouse_id".into(), "Bạn không được thao tác trên kho nguồn này".into());
    }
    for (field, wh) in [("from_warehouse_id", req.from_warehouse_id), ("to_warehouse_id", req.to_warehouse_id)] {
        let ok: Option<(u64,)> =
            sqlx::query_as("SELECT id FROM warehouses WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
                .bind(wh)
                .fetch_optional(&mut **tx)
                .await?;
        if ok.is_none() {
            add(field.into(), "Kho không hợp lệ".into());
        }
    }
    if req.lines.is_empty() {
        add("lines".into(), "Thêm ít nhất một dòng hàng".into());
    }
    for (i, l) in req.lines.iter_mut().enumerate() {
        if l.qty <= Decimal::ZERO {
            add(format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0".into());
        }
        l.serial_nos = l.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(())
}

async fn save_lines(tx: &mut Tx<'_>, id: u64, req: &TransferReq) -> ApiResult<()> {
    sqlx::query("DELETE FROM stock_transfer_lines WHERE transfer_id = ?").bind(id).execute(&mut **tx).await?;
    for (i, l) in req.lines.iter().enumerate() {
        let row: Option<(Decimal,)> = sqlx::query_as(
            "SELECT pu.factor FROM product_variants v JOIN product_units pu ON pu.product_id = v.product_id AND pu.unit_id = ?
              WHERE v.id = ?",
        )
        .bind(l.unit_id)
        .bind(l.variant_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (factor,) =
            row.ok_or_else(|| AppError::field(&format!("lines[{i}].unit_id"), "ĐVT không thuộc sản phẩm của SKU"))?;
        sqlx::query(
            "INSERT INTO stock_transfer_lines (transfer_id, variant_id, lot_id, unit_id, factor, qty_sent, serial_nos)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(l.variant_id)
        .bind(l.lot_id)
        .bind(l.unit_id)
        .bind(factor)
        .bind(l.qty)
        .bind((!l.serial_nos.is_empty()).then_some(SqlJson(&l.serial_nos)))
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<TransferReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.transfer.create")?;
    let mut tx = state.db.begin().await?;
    validate(&mut tx, &user, &mut req).await?;
    let code = next_number(&mut tx, "STOCK_TRANSFER").await?;
    let id = sqlx::query("INSERT INTO stock_transfers (code, from_warehouse_id, to_warehouse_id, note, created_by) VALUES (?, ?, ?, ?, ?)")
        .bind(&code)
        .bind(req.from_warehouse_id)
        .bind(req.to_warehouse_id)
        .bind(non_empty(req.note.as_deref()))
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    save_lines(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "inventory", "stock_transfer", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Khoá phiếu chuyển để thao tác: (số, trạng thái, kho nguồn, kho đích, phiếu xuất chuyển, version).
async fn lock(tx: &mut Tx<'_>, id: u64) -> ApiResult<(String, String, u64, u64, Option<u64>, u32)> {
    sqlx::query_as(
        "SELECT code, status, from_warehouse_id, to_warehouse_id, out_document_id, version FROM stock_transfers WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chuyển kho".into()).into())
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<TransferReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.transfer.update")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, status, from, _, _, version) = lock(&mut tx, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    if !warehouse_allowed(&user, from) {
        return Err(AppError::Forbidden.into());
    }
    if require_version(req.version)? != version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    validate(&mut tx, &user, &mut req).await?;
    sqlx::query("UPDATE stock_transfers SET from_warehouse_id = ?, to_warehouse_id = ?, note = ?, version = version + 1 WHERE id = ?")
        .bind(req.from_warehouse_id)
        .bind(req.to_warehouse_id)
        .bind(non_empty(req.note.as_deref()))
        .bind(id)
        .execute(&mut *tx)
        .await?;
    save_lines(&mut tx, id, &req).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "inventory",
        "stock_transfer",
        id,
        Some(&code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("inventory.transfer.delete")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, status, from, ..) = lock(&mut tx, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    if !warehouse_allowed(&user, from) {
        return Err(AppError::Forbidden.into());
    }
    sqlx::query("DELETE FROM stock_transfers WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "inventory",
        "stock_transfer",
        id,
        Some(&code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- xuất chuyển / nhận / huỷ

/// (id dòng, SKU, ĐVT, hệ số, lô, SL chuyển, serial, kiểu theo dõi)
type TLine = (u64, u64, u64, Decimal, Option<u64>, Decimal, Option<SqlJson<Vec<String>>>, String);

async fn transfer_lines(tx: &mut Tx<'_>, id: u64) -> ApiResult<Vec<TLine>> {
    Ok(sqlx::query_as(
        "SELECT l.id, l.variant_id, l.unit_id, l.factor, l.lot_id, l.qty_sent, l.serial_nos, p.tracking_type
           FROM stock_transfer_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
          WHERE l.transfer_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?)
}

/// Tạo phiếu kho nháp gốc chuyển kho (ngày = bây giờ) với các dòng (dòng chuyển, SL, serial) ở tình trạng `status`.
#[allow(clippy::too_many_arguments)]
async fn new_doc(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    doc_type: &str,
    dir: Direction,
    wh: u64,
    transfer: (u64, &str),
    note: String,
    status: &str,
    lines: &[(&TLine, Decimal, Vec<String>)],
) -> ApiResult<u64> {
    let code = next_number(tx, sequence_for(dir)).await?;
    let now = Utc::now();
    let doc_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, warehouse_id, source_type, source_id, doc_date, posting_date, note, created_by)
         VALUES (?, ?, ?, 'TRANSFER', ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(doc_type)
    .bind(wh)
    .bind(transfer.0)
    .bind(now)
    .bind(miho_core::stock::vn_date(now))
    .bind(note)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    let reqs: Vec<LineReq> = lines
        .iter()
        .map(|(l, qty, serials)| LineReq {
            variant_id: l.1,
            unit_id: l.2,
            qty: *qty,
            lot_id: l.4,
            lot_no: None,
            mfg_date: None,
            exp_date: None,
            serial_nos: serials.clone(),
            unit_price: None,
            stock_status: Some(status.to_string()),
            note: None,
            source_line_id: Some(l.0),
        })
        .collect();
    // Dòng đã chọn lô có sẵn (không tạo lô mới) nên đi theo nhánh chiều xuất của insert_lines.
    insert_lines(tx, doc_id, Direction::Out, &reqs).await?;
    Ok(doc_id)
}

/// Xuất chuyển: trừ tồn kho nguồn, hàng sang "Đang chuyển" ở kho đích.
async fn ship(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("inventory.transfer.ship")?;
    let mut tx = state.db.begin().await?;
    let (code, status, from, to, ..) = lock(&mut tx, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    if !warehouse_allowed(&user, from) {
        return Err(AppError::Forbidden.into());
    }
    let lines = transfer_lines(&mut tx, id).await?;
    let picked: Vec<(&TLine, Decimal, Vec<String>)> =
        lines.iter().map(|l| (l, l.5, l.6.as_ref().map(|j| j.0.clone()).unwrap_or_default())).collect();
    let doc = new_doc(
        &mut tx,
        &user,
        "TRANSFER_OUT",
        Direction::Out,
        from,
        (id, &code),
        format!("Xuất chuyển kho {code}"),
        "GOOD",
        &picked,
    )
    .await?;
    post_transfer_out(&mut tx, doc, to, Some(user.id)).await?;
    sqlx::query("UPDATE stock_transfers SET status = 'IN_TRANSIT', out_document_id = ?, shipped_at = NOW(3), version = version + 1 WHERE id = ?")
        .bind(doc)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "SHIP",
        "inventory",
        "stock_transfer",
        id,
        Some(&code),
        None,
        Some(json!({ "out_document_id": doc })),
    )
    .await?;
    let note = Note {
        kind: "TRANSFER_INCOMING",
        title: format!("Phiếu chuyển kho {code} đang chuyển đến"),
        body: None,
        link: Some(format!("/inventory/transfers?open={id}")),
    };
    let notified =
        notify::to_permission(&mut tx, "inventory.transfer.receive", Scope::Warehouse(to), false, Some(user.id), &note)
            .await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize, Serialize)]
struct ReceiveLine {
    line_id: u64,
    qty_received: Decimal,
}

#[derive(Deserialize, Serialize)]
struct ReceiveReq {
    #[serde(default)]
    lines: Vec<ReceiveLine>,
}

/// Nhận hàng tại kho đích theo SL thực nhận (dòng không gửi lên = nhận đủ). Thiếu → phiếu xuất hàng thiếu, Nợ 1381.
async fn receive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReceiveReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.transfer.receive")?;
    let mut tx = state.db.begin().await?;
    let (code, status, from, to, ..) = lock(&mut tx, id).await?;
    if status != "IN_TRANSIT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không ở trạng thái đang chuyển")).into());
    }
    if !warehouse_allowed(&user, to) {
        return Err(AppError::Forbidden.into());
    }
    let lines = transfer_lines(&mut tx, id).await?;
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let (mut got, mut short) = (Vec::new(), Vec::new());
    for (i, l) in lines.iter().enumerate() {
        let qty = req.lines.iter().find(|r| r.line_id == l.0).map(|r| r.qty_received).unwrap_or(l.5);
        let f = format!("lines[{i}].qty_received");
        if qty.is_sign_negative() || qty > l.5 {
            e.entry(f).or_default().push(format!("SL thực nhận từ 0 đến {}", l.5.normalize()));
            continue;
        }
        if l.7 == "SERIAL" && qty != l.5 {
            e.entry(f).or_default().push("Hàng theo dõi serial phải nhận đủ số lượng".into());
            continue;
        }
        let serials = l.6.as_ref().map(|j| j.0.clone()).unwrap_or_default();
        if qty > Decimal::ZERO {
            got.push((l, qty, serials));
        }
        if qty < l.5 {
            short.push((l, l.5 - qty, Vec::new()));
        }
        sqlx::query("UPDATE stock_transfer_lines SET qty_received = ? WHERE id = ?")
            .bind(qty)
            .bind(l.0)
            .execute(&mut *tx)
            .await?;
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    let in_doc = if got.is_empty() {
        None
    } else {
        let doc = new_doc(
            &mut tx,
            &user,
            "TRANSFER_IN",
            Direction::In,
            to,
            (id, &code),
            format!("Nhận chuyển kho {code}"),
            "IN_TRANSIT",
            &got,
        )
        .await?;
        post_transfer_in(&mut tx, doc, Some(user.id)).await?;
        Some(doc)
    };
    let short_doc = if short.is_empty() {
        None
    } else {
        let doc = new_doc(
            &mut tx,
            &user,
            "ISSUE",
            Direction::Out,
            to,
            (id, &code),
            format!("Hàng thiếu khi nhận chuyển kho {code}"),
            "IN_TRANSIT",
            &short,
        )
        .await?;
        post_document(&mut tx, doc, Some(user.id)).await?;
        Some(doc)
    };
    sqlx::query(
        "UPDATE stock_transfers SET status = 'RECEIVED', in_document_id = ?, shortage_document_id = ?, received_at = NOW(3),
                version = version + 1 WHERE id = ?",
    )
    .bind(in_doc)
    .bind(short_doc)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "RECEIVE",
        "inventory",
        "stock_transfer",
        id,
        Some(&code),
        None,
        Some(json!({ "in_document_id": in_doc, "shortage_document_id": short_doc, "request": req })),
    )
    .await?;
    // Nhận thiếu: báo người xuất chuyển của kho nguồn và quản trị để xử lý hàng thiếu (Nợ 1381).
    let notified = if short.is_empty() {
        Vec::new()
    } else {
        let note = Note {
            kind: "TRANSFER_SHORTAGE",
            title: format!("Phiếu chuyển kho {code} nhận thiếu hàng"),
            body: Some(format!("{} dòng hàng nhận thiếu, đã ghi hàng thiếu chờ xử lý", short.len())),
            link: Some(format!("/inventory/transfers?open={id}")),
        };
        notify::to_permission(&mut tx, "inventory.transfer.ship", Scope::Warehouse(from), true, Some(user.id), &note)
            .await?
    };
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Huỷ phiếu nháp, hoặc phiếu đang chuyển (hàng về lại kho nguồn bằng phiếu đảo).
async fn cancel(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("inventory.transfer.cancel")?;
    let mut tx = state.db.begin().await?;
    let (code, status, from, to, out_doc, _) = lock(&mut tx, id).await?;
    if !warehouse_allowed(&user, from) {
        return Err(AppError::Forbidden.into());
    }
    let reversal = match (status.as_str(), out_doc) {
        ("DRAFT", _) => None,
        ("IN_TRANSIT", Some(doc)) => Some(reverse_transfer_out(&mut tx, doc, to, Some(user.id)).await?),
        _ => return Err(AppError::Conflict(format!("Phiếu {code} đã nhận hoặc đã huỷ, không huỷ được")).into()),
    };
    sqlx::query("UPDATE stock_transfers SET status = 'CANCELLED', version = version + 1 WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "inventory",
        "stock_transfer",
        id,
        Some(&code),
        None,
        Some(json!({ "reversal": reversal.map(|(rid, rcode)| json!({ "id": rid, "code": rcode })) })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
