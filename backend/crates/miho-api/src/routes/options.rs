//! Danh sách rút gọn cho ô chọn (người dùng, đối tác, tài khoản kế toán). Mọi người đã đăng nhập đều dùng được.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty};
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/users", get(users))
        .route("/partners", get(partners))
        .route("/gl-accounts", get(gl_accounts))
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
    let rows: Vec<(u64, String, String, bool)> = sqlx::query_as(
        "SELECT id, code, name, is_postable FROM gl_accounts WHERE is_active = 1 ORDER BY code",
    )
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, name, postable)| json!({ "id": id, "code": code, "name": name, "is_postable": postable }))
        .collect();
    Ok(Json(json!({ "items": items })))
}
