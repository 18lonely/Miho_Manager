//! Chi phí mua hàng (landed cost, §5.3.3): Nháp → Đã ghi sổ → (Đã huỷ).
//! - Phiếu gồm các khoản chi phí (loại, NCC dịch vụ, số tiền, VAT, số hoá đơn) và các phiếu nhập theo PO đã ghi sổ.
//! - Ghi sổ: tổng số tiền (chưa VAT) phân bổ cho các dòng nhập theo giá trị hoặc số lượng (`miho_core::purchase`);
//!   phần của hàng còn tồn cộng vào lớp giá / giá trị tồn (Nợ 1562), phần hàng đã xuất ghi giá vốn kỳ hiện tại (Nợ 632 / Có 1562);
//!   mỗi khoản ghi công nợ phải trả NCC dịch vụ (Có 331). Trả tiền bằng phiếu chi TK 331 cấn trừ vào phiếu chi phí mua.
//! - Huỷ (có lý do): chỉ khi công nợ chưa trả / cấn trừ và hàng của các dòng nhập chưa biến động từ lúc ghi sổ.

use std::collections::{BTreeMap, BTreeSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::{add_entry, settle, NewEntry};
use miho_core::journal;
use miho_core::pricing::round_dong;
use miho_core::purchase::allocate_by_basis;
use miho_core::sequence::next_number;
use miho_core::stock::{apply_landed, lock_variants, open_period, remove_landed, vn_date, LandedApplied};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::stock_documents::push_warehouse_scope;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/receipts", get(receipts))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/post", post(post_cost))
        .route("/{id}/cancel", post(cancel))
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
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
    cost_date: NaiveDate,
    basis: String,
    total_amount: Decimal,
    vat_amount: Decimal,
    status: String,
    receipt_codes: Option<String>,
    partner_names: Option<String>,
    note: Option<String>,
}

const ROW_SQL: &str = "SELECT c.id, c.code, c.cost_date, c.basis, c.total_amount,
        (SELECT COALESCE(SUM(i.vat_amount), 0) FROM landed_cost_items i WHERE i.landed_cost_id = c.id) AS vat_amount, c.status,
        (SELECT GROUP_CONCAT(d.code ORDER BY d.code SEPARATOR ', ') FROM landed_cost_receipts r
           JOIN stock_documents d ON d.id = r.stock_document_id WHERE r.landed_cost_id = c.id) AS receipt_codes,
        (SELECT GROUP_CONCAT(DISTINCT p.name ORDER BY p.name SEPARATOR ', ') FROM landed_cost_items i
           JOIN partners p ON p.id = i.partner_id WHERE i.landed_cost_id = c.id) AS partner_names, c.note
   FROM landed_costs c";

/// Phạm vi dữ liệu: phạm vi WAREHOUSE chỉ thấy phiếu mà mọi phiếu nhập gắn kèm thuộc kho được gán.
pub fn push_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    if user.authz.data_scope != DataScope::Warehouse {
        return;
    }
    if user.authz.warehouse_ids.is_empty() {
        qb.push(" AND 1 = 0");
        return;
    }
    qb.push(
        " AND NOT EXISTS (SELECT 1 FROM landed_cost_receipts sr JOIN stock_documents sd ON sd.id = sr.stock_document_id
                           WHERE sr.landed_cost_id = c.id AND sd.warehouse_id NOT IN (",
    );
    let mut sep = qb.separated(", ");
    for id in &user.authz.warehouse_ids {
        sep.push_bind(*id);
    }
    qb.push("))");
}

/// Chặn xem / thao tác phiếu ngoài phạm vi dữ liệu.
async fn ensure_scope<'e>(db: impl sqlx::Executor<'e, Database = MySql>, user: &AuthUser, id: u64) -> ApiResult<()> {
    if user.authz.data_scope != DataScope::Warehouse {
        return Ok(());
    }
    let mut qb = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM landed_costs c WHERE c.id = ");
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
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND c.status = ").push_bind(s.to_string());
    }
    if let Some(f) = q.from {
        qb.push(" AND c.cost_date >= ").push_bind(f);
    }
    if let Some(t) = q.to {
        qb.push(" AND c.cost_date <= ").push_bind(t);
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (c.code LIKE ").push_bind(p.clone());
        qb.push(
            " OR EXISTS (SELECT 1 FROM landed_cost_receipts r JOIN stock_documents d ON d.id = r.stock_document_id
                              WHERE r.landed_cost_id = c.id AND d.code LIKE ",
        )
        .push_bind(p.clone())
        .push(")");
        qb.push(
            " OR EXISTS (SELECT 1 FROM landed_cost_items i JOIN partners p ON p.id = i.partner_id
                              WHERE i.landed_cost_id = c.id AND (p.name LIKE ",
        )
        .push_bind(p.clone())
        .push(" OR i.invoice_no LIKE ")
        .push_bind(p)
        .push(")))");
    }
    list_filter::push(qb, "landed-costs", q.conditions.as_deref(), user)
}

async fn list_rows(state: &AppState, user: &AuthUser, q: &ListQuery, limit: u32, offset: u64) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new(ROW_SQL);
    push_filter(&mut qb, q, user)?;
    qb.push(list_filter::order_by("landed-costs", q.sort.as_deref(), user, "c.id", "c.cost_date DESC, c.id DESC")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<Row>().fetch_all(&state.db).await?)
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<Row>>> {
    user.require("purchase.landed_cost.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut qb = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM landed_costs c");
    push_filter(&mut qb, &q, &user)?;
    let (total,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, paging.size(), paging.offset()).await?;
    Ok(Json(Page::new(rows, total, &paging)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "purchase.landed_cost").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                date(Some(r.cost_date)),
                opt(r.receipt_codes),
                opt(r.partner_names),
                text(if r.basis == "QTY" { "Theo số lượng" } else { "Theo giá trị" }),
                num(Some(r.total_amount)),
                num(Some(r.vat_amount)),
                names.code("DOC_STATUS", &r.status),
                opt(r.note),
            ];
            Line::doc(&r.status, cells)
        })
        .collect();
    let columns = [
        "Số phiếu",
        "Ngày",
        "Phiếu nhập",
        "Nhà cung cấp dịch vụ",
        "Cách phân bổ",
        "Chưa VAT",
        "VAT",
        "Trạng thái",
        "Ghi chú",
    ];
    list_export::finish("chi-phi-mua-hang", "Chi phí mua hàng", (q.from, q.to), &columns, &[5, 6], lines)
}

#[derive(Deserialize)]
struct ReceiptQuery {
    q: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ReceiptOut {
    id: u64,
    code: String,
    posting_date: NaiveDate,
    warehouse_name: String,
    supplier_name: Option<String>,
    po_code: Option<String>,
    total_value: Decimal,
}

const RECEIPT_SQL: &str =
    "SELECT d.id, d.code, d.posting_date, w.name AS warehouse_name, s.name AS supplier_name, po.code AS po_code,
        d.total_value
   FROM stock_documents d JOIN warehouses w ON w.id = d.warehouse_id
   LEFT JOIN partners s ON s.id = d.partner_id
   LEFT JOIN purchase_orders po ON po.id = d.source_id
  WHERE d.doc_type = 'RECEIPT' AND d.source_type = 'PO' AND d.status = 'POSTED' AND d.reversal_of_id IS NULL";

/// Phiếu nhập theo PO đã ghi sổ, còn hiệu lực, để gắn vào phiếu chi phí mua.
async fn receipts(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ReceiptQuery>,
) -> ApiResult<Json<Value>> {
    user.require("purchase.landed_cost.view")?;
    let mut qb = QueryBuilder::<MySql>::new(RECEIPT_SQL);
    push_warehouse_scope(&mut qb, &user, "d.warehouse_id");
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (d.code LIKE ").push_bind(p.clone()).push(" OR po.code LIKE ").push_bind(p.clone());
        qb.push(" OR s.name LIKE ").push_bind(p).push(")");
    }
    qb.push(" ORDER BY d.posting_date DESC, d.id DESC LIMIT 50");
    let rows: Vec<ReceiptOut> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows })))
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Header {
    id: u64,
    code: String,
    cost_date: NaiveDate,
    basis: String,
    total_amount: Decimal,
    status: String,
    note: Option<String>,
    posted_at: Option<DateTime<Utc>>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason: Option<String>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct ItemOut {
    id: u64,
    cost_type_id: Option<u64>,
    cost_type_name: Option<String>,
    partner_id: Option<u64>,
    partner_name: Option<String>,
    amount: Decimal,
    vat_amount: Decimal,
    invoice_no: Option<String>,
}

/// Một dòng nhập được phân bổ (đã ghi sổ: số đã chốt; nháp: xem trước theo tồn hiện tại).
#[derive(Serialize, sqlx::FromRow)]
struct AllocOut {
    receipt_line_id: u64,
    receipt_code: String,
    sku: String,
    variant_name: String,
    #[serde(skip)]
    #[sqlx(default)]
    image_file_id: Option<u64>,
    #[sqlx(skip)]
    image_thumb_url: Option<String>,
    base_qty: Decimal,
    purchase_value: Decimal,
    qty_remaining: Decimal,
    #[sqlx(default)]
    basis_value: Decimal,
    #[sqlx(default)]
    allocated_amount: Decimal,
    #[sqlx(default)]
    amount_to_inventory: Decimal,
    #[sqlx(default)]
    amount_to_cogs: Decimal,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: Header,
    items: Vec<ItemOut>,
    receipts: Vec<ReceiptOut>,
    allocations: Vec<AllocOut>,
    /// Bút toán của phiếu (đọc từ sổ).
    journal_codes: Vec<String>,
}

/// Dòng nhập của các phiếu nhập gắn với phiếu chi phí mua, kèm SL còn lại của lớp giá.
const LINE_SQL: &str =
    "SELECT l.id AS receipt_line_id, d.code AS receipt_code, v.sku, v.name AS variant_name, l.base_qty,
        l.total_cost AS purchase_value, COALESCE(cl.qty_remaining, 0) AS qty_remaining
   FROM landed_cost_receipts r
   JOIN stock_documents d ON d.id = r.stock_document_id
   JOIN stock_document_lines l ON l.document_id = d.id
   JOIN product_variants v ON v.id = l.variant_id
   LEFT JOIN cost_layers cl ON cl.receipt_line_id = l.id
  WHERE r.landed_cost_id = ?
  ORDER BY d.id, l.line_no, l.id";

/// Khoá trước các SKU của phiếu theo thứ tự id (như engine kho) để không khoá chéo với phiên khác.
async fn lock_skus(tx: &mut Tx<'_>, id: u64) -> ApiResult<()> {
    let rows: Vec<(u64,)> = sqlx::query_as(
        "SELECT DISTINCT l.variant_id FROM landed_cost_receipts r JOIN stock_document_lines l ON l.document_id = r.stock_document_id
          WHERE r.landed_cost_id = ?",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    lock_variants(tx, &rows.into_iter().map(|(v,)| v).collect()).await?;
    Ok(())
}

fn basis_of(basis: &str, l: &AllocOut) -> Decimal {
    if basis == "QTY" {
        l.base_qty
    } else {
        l.purchase_value
    }
}

/// Xem trước / tính phân bổ cho các dòng nhập theo tiêu thức.
fn preview(basis: &str, total: Decimal, lines: &mut [AllocOut]) -> bool {
    let bases: Vec<Decimal> = lines.iter().map(|l| basis_of(basis, l)).collect();
    let Some(amounts) = allocate_by_basis(total, &bases) else { return false };
    for ((l, b), a) in lines.iter_mut().zip(bases).zip(amounts) {
        let (inv, cogs) = miho_core::purchase::split_by_remaining(a, l.base_qty, l.qty_remaining);
        l.basis_value = b;
        l.allocated_amount = a;
        l.amount_to_inventory = inv;
        l.amount_to_cogs = cogs;
    }
    true
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let header: Header = sqlx::query_as(
        "SELECT c.id, c.code, c.cost_date, c.basis, c.total_amount, c.status, c.note, c.posted_at, c.cancelled_at, c.cancel_reason,
                u.full_name AS created_by_name, c.created_at, c.version
           FROM landed_costs c LEFT JOIN users u ON u.id = c.created_by WHERE c.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chi phí mua hàng".into()))?;
    let items: Vec<ItemOut> = sqlx::query_as(
        "SELECT i.id, i.cost_type_id, t.name AS cost_type_name, i.partner_id, p.name AS partner_name, i.amount, i.vat_amount, i.invoice_no
           FROM landed_cost_items i LEFT JOIN lookup_values t ON t.id = i.cost_type_id LEFT JOIN partners p ON p.id = i.partner_id
          WHERE i.landed_cost_id = ? ORDER BY i.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let receipts: Vec<ReceiptOut> = sqlx::query_as(
        "SELECT d.id, d.code, d.posting_date, w.name AS warehouse_name, s.name AS supplier_name, po.code AS po_code, d.total_value
           FROM landed_cost_receipts r JOIN stock_documents d ON d.id = r.stock_document_id
           JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN partners s ON s.id = d.partner_id
           LEFT JOIN purchase_orders po ON d.source_type = 'PO' AND po.id = d.source_id
          WHERE r.landed_cost_id = ? ORDER BY d.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let mut allocations: Vec<AllocOut> = if header.status == "DRAFT" {
        let mut lines: Vec<AllocOut> = sqlx::query_as(&format!(
            "SELECT l.id AS receipt_line_id, d.code AS receipt_code, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, l.base_qty,
                    l.total_cost AS purchase_value, COALESCE(cl.qty_remaining, 0) AS qty_remaining
               FROM landed_cost_receipts r
               JOIN stock_documents d ON d.id = r.stock_document_id
               JOIN stock_document_lines l ON l.document_id = d.id
               JOIN product_variants v ON v.id = l.variant_id
               LEFT JOIN cost_layers cl ON cl.receipt_line_id = l.id
              WHERE r.landed_cost_id = ?
              ORDER BY d.id, l.line_no, l.id",
        ))
        .bind(id)
        .fetch_all(&state.db)
        .await?;
        preview(&header.basis, header.total_amount, &mut lines);
        lines
    } else {
        sqlx::query_as(&format!(
            "SELECT a.receipt_line_id, d.code AS receipt_code, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, l.base_qty, l.total_cost AS purchase_value,
                    a.layer_qty_remaining AS qty_remaining, a.basis_value, a.allocated_amount, a.amount_to_inventory, a.amount_to_cogs
               FROM landed_cost_allocations a
               JOIN stock_document_lines l ON l.id = a.receipt_line_id
               JOIN stock_documents d ON d.id = l.document_id
               JOIN product_variants v ON v.id = l.variant_id
              WHERE a.landed_cost_id = ? ORDER BY a.id",
        ))
        .bind(id)
        .fetch_all(&state.db)
        .await?
    };
    for a in allocations.iter_mut() {
        a.image_thumb_url = a.image_file_id.map(|f| thumb_url(state, f));
    }
    let journal_codes: Vec<(String,)> = sqlx::query_as(
        "SELECT code FROM journal_entries WHERE source_type = 'LANDED_COST' AND source_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Detail {
        header,
        items,
        receipts,
        allocations,
        journal_codes: journal_codes.into_iter().map(|(c,)| c).collect(),
    })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("purchase.landed_cost.view")?;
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
struct ItemReq {
    cost_type_id: u64,
    partner_id: Option<u64>,
    amount: Decimal,
    #[serde(default)]
    vat_amount: Decimal,
    invoice_no: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct LcReq {
    cost_date: NaiveDate,
    /// VALUE | QTY
    basis: String,
    note: Option<String>,
    #[serde(default)]
    items: Vec<ItemReq>,
    #[serde(default)]
    receipt_ids: Vec<u64>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

async fn validate(tx: &mut Tx<'_>, user: &AuthUser, req: &mut LcReq) -> ApiResult<()> {
    let mut e = BTreeMap::new();
    if !matches!(req.basis.as_str(), "VALUE" | "QTY") {
        err(&mut e, "basis", "Tiêu thức phân bổ phải là theo giá trị hoặc theo số lượng");
    }
    req.note = non_empty(req.note.as_deref()).map(str::to_string);
    if req.items.is_empty() {
        err(&mut e, "items", "Nhập ít nhất một khoản chi phí");
    }
    for (i, it) in req.items.iter_mut().enumerate() {
        it.amount = round_dong(it.amount);
        it.vat_amount = round_dong(it.vat_amount);
        it.invoice_no = non_empty(it.invoice_no.as_deref()).map(|s| s.chars().take(64).collect());
        if it.amount <= Decimal::ZERO {
            err(&mut e, &format!("items.{i}.amount"), "Số tiền phải lớn hơn 0");
        }
        if it.vat_amount < Decimal::ZERO {
            err(&mut e, &format!("items.{i}.vat_amount"), "Tiền VAT không được âm");
        }
        let (ok,): (bool,) = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                            WHERE v.id = ? AND t.code = 'LANDED_COST_TYPE' AND v.is_active = 1)",
        )
        .bind(it.cost_type_id)
        .fetch_one(&mut **tx)
        .await?;
        if !ok {
            err(&mut e, &format!("items.{i}.cost_type_id"), "Chọn loại chi phí mua hàng");
        }
        // Mỗi khoản ghi công nợ phải trả nên phải có NCC dịch vụ.
        match it.partner_id {
            None => err(&mut e, &format!("items.{i}.partner_id"), "Chọn NCC dịch vụ (ghi công nợ phải trả)"),
            Some(p) => {
                let (ok,): (bool,) =
                    sqlx::query_as("SELECT EXISTS(SELECT 1 FROM partners WHERE id = ? AND status = 'ACTIVE')")
                        .bind(p)
                        .fetch_one(&mut **tx)
                        .await?;
                if !ok {
                    err(&mut e, &format!("items.{i}.partner_id"), "Không tìm thấy NCC dịch vụ đang hoạt động");
                }
            }
        }
    }
    let ids: BTreeSet<u64> = req.receipt_ids.iter().copied().collect();
    req.receipt_ids = ids.into_iter().collect();
    if req.receipt_ids.is_empty() {
        err(&mut e, "receipt_ids", "Chọn ít nhất một phiếu nhập theo đơn mua");
    }
    for r in &req.receipt_ids {
        let mut qb = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*) FROM ({RECEIPT_SQL} AND d.id = "));
        qb.push_bind(*r);
        push_warehouse_scope(&mut qb, user, "d.warehouse_id");
        qb.push(") x");
        let (n,): (i64,) = qb.build_query_as().fetch_one(&mut **tx).await?;
        if n == 0 {
            err(&mut e, "receipt_ids", format!("Phiếu nhập #{r} không phải phiếu nhập theo đơn mua đang hiệu lực"));
        }
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok(())
}

async fn save_children(tx: &mut Tx<'_>, id: u64, req: &LcReq) -> ApiResult<()> {
    sqlx::query("DELETE FROM landed_cost_items WHERE landed_cost_id = ?").bind(id).execute(&mut **tx).await?;
    sqlx::query("DELETE FROM landed_cost_receipts WHERE landed_cost_id = ?").bind(id).execute(&mut **tx).await?;
    for it in &req.items {
        sqlx::query(
            "INSERT INTO landed_cost_items (landed_cost_id, cost_type_id, partner_id, amount, vat_amount, invoice_no) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(it.cost_type_id)
        .bind(it.partner_id)
        .bind(it.amount)
        .bind(it.vat_amount)
        .bind(&it.invoice_no)
        .execute(&mut **tx)
        .await?;
    }
    for r in &req.receipt_ids {
        sqlx::query("INSERT INTO landed_cost_receipts (landed_cost_id, stock_document_id) VALUES (?, ?)")
            .bind(id)
            .bind(r)
            .execute(&mut **tx)
            .await?;
    }
    let total: Decimal = req.items.iter().map(|i| i.amount).sum();
    sqlx::query("UPDATE landed_costs SET total_amount = ? WHERE id = ?")
        .bind(total)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<LcReq>) -> ApiResult<Json<Detail>> {
    user.require("purchase.landed_cost.create")?;
    let mut tx = state.db.begin().await?;
    validate(&mut tx, &user, &mut req).await?;
    let code = next_number(&mut tx, "LANDED_COST").await?;
    let id = sqlx::query("INSERT INTO landed_costs (code, cost_date, basis, note, created_by) VALUES (?, ?, ?, ?, ?)")
        .bind(&code)
        .bind(req.cost_date)
        .bind(&req.basis)
        .bind(&req.note)
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    save_children(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "purchase", "landed_cost", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Khoá phiếu, kiểm trạng thái.
async fn lock(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    id: u64,
    allowed: &str,
) -> ApiResult<(String, NaiveDate, String, Decimal, u32)> {
    let row: Option<(String, NaiveDate, String, Decimal, String, u32)> = sqlx::query_as(
        "SELECT code, cost_date, basis, total_amount, status, version FROM landed_costs WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let (code, date, basis, total, status, version) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy phiếu chi phí mua hàng".into()))?;
    ensure_scope(&mut **tx, user, id).await?;
    if status != allowed {
        return Err(AppError::Conflict(format!("Phiếu {code} đang ở trạng thái không cho phép thao tác này")).into());
    }
    Ok((code, date, basis, total, version))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<LcReq>,
) -> ApiResult<Json<Detail>> {
    user.require("purchase.landed_cost.update")?;
    let mut tx = state.db.begin().await?;
    let (code, _, _, _, version) = lock(&mut tx, &user, id, "DRAFT").await?;
    if require_version(req.version)? != version {
        return Err(AppError::Conflict("Phiếu đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    validate(&mut tx, &user, &mut req).await?;
    sqlx::query("UPDATE landed_costs SET cost_date = ?, basis = ?, note = ?, version = version + 1 WHERE id = ?")
        .bind(req.cost_date)
        .bind(&req.basis)
        .bind(&req.note)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    save_children(&mut tx, id, &req).await?;
    log_change(&mut *tx, &user.actor, "UPDATE", "purchase", "landed_cost", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("purchase.landed_cost.delete")?;
    let mut tx = state.db.begin().await?;
    let (code, ..) = lock(&mut tx, &user, id, "DRAFT").await?;
    sqlx::query("DELETE FROM landed_costs WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "purchase", "landed_cost", id, Some(&code), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- ghi sổ / huỷ

async fn post_cost(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("purchase.landed_cost.post")?;
    let mut tx = state.db.begin().await?;
    let (code, date, basis, total, _) = lock(&mut tx, &user, id, "DRAFT").await?;
    let (period_id, _) = open_period(&mut tx, date).await?;
    lock_skus(&mut tx, id).await?;
    // Kiểm và đọc sau khi khoá SKU, bằng đọc khoá (bản mới nhất): phiếu nhập có thể vừa bị huỷ / hàng vừa xuất trong
    // lúc chờ khoá, đọc thường theo ảnh chụp chụp trước đó không thấy.
    let (bad,): (Option<String>,) = sqlx::query_as(
        "SELECT MIN(d.code) FROM landed_cost_receipts r JOIN stock_documents d ON d.id = r.stock_document_id
          WHERE r.landed_cost_id = ? AND (d.status <> 'POSTED' OR d.reversal_of_id IS NOT NULL) FOR SHARE",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(c) = bad {
        return Err(AppError::business(
            "RECEIPT_CANCELLED",
            format!("Phiếu nhập {c} đã huỷ, hãy bỏ khỏi phiếu chi phí mua"),
        )
        .into());
    }
    let mut lines: Vec<AllocOut> =
        sqlx::query_as(&format!("{LINE_SQL} FOR SHARE")).bind(id).fetch_all(&mut *tx).await?;
    if !preview(&basis, total, &mut lines) {
        return Err(
            AppError::business("LANDED_NO_BASIS", "Các phiếu nhập không có giá trị / số lượng để phân bổ").into()
        );
    }
    for l in &lines {
        let applied = apply_landed(&mut tx, l.receipt_line_id, l.allocated_amount).await?;
        sqlx::query(
            "INSERT INTO landed_cost_allocations (landed_cost_id, receipt_line_id, layer_id, layer_qty_remaining, basis_value,
                                                  allocated_amount, amount_to_inventory, amount_to_cogs)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(l.receipt_line_id)
        .bind(applied.layer_id)
        .bind(applied.layer_qty_remaining)
        .bind(l.basis_value)
        .bind(l.allocated_amount)
        .bind(applied.to_inventory)
        .bind(applied.to_cogs)
        .execute(&mut *tx)
        .await?;
    }
    // Công nợ phải trả từng NCC dịch vụ, hạn theo số ngày được nợ NCC.
    let items: Vec<(u64, Decimal, i32)> = sqlx::query_as(
        "SELECT i.partner_id, SUM(i.amount + i.vat_amount), COALESCE(MAX(p.supplier_payment_term_days), 0)
           FROM landed_cost_items i JOIN partners p ON p.id = i.partner_id WHERE i.landed_cost_id = ? GROUP BY i.partner_id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for (partner, amount, days) in items {
        add_entry(
            &mut tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "LANDED_COST",
                doc_id: id,
                doc_code: &code,
                doc_date: date,
                due_date: Some(date + Duration::days(days.max(0).into())),
                debit: Decimal::ZERO,
                credit: amount,
                description: format!("Chi phí mua hàng {code}"),
                period_id: Some(period_id),
            },
        )
        .await?;
    }
    sqlx::query(
        "UPDATE landed_costs SET status = 'POSTED', period_id = ?, posted_at = NOW(3), posted_by = ?, version = version + 1 WHERE id = ?",
    )
    .bind(period_id)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::post_landed_cost(&mut tx, id, Some(user.id)).await?;
    log_change(&mut *tx, &user.actor, "POST", "purchase", "landed_cost", id, Some(&code), None, None).await?;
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
    user.require("purchase.landed_cost.cancel")?;
    let reason =
        non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?.to_string();
    let mut tx = state.db.begin().await?;
    let (code, ..) = lock(&mut tx, &user, id, "POSTED").await?;
    let debts: Vec<(u64, u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, partner_id, credit, open_amount FROM debt_entries
          WHERE side = 'AP' AND doc_type = 'LANDED_COST' AND doc_id = ? AND credit > 0 FOR UPDATE",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    if debts.iter().any(|(_, _, credit, open)| open < credit) {
        return Err(AppError::business(
            "DEBT_SETTLED",
            "Công nợ của phiếu chi phí mua đã được trả / cấn trừ, không huỷ được",
        )
        .into());
    }
    lock_skus(&mut tx, id).await?;
    let allocs: Vec<(u64, u64, Decimal, Decimal, Decimal)> = sqlx::query_as(
        "SELECT receipt_line_id, layer_id, layer_qty_remaining, amount_to_inventory, amount_to_cogs
           FROM landed_cost_allocations WHERE landed_cost_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for (line, layer_id, layer_qty_remaining, to_inventory, to_cogs) in allocs {
        remove_landed(&mut tx, line, LandedApplied { layer_id, layer_qty_remaining, to_inventory, to_cogs }).await?;
    }
    let today = vn_date(Utc::now());
    let (period_id, _) = open_period(&mut tx, today).await?;
    for (debt_id, partner, credit, _) in debts {
        // Dòng đảo bên Nợ cấn trừ hết dòng phải trả gốc (đã kiểm chưa trả / cấn trừ gì).
        let rev = add_entry(
            &mut tx,
            NewEntry {
                partner_id: partner,
                side: "AP",
                doc_type: "LANDED_COST",
                doc_id: id,
                doc_code: &code,
                doc_date: today,
                due_date: Some(today),
                debit: credit,
                credit: Decimal::ZERO,
                description: format!("Huỷ chi phí mua hàng {code}"),
                period_id: Some(period_id),
            },
        )
        .await?;
        settle(&mut tx, rev, debt_id, credit, today).await?;
    }
    sqlx::query(
        "UPDATE landed_costs SET status = 'CANCELLED', cancelled_at = NOW(3), cancel_reason = ?, version = version + 1 WHERE id = ?",
    )
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    journal::cancel_landed_cost(&mut tx, id, today, Some(user.id)).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "purchase",
        "landed_cost",
        id,
        Some(&code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}
