//! Quản lý người dùng: thêm/sửa (kèm ảnh đại diện), gán vai trò & kho, khoá/mở khoá, đặt lại mật khẩu,
//! xem phiên đang hoạt động, buộc đăng xuất mọi phiên.
//! Mọi thay đổi quyền/trạng thái đều tăng `users.version` để token cũ hết hiệu lực ngay.

use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::security::hash_password;
use miho_core::text::normalize_phone;
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, Authz, DataScope};
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::signed_url;
use crate::routes::settings;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(get_one).put(update))
        .route("/{id}/lock", post(lock))
        .route("/{id}/unlock", post(unlock))
        .route("/{id}/reset-password", post(reset_password))
        .route("/{id}/sessions", get(sessions))
        .route("/{id}/logout-all", post(logout_all))
}

#[derive(Serialize, sqlx::FromRow)]
struct UserRow {
    id: u64,
    username: String,
    full_name: String,
    email: Option<String>,
    phone: Option<String>,
    department_id: Option<u64>,
    department_name: Option<String>,
    status: String,
    must_change_password: bool,
    locked_until: Option<DateTime<Utc>>,
    last_login_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    version: u32,
    role_names: Option<String>,
    avatar_file_id: Option<u64>,
    #[sqlx(skip)]
    avatar_url: Option<String>,
}

impl UserRow {
    fn with_avatar(mut self, state: &AppState) -> Self {
        self.avatar_url = self.avatar_file_id.map(|id| signed_url(state, id));
        self
    }
}

const USER_SELECT: &str =
    "SELECT u.id, u.username, u.full_name, u.email, u.phone, u.department_id, d.name AS department_name,
        u.status, u.must_change_password, u.locked_until, u.last_login_at, u.created_at, u.version,
        (SELECT GROUP_CONCAT(r.name ORDER BY r.name SEPARATOR ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = u.id) AS role_names, u.avatar_file_id
   FROM users u LEFT JOIN departments d ON d.id = u.department_id";

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    role_id: Option<u64>,
    department_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

impl ListQuery {
    fn pq(&self) -> PageQuery {
        PageQuery { page: self.page, page_size: self.page_size }
    }
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery) {
    qb.push(" WHERE 1 = 1");
    if let Some(s) = non_empty(q.q.as_deref()) {
        let p = like_pattern(s);
        qb.push(" AND (u.username LIKE ")
            .push_bind(p.clone())
            .push(" OR u.full_name LIKE ")
            .push_bind(p.clone())
            .push(" OR u.email LIKE ")
            .push_bind(p.clone())
            .push(" OR u.phone LIKE ")
            .push_bind(p)
            .push(")");
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND u.status = ").push_bind(s.to_string());
    }
    if let Some(r) = q.role_id {
        qb.push(" AND EXISTS (SELECT 1 FROM user_roles x WHERE x.user_id = u.id AND x.role_id = ")
            .push_bind(r)
            .push(")");
    }
    if let Some(d) = q.department_id {
        qb.push(" AND u.department_id = ").push_bind(d);
    }
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<UserRow>>> {
    user.require("admin.user.view")?;
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM users u");
    push_filters(&mut c, &q);
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(USER_SELECT);
    push_filters(&mut qb, &q);
    qb.push(" ORDER BY u.username LIMIT ").push_bind(q.pq().size()).push(" OFFSET ").push_bind(q.pq().offset());
    let rows = qb.build_query_as::<UserRow>().fetch_all(&state.db).await?;
    let rows = rows.into_iter().map(|r| r.with_avatar(&state)).collect();
    Ok(Json(Page::new(rows, total, &q.pq())))
}

#[derive(Serialize)]
struct UserDetail {
    #[serde(flatten)]
    user: UserRow,
    role_ids: Vec<u64>,
    warehouse_ids: Vec<u64>,
}

async fn load_detail(state: &AppState, id: u64) -> ApiResult<UserDetail> {
    let user = sqlx::query_as::<_, UserRow>(&format!("{USER_SELECT} WHERE u.id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy người dùng".into()))?
        .with_avatar(state);
    let role_ids: Vec<(u64,)> =
        sqlx::query_as("SELECT role_id FROM user_roles WHERE user_id = ?").bind(id).fetch_all(&state.db).await?;
    let wh: Vec<(u64,)> = sqlx::query_as("SELECT warehouse_id FROM user_warehouses WHERE user_id = ?")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    Ok(UserDetail {
        user,
        role_ids: role_ids.into_iter().map(|x| x.0).collect(),
        warehouse_ids: wh.into_iter().map(|x| x.0).collect(),
    })
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<UserDetail>> {
    user.require("admin.user.view")?;
    Ok(Json(load_detail(&state, id).await?))
}

fn is_admin(user: &AuthUser) -> bool {
    user.authz.roles.iter().any(|r| r == "ADMIN")
}

/// Tên đăng nhập theo id lấy từ đường dẫn (không có thì 404).
async fn username_of(state: &AppState, id: u64) -> ApiResult<String> {
    let row: Option<(String,)> =
        sqlx::query_as("SELECT username FROM users WHERE id = ?").bind(id).fetch_optional(&state.db).await?;
    Ok(row.ok_or_else(|| AppError::NotFound("Không tìm thấy người dùng".into()))?.0)
}

async fn admin_role_id(state: &AppState) -> ApiResult<u64> {
    let (id,): (u64,) = sqlx::query_as("SELECT id FROM roles WHERE code = 'ADMIN'").fetch_one(&state.db).await?;
    Ok(id)
}

async fn target_is_admin(state: &AppState, user_id: u64) -> ApiResult<bool> {
    let row: Option<(u64,)> = sqlx::query_as(
        "SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.code = 'ADMIN'",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    Ok(row.is_some())
}

/// Quyền và phạm vi dữ liệu gộp của một tập vai trò (phạm vi rộng nhất, như `Authz::load`).
async fn roles_power(state: &AppState, role_ids: &[u64]) -> ApiResult<(HashSet<String>, DataScope)> {
    if role_ids.is_empty() {
        return Ok((HashSet::new(), DataScope::Own));
    }
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT DISTINCT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id IN (",
    );
    let mut ids = qb.separated(", ");
    for r in role_ids {
        ids.push_bind(*r);
    }
    ids.push_unseparated(")");
    let perms: Vec<(String,)> = qb.build_query_as().fetch_all(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new("SELECT data_scope FROM roles WHERE id IN (");
    let mut ids = qb.separated(", ");
    for r in role_ids {
        ids.push_bind(*r);
    }
    ids.push_unseparated(")");
    let scopes: Vec<(String,)> = qb.build_query_as().fetch_all(&state.db).await?;
    let scope = scopes.iter().map(|(s,)| DataScope::parse(s)).max().unwrap_or(DataScope::Own);
    Ok((perms.into_iter().map(|(p,)| p).collect(), scope))
}

/// Quyền / phạm vi / kho của người được thao tác có vượt người thao tác không.
fn exceeds(a: &Authz, perms: &HashSet<String>, scope: DataScope, warehouse_ids: &[u64]) -> bool {
    perms.iter().any(|p| !a.permissions.contains(p))
        || scope > a.data_scope
        || (a.data_scope != DataScope::All && warehouse_ids.iter().any(|w| !a.warehouse_ids.contains(w)))
}

/// Chống leo thang quyền: người không phải ADMIN chỉ được gán (hoặc thao tác với người dùng có)
/// quyền, phạm vi dữ liệu và kho nằm trong của chính mình.
async fn ensure_within(state: &AppState, actor: &AuthUser, role_ids: &[u64], warehouse_ids: &[u64]) -> ApiResult<()> {
    if is_admin(actor) {
        return Ok(());
    }
    let (perms, scope) = roles_power(state, role_ids).await?;
    if exceeds(&actor.authz, &perms, scope, warehouse_ids) {
        return Err(AppError::business(
            "PRIVILEGE_EXCEEDED",
            "Không thể gán hoặc thao tác với người dùng có quyền, phạm vi dữ liệu hay kho vượt quá của bạn",
        )
        .into());
    }
    Ok(())
}

/// Chỉ Quản trị hệ thống mới được thao tác với tài khoản quản trị; người khác chỉ thao tác được
/// với người dùng có quyền, phạm vi và kho không vượt mình (chống leo thang quyền).
async fn guard_admin_target(state: &AppState, actor: &AuthUser, target: u64) -> ApiResult<()> {
    if is_admin(actor) {
        return Ok(());
    }
    if target_is_admin(state, target).await? {
        return Err(
            AppError::business("ADMIN_ONLY", "Chỉ Quản trị hệ thống được thao tác với tài khoản quản trị").into()
        );
    }
    let roles: Vec<(u64,)> =
        sqlx::query_as("SELECT role_id FROM user_roles WHERE user_id = ?").bind(target).fetch_all(&state.db).await?;
    let wh: Vec<(u64,)> = sqlx::query_as("SELECT warehouse_id FROM user_warehouses WHERE user_id = ?")
        .bind(target)
        .fetch_all(&state.db)
        .await?;
    let roles: Vec<u64> = roles.into_iter().map(|(r,)| r).collect();
    let wh: Vec<u64> = wh.into_iter().map(|(w,)| w).collect();
    ensure_within(state, actor, &roles, &wh).await
}

/// Không cho mất tài khoản quản trị cuối cùng đang hoạt động.
async fn ensure_other_active_admin(tx: &mut Transaction<'_, MySql>, except_user: u64) -> ApiResult<()> {
    let (n,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE r.code = 'ADMIN' AND u.status = 'ACTIVE' AND u.id <> ?",
    )
    .bind(except_user)
    .fetch_one(&mut **tx)
    .await?;
    if n == 0 {
        return Err(AppError::business(
            "LAST_ADMIN",
            "Phải còn ít nhất một tài khoản Quản trị hệ thống đang hoạt động",
        )
        .into());
    }
    Ok(())
}

#[derive(Deserialize)]
struct UserReq {
    username: Option<String>,
    full_name: String,
    email: Option<String>,
    phone: Option<String>,
    department_id: Option<u64>,
    avatar_file_id: Option<u64>,
    password: Option<String>,
    #[serde(default)]
    role_ids: Vec<u64>,
    #[serde(default)]
    warehouse_ids: Vec<u64>,
    version: Option<u32>,
}

struct Clean {
    full_name: String,
    email: Option<String>,
    phone: Option<String>,
}

fn clean(req: &UserReq) -> Result<Clean, AppError> {
    let mut errors: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let full_name = req.full_name.trim().to_string();
    if full_name.is_empty() {
        errors.entry("full_name".into()).or_default().push("Họ tên không được để trống".into());
    }
    let email = non_empty(req.email.as_deref()).map(|s| s.to_lowercase());
    if email.as_deref().is_some_and(|e| !e.contains('@') || e.len() > 255) {
        errors.entry("email".into()).or_default().push("Email không hợp lệ".into());
    }
    let phone = match non_empty(req.phone.as_deref()) {
        Some(p) => match normalize_phone(p) {
            Some(n) => Some(n),
            None => {
                errors.entry("phone".into()).or_default().push("Số điện thoại không hợp lệ".into());
                None
            }
        },
        None => None,
    };
    if req.role_ids.is_empty() {
        errors.entry("role_ids".into()).or_default().push("Chọn ít nhất một vai trò".into());
    }
    if errors.is_empty() {
        Ok(Clean { full_name, email, phone })
    } else {
        Err(AppError::Validation(errors))
    }
}

/// Ảnh đại diện phải là file ảnh đã tải lên.
async fn check_avatar(state: &AppState, avatar_file_id: Option<u64>) -> ApiResult<()> {
    let Some(id) = avatar_file_id else { return Ok(()) };
    let mime: Option<(String,)> =
        sqlx::query_as("SELECT mime_type FROM files WHERE id = ?").bind(id).fetch_optional(&state.db).await?;
    if !mime.is_some_and(|(m,)| m.starts_with("image/")) {
        return Err(AppError::field("avatar_file_id", "Ảnh đại diện phải là file ảnh đã tải lên").into());
    }
    Ok(())
}

async fn set_links(
    tx: &mut Transaction<'_, MySql>,
    user_id: u64,
    role_ids: &[u64],
    warehouse_ids: &[u64],
) -> ApiResult<()> {
    sqlx::query("DELETE FROM user_roles WHERE user_id = ?").bind(user_id).execute(&mut **tx).await?;
    for r in role_ids {
        sqlx::query("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)")
            .bind(user_id)
            .bind(r)
            .execute(&mut **tx)
            .await?;
    }
    sqlx::query("DELETE FROM user_warehouses WHERE user_id = ?").bind(user_id).execute(&mut **tx).await?;
    for w in warehouse_ids {
        sqlx::query("INSERT IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)")
            .bind(user_id)
            .bind(w)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UserReq>,
) -> ApiResult<Json<UserDetail>> {
    user.require("admin.user.create")?;
    let c = clean(&req)?;
    let username = non_empty(req.username.as_deref()).unwrap_or_default().to_lowercase();
    if username.len() < 3
        || username.len() > 64
        || !username.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '.' | '_' | '-'))
    {
        return Err(AppError::field(
            "username",
            "Tên đăng nhập 3–64 ký tự, chỉ gồm chữ không dấu, số, '.', '_' hoặc '-'",
        )
        .into());
    }
    let password = req.password.as_deref().unwrap_or_default();
    settings::password_policy(&state).await?.check("password", password)?;
    if req.role_ids.contains(&admin_role_id(&state).await?) && !is_admin(&user) {
        return Err(AppError::business("ADMIN_ONLY", "Chỉ Quản trị hệ thống được gán vai trò quản trị").into());
    }
    ensure_within(&state, &user, &req.role_ids, &req.warehouse_ids).await?;
    check_avatar(&state, req.avatar_file_id).await?;
    let hash = hash_password(password)?;

    let mut tx = state.db.begin().await?;
    let id = sqlx::query(
        "INSERT INTO users (username, full_name, email, phone, department_id, avatar_file_id, password_hash, must_change_password, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
    )
    .bind(&username)
    .bind(&c.full_name)
    .bind(&c.email)
    .bind(&c.phone)
    .bind(req.department_id)
    .bind(req.avatar_file_id)
    .bind(hash)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    set_links(&mut tx, id, &req.role_ids, &req.warehouse_ids).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "admin",
        "user",
        id,
        Some(&username),
        None,
        Some(json!({ "username": username, "full_name": c.full_name, "email": c.email, "phone": c.phone,
            "department_id": req.department_id, "avatar_file_id": req.avatar_file_id, "role_ids": req.role_ids,
            "warehouse_ids": req.warehouse_ids })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<UserReq>,
) -> ApiResult<Json<UserDetail>> {
    user.require("admin.user.update")?;
    guard_admin_target(&state, &user, id).await?;
    let c = clean(&req)?;
    check_avatar(&state, req.avatar_file_id).await?;
    let before = load_detail(&state, id).await?;
    if require_version(req.version)? != before.user.version {
        return Err(AppError::Conflict("Người dùng đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let admin_role = admin_role_id(&state).await?;
    let had_admin = before.role_ids.contains(&admin_role);
    let has_admin = req.role_ids.contains(&admin_role);
    if had_admin != has_admin && !is_admin(&user) {
        return Err(AppError::business("ADMIN_ONLY", "Chỉ Quản trị hệ thống được gán/bỏ vai trò quản trị").into());
    }
    ensure_within(&state, &user, &req.role_ids, &req.warehouse_ids).await?;

    let mut tx = state.db.begin().await?;
    if had_admin && !has_admin {
        ensure_other_active_admin(&mut tx, id).await?;
    }
    let n = sqlx::query(
        "UPDATE users SET full_name = ?, email = ?, phone = ?, department_id = ?, avatar_file_id = ?, updated_by = ?,
                version = version + 1 WHERE id = ? AND version = ?",
    )
    .bind(&c.full_name)
    .bind(&c.email)
    .bind(&c.phone)
    .bind(req.department_id)
    .bind(req.avatar_file_id)
    .bind(user.id)
    .bind(id)
    .bind(before.user.version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Người dùng đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    set_links(&mut tx, id, &req.role_ids, &req.warehouse_ids).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "admin",
        "user",
        id,
        Some(&before.user.username),
        Some(json!({ "full_name": before.user.full_name, "email": before.user.email, "phone": before.user.phone,
            "department_id": before.user.department_id, "avatar_file_id": before.user.avatar_file_id,
            "role_ids": before.role_ids, "warehouse_ids": before.warehouse_ids })),
        Some(json!({ "full_name": c.full_name, "email": c.email, "phone": c.phone, "department_id": req.department_id,
            "avatar_file_id": req.avatar_file_id, "role_ids": req.role_ids, "warehouse_ids": req.warehouse_ids })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn set_status(state: &AppState, user: &AuthUser, id: u64, lock: bool) -> ApiResult<Json<Value>> {
    user.require("admin.user.lock")?;
    if lock && id == user.id {
        return Err(AppError::business("SELF_LOCK", "Không thể tự khoá tài khoản của mình").into());
    }
    guard_admin_target(state, user, id).await?;
    let username = username_of(state, id).await?;
    let mut tx = state.db.begin().await?;
    if lock {
        if target_is_admin(state, id).await? {
            ensure_other_active_admin(&mut tx, id).await?;
        }
        sqlx::query("UPDATE users SET status = 'LOCKED', version = version + 1, updated_by = ? WHERE id = ?")
            .bind(user.id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::query(
            "UPDATE users SET status = 'ACTIVE', failed_login_count = 0, locked_until = NULL, version = version + 1, updated_by = ?
              WHERE id = ?",
        )
        .bind(user.id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    log_change(
        &mut *tx,
        &user.actor,
        if lock { "LOCK" } else { "UNLOCK" },
        "admin",
        "user",
        id,
        Some(&username),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn lock(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    set_status(&state, &user, id, true).await
}

async fn unlock(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    set_status(&state, &user, id, false).await
}

#[derive(Deserialize)]
struct ResetReq {
    new_password: String,
}

/// Đặt lại mật khẩu: người dùng phải đổi ở lần đăng nhập kế tiếp; mọi phiên cũ bị đăng xuất.
async fn reset_password(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ResetReq>,
) -> ApiResult<Json<Value>> {
    user.require("admin.user.reset_password")?;
    guard_admin_target(&state, &user, id).await?;
    settings::password_policy(&state).await?.check("new_password", &req.new_password)?;
    let hash = hash_password(&req.new_password)?;
    let username = username_of(&state, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_count = 0, locked_until = NULL,
                version = version + 1, updated_by = ? WHERE id = ?",
    )
    .bind(hash)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(&mut *tx, &user.actor, "RESET_PASSWORD", "admin", "user", id, Some(&username), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Serialize, sqlx::FromRow)]
struct SessionRow {
    id: u64,
    ip: Option<String>,
    user_agent: Option<String>,
    created_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
}

/// Phiên đang hoạt động = refresh token chưa thu hồi, chưa hết hạn. Refresh token xoay vòng
/// mỗi lần làm mới, nên `created_at` là lần làm mới gần nhất của phiên đó.
async fn sessions(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
) -> ApiResult<Json<Vec<SessionRow>>> {
    user.require("admin.user.view")?;
    let rows = sqlx::query_as::<_, SessionRow>(
        "SELECT id, ip, user_agent, created_at, expires_at FROM refresh_tokens
          WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3) ORDER BY created_at DESC",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

/// Buộc đăng xuất mọi phiên: thu hồi mọi refresh token và tăng version để access token đang dùng hết hiệu lực ngay.
async fn logout_all(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("admin.user.logout")?;
    guard_admin_target(&state, &user, id).await?;
    let username = username_of(&state, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE users SET version = version + 1, updated_by = ? WHERE id = ?")
        .bind(user.id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let revoked =
        sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL")
            .bind(id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    log_change(
        &mut *tx,
        &user.actor,
        "FORCE_LOGOUT",
        "admin",
        "user",
        id,
        Some(&username),
        None,
        Some(json!({ "revoked_sessions": revoked })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "revoked_sessions": revoked })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn actor(perms: &[&str], scope: DataScope, warehouses: &[u64]) -> Authz {
        Authz {
            roles: vec!["KHO".into()],
            permissions: perms.iter().map(|p| p.to_string()).collect(),
            data_scope: scope,
            warehouse_ids: warehouses.to_vec(),
        }
    }

    fn set(perms: &[&str]) -> HashSet<String> {
        perms.iter().map(|p| p.to_string()).collect()
    }

    #[test]
    fn within_own_power_is_allowed() {
        let a = actor(&["admin.user.update", "stock.doc.view"], DataScope::Warehouse, &[1, 2]);
        assert!(!exceeds(&a, &set(&["stock.doc.view"]), DataScope::Warehouse, &[2]));
        assert!(!exceeds(&a, &set(&[]), DataScope::Own, &[]));
    }

    #[test]
    fn extra_permission_is_rejected() {
        let a = actor(&["admin.user.update"], DataScope::All, &[]);
        assert!(exceeds(&a, &set(&["accounting.journal.post"]), DataScope::Own, &[]));
    }

    #[test]
    fn wider_scope_is_rejected() {
        let a = actor(&["admin.user.update"], DataScope::Warehouse, &[1]);
        assert!(exceeds(&a, &set(&[]), DataScope::All, &[]));
    }

    #[test]
    fn foreign_warehouse_is_rejected_unless_scope_all() {
        let a = actor(&["admin.user.update"], DataScope::Warehouse, &[1]);
        assert!(exceeds(&a, &set(&[]), DataScope::Warehouse, &[1, 3]));
        let all = actor(&["admin.user.update"], DataScope::All, &[]);
        assert!(!exceeds(&all, &set(&[]), DataScope::Warehouse, &[3]));
    }
}
