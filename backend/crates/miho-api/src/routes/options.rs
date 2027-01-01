//! Danh sách rút gọn cho ô chọn (người dùng, đối tác, tài khoản kế toán, bảng giá, SKU). Mọi người đã đăng nhập đều dùng được.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::Utc;
use miho_core::stock::vn_date;
use miho_core::text::normalize_search;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/users", get(users))
        .route("/partners", get(partners))
        .route("/customers", get(customers))
        .route("/gl-accounts", get(gl_accounts))
        .route("/price-lists", get(price_lists))
        .route("/variants", get(variants))
        .route("/variants/picker", get(variants_picker))
}

#[derive(Serialize, sqlx::FromRow)]
struct Opt {
    id: u64,
    code: String,
    name: String,
}

async fn users(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<Opt> = sqlx::query_as(
        "SELECT id, username AS code, full_name AS name FROM users WHERE status = 'ACTIVE' ORDER BY full_name",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "items": rows })))
}

#[derive(Deserialize)]
struct PartnerQ {
    /// customer | supplier | carrier | marketplace
    kind: Option<String>,
    q: Option<String>,
    /// Các đối tác đang chọn (id cách nhau dấu phẩy): luôn có trong kết quả (đứng đầu) để ô chọn hiện được tên.
    include: Option<String>,
}

/// Tối đa 50 đối tác; ô chọn gõ để tìm trên máy chủ (`q`).
async fn partners(State(state): State<AppState>, _user: AuthUser, Query(p): Query<PartnerQ>) -> ApiResult<Json<Value>> {
    let mut qb = QueryBuilder::<MySql>::new("SELECT id, code, name FROM partners WHERE ((status = 'ACTIVE'");
    match p.kind.as_deref() {
        Some("customer") => {
            qb.push(" AND is_customer = 1");
        }
        Some("supplier") => {
            qb.push(" AND is_supplier = 1");
        }
        Some("carrier") => {
            qb.push(" AND is_carrier = 1");
        }
        Some("marketplace") => {
            qb.push(" AND is_marketplace = 1");
        }
        Some("receivable") => {
            qb.push(" AND (is_carrier = 1 OR is_marketplace = 1)");
        }
        _ => {}
    }
    if let Some(s) = non_empty(p.q.as_deref()) {
        let pat = like_pattern(s);
        qb.push(" AND (code LIKE ")
            .push_bind(pat.clone())
            .push(" OR name LIKE ")
            .push_bind(pat.clone())
            .push(" OR phone LIKE ")
            .push_bind(pat)
            .push(")");
    }
    let include: Vec<u64> =
        p.include.as_deref().unwrap_or("").split(',').filter_map(|x| x.trim().parse().ok()).take(50).collect();
    qb.push(")");
    if include.is_empty() {
        qb.push(") ORDER BY name LIMIT 50");
    } else {
        let ids = include.iter().map(u64::to_string).collect::<Vec<_>>().join(", ");
        qb.push(format!(" OR id IN ({ids})) ORDER BY id IN ({ids}) DESC, name LIMIT 50"));
    }
    let rows: Vec<Opt> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows })))
}

async fn gl_accounts(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<(u64, String, String, bool, bool)> = sqlx::query_as(
        "SELECT id, code, name, is_postable, track_partner FROM gl_accounts WHERE is_active = 1 ORDER BY code",
    )
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, name, postable, track)| {
            json!({ "id": id, "code": code, "name": name, "is_postable": postable, "track_partner": track })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn price_lists(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<Opt> = sqlx::query_as("SELECT id, code, name FROM price_lists WHERE is_active = 1 ORDER BY code")
        .fetch_all(&state.db)
        .await?;
    Ok(Json(json!({ "items": rows })))
}

#[derive(Deserialize)]
struct VariantQ {
    q: Option<String>,
    /// Thêm các SKU này vào kết quả (để ô chọn hiển thị được giá trị đang chọn).
    ids: Option<String>,
}

/// SKU đang bán, kèm kiểu theo dõi (lô/serial) và các ĐVT của sản phẩm (để chọn ĐVT trên dòng chứng từ / bảng giá).
async fn variants(State(state): State<AppState>, _user: AuthUser, Query(p): Query<VariantQ>) -> ApiResult<Json<Value>> {
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT JSON_OBJECT('id', v.id, 'code', v.sku, 'name', v.name, 'list_price', v.list_price,
                'tracking_type', p.tracking_type, 'purchase_tax_rate_id', p.purchase_tax_rate_id,
                'sale_tax_rate_id', p.sale_tax_rate_id,
                'units', (SELECT JSON_ARRAYAGG(JSON_OBJECT('unit_id', pu.unit_id, 'name', u.name, 'factor', pu.factor,
                                                            'is_base', pu.is_base = 1,
                                                            'is_default_purchase', pu.is_default_purchase = 1,
                                                            'is_default_sale', pu.is_default_sale = 1))
                            FROM product_units pu JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = v.product_id)),
                {VARIANT_IMAGE_FILE_ID_SQL}
           FROM product_variants v JOIN products p ON p.id = v.product_id
          WHERE (v.is_active = 1 AND p.is_active = 1",
    ));
    if let Some(s) = non_empty(p.q.as_deref()) {
        qb.push(" AND (v.search_text LIKE ")
            .push_bind(like_pattern(&normalize_search(s)))
            .push(" OR v.barcode = ")
            .push_bind(s.trim().to_string())
            .push(")");
    }
    qb.push(")");
    let ids: Vec<u64> =
        p.ids.as_deref().unwrap_or("").split(',').filter_map(|x| x.trim().parse().ok()).take(500).collect();
    if !ids.is_empty() {
        qb.push(" OR v.id IN (");
        let mut sep = qb.separated(", ");
        for id in &ids {
            sep.push_bind(*id);
        }
        qb.push(")");
    }
    // Các SKU trong `ids` luôn có trong kết quả (xếp trước), sau đó tối đa 50 SKU tìm được.
    qb.push(" ORDER BY ");
    if !ids.is_empty() {
        qb.push("v.id IN (");
        let mut sep = qb.separated(", ");
        for id in &ids {
            sep.push_bind(*id);
        }
        qb.push(") DESC, ");
    }
    qb.push("v.sku LIMIT ").push_bind(50 + ids.len() as u64);
    let rows: Vec<(Value, Option<u64>)> = qb.build_query_as().fetch_all(&state.db).await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(mut v, image_file_id)| {
            if let Some(obj) = v.as_object_mut() {
                obj.insert(
                    "image_thumb_url".into(),
                    image_file_id.map(|f| Value::String(thumb_url(&state, f))).unwrap_or(Value::Null),
                );
            }
            v
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
struct CustomerPickerQ {
    q: Option<String>,
    customer_type_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct CustomerPickerItem {
    id: u64,
    code: String,
    name: String,
    phone: Option<String>,
    address: Option<String>,
    customer_type_id: Option<u64>,
    owner_user_id: Option<u64>,
    owner_name: Option<String>,
    price_list_name: Option<String>,
}

fn push_customer_filters(qb: &mut QueryBuilder<'_, MySql>, q: &CustomerPickerQ, user: &AuthUser) {
    qb.push(" WHERE p.status = 'ACTIVE' AND p.is_customer = 1");
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        qb.push(" AND p.search_text LIKE ").push_bind(like_pattern(&normalize_search(s)));
    }
    if let Some(ct) = q.customer_type_id {
        qb.push(" AND p.customer_type_id = ").push_bind(ct);
    }
}

/// Danh sách khách hàng hoạt động có phân trang cho popup chọn KH (không đòi quyền xem sổ KH riêng).
async fn customers(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<CustomerPickerQ>,
) -> ApiResult<Json<Page<CustomerPickerItem>>> {
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM partners p");
    push_customer_filters(&mut c, &q, &user);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT p.id, p.code, p.name, p.phone, p.address, p.customer_type_id,
                p.owner_user_id, u.full_name AS owner_name, pl.name AS price_list_name
           FROM partners p
           LEFT JOIN users u ON u.id = p.owner_user_id
           LEFT JOIN price_lists pl ON pl.id = p.price_list_id",
    );
    push_customer_filters(&mut qb, &q, &user);
    qb.push(" ORDER BY p.name, p.code LIMIT ").push_bind(pq.size()).push(" OFFSET ").push_bind(pq.offset());
    let rows = qb.build_query_as::<CustomerPickerItem>().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

#[derive(Deserialize)]
struct VariantPickerQ {
    q: Option<String>,
    category_id: Option<u64>,
    brand_id: Option<u64>,
    warehouse_id: Option<u64>,
    in_stock_only: Option<bool>,
    /// `in_stock_only` tính cả hàng Lỗi (đơn bán có bán thanh lý).
    include_defective: Option<bool>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow)]
struct VariantPickerRow {
    id: u64,
    code: String,
    name: String,
    list_price: Decimal,
    tracking_type: String,
    purchase_tax_rate_id: Option<u64>,
    sale_tax_rate_id: Option<u64>,
    category_name: Option<String>,
    image_file_id: Option<u64>,
    available_qty: Option<Decimal>,
    defective_qty: Option<Decimal>,
    units: Value,
}

#[derive(Serialize)]
struct VariantPickerItem {
    id: u64,
    code: String,
    name: String,
    list_price: Decimal,
    tracking_type: String,
    purchase_tax_rate_id: Option<u64>,
    sale_tax_rate_id: Option<u64>,
    category_name: Option<String>,
    image_thumb_url: Option<String>,
    available_qty: Option<Decimal>,
    /// Tồn khả dụng hàng Lỗi (bán thanh lý).
    defective_qty: Option<Decimal>,
    units: Value,
}

fn push_variant_picker_filters(qb: &mut QueryBuilder<'_, MySql>, q: &VariantPickerQ, today: chrono::NaiveDate) {
    qb.push(" WHERE v.is_active = 1 AND p.is_active = 1");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let trimmed = s.trim().to_string();
        qb.push(" AND (v.search_text LIKE ")
            .push_bind(like_pattern(&normalize_search(s)))
            .push(" OR v.barcode = ")
            .push_bind(trimmed.clone())
            .push(" OR EXISTS (SELECT 1 FROM product_units pu WHERE pu.product_id = p.id AND pu.barcode = ")
            .push_bind(trimmed)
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
    if let (Some(true), Some(wh)) = (q.in_stock_only, q.warehouse_id) {
        qb.push(
            " AND (SELECT COALESCE(SUM(b.qty_on_hand - b.qty_reserved), 0)
                         FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
                        WHERE b.variant_id = v.id AND b.warehouse_id = ",
        )
        .push_bind(wh)
        .push(if q.include_defective == Some(true) {
            " AND b.stock_status IN ('GOOD', 'DEFECTIVE')"
        } else {
            " AND b.stock_status = 'GOOD'"
        })
        .push(" AND (lo.exp_date IS NULL OR lo.exp_date >= ")
        .push_bind(today)
        .push(")) > 0");
    }
}

/// Danh sách SKU phân trang kèm ảnh, bộ lọc danh mục/thương hiệu và tồn khả dụng theo kho cho popup chọn nhiều SP.
async fn variants_picker(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(q): Query<VariantPickerQ>,
) -> ApiResult<Json<Page<VariantPickerItem>>> {
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let today = vn_date(Utc::now());

    let mut c =
        QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM product_variants v JOIN products p ON p.id = v.product_id");
    push_variant_picker_filters(&mut c, &q, today);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT v.id, v.sku AS code, v.name, v.list_price, p.tracking_type,
                p.purchase_tax_rate_id, p.sale_tax_rate_id, pc.name AS category_name,
                COALESCE(
                    (SELECT i.file_id FROM product_images i WHERE i.variant_id = v.id LIMIT 1),
                    (SELECT i.file_id FROM product_images i WHERE i.product_id = p.id AND i.variant_id IS NULL
                      ORDER BY i.is_primary DESC, i.sort_order LIMIT 1)
                ) AS image_file_id, ",
    );
    if let Some(wh) = q.warehouse_id {
        qb.push(
            "(SELECT COALESCE(SUM(b.qty_on_hand - b.qty_reserved), 0)
                    FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
                   WHERE b.variant_id = v.id AND b.warehouse_id = ",
        )
        .push_bind(wh)
        .push(" AND b.stock_status = 'GOOD' AND (lo.exp_date IS NULL OR lo.exp_date >= ")
        .push_bind(today)
        .push(
            ")) AS available_qty,
               (SELECT COALESCE(SUM(b.qty_on_hand - b.qty_reserved), 0)
                    FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
                   WHERE b.variant_id = v.id AND b.warehouse_id = ",
        )
        .push_bind(wh)
        .push(" AND b.stock_status = 'DEFECTIVE' AND (lo.exp_date IS NULL OR lo.exp_date >= ")
        .push_bind(today)
        .push(")) AS defective_qty, ");
    } else {
        qb.push("CAST(NULL AS DECIMAL(18, 4)) AS available_qty, CAST(NULL AS DECIMAL(18, 4)) AS defective_qty, ");
    }
    qb.push(
        "COALESCE(
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('unit_id', pu.unit_id, 'name', u.name, 'factor', pu.factor,
                                              'is_base', pu.is_base = 1,
                                              'is_default_purchase', pu.is_default_purchase = 1,
                                              'is_default_sale', pu.is_default_sale = 1))
               FROM product_units pu JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = v.product_id),
            JSON_ARRAY(JSON_OBJECT('unit_id', p.base_unit_id, 'name', bu.name, 'factor', 1,
                                   'is_base', true, 'is_default_purchase', true, 'is_default_sale', true))
         ) AS units
           FROM product_variants v
           JOIN products p ON p.id = v.product_id
           JOIN units bu ON bu.id = p.base_unit_id
           LEFT JOIN product_categories pc ON pc.id = p.category_id",
    );
    push_variant_picker_filters(&mut qb, &q, today);
    qb.push(" ORDER BY v.sku LIMIT ").push_bind(pq.size()).push(" OFFSET ").push_bind(pq.offset());
    let rows = qb.build_query_as::<VariantPickerRow>().fetch_all(&state.db).await?;
    let items = rows
        .into_iter()
        .map(|r| VariantPickerItem {
            id: r.id,
            code: r.code,
            name: r.name,
            list_price: r.list_price,
            tracking_type: r.tracking_type,
            purchase_tax_rate_id: r.purchase_tax_rate_id,
            sale_tax_rate_id: r.sale_tax_rate_id,
            category_name: r.category_name,
            image_thumb_url: r.image_file_id.map(|f| thumb_url(&state, f)),
            available_qty: r.available_qty,
            defective_qty: r.defective_qty,
            units: r.units,
        })
        .collect();
    Ok(Json(Page::new(items, total, &pq)))
}
