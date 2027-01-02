//! Bộ lọc đã lưu của các màn danh sách: ô lọc nhanh, khoảng ngày, điều kiện nâng cao (`list_filter`), cột sắp xếp, tuỳ chọn kèm cài đặt cột.
//! - Mỗi người có bộ lọc riêng; người có quyền `admin.saved_view.share` chia sẻ được cho vai trò.
//! - Người được chia sẻ chỉ dùng, không sửa / xoá. ADMIN thấy và xoá được mọi bộ lọc đang chia sẻ.
//! - Chỉ lưu điều kiện, không lưu dữ liệu: mở bộ lọc vẫn theo quyền và phạm vi của người đang xem.

use std::collections::BTreeSet;

use axum::extract::{Path, Query, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use miho_core::AppError;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::routes::{list_filter, table_settings};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/roles", get(roles))
        .route("/{id}", put(update).delete(remove))
}

const SHARE: &str = "admin.saved_view.share";
/// Số bộ lọc tối đa của một người trên một màn.
const MAX_VIEWS: i64 = 50;

fn is_admin(user: &AuthUser) -> bool {
    user.authz.roles.iter().any(|r| r == "ADMIN")
}

#[derive(Deserialize)]
struct ListQ {
    module: String,
}

/// Bộ lọc của mình và bộ lọc được chia sẻ cho vai trò của mình.
async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    list_filter::require_module(&user, &q.module)?;
    type Row = (u64, u64, String, String, Value, Option<Value>, bool, Value);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT v.id, v.user_id, u.full_name, v.name, v.filters, v.columns_cfg, v.is_default,
                COALESCE((SELECT JSON_ARRAYAGG(r.role_id) FROM saved_view_roles r WHERE r.view_id = v.id), JSON_ARRAY())
           FROM saved_views v JOIN users u ON u.id = v.user_id
          WHERE v.module = ?
            AND (v.user_id = ?
                 OR (v.is_shared = 1
                     AND (? OR EXISTS (SELECT 1 FROM saved_view_roles r JOIN user_roles ur ON ur.role_id = r.role_id
                                        WHERE r.view_id = v.id AND ur.user_id = ?))))
          ORDER BY v.user_id <> ?, v.name, v.id",
    )
    .bind(&q.module)
    .bind(user.id)
    .bind(is_admin(&user))
    .bind(user.id)
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(id, owner, owner_name, name, filters, columns, is_default, role_ids)| {
            let mine = owner == user.id;
            json!({
                "id": id, "name": name, "filters": filters, "columns": columns, "mine": mine, "owner_name": owner_name,
                // Mặc định là của riêng người tạo, không áp cho người được chia sẻ.
                "is_default": mine && is_default,
                "role_ids": role_ids, "can_delete": mine || is_admin(&user),
            })
        })
        .collect();
    Ok(Json(json!({ "items": items, "can_share": user.can(SHARE) })))
}

/// Vai trò để chọn khi chia sẻ.
async fn roles(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require(SHARE)?;
    let rows: Vec<(u64, String)> =
        sqlx::query_as("SELECT id, name FROM roles ORDER BY name").fetch_all(&state.db).await?;
    let items: Vec<Value> = rows.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
struct ViewReq {
    /// Chỉ dùng khi tạo; sửa thì giữ nguyên màn.
    module: Option<String>,
    name: String,
    filters: Value,
    /// Cài đặt cột kèm theo (cùng dạng `/me/table-settings`), bỏ trống nếu không lưu cột.
    columns: Option<Value>,
    #[serde(default)]
    is_default: bool,
    #[serde(default)]
    role_ids: BTreeSet<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Filters {
    /// Ô lọc nhanh của màn: tham số API → giá trị.
    #[serde(default)]
    basic: serde_json::Map<String, Value>,
    #[serde(default)]
    range: Option<Range>,
    #[serde(default)]
    conditions: Vec<Value>,
    /// Cột sắp xếp như tham số `sort` của danh sách.
    #[serde(default)]
    sort: Option<String>,
}

/// Khoảng ngày của thanh lọc: N ngày gần nhất (chạy theo hôm nay) hoặc từ – đến cố định.
#[derive(Debug, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Range {
    Last { last_days: u16 },
    Fixed { from: chrono::NaiveDate, to: chrono::NaiveDate },
}

fn parse_filters(v: &Value) -> Result<Filters, AppError> {
    let f: Filters =
        serde_json::from_value(v.clone()).map_err(|_| AppError::field("filters", "Bộ lọc không hợp lệ"))?;
    let scalar = |v: &Value| !v.is_object() && !v.is_array();
    let simple = |v: &Value| scalar(v) || v.as_array().is_some_and(|a| a.iter().all(scalar));
    // serde nhận cả mảng cho struct nên phải kiểm riêng là object.
    if !v.is_object()
        || f.basic.len() > 30
        || f.sort.as_ref().is_some_and(|s| s.len() > 64)
        || !f.basic.values().all(simple)
        || v.to_string().len() > 8_000
    {
        return Err(AppError::field("filters", "Bộ lọc không hợp lệ"));
    }
    let range_ok = match &f.range {
        None => true,
        Some(Range::Last { last_days }) => (1..=3660).contains(last_days),
        Some(Range::Fixed { from, to }) => from <= to,
    };
    if !range_ok {
        return Err(AppError::field("filters", "Khoảng ngày của bộ lọc không hợp lệ"));
    }
    Ok(f)
}

/// Kiểm nội dung gửi lên; trả tên và cài đặt cột đã chuẩn hoá.
fn check(user: &AuthUser, module: &str, req: &ViewReq) -> ApiResult<(String, Option<Value>)> {
    list_filter::require_module(user, module)?;
    let name = req.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::field("name", "Tên bộ lọc từ 1 đến 100 ký tự").into());
    }
    let f = parse_filters(&req.filters)?;
    // Dựng thử câu lọc để không lưu điều kiện mà màn danh sách sẽ từ chối.
    let raw = Value::Array(f.conditions).to_string();
    list_filter::push(&mut QueryBuilder::<MySql>::new(""), module, Some(&raw), user)?;
    let columns = match &req.columns {
        Some(c) => Some(table_settings::normalize(c.clone())?),
        None => None,
    };
    if !req.role_ids.is_empty() {
        user.require(SHARE)?;
    }
    Ok((name, columns))
}

async fn save_roles(tx: &mut Transaction<'_, MySql>, id: u64, role_ids: &BTreeSet<u64>) -> ApiResult<()> {
    sqlx::query("DELETE FROM saved_view_roles WHERE view_id = ?").bind(id).execute(&mut **tx).await?;
    for r in role_ids {
        let done = sqlx::query("INSERT INTO saved_view_roles (view_id, role_id) SELECT ?, id FROM roles WHERE id = ?")
            .bind(id)
            .bind(r)
            .execute(&mut **tx)
            .await?;
        if done.rows_affected() == 0 {
            return Err(AppError::field("role_ids", "Vai trò không tồn tại").into());
        }
    }
    Ok(())
}

async fn clear_default(tx: &mut Transaction<'_, MySql>, user_id: u64, module: &str) -> ApiResult<()> {
    sqlx::query("UPDATE saved_views SET is_default = 0 WHERE user_id = ? AND module = ? AND is_default = 1")
        .bind(user_id)
        .bind(module)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

fn name_taken(e: sqlx::Error) -> crate::error::ApiError {
    if e.as_database_error().is_some_and(|d| d.is_unique_violation()) {
        return AppError::Conflict("Đã có bộ lọc cùng tên trên màn hình này".into()).into();
    }
    e.into()
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<ViewReq>) -> ApiResult<Json<Value>> {
    let module = req.module.clone().unwrap_or_default();
    let (name, columns) = check(&user, &module, &req)?;
    let mut tx = state.db.begin().await?;
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM saved_views WHERE user_id = ? AND module = ?")
        .bind(user.id)
        .bind(&module)
        .fetch_one(&mut *tx)
        .await?;
    if count >= MAX_VIEWS {
        return Err(AppError::business(
            "TOO_MANY_VIEWS",
            format!("Mỗi màn hình lưu tối đa {MAX_VIEWS} bộ lọc, hãy xoá bớt"),
        )
        .into());
    }
    if req.is_default {
        clear_default(&mut tx, user.id, &module).await?;
    }
    let id = sqlx::query(
        "INSERT INTO saved_views (user_id, module, name, filters, columns_cfg, is_shared, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(user.id)
    .bind(&module)
    .bind(&name)
    .bind(&req.filters)
    .bind(&columns)
    .bind(!req.role_ids.is_empty())
    .bind(req.is_default)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?
    .last_insert_id();
    save_roles(&mut tx, id, &req.role_ids).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

fn not_found() -> AppError {
    AppError::NotFound("Không tìm thấy bộ lọc".into())
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ViewReq>,
) -> ApiResult<Json<Value>> {
    let mut tx = state.db.begin().await?;
    let module: String = sqlx::query_scalar("SELECT module FROM saved_views WHERE id = ? AND user_id = ? FOR UPDATE")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(not_found)?;
    let (name, columns) = check(&user, &module, &req)?;
    if req.is_default {
        clear_default(&mut tx, user.id, &module).await?;
    }
    sqlx::query(
        "UPDATE saved_views SET name = ?, filters = ?, columns_cfg = ?, is_shared = ?, is_default = ? WHERE id = ?",
    )
    .bind(&name)
    .bind(&req.filters)
    .bind(&columns)
    .bind(!req.role_ids.is_empty())
    .bind(req.is_default)
    .bind(id)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?;
    save_roles(&mut tx, id, &req.role_ids).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    let done = sqlx::query("DELETE FROM saved_views WHERE id = ? AND (user_id = ? OR (is_shared = 1 AND ?))")
        .bind(id)
        .bind(user.id)
        .bind(is_admin(&user))
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(not_found().into());
    }
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::parse_filters;
    use serde_json::json;

    #[test]
    fn filters_shape() {
        for ok in [
            json!({}),
            json!({ "basic": { "q": "abc", "warehouse_id": 1, "status": ["A"] }, "range": { "last_days": 90 } }),
            json!({ "range": { "from": "2027-01-01", "to": "2027-01-31" }, "conditions": [{ "field": "code" }] }),
            json!({ "range": null }),
            json!({ "sort": "-total_amount" }),
        ] {
            assert!(parse_filters(&ok).is_ok(), "{ok}");
        }
        for bad in [
            json!([]),
            json!({ "x": 1 }),
            json!({ "basic": { "a": { "b": 1 } } }),
            json!({ "range": { "last_days": "x" } }),
            json!({ "sort": 1 }),
            json!({ "range": { "last_days": 0 } }),
            json!({ "range": { "from": "2027-02-01", "to": "2027-01-31" } }),
            json!({ "basic": { "q": "a".repeat(9000) } }),
        ] {
            assert!(parse_filters(&bad).is_err());
        }
    }
}
