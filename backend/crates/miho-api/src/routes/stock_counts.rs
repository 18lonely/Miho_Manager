//! Kiểm kê (§5.6, UC-INV-07): không khoá kho.
//!
//! - Nháp: kho, phạm vi (toàn kho / danh mục SP gồm danh mục con / vị trí kho), ghi chú.
//! - Bắt đầu kiểm: chụp số sổ sách các dòng tồn Tốt / Lỗi khác 0 trong phạm vi (SKU × lô × tình trạng) và mốc
//!   `stock_moves.id`; biến động sau chụp = tổng nhập − xuất của các dòng sổ kho sau mốc đó.
//! - Đang đếm: nhiều người nhập SL thực đếm từng dòng (ghi người đếm), thêm dòng có hàng mà sổ không có.
//! - Gửi duyệt (mọi dòng đã đếm) → Duyệt: chênh lệch = đếm − (sổ lúc chụp + biến động sau chụp); thừa → phiếu nhập
//!   gốc COUNT theo đơn giá bình quân hiện tại (Nợ 1561 / Có 3381), thiếu → phiếu xuất gốc COUNT tính giá vốn
//!   (Nợ 1381 / Có 1561, 1562). Hoặc Đếm lại (về Đang đếm). Hàng serial lệch thì chặn duyệt.
//! - Phạm vi kho theo kho của phiếu; giá trị chênh lệch chỉ hiện với quyền `inventory.stock.view_value`.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::count::{difference, next_status, Action};
use miho_core::inventory::Direction;
use miho_core::sequence::next_number;
use miho_core::stock::{lock_variants, post_document, sequence_for, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::notify::{self, Note, Scope};
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, num, opt, text, time, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::report_tables::Cell;
use crate::routes::stock_documents::{insert_lines, push_warehouse_scope, vn_day_start, warehouse_allowed, LineReq};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/start", post(start))
        .route("/{id}/counts", post(save_counts))
        .route("/{id}/lines", post(add_line))
        .route("/{id}/submit", post(submit))
        .route("/{id}/recount", post(recount))
        .route("/{id}/approve", post(approve))
        .route("/{id}/cancel", post(cancel))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    warehouse_id: Option<u64>,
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
    warehouse_id: u64,
    warehouse_name: String,
    scope_type: String,
    status: String,
    line_count: i64,
    counted_count: i64,
    snapshot_at: Option<DateTime<Utc>>,
    approved_at: Option<DateTime<Utc>>,
    note: Option<String>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_warehouse_scope(qb, user, "c.warehouse_id");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (c.code LIKE ").push_bind(p.clone()).push(" OR c.note LIKE ").push_bind(p).push(")");
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND c.status = ").push_bind(s.to_string());
    }
    if let Some(w) = q.warehouse_id {
        qb.push(" AND c.warehouse_id = ").push_bind(w);
    }
    if let Some(d) = q.from {
        qb.push(" AND c.created_at >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND c.created_at < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    list_filter::push(qb, "stock-counts", q.conditions.as_deref(), user)
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT c.id, c.code, c.warehouse_id, w.name AS warehouse_name, c.scope_type, c.status,
                (SELECT COUNT(*) FROM stock_count_lines l WHERE l.count_id = c.id) AS line_count,
                (SELECT COUNT(*) FROM stock_count_lines l WHERE l.count_id = c.id AND l.counted_qty IS NOT NULL) AS counted_count,
                c.snapshot_at, c.approved_at, c.note, c.created_at, u.full_name AS created_by_name
           FROM stock_counts c
           JOIN warehouses w ON w.id = c.warehouse_id
           LEFT JOIN users u ON u.id = c.created_by",
    );
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by("stock-counts", q.sort.as_deref(), user, "c.id", "c.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    user.require("inventory.count.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM stock_counts c");
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let _ = list_export::begin(&state, &user, "inventory.count").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                time(r.created_at),
                text(r.warehouse_name),
                text(match r.scope_type.as_str() {
                    "CATEGORY" => "Theo danh mục",
                    "LOCATION" => "Theo vị trí",
                    _ => "Toàn kho",
                }),
                text(match r.status.as_str() {
                    "DRAFT" => "Nháp",
                    "COUNTING" => "Đang đếm",
                    "REVIEW" => "Chờ duyệt",
                    "APPROVED" => "Đã duyệt",
                    _ => "Đã huỷ",
                }),
                num(Some(r.line_count.into())),
                num(Some(r.counted_count.into())),
                r.snapshot_at.map_or(Cell::Empty, time),
                r.approved_at.map_or(Cell::Empty, time),
                opt(r.created_by_name),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày lập",
        "Kho",
        "Phạm vi",
        "Trạng thái",
        "Số dòng",
        "Đã đếm",
        "Chụp sổ lúc",
        "Ngày duyệt",
        "Người lập",
        "Ghi chú",
    ];
    list_export::finish("kiem-ke", "Kiểm kê", (q.from, q.to), &columns, &[], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    warehouse_id: u64,
    warehouse_name: String,
    scope_type: String,
    scope_ids: Option<SqlJson<Vec<u64>>>,
    status: String,
    snapshot_at: Option<DateTime<Utc>>,
    approved_by_name: Option<String>,
    approved_at: Option<DateTime<Utc>>,
    adjustment_document_id: Option<u64>,
    adjustment_document_code: Option<String>,
    surplus_document_id: Option<u64>,
    surplus_document_code: Option<String>,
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
    unit_name: String,
    location_code: Option<String>,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    stock_status: String,
    system_qty: Decimal,
    moves_after_snapshot: Decimal,
    counted_qty: Option<Decimal>,
    diff_qty: Option<Decimal>,
    unit_cost: Option<Decimal>,
    diff_value: Option<Decimal>,
    reason: Option<String>,
    counted_by_name: Option<String>,
    counted_at: Option<DateTime<Utc>>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineOut>,
}

/// Biến động (nhập − xuất) của dòng kiểm kê sau mốc chụp sổ của phiếu.
const MOVES_AFTER: &str = "COALESCE((SELECT SUM(m.qty_in - m.qty_out) FROM stock_moves m
       WHERE m.id > c.snapshot_move_id AND m.variant_id = l.variant_id AND m.warehouse_id = c.warehouse_id
         AND m.lot_id <=> l.lot_id AND m.stock_status = l.stock_status), 0)";

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    user.require("inventory.count.view")?;
    let header: Header = sqlx::query_as(
        "SELECT c.id, c.code, c.warehouse_id, w.name AS warehouse_name, c.scope_type, c.scope_ids, c.status, c.snapshot_at,
                a.full_name AS approved_by_name, c.approved_at, c.adjustment_document_id, ad.code AS adjustment_document_code,
                c.surplus_document_id, sd.code AS surplus_document_code, c.note, c.created_at, u.full_name AS created_by_name,
                c.version
           FROM stock_counts c
           JOIN warehouses w ON w.id = c.warehouse_id
           LEFT JOIN stock_documents ad ON ad.id = c.adjustment_document_id
           LEFT JOIN stock_documents sd ON sd.id = c.surplus_document_id
           LEFT JOIN users u ON u.id = c.created_by
           LEFT JOIN users a ON a.id = c.approved_by
          WHERE c.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu kiểm kê".into()))?;
    if !warehouse_allowed(user, header.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    // Phiếu đã duyệt hiện số đã chốt; phiếu đang kiểm tính biến động và đơn giá hiện tại.
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, un.name AS unit_name, loc.code AS location_code,
                l.lot_id, lo.lot_no, lo.exp_date, l.stock_status, l.system_qty,
                IF(c.status = 'APPROVED', l.moves_after_snapshot, {MOVES_AFTER}) AS moves_after_snapshot,
                l.counted_qty, l.diff_qty, IF(c.status = 'APPROVED', l.unit_cost, ac.unit_cost) AS unit_cost, l.diff_value,
                l.reason, cu.full_name AS counted_by_name, l.counted_at
           FROM stock_count_lines l
           JOIN stock_counts c ON c.id = l.count_id
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units un ON un.id = p.base_unit_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
           LEFT JOIN avg_costs ac ON ac.variant_id = l.variant_id
           LEFT JOIN variant_locations vl ON vl.variant_id = l.variant_id AND vl.warehouse_id = c.warehouse_id
           LEFT JOIN warehouse_locations loc ON loc.id = vl.location_id
           LEFT JOIN users cu ON cu.id = l.counted_by
          WHERE l.count_id = ? ORDER BY loc.code IS NULL, loc.code, v.sku, lo.lot_no, l.stock_status, l.id"
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let see_value = user.can("inventory.stock.view_value");
    for l in &mut lines {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
        if header.status != "APPROVED" {
            if let Some(counted) = l.counted_qty {
                let (diff, value) =
                    difference(counted, l.system_qty, l.moves_after_snapshot, l.unit_cost.unwrap_or_default());
                l.diff_qty = Some(diff);
                l.diff_value = Some(value);
            }
        }
        if !see_value {
            l.unit_cost = None;
            l.diff_value = None;
        }
    }
    Ok(Detail { header, lines })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- tạo / sửa nháp

#[derive(Deserialize, Serialize)]
struct CountReq {
    warehouse_id: u64,
    scope_type: String,
    #[serde(default)]
    scope_ids: Vec<u64>,
    note: Option<String>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

async fn validate(tx: &mut Tx<'_>, user: &AuthUser, req: &CountReq) -> ApiResult<()> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |f: &str, m: &str| e.entry(f.to_string()).or_default().push(m.to_string());
    if !warehouse_allowed(user, req.warehouse_id) {
        add("warehouse_id", "Bạn không được thao tác trên kho này");
    }
    let ok: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM warehouses WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
            .bind(req.warehouse_id)
            .fetch_optional(&mut **tx)
            .await?;
    if ok.is_none() {
        add("warehouse_id", "Kho không hợp lệ");
    }
    match req.scope_type.as_str() {
        "ALL" => {}
        "CATEGORY" | "LOCATION" if req.scope_ids.is_empty() => add("scope_ids", "Chọn ít nhất một danh mục / vị trí"),
        "CATEGORY" | "LOCATION" => {
            let (table, extra) = if req.scope_type == "CATEGORY" {
                ("product_categories", String::new())
            } else {
                ("warehouse_locations", format!(" AND warehouse_id = {}", req.warehouse_id))
            };
            let mut qb = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*) FROM {table} WHERE id IN ("));
            let mut sep = qb.separated(", ");
            for id in &req.scope_ids {
                sep.push_bind(*id);
            }
            qb.push(format!("){extra}"));
            let (n,): (i64,) = qb.build_query_as().fetch_one(&mut **tx).await?;
            if n as usize != req.scope_ids.len() {
                add("scope_ids", "Danh mục / vị trí không hợp lệ (vị trí phải thuộc kho kiểm)");
            }
        }
        _ => add("scope_type", "Phạm vi phải là ALL, CATEGORY hoặc LOCATION"),
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(())
}

fn scope_json(req: &CountReq) -> Option<SqlJson<&Vec<u64>>> {
    (req.scope_type != "ALL").then_some(SqlJson(&req.scope_ids))
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<CountReq>) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.create")?;
    let mut tx = state.db.begin().await?;
    validate(&mut tx, &user, &req).await?;
    let code = next_number(&mut tx, "STOCK_COUNT").await?;
    let id = sqlx::query("INSERT INTO stock_counts (code, warehouse_id, scope_type, scope_ids, note, created_by) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(&code)
        .bind(req.warehouse_id)
        .bind(&req.scope_type)
        .bind(scope_json(&req))
        .bind(non_empty(req.note.as_deref()))
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    log_change(&mut *tx, &user.actor, "CREATE", "inventory", "stock_count", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Khoá phiếu để thao tác (kiểm phạm vi kho): (số, trạng thái, kho, mốc chụp sổ, version).
async fn lock(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<(String, String, u64, Option<u64>, u32)> {
    let row: Option<(String, String, u64, Option<u64>, u32)> = sqlx::query_as(
        "SELECT code, status, warehouse_id, snapshot_move_id, version FROM stock_counts WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let row = row.ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu kiểm kê".into()))?;
    if !warehouse_allowed(user, row.2) {
        return Err(AppError::Forbidden.into());
    }
    Ok(row)
}

fn require_status(code: &str, status: &str, want: &str, label: &str) -> ApiResult<()> {
    if status != want {
        return Err(AppError::Conflict(format!("Phiếu {code} không ở trạng thái {label}")).into());
    }
    Ok(())
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CountReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.create")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, status, _, _, version) = lock(&mut tx, &user, id).await?;
    require_status(&code, &status, "DRAFT", "nháp")?;
    if require_version(req.version)? != version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    validate(&mut tx, &user, &req).await?;
    sqlx::query("UPDATE stock_counts SET warehouse_id = ?, scope_type = ?, scope_ids = ?, note = ?, version = version + 1 WHERE id = ?")
        .bind(req.warehouse_id)
        .bind(&req.scope_type)
        .bind(scope_json(&req))
        .bind(non_empty(req.note.as_deref()))
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "inventory",
        "stock_count",
        id,
        Some(&code),
        Some(json!(before.header)),
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("inventory.count.delete")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, status, ..) = lock(&mut tx, &user, id).await?;
    require_status(&code, &status, "DRAFT", "nháp")?;
    sqlx::query("DELETE FROM stock_counts WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "inventory",
        "stock_count",
        id,
        Some(&code),
        Some(json!(before.header)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- bắt đầu kiểm (chụp sổ)

/// Chụp số sổ sách: khoá đọc mọi dòng tồn của kho (chờ các phiên đang ghi sổ kho này xong), lấy mốc sổ kho,
/// rồi sinh dòng kiểm kê từ các dòng tồn Tốt / Lỗi khác 0 trong phạm vi.
async fn start(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.create")?;
    let mut tx = state.db.begin().await?;
    let (code, status, wh, ..) = lock(&mut tx, &user, id).await?;
    let next = next_status(&status, Action::Start)?;
    let (scope_type, scope_ids): (String, Option<SqlJson<Vec<u64>>>) =
        sqlx::query_as("SELECT scope_type, scope_ids FROM stock_counts WHERE id = ?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    let ids = scope_ids.map(|j| j.0).unwrap_or_default();

    sqlx::query("SELECT id FROM stock_balances WHERE warehouse_id = ? FOR SHARE").bind(wh).execute(&mut *tx).await?;
    let (mark,): (Option<u64>,) =
        sqlx::query_as("SELECT MAX(id) FROM stock_moves FOR SHARE").fetch_one(&mut *tx).await?;
    let mark = mark.unwrap_or(0);

    let mut qb = QueryBuilder::<MySql>::new(
        "INSERT INTO stock_count_lines (count_id, variant_id, lot_id, stock_status, system_qty) SELECT ",
    );
    qb.push_bind(id).push(
        ", b.variant_id, b.lot_id, b.stock_status, b.qty_on_hand FROM stock_balances b
           JOIN product_variants v ON v.id = b.variant_id JOIN products p ON p.id = v.product_id
          WHERE b.stock_status IN ('GOOD', 'DEFECTIVE') AND b.qty_on_hand <> 0 AND b.warehouse_id = ",
    );
    qb.push_bind(wh);
    if !ids.is_empty() {
        let push_ids = |qb: &mut QueryBuilder<'_, MySql>| {
            let mut sep = qb.separated(", ");
            for i in &ids {
                sep.push_bind(*i);
            }
        };
        match scope_type.as_str() {
            "CATEGORY" => {
                // Gồm cả danh mục con.
                qb.push(
                    " AND p.category_id IN (WITH RECURSIVE t (id) AS (SELECT id FROM product_categories WHERE id IN (",
                );
                push_ids(&mut qb);
                qb.push(
                    ") UNION ALL SELECT c.id FROM product_categories c JOIN t ON c.parent_id = t.id) SELECT id FROM t)",
                );
            }
            "LOCATION" => {
                qb.push(" AND EXISTS (SELECT 1 FROM variant_locations vl WHERE vl.variant_id = b.variant_id AND vl.warehouse_id = b.warehouse_id AND vl.location_id IN (");
                push_ids(&mut qb);
                qb.push("))");
            }
            _ => {}
        }
    }
    let n = qb.build().execute(&mut *tx).await?.rows_affected();
    sqlx::query("UPDATE stock_counts SET status = ?, snapshot_at = NOW(3), snapshot_move_id = ?, version = version + 1 WHERE id = ?")
        .bind(next)
        .bind(mark)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "START",
        "inventory",
        "stock_count",
        id,
        Some(&code),
        None,
        Some(json!({ "snapshot_move_id": mark, "lines": n })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- nhập số đếm

#[derive(Deserialize, Serialize)]
struct CountIn {
    line_id: u64,
    /// Bỏ trống = chưa đếm.
    counted_qty: Option<Decimal>,
    reason: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct CountsReq {
    #[serde(default)]
    lines: Vec<CountIn>,
}

/// Lưu số đếm các dòng gửi lên (dòng khác giữ nguyên, để nhiều người đếm song song); ghi người đếm khi SL đổi.
async fn save_counts(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<CountsReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.update")?;
    let mut tx = state.db.begin().await?;
    let (code, status, ..) = lock(&mut tx, &user, id).await?;
    require_status(&code, &status, "COUNTING", "đang đếm")?;
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (i, l) in req.lines.iter().enumerate() {
        if l.counted_qty.is_some_and(|q| q.is_sign_negative()) {
            e.entry(format!("lines[{i}].counted_qty")).or_default().push("SL đếm không được âm".into());
            continue;
        }
        sqlx::query(
            "UPDATE stock_count_lines SET
                    counted_by = IF(counted_qty <=> ?, counted_by, ?), counted_at = IF(counted_qty <=> ?, counted_at, NOW(3)),
                    counted_qty = ?, reason = ?
              WHERE id = ? AND count_id = ?",
        )
        .bind(l.counted_qty)
        .bind(l.counted_qty.map(|_| user.id))
        .bind(l.counted_qty)
        .bind(l.counted_qty)
        .bind(non_empty(l.reason.as_deref()))
        .bind(l.line_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    log_change(&mut *tx, &user.actor, "COUNT", "inventory", "stock_count", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

#[derive(Deserialize, Serialize)]
struct AddLineReq {
    variant_id: u64,
    /// Hàng theo lô: số lô đã có của SKU.
    lot_no: Option<String>,
    stock_status: Option<String>,
    counted_qty: Decimal,
    reason: Option<String>,
}

/// Thêm dòng hàng đếm được mà sổ lúc chụp không có (sổ lúc chụp = 0).
async fn add_line(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<AddLineReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.update")?;
    let mut tx = state.db.begin().await?;
    let (code, status, ..) = lock(&mut tx, &user, id).await?;
    require_status(&code, &status, "COUNTING", "đang đếm")?;
    let stock_status = req.stock_status.as_deref().unwrap_or("GOOD");
    if !matches!(stock_status, "GOOD" | "DEFECTIVE") {
        return Err(AppError::field("stock_status", "Tình trạng phải là Tốt hoặc Lỗi").into());
    }
    if req.counted_qty.is_sign_negative() {
        return Err(AppError::field("counted_qty", "SL đếm không được âm").into());
    }
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT v.sku, p.tracking_type FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?",
    )
    .bind(req.variant_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (sku, tracking) = row.ok_or_else(|| AppError::field("variant_id", "SKU không hợp lệ"))?;
    let lot_id = match (tracking.as_str(), non_empty(req.lot_no.as_deref())) {
        ("LOT", Some(no)) => {
            let lot: Option<(u64,)> = sqlx::query_as("SELECT id FROM lots WHERE variant_id = ? AND lot_no = ?")
                .bind(req.variant_id)
                .bind(no)
                .fetch_optional(&mut *tx)
                .await?;
            Some(
                lot.ok_or_else(|| {
                    AppError::field(
                        "lot_no",
                        format!("SKU {sku} chưa có lô {no}; lô mới hãy nhập bằng phiếu nhập khác"),
                    )
                })?
                .0,
            )
        }
        ("LOT", None) => return Err(AppError::field("lot_no", format!("SKU {sku} theo dõi lô: nhập số lô")).into()),
        _ => None,
    };
    let dup: Option<(u64,)> = sqlx::query_as(
        "SELECT id FROM stock_count_lines WHERE count_id = ? AND variant_id = ? AND lot_id <=> ? AND stock_status = ?",
    )
    .bind(id)
    .bind(req.variant_id)
    .bind(lot_id)
    .bind(stock_status)
    .fetch_optional(&mut *tx)
    .await?;
    if dup.is_some() {
        return Err(AppError::business(
            "COUNT_LINE_EXISTS",
            format!("SKU {sku} (lô, tình trạng này) đã có trên phiếu"),
        )
        .into());
    }
    sqlx::query(
        "INSERT INTO stock_count_lines (count_id, variant_id, lot_id, stock_status, system_qty, counted_qty, reason, counted_by, counted_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, NOW(3))",
    )
    .bind(id)
    .bind(req.variant_id)
    .bind(lot_id)
    .bind(stock_status)
    .bind(req.counted_qty)
    .bind(non_empty(req.reason.as_deref()))
    .bind(user.id)
    .execute(&mut *tx)
    .await?;
    log_change(&mut *tx, &user.actor, "ADD_LINE", "inventory", "stock_count", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- gửi duyệt / đếm lại / huỷ

#[derive(Deserialize, Serialize, Default)]
struct ReasonReq {
    reason: Option<String>,
}

async fn transition(
    state: &AppState,
    user: &AuthUser,
    id: u64,
    action: Action,
    perm: &str,
    reason: Option<String>,
) -> ApiResult<Detail> {
    user.require(perm)?;
    let mut tx = state.db.begin().await?;
    let (code, status, wh, ..) = lock(&mut tx, user, id).await?;
    let next = next_status(&status, action)?;
    if action == Action::Submit {
        let (left,): (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM stock_count_lines WHERE count_id = ? AND counted_qty IS NULL")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        if left > 0 {
            return Err(AppError::business("COUNT_NOT_FINISHED", format!("Còn {left} dòng chưa nhập SL đếm")).into());
        }
    }
    sqlx::query("UPDATE stock_counts SET status = ?, version = version + 1 WHERE id = ?")
        .bind(next)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let verb = match action {
        Action::Submit => "SUBMIT",
        Action::Recount => "RECOUNT",
        Action::Cancel => "CANCEL",
        Action::Start | Action::Approve => unreachable!("có handler riêng"),
    };
    log_change(
        &mut *tx,
        &user.actor,
        verb,
        "inventory",
        "stock_count",
        id,
        Some(&code),
        Some(json!({ "status": status })),
        Some(json!({ "status": next, "reason": reason })),
    )
    .await?;
    let notified = if action == Action::Submit {
        let note = Note {
            kind: "COUNT_PENDING_APPROVAL",
            title: format!("Phiếu kiểm kê {code} chờ duyệt chênh lệch"),
            body: None,
            link: Some(format!("/inventory/counts?open={id}")),
        };
        notify::to_permission(&mut tx, "inventory.count.approve", Scope::Warehouse(wh), true, Some(user.id), &note)
            .await?
    } else {
        Vec::new()
    };
    tx.commit().await?;
    notify::publish(state, &notified).await;
    load_detail(state, user, id).await
}

async fn submit(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(transition(&state, &user, id, Action::Submit, "inventory.count.update", None).await?))
}

async fn recount(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    let reason = non_empty(body.reason.as_deref()).map(str::to_string);
    if reason.is_none() {
        return Err(AppError::field("reason", "Nhập lý do yêu cầu đếm lại").into());
    }
    Ok(Json(transition(&state, &user, id, Action::Recount, "inventory.count.approve", reason).await?))
}

async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    let reason = non_empty(body.reason.as_deref()).map(str::to_string);
    if reason.is_none() {
        return Err(AppError::field("reason", "Nhập lý do huỷ").into());
    }
    Ok(Json(transition(&state, &user, id, Action::Cancel, "inventory.count.cancel", reason).await?))
}

// ---------------------------------------------------------------- duyệt

/// Dòng kiểm kê khi duyệt: (id, SKU, mã SKU, kiểu theo dõi, ĐVT cơ sở, lô, số lô, tình trạng, sổ lúc chụp, SL đếm).
type ApproveLine = (u64, u64, String, String, u64, Option<u64>, Option<String>, String, Decimal, Decimal);

/// Duyệt: chốt chênh lệch theo biến động sau chụp tới lúc duyệt, sinh phiếu nhập thừa / xuất thiếu và ghi sổ.
async fn approve(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("inventory.count.approve")?;
    let mut tx = state.db.begin().await?;
    let (code, status, wh, mark, _) = lock(&mut tx, &user, id).await?;
    let next = next_status(&status, Action::Approve)?;
    let mark = mark.unwrap_or(0);
    let lines: Vec<ApproveLine> = sqlx::query_as(
        "SELECT l.id, l.variant_id, v.sku, p.tracking_type, p.base_unit_id, l.lot_id, lo.lot_no, l.stock_status, l.system_qty,
                COALESCE(l.counted_qty, 0)
           FROM stock_count_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
          WHERE l.count_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    // Khoá SKU (như engine) để biến động sau chụp không đổi trong lúc chốt.
    lock_variants(&mut tx, &lines.iter().map(|l| l.1).collect()).await?;

    let (mut surplus, mut shortage) = (Vec::new(), Vec::new());
    let mut serial_diff = Vec::new();
    // Biến động và giá vốn đọc khoá (bản mới nhất): đọc thường theo ảnh chụp chụp lúc đọc dòng, trước khi chờ khoá SKU,
    // nên không thấy phiếu cùng SKU commit trong lúc chờ.
    for (line_id, variant, sku, tracking, unit, lot, lot_no, st, system_qty, counted) in &lines {
        let (moves,): (Decimal,) = sqlx::query_as(
            "SELECT COALESCE(SUM(qty_in - qty_out), 0) FROM stock_moves
              WHERE id > ? AND variant_id = ? AND warehouse_id = ? AND lot_id <=> ? AND stock_status = ? FOR SHARE",
        )
        .bind(mark)
        .bind(variant)
        .bind(wh)
        .bind(lot)
        .bind(st)
        .fetch_one(&mut *tx)
        .await?;
        let unit_cost: Decimal = sqlx::query_scalar("SELECT unit_cost FROM avg_costs WHERE variant_id = ? FOR SHARE")
            .bind(variant)
            .fetch_optional(&mut *tx)
            .await?
            .unwrap_or_default();
        let (diff, value) = difference(*counted, *system_qty, moves, unit_cost);
        sqlx::query(
            "UPDATE stock_count_lines SET moves_after_snapshot = ?, diff_qty = ?, unit_cost = ?, diff_value = ? WHERE id = ?",
        )
        .bind(moves)
        .bind(diff)
        .bind(unit_cost)
        .bind(value)
        .bind(line_id)
        .execute(&mut *tx)
        .await?;
        if diff.is_zero() {
            continue;
        }
        if tracking == "SERIAL" {
            serial_diff.push(sku.clone());
            continue;
        }
        let req = LineReq {
            variant_id: *variant,
            unit_id: *unit,
            qty: diff.abs(),
            lot_id: *lot,
            lot_no: lot_no.clone(),
            mfg_date: None,
            exp_date: None,
            serial_nos: Vec::new(),
            unit_price: (diff > Decimal::ZERO).then_some(unit_cost),
            stock_status: Some(st.clone()),
            note: None,
            source_line_id: Some(*line_id),
        };
        if diff > Decimal::ZERO {
            surplus.push(req);
        } else {
            shortage.push(req);
        }
    }
    if !serial_diff.is_empty() {
        return Err(AppError::business(
            "COUNT_SERIAL_DIFF",
            format!(
                "Hàng theo dõi serial bị lệch ({}): xử lý bằng phiếu nhập / xuất khác (chọn đúng serial) rồi đếm lại",
                serial_diff.join(", ")
            ),
        )
        .into());
    }

    let mut docs = [None, None];
    for (slot, dir, lines, label) in [(0, Direction::Out, &shortage, "thiếu"), (1, Direction::In, &surplus, "thừa")]
    {
        if lines.is_empty() {
            continue;
        }
        let doc_code = next_number(&mut tx, sequence_for(dir)).await?;
        let now = Utc::now();
        let doc_id = sqlx::query(
            "INSERT INTO stock_documents (code, doc_type, warehouse_id, source_type, source_id, doc_date, posting_date, note, created_by)
             VALUES (?, ?, ?, 'COUNT', ?, ?, ?, ?, ?)",
        )
        .bind(&doc_code)
        .bind(if dir == Direction::In { "RECEIPT" } else { "ISSUE" })
        .bind(wh)
        .bind(id)
        .bind(now)
        .bind(vn_date(now))
        .bind(format!("Kiểm kê {label} {code}"))
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
        insert_lines(&mut tx, doc_id, dir, lines).await?;
        post_document(&mut tx, doc_id, Some(user.id)).await?;
        docs[slot] = Some(doc_id);
    }
    sqlx::query(
        "UPDATE stock_counts SET status = ?, approved_by = ?, approved_at = NOW(3), adjustment_document_id = ?,
                surplus_document_id = ?, version = version + 1 WHERE id = ?",
    )
    .bind(next)
    .bind(user.id)
    .bind(docs[0])
    .bind(docs[1])
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "APPROVE",
        "inventory",
        "stock_count",
        id,
        Some(&code),
        Some(json!({ "status": status })),
        Some(json!({ "status": next, "shortage_document_id": docs[0], "surplus_document_id": docs[1] })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
