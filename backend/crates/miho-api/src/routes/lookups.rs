//! Danh mục dùng chung dạng "loại → giá trị" có màu nhãn (trạng thái đơn, lý do huỷ, nhóm KH, ...).
//! Loại hệ thống (is_system): chỉ sửa tên/màu/thứ tự, không thêm/xoá giá trị.

use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::common::{is_hex_color, log_change, non_empty};
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(all_values))
        .route("/types", get(list_types))
        .route("/types/{id}", put(update_type))
        .route("/types/{id}/values", get(list_values).post(create_value))
        .route("/values/{id}", put(update_value).delete(delete_value))
}

#[derive(Serialize, sqlx::FromRow)]
struct TypeRow {
    id: u64,
    code: String,
    name: String,
    is_system: bool,
    allow_custom_values: bool,
    value_count: i64,
}

#[derive(Serialize, sqlx::FromRow, Clone)]
struct ValueRow {
    id: u64,
    type_id: u64,
    code: String,
    name: String,
    text_color: Option<String>,
    bg_color: Option<String>,
    sort_order: i32,
    is_system: bool,
    is_active: bool,
}

const VALUE_COLS: &str = "id, type_id, code, name, text_color, bg_color, sort_order, is_system, is_active";

/// Toàn bộ giá trị (kể cả ngừng dùng / đã xoá — is_active = 0 — để hiển thị nhãn chứng từ cũ), nhóm theo mã loại.
/// Mọi người đã đăng nhập đều đọc được — frontend cache để dựng ô chọn & nhãn màu.
async fn all_values(
    State(state): State<AppState>,
    _user: AuthUser,
) -> ApiResult<Json<BTreeMap<String, Vec<ValueRow>>>> {
    let rows: Vec<(String, u64, u64, String, String, Option<String>, Option<String>, i32, bool, bool)> = sqlx::query_as(
        "SELECT t.code, v.id, v.type_id, v.code, v.name, v.text_color, v.bg_color, v.sort_order, v.is_system, v.is_active
           FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
          ORDER BY t.code, v.sort_order, v.id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut map: BTreeMap<String, Vec<ValueRow>> = BTreeMap::new();
    for (tcode, id, type_id, code, name, text_color, bg_color, sort_order, is_system, is_active) in rows {
        map.entry(tcode).or_default().push(ValueRow {
            id,
            type_id,
            code,
            name,
            text_color,
            bg_color,
            sort_order,
            is_system,
            is_active,
        });
    }
    Ok(Json(map))
}

async fn list_types(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<TypeRow>>> {
    user.require("catalog.lookup.view")?;
    let rows = sqlx::query_as::<_, TypeRow>(
        "SELECT t.id, t.code, t.name, t.is_system, t.allow_custom_values,
                (SELECT COUNT(*) FROM lookup_values v WHERE v.type_id = t.id AND v.deleted_at IS NULL) AS value_count
           FROM lookup_types t ORDER BY t.is_system, t.name",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
struct TypeReq {
    name: String,
}

async fn update_type(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<TypeReq>,
) -> ApiResult<Json<Value>> {
    user.require("catalog.lookup.update")?;
    let name = non_empty(Some(&req.name)).ok_or_else(|| AppError::field("name", "Tên không được để trống"))?;
    let (old,): (String,) = sqlx::query_as("SELECT name FROM lookup_types WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy loại danh mục".into()))?;
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE lookup_types SET name = ? WHERE id = ?").bind(name).bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "catalog",
        "lookup_types",
        id,
        None,
        Some(json!({ "name": old })),
        Some(json!({ "name": name })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn list_values(
    State(state): State<AppState>,
    user: AuthUser,
    Path(type_id): Path<u64>,
) -> ApiResult<Json<Vec<ValueRow>>> {
    user.require("catalog.lookup.view")?;
    let rows = sqlx::query_as::<_, ValueRow>(&format!(
        "SELECT {VALUE_COLS} FROM lookup_values WHERE type_id = ? AND deleted_at IS NULL ORDER BY sort_order, id"
    ))
    .bind(type_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
struct ValueReq {
    code: Option<String>,
    name: String,
    text_color: Option<String>,
    bg_color: Option<String>,
    sort_order: Option<i32>,
    is_active: Option<bool>,
}

struct CleanValue {
    name: String,
    text_color: Option<String>,
    bg_color: Option<String>,
    sort_order: i32,
    is_active: bool,
}

fn clean(req: &ValueReq) -> Result<CleanValue, AppError> {
    let mut errors: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let name = req.name.trim().to_string();
    if name.is_empty() {
        errors.entry("name".into()).or_default().push("Tên không được để trống".into());
    }
    let color = |field: &str, v: &Option<String>, errors: &mut BTreeMap<String, Vec<String>>| {
        let v = non_empty(v.as_deref()).map(str::to_string);
        if v.as_deref().is_some_and(|c| !is_hex_color(c)) {
            errors.entry(field.into()).or_default().push("Màu phải có dạng #RRGGBB".into());
        }
        v
    };
    let text_color = color("text_color", &req.text_color, &mut errors);
    let bg_color = color("bg_color", &req.bg_color, &mut errors);
    if !errors.is_empty() {
        return Err(AppError::Validation(errors));
    }
    Ok(CleanValue {
        name,
        text_color,
        bg_color,
        sort_order: req.sort_order.unwrap_or(0),
        is_active: req.is_active.unwrap_or(true),
    })
}

async fn fetch_value(state: &AppState, id: u64) -> ApiResult<ValueRow> {
    Ok(sqlx::query_as::<_, ValueRow>(&format!(
        "SELECT {VALUE_COLS} FROM lookup_values WHERE id = ? AND deleted_at IS NULL"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy giá trị danh mục".into()))?)
}

async fn create_value(
    State(state): State<AppState>,
    user: AuthUser,
    Path(type_id): Path<u64>,
    Json(req): Json<ValueReq>,
) -> ApiResult<Json<ValueRow>> {
    user.require("catalog.lookup.create")?;
    let (is_system, allow_custom): (bool, bool) =
        sqlx::query_as("SELECT is_system, allow_custom_values FROM lookup_types WHERE id = ?")
            .bind(type_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| AppError::NotFound("Không tìm thấy loại danh mục".into()))?;
    if is_system || !allow_custom {
        return Err(AppError::business("LOOKUP_SYSTEM", "Loại danh mục hệ thống không cho thêm giá trị").into());
    }
    let v = clean(&req)?;
    let code =
        non_empty(req.code.as_deref()).ok_or_else(|| AppError::field("code", "Mã không được để trống"))?.to_uppercase();
    if code.len() > 48 || !code.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(AppError::field("code", "Mã chỉ gồm chữ không dấu, số, '_' hoặc '-', tối đa 48 ký tự").into());
    }
    let mut tx = state.db.begin().await?;
    let id = sqlx::query(
        "INSERT INTO lookup_values (type_id, code, name, text_color, bg_color, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(type_id)
    .bind(&code)
    .bind(&v.name)
    .bind(&v.text_color)
    .bind(&v.bg_color)
    .bind(v.sort_order)
    .bind(v.is_active)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    log_change(&mut *tx, &user.actor, "CREATE", "catalog", "lookup_values", id, Some(&code), None,
        Some(json!({ "type_id": type_id, "code": code, "name": v.name, "text_color": v.text_color, "bg_color": v.bg_color }))).await?;
    tx.commit().await?;
    Ok(Json(fetch_value(&state, id).await?))
}

async fn update_value(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ValueReq>,
) -> ApiResult<Json<ValueRow>> {
    user.require("catalog.lookup.update")?;
    let before = fetch_value(&state, id).await?;
    let v = clean(&req)?;
    if before.is_system && !v.is_active {
        return Err(AppError::business("LOOKUP_SYSTEM", "Giá trị hệ thống không được ngừng sử dụng").into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE lookup_values SET name = ?, text_color = ?, bg_color = ?, sort_order = ?, is_active = ? WHERE id = ?",
    )
    .bind(&v.name)
    .bind(&v.text_color)
    .bind(&v.bg_color)
    .bind(v.sort_order)
    .bind(v.is_active)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "catalog",
        "lookup_values",
        id,
        Some(&before.code),
        Some(json!(before)),
        Some(json!({ "name": v.name, "text_color": v.text_color, "bg_color": v.bg_color,
            "sort_order": v.sort_order, "is_active": v.is_active })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(fetch_value(&state, id).await?))
}

/// Xoá mềm (chứng từ cũ vẫn hiển thị được nhãn); đổi mã để có thể tạo lại mã cũ.
async fn delete_value(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("catalog.lookup.delete")?;
    let before = fetch_value(&state, id).await?;
    if before.is_system {
        return Err(AppError::business("LOOKUP_SYSTEM", "Giá trị hệ thống không được xoá").into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE lookup_values SET deleted_at = UTC_TIMESTAMP(3), is_active = 0, code = CONCAT(LEFT(code, 40), '~', id) WHERE id = ?",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "catalog",
        "lookup_values",
        id,
        Some(&before.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
