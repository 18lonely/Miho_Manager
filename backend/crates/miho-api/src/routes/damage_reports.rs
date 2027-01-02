//! Hàng lỗi / hỏng (§5.6, UC-INV-05/06): hàng lỗi là tình trạng "Lỗi" trong cùng kho.
//!
//! - Ghi nhận lỗi (MARK_DEFECTIVE): Nháp → Xử lý → Hoàn tất; phiếu đổi tình trạng STATUS_CHANGE Tốt → Lỗi
//!   (lấy phần khả dụng), không sinh bút toán. Mỗi dòng bắt buộc lý do, kèm ảnh tuỳ chọn.
//! - Sửa xong (REPAIR): như trên, Lỗi → Tốt.
//! - Huỷ (DESTROY): Nháp → Gửi duyệt → Duyệt (hoặc trả về Nháp) → Xử lý: phiếu xuất huỷ DAMAGE từ hàng Lỗi,
//!   tính giá vốn, bút toán Nợ 632 / Có 1561, 1562.
//! - Số lượng dòng theo ĐVT cơ sở. Huỷ phiếu được khi chưa xử lý. Phạm vi kho theo kho của phiếu.
//! - Trạng thái chuyển theo `miho_core::damage::next_status`.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::damage::{next_status, Action, Disposition};
use miho_core::inventory::Direction;
use miho_core::sequence::next_number;
use miho_core::stock::{post_document, post_status_change, sequence_for, vn_date};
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
use crate::routes::files::{signed_url, thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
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
        .route("/{id}/submit", post(submit))
        .route("/{id}/approve", post(approve))
        .route("/{id}/reject", post(reject))
        .route("/{id}/process", post(process))
        .route("/{id}/cancel", post(cancel))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    disposition: Option<String>,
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
    disposition: String,
    status: String,
    line_count: i64,
    total_qty: Decimal,
    note: Option<String>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
    approved_by_name: Option<String>,
    done_at: Option<DateTime<Utc>>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_warehouse_scope(qb, user, "r.warehouse_id");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (r.code LIKE ").push_bind(p.clone()).push(" OR r.note LIKE ").push_bind(p).push(")");
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND r.status = ").push_bind(s.to_string());
    }
    if let Some(s) = non_empty(q.disposition.as_deref()) {
        qb.push(" AND r.disposition = ").push_bind(s.to_string());
    }
    if let Some(w) = q.warehouse_id {
        qb.push(" AND r.warehouse_id = ").push_bind(w);
    }
    if let Some(d) = q.from {
        qb.push(" AND r.created_at >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND r.created_at < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    list_filter::push(qb, "damage-reports", q.conditions.as_deref(), user)
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT r.id, r.code, r.warehouse_id, w.name AS warehouse_name, r.disposition, r.status,
                (SELECT COUNT(*) FROM damage_report_lines l WHERE l.report_id = r.id) AS line_count,
                (SELECT COALESCE(SUM(l.qty), 0) FROM damage_report_lines l WHERE l.report_id = r.id) AS total_qty,
                r.note, r.created_at, u.full_name AS created_by_name, a.full_name AS approved_by_name, r.done_at
           FROM damage_reports r
           JOIN warehouses w ON w.id = r.warehouse_id
           LEFT JOIN users u ON u.id = r.created_by
           LEFT JOIN users a ON a.id = r.approved_by",
    );
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by("damage-reports", q.sort.as_deref(), user, "r.id", "r.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    user.require("inventory.damage.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM damage_reports r");
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let _ = list_export::begin(&state, &user, "inventory.damage").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                time(r.created_at),
                text(r.warehouse_name),
                text(match r.disposition.as_str() {
                    "MARK_DEFECTIVE" => "Ghi nhận lỗi",
                    "REPAIR" => "Sửa xong",
                    _ => "Huỷ hàng",
                }),
                text(match r.status.as_str() {
                    "DRAFT" => "Nháp",
                    "PENDING_APPROVAL" => "Chờ duyệt",
                    "APPROVED" => "Đã duyệt",
                    "DONE" => "Đã xử lý",
                    _ => "Đã huỷ",
                }),
                num(Some(r.line_count.into())),
                num(Some(r.total_qty)),
                opt(r.created_by_name),
                opt(r.approved_by_name),
                r.done_at.map_or(Cell::Empty, time),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày lập",
        "Kho",
        "Loại xử lý",
        "Trạng thái",
        "Số dòng",
        "Tổng SL",
        "Người lập",
        "Người duyệt",
        "Ngày xử lý",
        "Ghi chú",
    ];
    list_export::finish("hang-loi", "Hàng lỗi / hỏng", (q.from, q.to), &columns, &[6], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    warehouse_id: u64,
    warehouse_name: String,
    disposition: String,
    status: String,
    approved_by_name: Option<String>,
    approved_at: Option<DateTime<Utc>>,
    document_id: Option<u64>,
    document_code: Option<String>,
    document_type: Option<String>,
    document_value: Option<Decimal>,
    done_at: Option<DateTime<Utc>>,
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
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    qty: Decimal,
    serial_nos: Option<SqlJson<Vec<String>>>,
    reason_id: Option<u64>,
    reason_name: Option<String>,
    file_id: Option<u64>,
    file_name: Option<String>,
    #[sqlx(skip)]
    file_url: Option<String>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    lines: Vec<LineOut>,
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    user.require("inventory.damage.view")?;
    let header: Header = sqlx::query_as(
        "SELECT r.id, r.code, r.warehouse_id, w.name AS warehouse_name, r.disposition, r.status,
                a.full_name AS approved_by_name, r.approved_at, r.document_id, d.code AS document_code,
                d.doc_type AS document_type, d.total_value AS document_value, r.done_at, r.note, r.created_at,
                u.full_name AS created_by_name, r.version
           FROM damage_reports r
           JOIN warehouses w ON w.id = r.warehouse_id
           LEFT JOIN stock_documents d ON d.id = r.document_id
           LEFT JOIN users u ON u.id = r.created_by
           LEFT JOIN users a ON a.id = r.approved_by
          WHERE r.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu hàng lỗi".into()))?;
    if !warehouse_allowed(user, header.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, un.name AS unit_name, l.lot_id, lo.lot_no,
                lo.exp_date, l.qty, l.serial_nos, l.reason_id, rv.name AS reason_name, l.file_id, f.original_name AS file_name
           FROM damage_report_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units un ON un.id = p.base_unit_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
           LEFT JOIN lookup_values rv ON rv.id = l.reason_id
           LEFT JOIN files f ON f.id = l.file_id
          WHERE l.report_id = ? ORDER BY l.id",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for l in &mut lines {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
        l.file_url = l.file_id.map(|f| signed_url(state, f));
    }
    Ok(Detail { header, lines })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(load_detail(&state, &user, id).await?))
}

// ---------------------------------------------------------------- tạo / sửa nháp

#[derive(Deserialize, Serialize)]
struct LineIn {
    variant_id: u64,
    /// Số lượng theo ĐVT cơ sở.
    qty: Decimal,
    lot_id: Option<u64>,
    #[serde(default)]
    serial_nos: Vec<String>,
    reason_id: Option<u64>,
    file_id: Option<u64>,
}

#[derive(Deserialize, Serialize)]
struct ReportReq {
    warehouse_id: u64,
    disposition: String,
    note: Option<String>,
    #[serde(default)]
    lines: Vec<LineIn>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

async fn validate(tx: &mut Tx<'_>, user: &AuthUser, req: &mut ReportReq) -> ApiResult<Disposition> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |f: String, m: &str| e.entry(f).or_default().push(m.to_string());
    let disp = Disposition::parse(&req.disposition);
    if disp.is_none() {
        add("disposition".into(), "Cách xử lý không hợp lệ");
    }
    if !warehouse_allowed(user, req.warehouse_id) {
        add("warehouse_id".into(), "Bạn không được thao tác trên kho này");
    }
    let ok: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM warehouses WHERE id = ? AND is_active = 1 AND deleted_at IS NULL")
            .bind(req.warehouse_id)
            .fetch_optional(&mut **tx)
            .await?;
    if ok.is_none() {
        add("warehouse_id".into(), "Kho không hợp lệ");
    }
    if req.lines.is_empty() {
        add("lines".into(), "Thêm ít nhất một dòng hàng");
    }
    for (i, l) in req.lines.iter_mut().enumerate() {
        if l.qty <= Decimal::ZERO {
            add(format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0");
        }
        l.serial_nos = l.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        match l.reason_id {
            Some(r) => {
                let ok: Option<(u64,)> = sqlx::query_as(
                    "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE v.id = ? AND t.code = 'DAMAGE_REASON'",
                )
                .bind(r)
                .fetch_optional(&mut **tx)
                .await?;
                if ok.is_none() {
                    add(format!("lines[{i}].reason_id"), "Lý do không hợp lệ");
                }
            }
            None if disp == Some(Disposition::MarkDefective) => add(format!("lines[{i}].reason_id"), "Chọn lý do lỗi"),
            None => {}
        }
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(disp.expect("đã kiểm tra"))
}

async fn save_lines(tx: &mut Tx<'_>, id: u64, req: &ReportReq) -> ApiResult<()> {
    sqlx::query("DELETE FROM damage_report_lines WHERE report_id = ?").bind(id).execute(&mut **tx).await?;
    for l in &req.lines {
        sqlx::query(
            "INSERT INTO damage_report_lines (report_id, variant_id, lot_id, qty, serial_nos, reason_id, file_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(l.variant_id)
        .bind(l.lot_id)
        .bind(l.qty)
        .bind((!l.serial_nos.is_empty()).then_some(SqlJson(&l.serial_nos)))
        .bind(l.reason_id)
        .bind(l.file_id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<ReportReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.damage.create")?;
    let mut tx = state.db.begin().await?;
    let disp = validate(&mut tx, &user, &mut req).await?;
    let code = next_number(&mut tx, "DAMAGE_REPORT").await?;
    let id = sqlx::query(
        "INSERT INTO damage_reports (code, warehouse_id, disposition, note, created_by) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(req.warehouse_id)
    .bind(disp.code())
    .bind(non_empty(req.note.as_deref()))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_lines(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "inventory", "damage_report", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Khoá phiếu để thao tác (kiểm phạm vi kho): (số, cách xử lý, trạng thái, kho, version).
async fn lock(tx: &mut Tx<'_>, user: &AuthUser, id: u64) -> ApiResult<(String, Disposition, String, u64, u32)> {
    let row: Option<(String, String, String, u64, u32)> = sqlx::query_as(
        "SELECT code, disposition, status, warehouse_id, version FROM damage_reports WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let (code, disp, status, wh, version) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu hàng lỗi".into()))?;
    if !warehouse_allowed(user, wh) {
        return Err(AppError::Forbidden.into());
    }
    let disp = Disposition::parse(&disp).ok_or_else(|| {
        AppError::business("DAMAGE_UNSUPPORTED", format!("Cách xử lý {disp} của phiếu {code} chưa được hỗ trợ"))
    })?;
    Ok((code, disp, status, wh, version))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<ReportReq>,
) -> ApiResult<Json<Detail>> {
    user.require("inventory.damage.update")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, _, status, _, version) = lock(&mut tx, &user, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    if require_version(req.version)? != version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let disp = validate(&mut tx, &user, &mut req).await?;
    sqlx::query(
        "UPDATE damage_reports SET warehouse_id = ?, disposition = ?, note = ?, version = version + 1 WHERE id = ?",
    )
    .bind(req.warehouse_id)
    .bind(disp.code())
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
        "damage_report",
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
    user.require("inventory.damage.delete")?;
    let before = load_detail(&state, &user, id).await?;
    let mut tx = state.db.begin().await?;
    let (code, _, status, ..) = lock(&mut tx, &user, id).await?;
    if status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {code} không còn ở trạng thái nháp")).into());
    }
    sqlx::query("DELETE FROM damage_reports WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "inventory",
        "damage_report",
        id,
        Some(&code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- gửi duyệt / duyệt / xử lý / huỷ

#[derive(Deserialize, Serialize, Default)]
struct ReasonReq {
    reason: Option<String>,
}

/// Chuyển trạng thái đơn giản (gửi duyệt, duyệt, trả về, huỷ) theo quy tắc `next_status`.
async fn transition(
    state: &AppState,
    user: &AuthUser,
    id: u64,
    action: Action,
    perm: &str,
    body: ReasonReq,
) -> ApiResult<Detail> {
    user.require(perm)?;
    let mut tx = state.db.begin().await?;
    let (code, disp, status, wh, _) = lock(&mut tx, user, id).await?;
    let next = next_status(disp, &status, action)?;
    // Duyệt ghi người duyệt; trả về nháp xoá người duyệt; thao tác khác giữ nguyên.
    let approver = match action {
        Action::Approve => "approved_by = ?, approved_at = NOW(3),",
        Action::Reject => "approved_by = NULL, approved_at = NULL,",
        _ => "",
    };
    let sql = format!("UPDATE damage_reports SET status = ?, {approver} version = version + 1 WHERE id = ?");
    let mut q = sqlx::query(&sql).bind(next);
    if action == Action::Approve {
        q = q.bind(user.id);
    }
    q.bind(id).execute(&mut *tx).await?;
    let verb = match action {
        Action::Submit => "SUBMIT",
        Action::Approve => "APPROVE",
        Action::Reject => "REJECT",
        Action::Cancel => "CANCEL",
        Action::Process => "PROCESS",
    };
    log_change(
        &mut *tx,
        &user.actor,
        verb,
        "inventory",
        "damage_report",
        id,
        Some(&code),
        Some(json!({ "status": status })),
        Some(json!({ "status": next, "reason": non_empty(body.reason.as_deref()) })),
    )
    .await?;
    let notified = if action == Action::Submit {
        let note = Note {
            kind: "DAMAGE_PENDING_APPROVAL",
            title: format!("Phiếu hàng lỗi {code} chờ duyệt huỷ"),
            body: None,
            link: Some(format!("/inventory/damages?open={id}")),
        };
        notify::to_permission(&mut tx, "inventory.damage.approve", Scope::Warehouse(wh), true, Some(user.id), &note)
            .await?
    } else {
        Vec::new()
    };
    tx.commit().await?;
    notify::publish(state, &notified).await;
    load_detail(state, user, id).await
}

async fn submit(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(transition(&state, &user, id, Action::Submit, "inventory.damage.update", ReasonReq::default()).await?))
}

async fn approve(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    Ok(Json(transition(&state, &user, id, Action::Approve, "inventory.damage.approve", ReasonReq::default()).await?))
}

async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    if non_empty(body.reason.as_deref()).is_none() {
        return Err(AppError::field("reason", "Nhập lý do trả về").into());
    }
    Ok(Json(transition(&state, &user, id, Action::Reject, "inventory.damage.approve", body).await?))
}

async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    if non_empty(body.reason.as_deref()).is_none() {
        return Err(AppError::field("reason", "Nhập lý do huỷ").into());
    }
    Ok(Json(transition(&state, &user, id, Action::Cancel, "inventory.damage.cancel", body).await?))
}

/// Xử lý: sinh phiếu kho gốc DAMAGE và ghi sổ ngay (đổi tình trạng, hoặc xuất huỷ có bút toán).
async fn process(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("inventory.damage.post")?;
    let mut tx = state.db.begin().await?;
    let (code, disp, status, wh, _) = lock(&mut tx, &user, id).await?;
    let next = next_status(disp, &status, Action::Process)?;

    // (SKU, ĐVT cơ sở, lô, SL, serial)
    type Row = (u64, u64, Option<u64>, Decimal, Option<SqlJson<Vec<String>>>);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT l.variant_id, p.base_unit_id, l.lot_id, l.qty, l.serial_nos
           FROM damage_report_lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
          WHERE l.report_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let from = disp.from_status();
    let lines: Vec<LineReq> = rows
        .into_iter()
        .map(|(variant_id, unit_id, lot_id, qty, serials)| LineReq {
            variant_id,
            unit_id,
            qty,
            lot_id,
            lot_no: None,
            mfg_date: None,
            exp_date: None,
            serial_nos: serials.map(|j| j.0).unwrap_or_default(),
            unit_price: None,
            stock_status: Some(from.to_string()),
            note: None,
            source_line_id: None,
        })
        .collect();

    let (doc_type, sequence, note) = match disp.to_status() {
        Some(_) => (
            "STATUS_CHANGE",
            "STOCK_ADJUST",
            format!("{} {code}", if disp == Disposition::Repair { "Sửa xong hàng lỗi" } else { "Ghi nhận hàng lỗi" }),
        ),
        None => ("DAMAGE", sequence_for(Direction::Out), format!("Xuất huỷ hàng lỗi {code}")),
    };
    let doc_code = next_number(&mut tx, sequence).await?;
    let now = Utc::now();
    let doc_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, warehouse_id, source_type, source_id, doc_date, posting_date, note, created_by)
         VALUES (?, ?, ?, 'DAMAGE', ?, ?, ?, ?, ?)",
    )
    .bind(&doc_code)
    .bind(doc_type)
    .bind(wh)
    .bind(id)
    .bind(now)
    .bind(vn_date(now))
    .bind(note)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    // Lô đã chọn sẵn (không tạo lô mới) nên đi theo nhánh chiều xuất của insert_lines.
    insert_lines(&mut tx, doc_id, Direction::Out, &lines).await?;
    match disp.to_status() {
        Some(to) => post_status_change(&mut tx, doc_id, from, to, Some(user.id)).await?,
        None => post_document(&mut tx, doc_id, Some(user.id)).await?,
    }
    sqlx::query(
        "UPDATE damage_reports SET status = ?, document_id = ?, done_at = NOW(3), version = version + 1 WHERE id = ?",
    )
    .bind(next)
    .bind(doc_id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "PROCESS",
        "inventory",
        "damage_report",
        id,
        Some(&code),
        Some(json!({ "status": status })),
        Some(json!({ "status": next, "document_id": doc_id, "document_code": doc_code })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
