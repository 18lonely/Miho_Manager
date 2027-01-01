//! Bảng giá theo loại khách hàng (hoặc gán riêng cho từng KH), dòng giá theo SKU × ĐVT.
//! Giá bán áp dụng: bảng giá gán cho KH → bảng giá theo loại KH → giá niêm yết (`miho_core::product::pick_price`).
//! Nhiều bảng giá cùng loại KH cùng hiệu lực thì lấy bảng có ngày hiệu lực gần nhất.

use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{NaiveDate, Utc};
use miho_core::product::pick_price;
use miho_core::sequence::vn_offset;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/resolve", get(resolve))
        .route("/{id}", get(get_one).put(update).delete(remove))
}

#[derive(Serialize, sqlx::FromRow)]
struct HeaderRow {
    id: u64,
    code: String,
    name: String,
    customer_type_id: Option<u64>,
    valid_from: Option<NaiveDate>,
    valid_to: Option<NaiveDate>,
    is_active: bool,
    item_count: i64,
}

const SELECT: &str = "SELECT l.id, l.code, l.name, l.customer_type_id, l.valid_from, l.valid_to, l.is_active,
        (SELECT COUNT(*) FROM price_list_items i WHERE i.price_list_id = l.id) AS item_count
   FROM price_lists l";

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    customer_type_id: Option<u64>,
    is_active: Option<bool>,
    page: Option<u32>,
    page_size: Option<u32>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery) {
    qb.push(" WHERE 1 = 1");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (l.code LIKE ").push_bind(p.clone()).push(" OR l.name LIKE ").push_bind(p).push(")");
    }
    if let Some(t) = q.customer_type_id {
        qb.push(" AND l.customer_type_id = ").push_bind(t);
    }
    if let Some(a) = q.is_active {
        qb.push(" AND l.is_active = ").push_bind(a);
    }
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<HeaderRow>>> {
    user.require("sales.price_list.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM price_lists l");
    push_filters(&mut c, &q);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(SELECT);
    push_filters(&mut qb, &q);
    qb.push(" ORDER BY l.code LIMIT ").push_bind(pq.size()).push(" OFFSET ").push_bind(pq.offset());
    let rows = qb.build_query_as::<HeaderRow>().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

#[derive(sqlx::FromRow)]
struct ExportRow {
    code: String,
    name: String,
    customer_type_id: Option<u64>,
    valid_from: Option<NaiveDate>,
    valid_to: Option<NaiveDate>,
    is_active: bool,
    sku: Option<String>,
    variant_name: Option<String>,
    unit_name: Option<String>,
    price: Option<Decimal>,
}

/// Mỗi dòng giá (SKU × ĐVT) của các bảng giá khớp bộ lọc là một dòng; bảng giá chưa có dòng giá vẫn hiện một dòng.
async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let names = list_export::begin(&state, &user, "sales.price_list").await?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT l.code, l.name, l.customer_type_id, l.valid_from, l.valid_to, l.is_active, v.sku, v.name AS variant_name,
                u.name AS unit_name, i.price
           FROM price_lists l LEFT JOIN price_list_items i ON i.price_list_id = l.id
           LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN units u ON u.id = i.unit_id",
    );
    push_filters(&mut qb, &q);
    qb.push(" ORDER BY l.code, v.sku, i.id LIMIT ").push_bind(EXPORT_MAX + 1);
    let rows = qb.build_query_as::<ExportRow>().fetch_all(&state.db).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            Line::new(vec![
                text(r.code),
                text(r.name),
                names.id(r.customer_type_id),
                date(r.valid_from),
                date(r.valid_to),
                text(if r.is_active { "Đang dùng" } else { "Ngừng dùng" }),
                opt(r.sku),
                opt(r.variant_name),
                opt(r.unit_name),
                num(r.price),
            ])
        })
        .collect();
    let columns = [
        "Mã bảng giá",
        "Tên bảng giá",
        "Loại KH",
        "Từ ngày",
        "Đến ngày",
        "Trạng thái",
        "SKU",
        "Tên hàng",
        "ĐVT",
        "Giá",
    ];
    list_export::finish("bang-gia", "Bảng giá", (None, None), &columns, &[], lines)
}

#[derive(Serialize, sqlx::FromRow)]
struct ItemRow {
    variant_id: u64,
    sku: String,
    variant_name: String,
    #[serde(skip)]
    image_file_id: Option<u64>,
    #[sqlx(skip)]
    image_thumb_url: Option<String>,
    unit_id: u64,
    unit_name: String,
    price: Decimal,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    header: HeaderRow,
    items: Vec<ItemRow>,
}

async fn load(state: &AppState, id: u64) -> ApiResult<Detail> {
    let header: HeaderRow = sqlx::query_as(&format!("{SELECT} WHERE l.id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy bảng giá".into()))?;
    let mut items: Vec<ItemRow> = sqlx::query_as(&format!(
        "SELECT i.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, i.unit_id, u.name AS unit_name, i.price
           FROM price_list_items i
           JOIN product_variants v ON v.id = i.variant_id
           JOIN units u ON u.id = i.unit_id
          WHERE i.price_list_id = ? ORDER BY v.sku, u.name",
    ))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for i in items.iter_mut() {
        i.image_thumb_url = i.image_file_id.map(|f| thumb_url(state, f));
    }
    Ok(Detail { header, items })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("sales.price_list.view")?;
    Ok(Json(load(&state, id).await?))
}

#[derive(Deserialize, Serialize)]
struct ItemReq {
    variant_id: u64,
    unit_id: u64,
    price: Decimal,
}

#[derive(Deserialize, Serialize)]
struct PriceListReq {
    code: String,
    name: String,
    customer_type_id: Option<u64>,
    valid_from: Option<NaiveDate>,
    valid_to: Option<NaiveDate>,
    is_active: Option<bool>,
    #[serde(default)]
    items: Vec<ItemReq>,
}

async fn validate(state: &AppState, req: &mut PriceListReq) -> ApiResult<()> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut add = |f: String, m: &str| e.entry(f).or_default().push(m.to_string());
    req.code = req.code.trim().to_string();
    req.name = req.name.trim().to_string();
    if req.code.is_empty() || req.code.chars().count() > 64 {
        add("code".into(), "Mã bảng giá 1–64 ký tự");
    }
    if req.name.is_empty() || req.name.chars().count() > 255 {
        add("name".into(), "Tên bảng giá 1–255 ký tự");
    }
    if let (Some(f), Some(t)) = (req.valid_from, req.valid_to) {
        if f > t {
            add("valid_to".into(), "Ngày kết thúc phải sau ngày bắt đầu");
        }
    }
    let mut seen = HashSet::new();
    for (i, it) in req.items.iter().enumerate() {
        if !seen.insert((it.variant_id, it.unit_id)) {
            add(format!("items[{i}].variant_id"), "SKU và ĐVT bị lặp");
        }
        if it.price.is_sign_negative() {
            add(format!("items[{i}].price"), "Giá không được âm");
        }
        let ok: Option<(u64,)> = sqlx::query_as(
            "SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
              WHERE v.id = ? AND (p.base_unit_id = ? OR EXISTS (
                SELECT 1 FROM product_units pu WHERE pu.product_id = p.id AND pu.unit_id = ?
              ))",
        )
        .bind(it.variant_id)
        .bind(it.unit_id)
        .bind(it.unit_id)
        .fetch_optional(&state.db)
        .await?;
        if ok.is_none() {
            add(format!("items[{i}].unit_id"), "ĐVT không thuộc sản phẩm của SKU này");
        }
    }
    if e.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(e).into())
    }
}

async fn save(state: &AppState, user: &AuthUser, id: Option<u64>, mut req: PriceListReq) -> ApiResult<u64> {
    validate(state, &mut req).await?;
    let before = match id {
        Some(id) => Some(load(state, id).await?),
        None => None,
    };
    let mut tx = state.db.begin().await?;
    let id = match id {
        Some(id) => {
            sqlx::query(
                "UPDATE price_lists SET code = ?, name = ?, customer_type_id = ?, valid_from = ?, valid_to = ?, is_active = ?
                  WHERE id = ?",
            )
            .bind(&req.code)
            .bind(&req.name)
            .bind(req.customer_type_id)
            .bind(req.valid_from)
            .bind(req.valid_to)
            .bind(req.is_active.unwrap_or(true))
            .bind(id)
            .execute(&mut *tx)
            .await?;
            sqlx::query("DELETE FROM price_list_items WHERE price_list_id = ?").bind(id).execute(&mut *tx).await?;
            id
        }
        None => sqlx::query(
            "INSERT INTO price_lists (code, name, customer_type_id, valid_from, valid_to, is_active) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(&req.code)
        .bind(&req.name)
        .bind(req.customer_type_id)
        .bind(req.valid_from)
        .bind(req.valid_to)
        .bind(req.is_active.unwrap_or(true))
        .execute(&mut *tx)
        .await?
        .last_insert_id(),
    };
    for it in &req.items {
        sqlx::query("INSERT INTO price_list_items (price_list_id, variant_id, unit_id, price) VALUES (?, ?, ?, ?)")
            .bind(id)
            .bind(it.variant_id)
            .bind(it.unit_id)
            .bind(it.price)
            .execute(&mut *tx)
            .await?;
    }
    let action = if before.is_some() { "UPDATE" } else { "CREATE" };
    log_change(
        &mut *tx,
        &user.actor,
        action,
        "sales",
        "price_list",
        id,
        Some(&req.code),
        before.map(|b| json!(b)),
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}

/// Import Excel vào bảng giá `id`: SKU × ĐVT đã có thì thay giá, chưa có thì thêm dòng; các dòng khác giữ nguyên.
/// `items`: (variant_id, unit_id, giá) đã kiểm tra (ĐVT thuộc SP của SKU, giá không âm, không lặp).
pub(crate) async fn import_items(
    state: &AppState,
    tx: &mut Transaction<'_, MySql>,
    user: &AuthUser,
    id: u64,
    items: &[(u64, u64, Decimal)],
) -> ApiResult<()> {
    let before = load(state, id).await?;
    for (variant_id, unit_id, price) in items {
        sqlx::query(
            "INSERT INTO price_list_items (price_list_id, variant_id, unit_id, price) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE price = VALUES(price)",
        )
        .bind(id)
        .bind(variant_id)
        .bind(unit_id)
        .bind(price)
        .execute(&mut **tx)
        .await?;
    }
    let after: Vec<Value> =
        items.iter().map(|(v, u, p)| json!({ "variant_id": v, "unit_id": u, "price": p })).collect();
    log_change(
        &mut **tx,
        &user.actor,
        "UPDATE",
        "sales",
        "price_list",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        Some(json!({ "imported_items": after })),
    )
    .await?;
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<PriceListReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.price_list.create")?;
    let id = save(&state, &user, None, req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<PriceListReq>,
) -> ApiResult<Json<Detail>> {
    user.require("sales.price_list.update")?;
    save(&state, &user, Some(id), req).await?;
    Ok(Json(load(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("sales.price_list.delete")?;
    let before = load(&state, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM price_lists WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "sales",
        "price_list",
        id,
        Some(&before.header.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct ResolveQ {
    partner_id: Option<u64>,
    variant_id: u64,
    unit_id: u64,
    /// Ngày áp dụng (mặc định hôm nay theo giờ Việt Nam).
    date: Option<NaiveDate>,
}

const VALID: &str =
    "l.is_active = 1 AND (l.valid_from IS NULL OR l.valid_from <= ?) AND (l.valid_to IS NULL OR l.valid_to >= ?)
   AND i.variant_id = ? AND i.unit_id = ?";

/// Giá bán chưa VAT của một SKU × ĐVT cho một khách hàng, kèm nguồn giá.
async fn resolve(State(state): State<AppState>, user: AuthUser, Query(q): Query<ResolveQ>) -> ApiResult<Json<Value>> {
    if !user.can("sales.price_list.view") && !user.can("sales.order.view") {
        return Err(AppError::Forbidden.into());
    }
    let date = q.date.unwrap_or_else(|| Utc::now().with_timezone(&vn_offset()).date_naive());
    let (price, source, list_id) = resolve_price(&state.db, q.partner_id, q.variant_id, q.unit_id, date).await?;
    Ok(Json(json!({ "price": price, "source": source, "price_list_id": list_id })))
}

/// Giá bán chưa VAT của SKU × ĐVT cho khách hàng vào ngày `date`: (giá, mã nguồn giá, bảng giá dùng).
pub async fn resolve_price(
    db: &MySqlPool,
    partner_id: Option<u64>,
    variant_id: u64,
    unit_id: u64,
    date: NaiveDate,
) -> ApiResult<(Decimal, &'static str, Option<u64>)> {
    let q = ResolveQ { partner_id, variant_id, unit_id, date: Some(date) };
    let (unit_list, factor, variant_list): (Option<Decimal>, Decimal, Decimal) = sqlx::query_as(
        "SELECT pu.list_price, pu.factor, v.list_price
           FROM product_variants v JOIN product_units pu ON pu.product_id = v.product_id AND pu.unit_id = ?
          WHERE v.id = ?",
    )
    .bind(q.unit_id)
    .bind(q.variant_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::NotFound("SKU không có ĐVT này".into()))?;

    let partner: Option<(Option<u64>, Option<u64>)> = match q.partner_id {
        Some(p) => {
            sqlx::query_as("SELECT price_list_id, customer_type_id FROM partners WHERE id = ?")
                .bind(p)
                .fetch_optional(db)
                .await?
        }
        None => None,
    };
    let (own_list, customer_type) = partner.unwrap_or((None, None));

    let mut customer_price: Option<(Decimal, u64)> = None;
    if let Some(list_id) = own_list {
        customer_price = sqlx::query_as(&format!(
            "SELECT i.price, l.id FROM price_list_items i JOIN price_lists l ON l.id = i.price_list_id WHERE l.id = ? AND {VALID}"
        ))
        .bind(list_id)
        .bind(date)
        .bind(date)
        .bind(q.variant_id)
        .bind(q.unit_id)
        .fetch_optional(db)
        .await?;
    }
    let mut type_price: Option<(Decimal, u64)> = None;
    if let (None, Some(t)) = (customer_price, customer_type) {
        type_price = sqlx::query_as(&format!(
            "SELECT i.price, l.id FROM price_list_items i JOIN price_lists l ON l.id = i.price_list_id
              WHERE l.customer_type_id = ? AND {VALID} ORDER BY l.valid_from DESC, l.id DESC LIMIT 1"
        ))
        .bind(t)
        .bind(date)
        .bind(date)
        .bind(q.variant_id)
        .bind(q.unit_id)
        .fetch_optional(db)
        .await?;
    }
    let (price, source) =
        pick_price(customer_price.map(|x| x.0), type_price.map(|x| x.0), unit_list, variant_list, factor);
    Ok((price, source.code(), customer_price.or(type_price).map(|x| x.1)))
}
