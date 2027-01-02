//! Sản phẩm: SP cha, ĐVT quy đổi, thuộc tính biến thể → tổ hợp SKU, ảnh,
//! vị trí lưu & tồn tối thiểu theo kho của từng SKU.
//!
//! Biến thể luôn là đủ tổ hợp các giá trị thuộc tính (tổ hợp không bán thì chuyển "Ngừng bán").
//! Lưu SP gửi toàn bộ thuộc tính / biến thể / ĐVT / ảnh; máy chủ tự thêm tổ hợp mới và xoá tổ hợp
//! không còn (SKU đã phát sinh chứng từ thì không xoá được).

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use miho_core::product::{default_sku, variant_combinations, variant_name};
use miho_core::sequence::next_number;
use miho_core::text::normalize_search;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::{signed_url, thumb_url};
use crate::routes::list_export::{self, num, opt, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::state::AppState;

/// Giới hạn số tổ hợp biến thể của một SP.
const MAX_VARIANTS: usize = 300;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/variants/{id}/stock-settings", get(get_stock_settings).put(put_stock_settings))
}

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    category_id: Option<u64>,
    brand_id: Option<u64>,
    tracking_type: Option<String>,
    is_active: Option<bool>,
    has_image: Option<bool>,
    /// Bộ lọc nâng cao (JSON), xem `list_filter`.
    conditions: Option<String>,
    /// Cột sắp xếp: `cột` tăng dần, `-cột` giảm dần, xem `list_filter::order_by`.
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow)]
struct ListRow {
    id: u64,
    code: String,
    name: String,
    category_name: Option<String>,
    brand_id: Option<u64>,
    base_unit_name: String,
    tracking_type: String,
    is_active: bool,
    variant_count: i64,
    min_price: Option<Decimal>,
    max_price: Option<Decimal>,
    image_file_id: Option<u64>,
}

#[derive(Serialize)]
struct ListItem {
    id: u64,
    code: String,
    name: String,
    category_name: Option<String>,
    brand_id: Option<u64>,
    base_unit_name: String,
    tracking_type: String,
    is_active: bool,
    variant_count: i64,
    min_price: Option<Decimal>,
    max_price: Option<Decimal>,
    image_url: Option<String>,
    /// Ảnh chính cỡ 200px cho ô ảnh trong danh sách.
    image_thumb_url: Option<String>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    if let Some(s) = non_empty(q.q.as_deref()) {
        // search_text của SKU gồm mã/tên SP cha, SKU, barcode, tên biến thể (không dấu).
        qb.push(" AND (EXISTS (SELECT 1 FROM product_variants s WHERE s.product_id = p.id AND (s.search_text LIKE ")
            .push_bind(like_pattern(&normalize_search(s)))
            .push(" OR s.barcode = ")
            .push_bind(s.trim().to_string())
            .push(")) OR EXISTS (SELECT 1 FROM product_units u WHERE u.product_id = p.id AND u.barcode = ")
            .push_bind(s.trim().to_string())
            .push("))");
    }
    if let Some(c) = q.category_id {
        qb.push(" AND p.category_id IN (WITH RECURSIVE c AS (SELECT id FROM product_categories WHERE id = ")
            .push_bind(c)
            .push(
                " UNION ALL SELECT pc.id FROM product_categories pc JOIN c ON pc.parent_id = c.id) SELECT id FROM c)",
            );
    }
    if let Some(b) = q.brand_id {
        qb.push(" AND p.brand_id = ").push_bind(b);
    }
    if let Some(t) = non_empty(q.tracking_type.as_deref()) {
        qb.push(" AND p.tracking_type = ").push_bind(t.to_string());
    }
    if let Some(a) = q.is_active {
        qb.push(" AND p.is_active = ").push_bind(a);
    }
    match q.has_image {
        Some(true) => {
            qb.push(" AND EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = p.id)");
        }
        Some(false) => {
            qb.push(" AND NOT EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = p.id)");
        }
        None => {}
    }
    list_filter::push(qb, "products", q.conditions.as_deref(), user)
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<ListRow>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT p.id, p.code, p.name, pc.name AS category_name, p.brand_id, u.name AS base_unit_name, p.tracking_type,
                p.is_active,
                (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id) AS variant_count,
                (SELECT MIN(v.list_price) FROM product_variants v WHERE v.product_id = p.id) AS min_price,
                (SELECT MAX(v.list_price) FROM product_variants v WHERE v.product_id = p.id) AS max_price,
                (SELECT i.file_id FROM product_images i WHERE i.product_id = p.id AND i.variant_id IS NULL
                  ORDER BY i.is_primary DESC, i.sort_order LIMIT 1) AS image_file_id
           FROM products p
           JOIN units u ON u.id = p.base_unit_id
           LEFT JOIN product_categories pc ON pc.id = p.category_id",
    );
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by("products", q.sort.as_deref(), user, "p.id", "p.code")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<ListRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<ListItem>>> {
    user.require("product.product.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM products p");
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;

    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    let items = rows
        .into_iter()
        .map(|r| ListItem {
            image_url: r.image_file_id.map(|f| signed_url(&state, f)),
            image_thumb_url: r.image_file_id.map(|f| thumb_url(&state, f)),
            id: r.id,
            code: r.code,
            name: r.name,
            category_name: r.category_name,
            brand_id: r.brand_id,
            base_unit_name: r.base_unit_name,
            tracking_type: r.tracking_type,
            is_active: r.is_active,
            variant_count: r.variant_count,
            min_price: r.min_price,
            max_price: r.max_price,
        })
        .collect();
    Ok(Json(Page::new(items, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "product.product").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.code),
                text(r.name),
                opt(r.category_name),
                names.id(r.brand_id),
                text(r.base_unit_name),
                text(match r.tracking_type.as_str() {
                    "LOT" => "Theo lô",
                    "SERIAL" => "Theo serial",
                    _ => "Không",
                }),
                num(Some(r.variant_count.into())),
                num(r.min_price),
                num(r.max_price),
                text(if r.is_active { "Đang bán" } else { "Ngừng bán" }),
            ];
            Line::new(cells)
        })
        .collect();
    let columns = [
        "Mã SP",
        "Tên sản phẩm",
        "Danh mục",
        "Thương hiệu",
        "ĐVT",
        "Theo dõi",
        "Số SKU",
        "Giá thấp nhất",
        "Giá cao nhất",
        "Trạng thái",
    ];
    list_export::finish("san-pham", "Sản phẩm", (None, None), &columns, &[6], lines)
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct ProductRow {
    id: u64,
    code: String,
    name: String,
    category_id: Option<u64>,
    brand_id: Option<u64>,
    base_unit_id: u64,
    tracking_type: String,
    expiry_warning_days: Option<i32>,
    sale_tax_rate_id: Option<u64>,
    purchase_tax_rate_id: Option<u64>,
    description: Option<String>,
    is_active: bool,
    version: u32,
}

#[derive(Serialize, sqlx::FromRow)]
struct UnitRow {
    unit_id: u64,
    unit_name: String,
    factor: Decimal,
    is_base: bool,
    barcode: Option<String>,
    list_price: Option<Decimal>,
    is_default_sale: bool,
    is_default_purchase: bool,
}

#[derive(Serialize)]
struct AttrOut {
    name: String,
    values: Vec<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct VariantOut {
    id: u64,
    sku: String,
    barcode: Option<String>,
    name: String,
    list_price: Decimal,
    is_active: bool,
    /// Giá trị thuộc tính theo đúng thứ tự `attributes`.
    #[sqlx(skip)]
    values: Vec<String>,
    /// Ảnh riêng của SKU, là một ảnh trong `images` của SP.
    image_file_id: Option<u64>,
}

#[derive(Serialize)]
struct ImageOut {
    file_id: u64,
    is_primary: bool,
    url: String,
    thumb_url: String,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    product: ProductRow,
    units: Vec<UnitRow>,
    attributes: Vec<AttrOut>,
    variants: Vec<VariantOut>,
    images: Vec<ImageOut>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let product: ProductRow = sqlx::query_as(
        "SELECT id, code, name, category_id, brand_id, base_unit_id, tracking_type, expiry_warning_days, sale_tax_rate_id,
                purchase_tax_rate_id, description, is_active, version
           FROM products WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy sản phẩm".into()))?;

    let units: Vec<UnitRow> = sqlx::query_as(
        "SELECT pu.unit_id, u.name AS unit_name, pu.factor, pu.is_base, pu.barcode, pu.list_price, pu.is_default_sale,
                pu.is_default_purchase
           FROM product_units pu JOIN units u ON u.id = pu.unit_id
          WHERE pu.product_id = ? ORDER BY pu.is_base DESC, pu.factor",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;

    let mut variants: Vec<VariantOut> = sqlx::query_as(
        "SELECT v.id, v.sku, v.barcode, v.name, v.list_price, v.is_active, i.file_id AS image_file_id
           FROM product_variants v LEFT JOIN product_images i ON i.variant_id = v.id
          WHERE v.product_id = ? ORDER BY v.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;

    // (variant_id, attribute_id, tên thuộc tính, value_id, giá trị)
    let links: Vec<(u64, u64, String, u64, String)> = sqlx::query_as(
        "SELECT vav.variant_id, a.id, a.name, av.id, av.value
           FROM variant_attribute_values vav
           JOIN product_attribute_values av ON av.id = vav.attribute_value_id
           JOIN product_attributes a ON a.id = av.attribute_id
           JOIN product_variants v ON v.id = vav.variant_id
          WHERE v.product_id = ?
          ORDER BY a.id, av.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;

    // Thuộc tính theo thứ tự id, giá trị theo thứ tự id (không trùng).
    let mut attr_order: Vec<u64> = Vec::new();
    let mut attrs: HashMap<u64, (String, Vec<(u64, String)>)> = HashMap::new();
    let mut by_variant: HashMap<u64, HashMap<u64, String>> = HashMap::new();
    for (vid, aid, aname, val_id, val) in links {
        let entry = attrs.entry(aid).or_insert_with(|| {
            attr_order.push(aid);
            (aname, Vec::new())
        });
        if !entry.1.iter().any(|(x, _)| *x == val_id) {
            entry.1.push((val_id, val.clone()));
        }
        by_variant.entry(vid).or_default().insert(aid, val);
    }

    let images: Vec<(u64, bool)> =
        sqlx::query_as(
            "SELECT file_id, is_primary FROM product_images WHERE product_id = ? AND variant_id IS NULL ORDER BY sort_order, id",
        )
            .bind(id)
            .fetch_all(&state.db)
            .await?;

    for v in &mut variants {
        v.values = attr_order
            .iter()
            .map(|a| by_variant.get(&v.id).and_then(|m| m.get(a)).cloned().unwrap_or_default())
            .collect();
    }

    Ok(Detail {
        product,
        units,
        variants,
        attributes: attr_order
            .iter()
            .map(|a| {
                let (name, vals) = attrs.remove(a).unwrap_or_default();
                AttrOut { name, values: vals.into_iter().map(|(_, v)| v).collect() }
            })
            .collect(),
        images: images
            .into_iter()
            .map(|(file_id, is_primary)| ImageOut {
                file_id,
                is_primary,
                url: signed_url(state, file_id),
                thumb_url: thumb_url(state, file_id),
            })
            .collect(),
    })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("product.product.view")?;
    Ok(Json(load_detail(&state, id).await?))
}

// ---------------------------------------------------------------- thêm / sửa

#[derive(Deserialize, Serialize)]
pub(crate) struct UnitReq {
    pub(crate) unit_id: u64,
    pub(crate) factor: Decimal,
    pub(crate) barcode: Option<String>,
    pub(crate) list_price: Option<Decimal>,
    #[serde(default)]
    pub(crate) is_default_sale: bool,
    #[serde(default)]
    pub(crate) is_default_purchase: bool,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct AttrReq {
    pub(crate) name: String,
    pub(crate) values: Vec<String>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct VariantReq {
    #[serde(default)]
    pub(crate) values: Vec<String>,
    pub(crate) sku: Option<String>,
    pub(crate) barcode: Option<String>,
    #[serde(default)]
    pub(crate) list_price: Decimal,
    #[serde(default = "yes")]
    pub(crate) is_active: bool,
    /// Ảnh riêng của SKU, phải là một ảnh trong `images` của SP.
    pub(crate) image_file_id: Option<u64>,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize, Serialize)]
pub(crate) struct ImageReq {
    pub(crate) file_id: u64,
    #[serde(default)]
    pub(crate) is_primary: bool,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct ProductReq {
    pub(crate) code: Option<String>,
    pub(crate) name: String,
    pub(crate) category_id: Option<u64>,
    pub(crate) brand_id: Option<u64>,
    pub(crate) base_unit_id: Option<u64>,
    pub(crate) tracking_type: Option<String>,
    pub(crate) expiry_warning_days: Option<i32>,
    pub(crate) sale_tax_rate_id: Option<u64>,
    pub(crate) purchase_tax_rate_id: Option<u64>,
    pub(crate) description: Option<String>,
    pub(crate) is_active: Option<bool>,
    #[serde(default)]
    pub(crate) units: Vec<UnitReq>,
    #[serde(default)]
    pub(crate) attributes: Vec<AttrReq>,
    #[serde(default)]
    pub(crate) variants: Vec<VariantReq>,
    #[serde(default)]
    pub(crate) images: Vec<ImageReq>,
    #[serde(skip_serializing)]
    pub(crate) version: Option<u32>,
}

fn err(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

/// Kiểm tra dữ liệu không cần CSDL; chuẩn hoá chuỗi (trim) ngay trên request.
pub(crate) fn validate(req: &mut ProductReq) -> Result<u64, AppError> {
    let mut e = BTreeMap::new();
    req.name = req.name.trim().to_string();
    if req.name.is_empty() {
        err(&mut e, "name", "Tên sản phẩm không được để trống");
    } else if req.name.chars().count() > 255 {
        err(&mut e, "name", "Tên sản phẩm tối đa 255 ký tự");
    }
    req.code = non_empty(req.code.as_deref()).map(str::to_string);
    if req.code.as_ref().is_some_and(|c| c.chars().count() > 64) {
        err(&mut e, "code", "Mã tối đa 64 ký tự");
    }
    let tracking = req.tracking_type.get_or_insert_with(|| "NONE".into());
    if !matches!(tracking.as_str(), "NONE" | "LOT" | "SERIAL") {
        err(&mut e, "tracking_type", "Kiểu theo dõi không hợp lệ");
    }
    if tracking != "LOT" {
        req.expiry_warning_days = None;
    } else if req.expiry_warning_days.is_some_and(|d| d < 0) {
        err(&mut e, "expiry_warning_days", "Số ngày không được âm");
    }
    let base = req.base_unit_id.unwrap_or_default();
    if base == 0 {
        err(&mut e, "base_unit_id", "Chọn đơn vị tính cơ sở");
    }

    let mut seen_units = HashSet::new();
    for (i, u) in req.units.iter_mut().enumerate() {
        if u.unit_id == base {
            err(&mut e, &format!("units[{i}].unit_id"), "Trùng ĐVT cơ sở");
        } else if !seen_units.insert(u.unit_id) {
            err(&mut e, &format!("units[{i}].unit_id"), "ĐVT bị lặp");
        }
        if u.factor <= Decimal::ZERO {
            err(&mut e, &format!("units[{i}].factor"), "Hệ số quy đổi phải lớn hơn 0");
        }
        if u.list_price.is_some_and(|p| p.is_sign_negative()) {
            err(&mut e, &format!("units[{i}].list_price"), "Giá không được âm");
        }
        u.barcode = non_empty(u.barcode.as_deref()).map(str::to_string);
    }
    if req.units.iter().filter(|u| u.is_default_sale).count() > 1 {
        err(&mut e, "units", "Chỉ chọn một ĐVT bán mặc định");
    }
    if req.units.iter().filter(|u| u.is_default_purchase).count() > 1 {
        err(&mut e, "units", "Chỉ chọn một ĐVT mua mặc định");
    }

    let mut seen_attrs = HashSet::new();
    for (i, a) in req.attributes.iter_mut().enumerate() {
        a.name = a.name.trim().to_string();
        a.values = a.values.iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
        if a.name.is_empty() || a.name.chars().count() > 128 {
            err(&mut e, &format!("attributes[{i}].name"), "Tên thuộc tính 1–128 ký tự");
        } else if !seen_attrs.insert(normalize_search(&a.name)) {
            err(&mut e, &format!("attributes[{i}].name"), "Thuộc tính bị lặp");
        }
        if a.values.is_empty() {
            err(&mut e, &format!("attributes[{i}].values"), "Nhập ít nhất một giá trị");
        }
        let mut seen = HashSet::new();
        for v in &a.values {
            if v.chars().count() > 128 {
                err(&mut e, &format!("attributes[{i}].values"), "Giá trị tối đa 128 ký tự");
            }
            // CSDL so sánh không phân biệt hoa thường / dấu nên "Đỏ" và "đỏ" là một giá trị.
            if !seen.insert(normalize_search(v)) {
                err(&mut e, &format!("attributes[{i}].values"), format!("Giá trị \"{v}\" bị lặp"));
            }
        }
    }
    let combos: usize = req.attributes.iter().map(|a| a.values.len().max(1)).product();
    if combos > MAX_VARIANTS {
        err(&mut e, "attributes", format!("Tối đa {MAX_VARIANTS} biến thể cho một sản phẩm (hiện {combos})"));
    }

    let mut skus = HashSet::new();
    for (i, v) in req.variants.iter_mut().enumerate() {
        v.sku = non_empty(v.sku.as_deref()).map(str::to_string);
        v.barcode = non_empty(v.barcode.as_deref()).map(str::to_string);
        if let Some(s) = &v.sku {
            if s.chars().count() > 64 {
                err(&mut e, &format!("variants[{i}].sku"), "SKU tối đa 64 ký tự");
            } else if !skus.insert(s.to_lowercase()) {
                err(&mut e, &format!("variants[{i}].sku"), "SKU bị lặp");
            }
        }
        if v.list_price.is_sign_negative() {
            err(&mut e, &format!("variants[{i}].list_price"), "Giá không được âm");
        }
        if v.image_file_id.is_some_and(|f| !req.images.iter().any(|i| i.file_id == f)) {
            err(&mut e, &format!("variants[{i}].image_file_id"), "Ảnh không có trong danh sách ảnh sản phẩm");
        }
    }
    if e.is_empty() {
        Ok(base)
    } else {
        Err(AppError::Validation(e))
    }
}

/// Lấy id thuộc tính và id giá trị theo tên, chưa có thì thêm (bảng dùng chung cho mọi SP).
async fn attribute_value_ids(
    tx: &mut Transaction<'_, MySql>,
    attrs: &[AttrReq],
) -> ApiResult<(Vec<u64>, Vec<Vec<(u64, String)>>)> {
    let mut ids = Vec::with_capacity(attrs.len());
    let mut out = Vec::with_capacity(attrs.len());
    for a in attrs {
        sqlx::query("INSERT IGNORE INTO product_attributes (name) VALUES (?)").bind(&a.name).execute(&mut **tx).await?;
        let (aid,): (u64,) = sqlx::query_as("SELECT id FROM product_attributes WHERE name = ?")
            .bind(&a.name)
            .fetch_one(&mut **tx)
            .await?;
        let mut vals = Vec::with_capacity(a.values.len());
        for v in &a.values {
            sqlx::query("INSERT IGNORE INTO product_attribute_values (attribute_id, value) VALUES (?, ?)")
                .bind(aid)
                .bind(v)
                .execute(&mut **tx)
                .await?;
            let (vid,): (u64,) =
                sqlx::query_as("SELECT id FROM product_attribute_values WHERE attribute_id = ? AND value = ?")
                    .bind(aid)
                    .bind(v)
                    .fetch_one(&mut **tx)
                    .await?;
            vals.push((vid, v.clone()));
        }
        ids.push(aid);
        out.push(vals);
    }
    Ok((ids, out))
}

/// Ghi toàn bộ phần con của SP (ĐVT, biến thể, ảnh) trong giao dịch.
async fn save_children(
    tx: &mut Transaction<'_, MySql>,
    product_id: u64,
    code: &str,
    base: u64,
    req: &ProductReq,
) -> ApiResult<()> {
    // ĐVT: dòng cơ sở (hệ số 1) + các ĐVT quy đổi. ĐVT cơ sở là mặc định khi không chọn ĐVT khác.
    sqlx::query("DELETE FROM product_units WHERE product_id = ?").bind(product_id).execute(&mut **tx).await?;
    sqlx::query(
        "INSERT INTO product_units (product_id, unit_id, factor, is_base, is_default_sale, is_default_purchase)
         VALUES (?, ?, 1, 1, ?, ?)",
    )
    .bind(product_id)
    .bind(base)
    .bind(!req.units.iter().any(|u| u.is_default_sale))
    .bind(!req.units.iter().any(|u| u.is_default_purchase))
    .execute(&mut **tx)
    .await?;
    for u in &req.units {
        sqlx::query(
            "INSERT INTO product_units (product_id, unit_id, factor, is_base, barcode, list_price, is_default_sale, is_default_purchase)
             VALUES (?, ?, ?, 0, ?, ?, ?, ?)",
        )
        .bind(product_id)
        .bind(u.unit_id)
        .bind(u.factor)
        .bind(&u.barcode)
        .bind(u.list_price)
        .bind(u.is_default_sale)
        .bind(u.is_default_purchase)
        .execute(&mut **tx)
        .await?;
    }

    // Biến thể: khoá so khớp = danh sách id giá trị thuộc tính theo thứ tự thuộc tính.
    let (attr_ids, attr_vals) = attribute_value_ids(tx, &req.attributes).await?;
    let value_id = |i: usize, v: &str| -> Option<u64> {
        let n = normalize_search(v);
        attr_vals.get(i)?.iter().find(|(_, x)| normalize_search(x) == n).map(|(id, _)| *id)
    };
    let mut wanted: HashMap<Vec<u64>, &VariantReq> = HashMap::new();
    for (i, v) in req.variants.iter().enumerate() {
        if v.values.len() != attr_vals.len() {
            return Err(
                AppError::field(&format!("variants[{i}].values"), "Biến thể không khớp danh sách thuộc tính").into()
            );
        }
        let key: Option<Vec<u64>> = v.values.iter().enumerate().map(|(j, x)| value_id(j, x)).collect();
        let key = key.ok_or_else(|| {
            AppError::field(&format!("variants[{i}].values"), "Giá trị thuộc tính không có trong danh sách")
        })?;
        wanted.insert(key, v);
    }

    let existing_rows: Vec<(u64, Option<u64>, Option<u64>)> = sqlx::query_as(
        "SELECT v.id, av.attribute_id, vav.attribute_value_id
           FROM product_variants v
           LEFT JOIN variant_attribute_values vav ON vav.variant_id = v.id
           LEFT JOIN product_attribute_values av ON av.id = vav.attribute_value_id
          WHERE v.product_id = ?",
    )
    .bind(product_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut existing_vals: BTreeMap<u64, HashMap<u64, u64>> = BTreeMap::new();
    for (vid, aid, val) in existing_rows {
        let m = existing_vals.entry(vid).or_default();
        if let (Some(a), Some(v)) = (aid, val) {
            m.insert(a, v);
        }
    }
    // Biến thể cũ khớp tổ hợp mới khi có đúng các thuộc tính đó.
    let mut existing: HashMap<Vec<u64>, u64> = HashMap::new();
    let mut stale: Vec<u64> = Vec::new();
    for (vid, m) in existing_vals {
        let key: Option<Vec<u64>> =
            if m.len() == attr_ids.len() { attr_ids.iter().map(|a| m.get(a).copied()).collect() } else { None };
        match key {
            Some(k) => {
                existing.insert(k, vid);
            }
            None => stale.push(vid),
        }
    }

    let combos = variant_combinations(&attr_vals);
    let keys: HashSet<Vec<u64>> = combos.iter().map(|c| c.iter().map(|(id, _)| *id).collect()).collect();
    stale.extend(existing.iter().filter(|(k, _)| !keys.contains(*k)).map(|(_, v)| *v));
    for vid in stale {
        sqlx::query("DELETE FROM product_variants WHERE id = ?").bind(vid).execute(&mut **tx).await.map_err(|e| {
            match AppError::from(e) {
                AppError::Conflict(_) => AppError::business(
                    "VARIANT_IN_USE",
                    "Không xoá được biến thể đã phát sinh chứng từ / bảng giá; hãy chuyển sang Ngừng bán",
                ),
                other => other,
            }
        })?;
    }

    // SKU có ảnh riêng: (variant_id, file_id), ghi sau khi ghi lại bộ ảnh của SP.
    let mut variant_images: Vec<(u64, u64)> = Vec::new();
    for combo in combos {
        let key: Vec<u64> = combo.iter().map(|(id, _)| *id).collect();
        let values: Vec<String> = combo.iter().map(|(_, v)| v.clone()).collect();
        let r = wanted.get(&key);
        let sku = r.and_then(|r| r.sku.clone()).unwrap_or_else(|| default_sku(code, &values));
        let barcode = r.and_then(|r| r.barcode.clone());
        let name = variant_name(&req.name, &values);
        let search: String =
            normalize_search(&format!("{code} {} {sku} {} {name}", req.name, barcode.as_deref().unwrap_or("")))
                .chars()
                .take(1024)
                .collect();
        let price = r.map(|r| r.list_price).unwrap_or_default();
        let active = r.is_none_or(|r| r.is_active);
        let vid = match existing.get(&key) {
            Some(&vid) => {
                sqlx::query(
                    "UPDATE product_variants SET sku = ?, barcode = ?, name = ?, list_price = ?, is_active = ?, search_text = ?,
                            version = version + 1
                      WHERE id = ?",
                )
                .bind(&sku)
                .bind(&barcode)
                .bind(&name)
                .bind(price)
                .bind(active)
                .bind(&search)
                .bind(vid)
                .execute(&mut **tx)
                .await?;
                vid
            }
            None => {
                let vid = sqlx::query(
                    "INSERT INTO product_variants (product_id, sku, barcode, name, list_price, is_active, search_text)
                     VALUES (?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(product_id)
                .bind(&sku)
                .bind(&barcode)
                .bind(&name)
                .bind(price)
                .bind(active)
                .bind(&search)
                .execute(&mut **tx)
                .await?
                .last_insert_id();
                for v in &key {
                    sqlx::query("INSERT INTO variant_attribute_values (variant_id, attribute_value_id) VALUES (?, ?)")
                        .bind(vid)
                        .bind(v)
                        .execute(&mut **tx)
                        .await?;
                }
                vid
            }
        };
        if let Some(f) = r.and_then(|r| r.image_file_id) {
            variant_images.push((vid, f));
        }
    }

    // Ảnh: giữ thứ tự gửi lên, đúng một ảnh chính.
    sqlx::query("DELETE FROM product_images WHERE product_id = ?").bind(product_id).execute(&mut **tx).await?;
    let primary = req.images.iter().position(|i| i.is_primary).unwrap_or(0);
    for (i, img) in req.images.iter().enumerate() {
        sqlx::query("INSERT INTO product_images (product_id, file_id, sort_order, is_primary) VALUES (?, ?, ?, ?)")
            .bind(product_id)
            .bind(img.file_id)
            .bind(i as i32)
            .bind(i == primary)
            .execute(&mut **tx)
            .await?;
    }
    // Ảnh riêng của SKU là dòng thêm có `variant_id` trỏ tới một ảnh trong bộ ảnh trên (không là ảnh chính);
    // một ảnh dùng được cho nhiều SKU (vd cùng màu khác size).
    for (vid, file_id) in variant_images {
        sqlx::query("INSERT INTO product_images (product_id, variant_id, file_id) VALUES (?, ?, ?)")
            .bind(product_id)
            .bind(vid)
            .bind(file_id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<ProductReq>,
) -> ApiResult<Json<Detail>> {
    user.require("product.product.create")?;
    let base = validate(&mut req)?;
    let mut tx = state.db.begin().await?;
    let id = insert(&mut tx, &user, base, req).await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Ghi một SP mới đã qua `validate` (cấp mã nếu chưa nhập) cùng ĐVT / biến thể / ảnh và nhật ký; dùng cho thêm mới và import.
pub(crate) async fn insert(
    tx: &mut Transaction<'_, MySql>,
    user: &AuthUser,
    base: u64,
    mut req: ProductReq,
) -> ApiResult<u64> {
    let code = match &req.code {
        Some(c) => c.clone(),
        None => next_number(tx, "PRODUCT").await?,
    };
    let id = sqlx::query(
        "INSERT INTO products (code, name, category_id, brand_id, base_unit_id, tracking_type, expiry_warning_days,
                               sale_tax_rate_id, purchase_tax_rate_id, description, is_active, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(&req.name)
    .bind(req.category_id)
    .bind(req.brand_id)
    .bind(base)
    .bind(&req.tracking_type)
    .bind(req.expiry_warning_days)
    .bind(req.sale_tax_rate_id)
    .bind(req.purchase_tax_rate_id)
    .bind(non_empty(req.description.as_deref()))
    .bind(req.is_active.unwrap_or(true))
    .bind(user.id)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    save_children(tx, id, &code, base, &req).await?;
    req.code = Some(code.clone());
    log_change(&mut **tx, &user.actor, "CREATE", "product", "product", id, Some(&code), None, Some(json!(req))).await?;
    Ok(id)
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<ProductReq>,
) -> ApiResult<Json<Detail>> {
    user.require("product.product.update")?;
    let base = validate(&mut req)?;
    let before = load_detail(&state, id).await?;
    if require_version(req.version)? != before.product.version {
        return Err(AppError::Conflict("Sản phẩm đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    // Đổi ĐVT cơ sở / kiểu theo dõi sau khi có chứng từ kho sẽ làm sai số lượng và lô/serial đã ghi.
    if base != before.product.base_unit_id
        || req.tracking_type.as_deref() != Some(before.product.tracking_type.as_str())
    {
        let (used,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM stock_document_lines l JOIN product_variants v ON v.id = l.variant_id WHERE v.product_id = ?",
        )
        .bind(id)
        .fetch_one(&state.db)
        .await?;
        if used > 0 {
            return Err(AppError::business(
                "PRODUCT_HAS_STOCK_DOCS",
                "Sản phẩm đã có chứng từ kho nên không đổi được ĐVT cơ sở hoặc kiểu theo dõi",
            )
            .into());
        }
    }
    let code = req.code.clone().unwrap_or_else(|| before.product.code.clone());

    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "UPDATE products SET code = ?, name = ?, category_id = ?, brand_id = ?, base_unit_id = ?, tracking_type = ?,
                expiry_warning_days = ?, sale_tax_rate_id = ?, purchase_tax_rate_id = ?, description = ?, is_active = ?,
                updated_by = ?, version = version + 1
          WHERE id = ? AND version = ?",
    )
    .bind(&code)
    .bind(&req.name)
    .bind(req.category_id)
    .bind(req.brand_id)
    .bind(base)
    .bind(&req.tracking_type)
    .bind(req.expiry_warning_days)
    .bind(req.sale_tax_rate_id)
    .bind(req.purchase_tax_rate_id)
    .bind(non_empty(req.description.as_deref()))
    .bind(req.is_active.unwrap_or(true))
    .bind(user.id)
    .bind(id)
    .bind(before.product.version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Sản phẩm đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    save_children(&mut tx, id, &code, base, &req).await?;
    req.code = Some(code.clone());
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "product",
        "product",
        id,
        Some(&code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Xoá hẳn SP chưa phát sinh chứng từ / bảng giá; đã dùng thì báo chuyển "Ngừng bán".
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("product.product.delete")?;
    let before = load_detail(&state, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM product_variants WHERE product_id = ?").bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM products WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "product",
        "product",
        id,
        Some(&before.product.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- vị trí & tồn tối thiểu theo kho

#[derive(Deserialize, Serialize, sqlx::FromRow)]
struct StockSetting {
    warehouse_id: u64,
    location_id: Option<u64>,
    min_qty: Option<Decimal>,
}

async fn read_stock_settings<'e, E: sqlx::MySqlExecutor<'e>>(
    exec: E,
    variant_id: u64,
) -> sqlx::Result<Vec<StockSetting>> {
    sqlx::query_as(
        "SELECT w.id AS warehouse_id, l.location_id, m.min_qty
           FROM warehouses w
           LEFT JOIN variant_locations l ON l.warehouse_id = w.id AND l.variant_id = ?
           LEFT JOIN variant_min_stocks m ON m.warehouse_id = w.id AND m.variant_id = ?
          WHERE w.deleted_at IS NULL AND (l.location_id IS NOT NULL OR m.min_qty IS NOT NULL)
          ORDER BY w.code",
    )
    .bind(variant_id)
    .bind(variant_id)
    .fetch_all(exec)
    .await
}

async fn get_stock_settings(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
) -> ApiResult<Json<Value>> {
    user.require("product.product.view")?;
    Ok(Json(json!({ "items": read_stock_settings(&state.db, id).await? })))
}

#[derive(Deserialize)]
struct StockSettingsReq {
    items: Vec<StockSetting>,
}

/// Mỗi SKU có đúng 1 vị trí trong mỗi kho (vị trí phải thuộc kho đó) và một mức tồn tối thiểu theo kho.
async fn put_stock_settings(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<StockSettingsReq>,
) -> ApiResult<Json<Value>> {
    user.require("product.product.update")?;
    let (sku,): (String,) = sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy SKU".into()))?;
    let mut seen = HashSet::new();
    for (i, s) in req.items.iter().enumerate() {
        if !seen.insert(s.warehouse_id) {
            return Err(AppError::field(&format!("items[{i}].warehouse_id"), "Kho bị lặp").into());
        }
        if s.min_qty.is_some_and(|q| q.is_sign_negative()) {
            return Err(AppError::field(&format!("items[{i}].min_qty"), "Tồn tối thiểu không được âm").into());
        }
        if let Some(loc) = s.location_id {
            let ok: Option<(u64,)> =
                sqlx::query_as("SELECT id FROM warehouse_locations WHERE id = ? AND warehouse_id = ?")
                    .bind(loc)
                    .bind(s.warehouse_id)
                    .fetch_optional(&state.db)
                    .await?;
            if ok.is_none() {
                return Err(
                    AppError::field(&format!("items[{i}].location_id"), "Vị trí không thuộc kho đã chọn").into()
                );
            }
        }
    }
    let mut tx = state.db.begin().await?;
    let before = read_stock_settings(&mut *tx, id).await?;
    sqlx::query("DELETE FROM variant_locations WHERE variant_id = ?").bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM variant_min_stocks WHERE variant_id = ?").bind(id).execute(&mut *tx).await?;
    for s in &req.items {
        if let Some(loc) = s.location_id {
            sqlx::query("INSERT INTO variant_locations (variant_id, warehouse_id, location_id) VALUES (?, ?, ?)")
                .bind(id)
                .bind(s.warehouse_id)
                .bind(loc)
                .execute(&mut *tx)
                .await?;
        }
        if let Some(q) = s.min_qty {
            sqlx::query("INSERT INTO variant_min_stocks (variant_id, warehouse_id, min_qty) VALUES (?, ?, ?)")
                .bind(id)
                .bind(s.warehouse_id)
                .bind(q)
                .execute(&mut *tx)
                .await?;
        }
    }
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "product",
        "variant_stock_settings",
        id,
        Some(&sku),
        Some(json!(before)),
        Some(json!(req.items)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
