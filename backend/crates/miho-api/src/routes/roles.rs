//! Vai trò & phân quyền theo từng nút (module.feature.action) + phạm vi dữ liệu.

use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};
use miho_core::permissions::{FEATURES, MODULES};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{log_change, non_empty};
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list).post(create)).route("/{id}", get(get_one).put(update).delete(remove))
}

pub fn permissions_router() -> Router<AppState> {
    Router::new().route("/", get(permission_tree))
}

/// Cây quyền: phân hệ → chức năng → thao tác (để dựng ma trận tích chọn).
async fn permission_tree(user: AuthUser) -> ApiResult<Json<Value>> {
    if !user.can("admin.role.view") && !user.can("admin.user.view") {
        return Err(AppError::Forbidden.into());
    }
    let modules: Vec<Value> = MODULES
        .iter()
        .map(|(m, mname)| {
            let features: Vec<Value> = FEATURES
                .iter()
                .filter(|(fm, ..)| fm == m)
                .map(|(_, f, fname, actions)| {
                    json!({
                        "feature": f, "name": fname,
                        "actions": actions.iter().map(|(a, an)| json!({ "code": format!("{m}.{f}.{a}"), "action": a, "name": an }))
                            .collect::<Vec<_>>(),
                    })
                })
                .collect();
            json!({ "module": m, "name": mname, "features": features })
        })
        .collect();
    Ok(Json(json!({ "modules": modules })))
}

#[derive(Serialize, sqlx::FromRow)]
struct RoleRow {
    id: u64,
    code: String,
    name: String,
    description: Option<String>,
    data_scope: String,
    is_system: bool,
    user_count: i64,
    permission_count: i64,
}

const ROLE_SELECT: &str = "SELECT r.id, r.code, r.name, r.description, r.data_scope, r.is_system,
        (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS user_count,
        (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) AS permission_count
   FROM roles r";

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<RoleRow>>> {
    // Màn người dùng cũng cần danh sách vai trò để gán.
    if !user.can("admin.role.view") && !user.can("admin.user.view") {
        return Err(AppError::Forbidden.into());
    }
    let rows = sqlx::query_as::<_, RoleRow>(&format!("{ROLE_SELECT} ORDER BY r.is_system DESC, r.name"))
        .fetch_all(&state.db)
        .await?;
    Ok(Json(rows))
}

#[derive(Serialize)]
struct RoleDetail {
    #[serde(flatten)]
    role: RoleRow,
    permissions: Vec<String>,
}

async fn load(state: &AppState, id: u64) -> ApiResult<RoleDetail> {
    let role = sqlx::query_as::<_, RoleRow>(&format!("{ROLE_SELECT} WHERE r.id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy vai trò".into()))?;
    let perms: Vec<(String,)> = sqlx::query_as(
        "SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? ORDER BY p.sort_order",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(RoleDetail { role, permissions: perms.into_iter().map(|x| x.0).collect() })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<RoleDetail>> {
    user.require("admin.role.view")?;
    Ok(Json(load(&state, id).await?))
}

#[derive(Deserialize)]
struct RoleReq {
    code: Option<String>,
    name: String,
    description: Option<String>,
    data_scope: String,
    #[serde(default)]
    permissions: Vec<String>,
}

fn validate(req: &RoleReq, user: &AuthUser) -> Result<(String, Vec<String>), AppError> {
    let mut errors: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let name = req.name.trim().to_string();
    if name.is_empty() {
        errors.entry("name".into()).or_default().push("Tên vai trò không được để trống".into());
    }
    if !matches!(req.data_scope.as_str(), "ALL" | "WAREHOUSE" | "OWN") {
        errors.entry("data_scope".into()).or_default().push("Phạm vi dữ liệu không hợp lệ".into());
    } else if !user.authz.roles.iter().any(|r| r == "ADMIN")
        && DataScope::parse(&req.data_scope) > user.authz.data_scope
    {
        // Chống leo thang phạm vi: không đặt phạm vi rộng hơn phạm vi của chính mình.
        errors
            .entry("data_scope".into())
            .or_default()
            .push("Bạn không thể đặt phạm vi dữ liệu rộng hơn phạm vi của chính bạn".into());
    }
    let known: HashSet<String> = miho_core::permissions::all().into_iter().map(|p| p.code).collect();
    let mut perms: Vec<String> = req.permissions.iter().filter(|p| known.contains(*p)).cloned().collect();
    perms.sort();
    perms.dedup();
    // Chống leo thang quyền: người không phải ADMIN chỉ được cấp những quyền mình đang có.
    let not_owned: Vec<&String> = perms.iter().filter(|p| !user.can(p)).collect();
    if !not_owned.is_empty() {
        errors
            .entry("permissions".into())
            .or_default()
            .push(format!("Bạn không thể cấp quyền mà chính bạn không có ({} quyền)", not_owned.len()));
    }
    if errors.is_empty() {
        Ok((name, perms))
    } else {
        Err(AppError::Validation(errors))
    }
}

async fn write_permissions(tx: &mut Transaction<'_, MySql>, role_id: u64, perms: &[String]) -> ApiResult<()> {
    sqlx::query("DELETE FROM role_permissions WHERE role_id = ?").bind(role_id).execute(&mut **tx).await?;
    for p in perms {
        sqlx::query(
            "INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = ?",
        )
        .bind(role_id)
        .bind(p)
        .execute(&mut **tx)
        .await?;
    }
    // Vô hiệu token của những người đang giữ vai trò này để quyền mới có hiệu lực ngay.
    sqlx::query(
        "UPDATE users SET version = version + 1 WHERE id IN (SELECT user_id FROM user_roles WHERE role_id = ?)",
    )
    .bind(role_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<RoleReq>,
) -> ApiResult<Json<RoleDetail>> {
    user.require("admin.role.create")?;
    let (name, perms) = validate(&req, &user)?;
    let code = non_empty(req.code.as_deref()).unwrap_or_default().to_uppercase();
    if code.is_empty() || code.len() > 64 || !code.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(AppError::field("code", "Mã vai trò chỉ gồm chữ không dấu, số và '_'").into());
    }
    let mut tx = state.db.begin().await?;
    let id = sqlx::query("INSERT INTO roles (code, name, description, data_scope) VALUES (?, ?, ?, ?)")
        .bind(&code)
        .bind(&name)
        .bind(non_empty(req.description.as_deref()))
        .bind(&req.data_scope)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    write_permissions(&mut tx, id, &perms).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "admin",
        "role",
        id,
        Some(&code),
        None,
        Some(json!({ "code": code, "name": name, "data_scope": req.data_scope, "permissions": perms })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load(&state, id).await?))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<RoleReq>,
) -> ApiResult<Json<RoleDetail>> {
    user.require("admin.role.update")?;
    let before = load(&state, id).await?;
    let mut tx = state.db.begin().await?;
    if before.role.code == "ADMIN" {
        // Vai trò quản trị luôn có toàn quyền, phạm vi ALL — chỉ sửa tên/mô tả.
        let name =
            non_empty(Some(&req.name)).ok_or_else(|| AppError::field("name", "Tên vai trò không được để trống"))?;
        sqlx::query("UPDATE roles SET name = ?, description = ? WHERE id = ?")
            .bind(name)
            .bind(non_empty(req.description.as_deref()))
            .bind(id)
            .execute(&mut *tx)
            .await?;
        log_change(
            &mut *tx,
            &user.actor,
            "UPDATE",
            "admin",
            "role",
            id,
            Some(&before.role.code),
            Some(json!({ "name": before.role.name, "description": before.role.description })),
            Some(json!({ "name": name, "description": non_empty(req.description.as_deref()) })),
        )
        .await?;
    } else {
        let (name, perms) = validate(&req, &user)?;
        sqlx::query("UPDATE roles SET name = ?, description = ?, data_scope = ? WHERE id = ?")
            .bind(&name)
            .bind(non_empty(req.description.as_deref()))
            .bind(&req.data_scope)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        // So theo tập: `before` sắp theo thứ tự hiển thị, `perms` theo chữ cái.
        let same_perms = before.permissions.iter().collect::<HashSet<_>>() == perms.iter().collect::<HashSet<_>>();
        if before.role.data_scope != req.data_scope || !same_perms {
            write_permissions(&mut tx, id, &perms).await?;
        }
        log_change(&mut *tx, &user.actor, "UPDATE", "admin", "role", id, Some(&before.role.code),
            Some(json!({ "name": before.role.name, "data_scope": before.role.data_scope, "permissions": before.permissions })),
            Some(json!({ "name": name, "data_scope": req.data_scope, "permissions": perms }))).await?;
    }
    tx.commit().await?;
    Ok(Json(load(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("admin.role.delete")?;
    let before = load(&state, id).await?;
    if before.role.is_system {
        return Err(AppError::business("ROLE_SYSTEM", "Không xoá được vai trò hệ thống").into());
    }
    if before.role.user_count > 0 {
        return Err(AppError::business(
            "ROLE_IN_USE",
            format!("Vai trò đang được gán cho {} người dùng, hãy bỏ gán trước khi xoá", before.role.user_count),
        )
        .into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM roles WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "admin",
        "role",
        id,
        Some(&before.role.code),
        Some(json!({ "name": before.role.name, "permissions": before.permissions })),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
