//! Phiếu nhập kho / xuất kho nhập tay (Nhập khác, Xuất khác): Nháp → Đã ghi sổ; huỷ phiếu đã ghi sổ
//! bằng phiếu đảo. Ghi sổ, giá vốn và chặn tồn âm nằm trong `miho_core::stock`.
//! Phiếu sinh từ đơn mua / đơn bán / đổi trả… sẽ do các module đó tạo và gọi cùng engine.

use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::inventory::Direction;
use miho_core::sequence::next_number;
use miho_core::stock::{post_document, post_document_recost, reverse_document, sequence_for, vn_date};
use miho_core::text::amount_in_words;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, prefix_pattern, require_version, Page, PageQuery, COUNT_CAP};
use crate::error::ApiResult;
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, num, opt, text, time, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/post", post(post_doc))
        .route("/{id}/post-preview", get(post_preview))
        .route("/{id}/cancel", post(cancel_doc))
}

/// Loại phiếu theo màn hình: `receipt` (phiếu nhập) / `issue` (phiếu xuất).
fn kind_of(dir: Direction) -> &'static str {
    match dir {
        Direction::In => "receipt",
        Direction::Out => "issue",
    }
}

fn parse_kind(kind: Option<&str>) -> Result<Direction, AppError> {
    match kind {
        Some("receipt") => Ok(Direction::In),
        Some("issue") => Ok(Direction::Out),
        _ => Err(AppError::field("kind", "Loại phiếu phải là receipt hoặc issue")),
    }
}

pub fn perm(dir: Direction, action: &str) -> String {
    format!("inventory.{}.{action}", kind_of(dir))
}

pub fn dir_of(doc_type: &str) -> Direction {
    Direction::of(doc_type).unwrap_or(Direction::In)
}

pub fn warehouse_allowed(user: &AuthUser, wh: u64) -> bool {
    user.authz.data_scope != DataScope::Warehouse || user.authz.warehouse_ids.contains(&wh)
}

/// Lọc theo kho được gán khi phạm vi dữ liệu là WAREHOUSE.
pub fn push_warehouse_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser, col: &str) {
    if user.authz.data_scope == DataScope::Warehouse {
        if user.authz.warehouse_ids.is_empty() {
            qb.push(" AND 1 = 0");
        } else {
            qb.push(format!(" AND {col} IN ("));
            let mut sep = qb.separated(", ");
            for id in &user.authz.warehouse_ids {
                sep.push_bind(*id);
            }
            qb.push(")");
        }
    }
}

/// Ngày (giờ VN) → mốc UTC đầu ngày.
pub fn vn_day_start(d: NaiveDate) -> DateTime<Utc> {
    (d.and_hms_opt(0, 0, 0).expect("giờ hợp lệ") - Duration::hours(7)).and_utc()
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    kind: Option<String>,
    q: Option<String>,
    warehouse_id: Option<u64>,
    status: Option<String>,
    reason_id: Option<u64>,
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
    doc_type: String,
    source_type: Option<String>,
    reason_id: Option<u64>,
    warehouse_id: u64,
    warehouse_name: String,
    partner_name: Option<String>,
    doc_date: DateTime<Utc>,
    status: String,
    total_value: Option<Decimal>,
    line_count: i64,
    reversal_of_code: Option<String>,
    note: Option<String>,
    created_by_name: Option<String>,
}

pub fn doc_types(dir: Direction) -> &'static [&'static str] {
    match dir {
        Direction::In => &["RECEIPT", "RETURN_IN", "TRANSFER_IN"],
        Direction::Out => &["ISSUE", "RETURN_OUT", "TRANSFER_OUT", "DAMAGE"],
    }
}

fn push_filters(
    qb: &mut QueryBuilder<'_, MySql>,
    q: &ListQuery,
    dir: Direction,
    user: &AuthUser,
) -> Result<(), AppError> {
    qb.push(" WHERE d.doc_type IN (");
    let mut sep = qb.separated(", ");
    for t in doc_types(dir) {
        sep.push_bind(*t);
    }
    qb.push(")");
    push_warehouse_scope(qb, user, "d.warehouse_id");
    if let Some(s) = non_empty(q.q.as_deref()) {
        // Số phiếu tìm theo tiền tố; ghi chú (vd mã đơn bán của phiếu xuất) vẫn tìm một phần, gói trong khoảng ngày.
        qb.push(" AND (d.code LIKE ")
            .push_bind(prefix_pattern(s))
            .push(" OR d.note LIKE ")
            .push_bind(like_pattern(s))
            .push(")");
    }
    if let Some(w) = q.warehouse_id {
        qb.push(" AND d.warehouse_id = ").push_bind(w);
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND d.status = ").push_bind(s.to_string());
    }
    if let Some(r) = q.reason_id {
        qb.push(" AND d.reason_id = ").push_bind(r);
    }
    if let Some(d) = q.from {
        qb.push(" AND d.doc_date >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND d.doc_date < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    list_filter::push(qb, filter_key(dir), q.conditions.as_deref(), user)
}

/// Khoá bộ lọc của màn theo chiều phiếu.
fn filter_key(dir: Direction) -> &'static str {
    match dir {
        Direction::In => "stock-documents-receipt",
        Direction::Out => "stock-documents-issue",
    }
}

/// Giá trị / giá vốn phiếu xuất chỉ hiện với quyền xem giá trị tồn; phiếu nhập hiện giá nhập.
fn can_see_cost(user: &AuthUser, dir: Direction) -> bool {
    dir == Direction::In || user.can("inventory.stock.view_value")
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let dir = parse_kind(q.kind.as_deref())?;
    // Deferred join: lấy id của trang theo index trước, rồi mới join tên và đếm dòng cho đúng các phiếu đó.
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT d.id, d.code, d.doc_type, d.source_type, d.reason_id, d.warehouse_id, w.name AS warehouse_name,
                p.name AS partner_name, d.doc_date, d.status, d.total_value,
                (SELECT COUNT(*) FROM stock_document_lines l WHERE l.document_id = d.id) AS line_count,
                r.code AS reversal_of_code, d.note, u.full_name AS created_by_name
           FROM (SELECT d.id FROM stock_documents d",
    );
    push_filters(&mut qb, q, dir, user)?;
    let order = list_filter::order_by(filter_key(dir), q.sort.as_deref(), user, "d.id", "d.doc_date DESC, d.id DESC")?;
    qb.push(&order).push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    qb.push(
        ") pg JOIN stock_documents d ON d.id = pg.id
           JOIN warehouses w ON w.id = d.warehouse_id
           LEFT JOIN partners p ON p.id = d.partner_id
           LEFT JOIN stock_documents r ON r.id = d.reversal_of_id
           LEFT JOIN users u ON u.id = d.created_by",
    );
    qb.push(&order);
    let mut rows = qb.build_query_as::<ListRow>().fetch_all(&state.db).await?;
    if !can_see_cost(user, dir) {
        rows.iter_mut().for_each(|r| r.total_value = None);
    }
    Ok(rows)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListRow>>> {
    let dir = parse_kind(q.kind.as_deref())?;
    user.require(&perm(dir, "view"))?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    // Đếm có trần (§3.5 đặc tả); bộ lọc chỉ đụng cột của `stock_documents`.
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM (SELECT 1 FROM stock_documents d");
    push_filters(&mut c, &q, dir, &user)?;
    c.push(" LIMIT ").push_bind(COUNT_CAP + 1).push(") t");
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;

    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let (feature, file, title) = match parse_kind(q.kind.as_deref())? {
        Direction::In => ("inventory.receipt", "phieu-nhap-kho", "Phiếu nhập kho"),
        Direction::Out => ("inventory.issue", "phieu-xuat-kho", "Phiếu xuất kho"),
    };
    let names = list_export::begin(&state, &user, feature).await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                time(r.doc_date),
                names.code("STOCK_DOC_TYPE", &r.doc_type),
                names.id(r.reason_id),
                text(r.warehouse_name),
                opt(r.partner_name),
                num(Some(r.line_count.into())),
                num(r.total_value),
                names.code("DOC_STATUS", &r.status),
                opt(r.reversal_of_code),
                opt(r.created_by_name),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày chứng từ",
        "Loại",
        "Lý do",
        "Kho",
        "Đối tác",
        "Số dòng",
        "Giá trị",
        "Trạng thái",
        "Đảo phiếu",
        "Người lập",
        "Ghi chú",
    ];
    list_export::finish(file, title, (q.from, q.to), &columns, &[7], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct HeaderRow {
    id: u64,
    code: String,
    doc_type: String,
    source_type: Option<String>,
    reason_id: Option<u64>,
    warehouse_id: u64,
    warehouse_name: String,
    partner_id: Option<u64>,
    partner_name: Option<String>,
    doc_date: DateTime<Utc>,
    posting_date: NaiveDate,
    supplier_invoice_no: Option<String>,
    supplier_invoice_date: Option<NaiveDate>,
    status: String,
    total_value: Option<Decimal>,
    note: Option<String>,
    reversal_of_id: Option<u64>,
    reversal_of_code: Option<String>,
    reversed_by_id: Option<u64>,
    reversed_by_code: Option<String>,
    created_at: DateTime<Utc>,
    created_by_name: Option<String>,
    posted_at: Option<DateTime<Utc>>,
    posted_by_name: Option<String>,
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
    base_qty: Decimal,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    mfg_date: Option<NaiveDate>,
    exp_date: Option<NaiveDate>,
    serial_nos: Option<SqlJson<Vec<String>>>,
    stock_status: String,
    unit_price: Option<Decimal>,
    unit_cost: Option<Decimal>,
    total_cost: Option<Decimal>,
    note: Option<String>,
}

#[derive(Serialize)]
struct Detail {
    kind: &'static str,
    #[serde(flatten)]
    header: HeaderRow,
    /// Tổng giá trị bằng chữ, dùng cho mẫu in 01-VT / 02-VT; không có khi bị ẩn giá trị.
    total_in_words: Option<String>,
    lines: Vec<LineOut>,
}

async fn load_detail(state: &AppState, user: &AuthUser, id: u64) -> ApiResult<Detail> {
    let mut header: HeaderRow = sqlx::query_as(
        "SELECT d.id, d.code, d.doc_type, d.source_type, d.reason_id, d.warehouse_id, w.name AS warehouse_name, d.partner_id,
                p.name AS partner_name, d.doc_date, d.posting_date, d.supplier_invoice_no, d.supplier_invoice_date, d.status,
                d.total_value, d.note, d.reversal_of_id, r.code AS reversal_of_code, rb.id AS reversed_by_id,
                rb.code AS reversed_by_code, d.created_at, cu.full_name AS created_by_name, d.posted_at,
                pu.full_name AS posted_by_name, d.version
           FROM stock_documents d
           JOIN warehouses w ON w.id = d.warehouse_id
           LEFT JOIN partners p ON p.id = d.partner_id
           LEFT JOIN stock_documents r ON r.id = d.reversal_of_id
           LEFT JOIN stock_documents rb ON rb.reversal_of_id = d.id
           LEFT JOIN users cu ON cu.id = d.created_by
           LEFT JOIN users pu ON pu.id = d.posted_by
          WHERE d.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu kho".into()))?;
    let dir = dir_of(&header.doc_type);
    user.require(&perm(dir, "view"))?;
    if !warehouse_allowed(user, header.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut lines: Vec<LineOut> = sqlx::query_as(&format!(
        "SELECT l.id, l.line_no, l.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, p.tracking_type, l.unit_id, u.name AS unit_name,
                l.factor, l.qty, l.base_qty, l.lot_id, lo.lot_no, lo.mfg_date, lo.exp_date, l.serial_nos, l.stock_status,
                l.unit_price, l.unit_cost, l.total_cost, l.note
           FROM stock_document_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           JOIN units u ON u.id = l.unit_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
          WHERE l.document_id = ?
          ORDER BY l.line_no, l.id",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for l in lines.iter_mut() {
        l.image_thumb_url = l.image_file_id.map(|f| thumb_url(state, f));
    }
    if !can_see_cost(user, dir) {
        header.total_value = None;
        lines.iter_mut().for_each(|l| {
            l.unit_cost = None;
            l.total_cost = None;
        });
    }
    let total_in_words = header.total_value.map(|v| amount_in_words(v.round().try_into().unwrap_or(0)));
    Ok(Detail { kind: kind_of(dir), header, total_in_words, lines })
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
pub struct LineReq {
    pub variant_id: u64,
    pub unit_id: u64,
    pub qty: Decimal,
    /// Phiếu xuất: chọn lô đang có trong kho.
    pub lot_id: Option<u64>,
    /// Phiếu nhập: số lô (chưa có thì tạo), ngày sản xuất, hạn dùng.
    pub lot_no: Option<String>,
    pub mfg_date: Option<NaiveDate>,
    pub exp_date: Option<NaiveDate>,
    #[serde(default)]
    pub serial_nos: Vec<String>,
    /// Giá nhập theo ĐVT của dòng (chưa VAT). Chỉ dùng cho phiếu nhập.
    pub unit_price: Option<Decimal>,
    pub stock_status: Option<String>,
    pub note: Option<String>,
    /// Dòng chứng từ gốc (dòng PO…), do máy chủ gán; không nhận từ client.
    #[serde(skip)]
    pub source_line_id: Option<u64>,
}

#[derive(Deserialize, Serialize)]
pub struct DocReq {
    pub kind: Option<String>,
    pub warehouse_id: u64,
    pub reason_id: Option<u64>,
    pub partner_id: Option<u64>,
    /// Ngày chứng từ (giờ VN). Bỏ trống hoặc hôm nay = thời điểm hiện tại.
    pub doc_date: Option<NaiveDate>,
    pub supplier_invoice_no: Option<String>,
    pub supplier_invoice_date: Option<NaiveDate>,
    pub note: Option<String>,
    #[serde(default)]
    pub lines: Vec<LineReq>,
    #[serde(skip_serializing)]
    pub version: Option<u32>,
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

/// Thời điểm chứng từ: hôm nay → bây giờ; ngày trước → cuối ngày đó (giờ VN).
pub fn doc_datetime(d: Option<NaiveDate>) -> Result<DateTime<Utc>, AppError> {
    let now = Utc::now();
    match d {
        None => Ok(now),
        Some(d) if d == vn_date(now) => Ok(now),
        Some(d) if d > vn_date(now) => Err(AppError::field("doc_date", "Ngày chứng từ không được sau hôm nay")),
        Some(d) => Ok(vn_day_start(d) + Duration::days(1) - Duration::milliseconds(1)),
    }
}

/// Kiểm tra không cần CSDL, chuẩn hoá chuỗi ngay trên request.
pub fn validate(req: &mut DocReq, dir: Direction) -> Result<(), AppError> {
    let mut e = BTreeMap::new();
    if req.warehouse_id == 0 {
        err(&mut e, "warehouse_id", "Chọn kho");
    }
    if req.reason_id.is_none() {
        err(&mut e, "reason_id", "Chọn lý do");
    }
    req.note = non_empty(req.note.as_deref()).map(str::to_string);
    req.supplier_invoice_no = non_empty(req.supplier_invoice_no.as_deref()).map(str::to_string);
    if dir == Direction::Out {
        req.supplier_invoice_no = None;
        req.supplier_invoice_date = None;
    }
    if req.lines.is_empty() {
        err(&mut e, "lines", "Nhập ít nhất một dòng hàng");
    }
    let mut serials = HashSet::new();
    for (i, l) in req.lines.iter_mut().enumerate() {
        if l.qty <= Decimal::ZERO {
            err(&mut e, &format!("lines[{i}].qty"), "Số lượng phải lớn hơn 0");
        }
        let status = l.stock_status.get_or_insert_with(|| "GOOD".into());
        if !matches!(status.as_str(), "GOOD" | "DEFECTIVE") {
            err(&mut e, &format!("lines[{i}].stock_status"), "Tình trạng không hợp lệ");
        }
        match dir {
            Direction::In => {
                l.lot_id = None;
                l.lot_no = non_empty(l.lot_no.as_deref()).map(str::to_string);
                if l.lot_no.as_ref().is_some_and(|s| s.chars().count() > 64) {
                    err(&mut e, &format!("lines[{i}].lot_no"), "Số lô tối đa 64 ký tự");
                }
                let price = l.unit_price.get_or_insert(Decimal::ZERO);
                if price.is_sign_negative() {
                    err(&mut e, &format!("lines[{i}].unit_price"), "Giá nhập không được âm");
                }
            }
            Direction::Out => {
                l.lot_no = None;
                l.mfg_date = None;
                l.exp_date = None;
                l.unit_price = None;
            }
        }
        l.serial_nos = l.serial_nos.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        for s in &l.serial_nos {
            if s.chars().count() > 128 {
                err(&mut e, &format!("lines[{i}].serial_nos"), "Số serial tối đa 128 ký tự");
            } else if !serials.insert((l.variant_id, s.to_lowercase())) {
                err(&mut e, &format!("lines[{i}].serial_nos"), format!("Serial {s} bị lặp"));
            }
        }
        l.note = non_empty(l.note.as_deref()).map(str::to_string);
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e))
    }
}

/// Kiểm tra cần CSDL (lý do, ĐVT, kiểu theo dõi, lô) rồi ghi các dòng phiếu.
async fn save_lines(tx: &mut Transaction<'_, MySql>, doc_id: u64, dir: Direction, req: &DocReq) -> ApiResult<()> {
    let reason_type = match dir {
        Direction::In => "STOCK_IN_REASON",
        Direction::Out => "STOCK_OUT_REASON",
    };
    let ok: Option<(u64,)> = sqlx::query_as(
        "SELECT v.id FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id WHERE v.id = ? AND t.code = ?",
    )
    .bind(req.reason_id)
    .bind(reason_type)
    .fetch_optional(&mut **tx)
    .await?;
    if ok.is_none() {
        return Err(AppError::field("reason_id", "Lý do không hợp lệ").into());
    }

    sqlx::query("DELETE FROM stock_document_lines WHERE document_id = ?").bind(doc_id).execute(&mut **tx).await?;
    insert_lines(tx, doc_id, dir, &req.lines).await
}

/// Ghi các dòng phiếu kho (nháp): quy đổi ĐVT, kiểm kiểu theo dõi, tạo / kiểm lô, kiểm số serial.
pub async fn insert_lines(
    tx: &mut Transaction<'_, MySql>,
    doc_id: u64,
    dir: Direction,
    lines: &[LineReq],
) -> ApiResult<()> {
    for (i, l) in lines.iter().enumerate() {
        let f = |name: &str| format!("lines[{i}].{name}");
        let row: Option<(Decimal, String, String)> = sqlx::query_as(
            "SELECT pu.factor, p.tracking_type, v.sku FROM product_variants v
               JOIN products p ON p.id = v.product_id
               JOIN product_units pu ON pu.product_id = p.id AND pu.unit_id = ?
              WHERE v.id = ?",
        )
        .bind(l.unit_id)
        .bind(l.variant_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (factor, tracking, sku) =
            row.ok_or_else(|| AppError::field(&f("unit_id"), "ĐVT không thuộc sản phẩm của SKU"))?;
        let base_qty = (l.qty * factor).round_dp(4);

        let lot_id = match (tracking.as_str(), dir) {
            ("LOT", Direction::In) => {
                let lot_no = l
                    .lot_no
                    .as_deref()
                    .ok_or_else(|| AppError::field(&f("lot_no"), format!("SKU {sku} theo dõi lô: nhập số lô")))?;
                Some(find_or_create_lot(tx, l, lot_no, &f("exp_date")).await?)
            }
            ("LOT", Direction::Out) => {
                let lot =
                    l.lot_id.ok_or_else(|| AppError::field(&f("lot_id"), format!("SKU {sku} theo dõi lô: chọn lô")))?;
                let own: Option<(u64,)> = sqlx::query_as("SELECT id FROM lots WHERE id = ? AND variant_id = ?")
                    .bind(lot)
                    .bind(l.variant_id)
                    .fetch_optional(&mut **tx)
                    .await?;
                if own.is_none() {
                    return Err(AppError::field(&f("lot_id"), "Lô không thuộc SKU").into());
                }
                Some(lot)
            }
            _ => None,
        };
        let serials = if tracking == "SERIAL" {
            if !base_qty.fract().is_zero() || Decimal::from(l.serial_nos.len()) != base_qty {
                return Err(AppError::field(
                    &f("serial_nos"),
                    format!("SKU {sku} theo dõi serial: cần đúng {} số serial", base_qty.normalize()),
                )
                .into());
            }
            Some(SqlJson(&l.serial_nos))
        } else {
            None
        };

        sqlx::query(
            "INSERT INTO stock_document_lines (document_id, line_no, variant_id, unit_id, factor, qty, base_qty, lot_id,
                                               serial_nos, stock_status, unit_price, source_line_id, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(doc_id)
        .bind(i as i32 + 1)
        .bind(l.variant_id)
        .bind(l.unit_id)
        .bind(factor)
        .bind(l.qty)
        .bind(base_qty)
        .bind(lot_id)
        .bind(serials)
        .bind(&l.stock_status)
        .bind(l.unit_price)
        .bind(l.source_line_id)
        .bind(&l.note)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Lô theo (SKU, số lô): chưa có thì tạo; đã có với hạn dùng khác thì báo lỗi.
async fn find_or_create_lot(tx: &mut Transaction<'_, MySql>, l: &LineReq, lot_no: &str, field: &str) -> ApiResult<u64> {
    let row: Option<(u64, Option<NaiveDate>)> =
        sqlx::query_as("SELECT id, exp_date FROM lots WHERE variant_id = ? AND lot_no = ?")
            .bind(l.variant_id)
            .bind(lot_no)
            .fetch_optional(&mut **tx)
            .await?;
    match row {
        Some((_, Some(exp))) if l.exp_date.is_some_and(|e| e != exp) => {
            Err(AppError::field(field, format!("Lô {lot_no} đã có với hạn dùng {}", exp.format("%d/%m/%Y"))).into())
        }
        Some((id, None)) if l.exp_date.is_some() => {
            sqlx::query("UPDATE lots SET exp_date = ?, mfg_date = COALESCE(mfg_date, ?) WHERE id = ?")
                .bind(l.exp_date)
                .bind(l.mfg_date)
                .bind(id)
                .execute(&mut **tx)
                .await?;
            Ok(id)
        }
        Some((id, _)) => Ok(id),
        None => Ok(sqlx::query("INSERT INTO lots (variant_id, lot_no, mfg_date, exp_date) VALUES (?, ?, ?, ?)")
            .bind(l.variant_id)
            .bind(lot_no)
            .bind(l.mfg_date)
            .bind(l.exp_date)
            .execute(&mut **tx)
            .await?
            .last_insert_id()),
    }
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<DocReq>) -> ApiResult<Json<Detail>> {
    let dir = parse_kind(req.kind.as_deref())?;
    user.require(&perm(dir, "create"))?;
    validate(&mut req, dir)?;
    if !warehouse_allowed(&user, req.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let mut tx = state.db.begin().await?;
    let (id, _) = insert(&mut tx, &user, dir, &req).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

/// Tạo phiếu nhập / xuất khác ở trạng thái nháp (đã qua `validate` và kiểm kho): số phiếu, dòng, nhật ký.
/// Dùng chung cho form và import Excel tồn kho.
pub async fn insert(
    tx: &mut Transaction<'_, MySql>,
    user: &AuthUser,
    dir: Direction,
    req: &DocReq,
) -> ApiResult<(u64, String)> {
    let doc_date = doc_datetime(req.doc_date)?;
    let code = next_number(tx, sequence_for(dir)).await?;
    let id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, reason_id, warehouse_id, partner_id, source_type, doc_date, posting_date,
                                      supplier_invoice_no, supplier_invoice_date, note, created_by)
         VALUES (?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(match dir {
        Direction::In => "RECEIPT",
        Direction::Out => "ISSUE",
    })
    .bind(req.reason_id)
    .bind(req.warehouse_id)
    .bind(req.partner_id)
    .bind(doc_date)
    .bind(vn_date(doc_date))
    .bind(&req.supplier_invoice_no)
    .bind(req.supplier_invoice_date)
    .bind(&req.note)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    save_lines(tx, id, dir, req).await?;
    log_change(
        &mut **tx,
        &user.actor,
        "CREATE",
        "inventory",
        "stock_document",
        id,
        Some(&code),
        None,
        Some(json!(req)),
    )
    .await?;
    Ok((id, code))
}

/// Đọc phiếu để sửa / xoá / ghi sổ / huỷ: kiểm quyền theo loại phiếu và kho.
async fn load_for_action(state: &AppState, user: &AuthUser, id: u64, action: &str) -> ApiResult<Detail> {
    let d = load_detail(state, user, id).await?;
    user.require(&perm(dir_of(&d.header.doc_type), action))?;
    Ok(d)
}

fn require_draft(d: &Detail) -> ApiResult<()> {
    if d.header.status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {} đã ghi sổ hoặc đã huỷ, không sửa được", d.header.code)).into());
    }
    if d.header.source_type.as_deref() != Some("MANUAL") {
        return Err(AppError::business("DOC_FROM_SOURCE", "Phiếu sinh từ chứng từ khác, hãy sửa ở chứng từ gốc").into());
    }
    Ok(())
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<DocReq>,
) -> ApiResult<Json<Detail>> {
    let before = load_for_action(&state, &user, id, "update").await?;
    require_draft(&before)?;
    let dir = dir_of(&before.header.doc_type);
    validate(&mut req, dir)?;
    if !warehouse_allowed(&user, req.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    if require_version(req.version)? != before.header.version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let doc_date = doc_datetime(req.doc_date)?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "UPDATE stock_documents SET reason_id = ?, warehouse_id = ?, partner_id = ?, doc_date = ?, posting_date = ?,
                supplier_invoice_no = ?, supplier_invoice_date = ?, note = ?, version = version + 1
          WHERE id = ? AND status = 'DRAFT' AND version = ?",
    )
    .bind(req.reason_id)
    .bind(req.warehouse_id)
    .bind(req.partner_id)
    .bind(doc_date)
    .bind(vn_date(doc_date))
    .bind(&req.supplier_invoice_no)
    .bind(req.supplier_invoice_date)
    .bind(&req.note)
    .bind(id)
    .bind(before.header.version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    save_lines(&mut tx, id, dir, &req).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "inventory",
        "stock_document",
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
    let before = load_for_action(&state, &user, id, "delete").await?;
    require_draft(&before)?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("DELETE FROM stock_documents WHERE id = ? AND status = 'DRAFT'")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Phiếu không còn ở trạng thái nháp".into()).into());
    }
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "inventory",
        "stock_document",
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

/// Phiếu nháp ngày hôm nay ghi sổ theo thời điểm ghi sổ (giữ đúng thứ tự trên thẻ kho).
async fn stamp_today(tx: &mut Transaction<'_, MySql>, d: &Detail) -> ApiResult<()> {
    if vn_date(d.header.doc_date) == vn_date(Utc::now()) {
        sqlx::query("UPDATE stock_documents SET doc_date = ? WHERE id = ? AND status = 'DRAFT'")
            .bind(Utc::now())
            .bind(d.header.id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

#[derive(Serialize)]
struct PreviewLine {
    document_id: u64,
    code: String,
    doc_date: DateTime<Utc>,
    sku: String,
    old_value: Option<Decimal>,
    new_value: Option<Decimal>,
}

/// Xem trước ghi sổ: chạy ghi sổ trong giao dịch rồi huỷ giao dịch. Ghi lùi ngày (`variants` > 0) thì trả các dòng phiếu
/// khác có giá vốn đổi; giá trị chỉ hiện với quyền xem giá trị tồn. Lỗi ghi sổ (thiếu hàng...) trả như khi ghi thật.
async fn post_preview(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    let before = load_for_action(&state, &user, id, "post").await?;
    require_draft(&before)?;
    let mut tx = state.db.begin().await?;
    stamp_today(&mut tx, &before).await?;
    let result = post_document_recost(&mut tx, id, Some(user.id)).await;
    tx.rollback().await?;
    let recost = result?;
    let show = user.can("inventory.stock.view_value");
    let changes: Vec<PreviewLine> = recost
        .changes
        .into_iter()
        .map(|c| PreviewLine {
            document_id: c.document_id,
            code: c.code,
            doc_date: c.doc_date,
            sku: c.sku,
            old_value: show.then_some(c.old_value),
            new_value: show.then_some(c.new_value),
        })
        .collect();
    Ok(Json(json!({ "variants": recost.variants, "changes": changes })))
}

async fn post_doc(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    let before = load_for_action(&state, &user, id, "post").await?;
    require_draft(&before)?;
    let mut tx = state.db.begin().await?;
    stamp_today(&mut tx, &before).await?;
    post_document(&mut tx, id, Some(user.id)).await?;
    log_change(&mut *tx, &user.actor, "POST", "inventory", "stock_document", id, Some(&before.header.code), None, None)
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}

async fn cancel_doc(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    let before = load_for_action(&state, &user, id, "cancel").await?;
    if before.header.source_type.as_deref() != Some("MANUAL") {
        return Err(AppError::business("DOC_FROM_SOURCE", "Phiếu sinh từ chứng từ khác, hãy huỷ ở chứng từ gốc").into());
    }
    let mut tx = state.db.begin().await?;
    let (rev_id, rev_code) = reverse_document(&mut tx, id, Some(user.id)).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "inventory",
        "stock_document",
        id,
        Some(&before.header.code),
        None,
        Some(json!({ "reversal_id": rev_id, "reversal_code": rev_code })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, &user, id).await?))
}
