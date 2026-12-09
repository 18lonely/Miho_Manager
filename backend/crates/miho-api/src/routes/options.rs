//! Danh sách rút gọn cho ô chọn (người dùng, đối tác, tài khoản kế toán, bảng giá, SKU). Mọi người đã đăng nhập đều dùng được.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty};
use miho_core::text::normalize_search;
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/users", get(users))
        .route("/partners", get(partners))
        .route("/gl-accounts", get(gl_accounts))
        .route("/price-lists", get(price_lists))
        .route("/variants", get(variants))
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
}

async fn partners(State(state): State<AppState>, _user: AuthUser, Query(p): Query<PartnerQ>) -> ApiResult<Json<Value>> {
    let mut qb = QueryBuilder::<MySql>::new("SELECT id, code, name FROM partners WHERE status = 'ACTIVE'");
    match p.kind.as_deref() {
        Some("customer") => { qb.push(" AND is_customer = 1"); }
        Some("supplier") => { qb.push(" AND is_supplier = 1"); }
        Some("carrier") => { qb.push(" AND is_carrier = 1"); }
        Some("marketplace") => { qb.push(" AND is_marketplace = 1"); }
        Some("receivable") => { qb.push(" AND (is_carrier = 1 OR is_marketplace = 1)"); }
        _ => {}
    }
    if let Some(s) = non_empty(p.q.as_deref()) {
        let pat = like_pattern(s);
        qb.push(" AND (code LIKE ").push_bind(pat.clone()).push(" OR name LIKE ").push_bind(pat.clone())
            .push(" OR phone LIKE ").push_bind(pat).push(")");
    }
    qb.push(" ORDER BY name LIMIT 50");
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
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT JSON_OBJECT('id', v.id, 'code', v.sku, 'name', v.name, 'list_price', v.list_price,
                'tracking_type', p.tracking_type, 'purchase_tax_rate_id', p.purchase_tax_rate_id,
                'sale_tax_rate_id', p.sale_tax_rate_id,
                'units', (SELECT JSON_ARRAYAGG(JSON_OBJECT('unit_id', pu.unit_id, 'name', u.name, 'factor', pu.factor,
                                                            'is_base', pu.is_base = 1,
                                                            'is_default_purchase', pu.is_default_purchase = 1,
                                                            'is_default_sale', pu.is_default_sale = 1))
                            FROM product_units pu JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = v.product_id))
           FROM product_variants v JOIN products p ON p.id = v.product_id
          WHERE (v.is_active = 1 AND p.is_active = 1",
    );
    if let Some(s) = non_empty(p.q.as_deref()) {
        qb.push(" AND (v.search_text LIKE ").push_bind(like_pattern(&normalize_search(s)))
            .push(" OR v.barcode = ").push_bind(s.trim().to_string()).push(")");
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
    let rows: Vec<(Value,)> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows.into_iter().map(|(v,)| v).collect::<Vec<_>>() })))
}
