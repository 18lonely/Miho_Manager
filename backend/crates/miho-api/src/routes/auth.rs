use std::sync::OnceLock;

use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use axum_extra::extract::cookie::{Cookie, SameSite};
use axum_extra::extract::CookieJar;
use chrono::{Duration, NaiveDateTime, Utc};
use miho_core::audit::{self, ActivityEntry, Actor};
use miho_core::security::{csrf_token, csrf_valid, hash_password, random_token, sha256_hex, verify_password};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::auth::{AuthUser, Authz, DataScope, RequestCtx};
use crate::error::ApiResult;
use crate::middleware::hit;
use crate::notify::{self, Note, Scope};
use crate::routes::files::signed_url;
use crate::routes::settings;
use crate::state::AppState;

const REFRESH_COOKIE: &str = "miho_rt";
const COOKIE_PATH: &str = "/api/v1/auth";
/// Cookie CSRF (không HttpOnly để giao diện đọc được), gửi lại trong header `X-CSRF-Token`
/// khi làm mới phiên / đăng xuất — hai thao tác chỉ xác thực bằng cookie refresh token.
const CSRF_COOKIE: &str = "miho_csrf";
const CSRF_HEADER: &str = "x-csrf-token";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/login", post(login))
        .route("/refresh", post(refresh))
        .route("/logout", post(logout))
        .route("/me", get(me))
        .route("/change-password", post(change_password))
        .route("/forgot-password", post(forgot_password))
}

#[derive(Deserialize)]
struct LoginReq {
    username: String,
    password: String,
}

#[derive(Serialize)]
struct UserInfo {
    id: u64,
    username: String,
    full_name: String,
    avatar_url: Option<String>,
    must_change_password: bool,
    roles: Vec<String>,
    permissions: Vec<String>,
    data_scope: DataScope,
    warehouse_ids: Vec<u64>,
}

#[derive(Serialize)]
struct TokenRes {
    access_token: String,
    token_type: &'static str,
    expires_in: i64,
    user: UserInfo,
}

const LOGIN_FAILED: &str = "Tên đăng nhập hoặc mật khẩu không đúng";

/// Hash giả để so sánh khi username không tồn tại, tránh lộ thông tin qua thời gian phản hồi.
fn dummy_hash() -> &'static str {
    static H: OnceLock<String> = OnceLock::new();
    H.get_or_init(|| hash_password("dummy-password-0").unwrap_or_default())
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: u64,
    username: String,
    full_name: String,
    password_hash: String,
    status: String,
    must_change_password: bool,
    failed_login_count: i32,
    locked_until: Option<NaiveDateTime>,
    version: u32,
    avatar_file_id: Option<u64>,
}

async fn find_user(state: &AppState, by: &str, value: &str) -> ApiResult<Option<UserRow>> {
    let sql = format!(
        "SELECT id, username, full_name, password_hash, status, must_change_password, failed_login_count,
                locked_until, version, avatar_file_id FROM users WHERE {by} = ?"
    );
    Ok(sqlx::query_as::<_, UserRow>(&sql).bind(value).fetch_optional(&state.db).await?)
}

async fn issue_tokens(
    state: &AppState,
    jar: CookieJar,
    user: &UserRow,
    actor: &Actor,
) -> ApiResult<(CookieJar, Json<TokenRes>)> {
    let access = state.jwt.issue(user.id, &user.username, user.version)?;
    let refresh = random_token();
    let days = state.cfg.refresh_token_days;
    sqlx::query(
        "INSERT INTO refresh_tokens (user_id, token_hash, ip, user_agent, expires_at)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3) + INTERVAL ? DAY)",
    )
    .bind(user.id)
    .bind(sha256_hex(&refresh))
    .bind(&actor.ip)
    .bind(actor.user_agent.as_deref().map(|s| s.chars().take(512).collect::<String>()))
    .bind(days)
    .execute(&state.db)
    .await?;

    let csrf = Cookie::build((CSRF_COOKIE, csrf_token(&state.cfg.jwt_secret, &refresh)))
        .path("/")
        .secure(true)
        .same_site(SameSite::Strict)
        .max_age(time_days(days))
        .build();
    let cookie = Cookie::build((REFRESH_COOKIE, refresh))
        .path(COOKIE_PATH)
        .http_only(true)
        .secure(true)
        .same_site(SameSite::Strict)
        .max_age(time_days(days))
        .build();

    let authz = Authz::load(state, user.id, user.version).await?;
    let mut permissions: Vec<String> = authz.permissions.iter().cloned().collect();
    permissions.sort();
    Ok((
        jar.add(cookie).add(csrf),
        Json(TokenRes {
            access_token: access,
            token_type: "Bearer",
            expires_in: state.jwt.ttl_seconds(),
            user: UserInfo {
                id: user.id,
                username: user.username.clone(),
                full_name: user.full_name.clone(),
                avatar_url: user.avatar_file_id.map(|id| signed_url(state, id)),
                must_change_password: user.must_change_password,
                roles: authz.roles,
                permissions,
                data_scope: authz.data_scope,
                warehouse_ids: authz.warehouse_ids,
            },
        }),
    ))
}

fn time_days(days: i64) -> time::Duration {
    time::Duration::days(days)
}

/// Header `X-CSRF-Token` phải khớp refresh token trong cookie (xem `security::csrf_token`).
fn check_csrf(state: &AppState, headers: &HeaderMap, refresh_token: &str) -> ApiResult<()> {
    let sent = headers.get(CSRF_HEADER).and_then(|v| v.to_str().ok()).unwrap_or("");
    if !csrf_valid(&state.cfg.jwt_secret, refresh_token, sent) {
        return Err(AppError::business("CSRF_INVALID", "Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại").into());
    }
    Ok(())
}

async fn login(
    State(state): State<AppState>,
    RequestCtx(actor): RequestCtx,
    jar: CookieJar,
    Json(req): Json<LoginReq>,
) -> ApiResult<(CookieJar, Json<TokenRes>)> {
    let settings = state.rate.read().await.clone();
    let ip = actor.ip.clone().unwrap_or_default();
    let username = req.username.trim().to_lowercase();
    // Văn phòng thường dùng chung 1 IP công cộng: giới hạn chặt theo IP + tài khoản,
    // và một ngưỡng rộng hơn (gấp 5) theo IP để chống dò mật khẩu hàng loạt.
    let key_user: String = username.chars().take(64).collect();
    hit(&state, &format!("rl:login:{ip}:{key_user}"), settings.login_per_15min, 15 * 60_000).await?;
    hit(&state, &format!("rl:login:{ip}"), settings.login_per_15min * 5, 15 * 60_000).await?;

    let Some(user) = find_user(&state, "username", &username).await? else {
        let _ = verify_password(&req.password, dummy_hash());
        return Err(AppError::BadRequest(LOGIN_FAILED.into()).into());
    };

    let now = Utc::now().naive_utc();
    if user.status != "ACTIVE" {
        return Err(AppError::business("ACCOUNT_LOCKED", "Tài khoản đã bị khoá, vui lòng liên hệ quản trị").into());
    }
    if let Some(until) = user.locked_until.filter(|u| *u > now) {
        let mins = (until - now).num_minutes() + 1;
        return Err(AppError::business(
            "ACCOUNT_TEMP_LOCKED",
            format!("Tài khoản tạm khoá do nhập sai mật khẩu nhiều lần, thử lại sau {mins} phút"),
        )
        .into());
    }

    if !verify_password(&req.password, &user.password_hash) {
        let failures = user.failed_login_count + 1;
        if failures >= settings.lockout_after_failures {
            sqlx::query("UPDATE users SET failed_login_count = 0, locked_until = ? WHERE id = ?")
                .bind(now + Duration::minutes(settings.lockout_minutes))
                .bind(user.id)
                .execute(&state.db)
                .await?;
        } else {
            sqlx::query("UPDATE users SET failed_login_count = ? WHERE id = ?")
                .bind(failures)
                .bind(user.id)
                .execute(&state.db)
                .await?;
        }
        let a = Actor { user_id: Some(user.id), ..actor.clone() };
        audit::log(
            &state.db,
            &a,
            ActivityEntry {
                action: "LOGIN_FAILED",
                module: "auth",
                entity_type: Some("user"),
                entity_id: Some(user.id),
                entity_code: Some(&user.username),
                before: None,
                after: Some(json!({ "failures": failures })),
            },
        )
        .await?;
        return Err(AppError::BadRequest(LOGIN_FAILED.into()).into());
    }

    sqlx::query(
        "UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(3) WHERE id = ?",
    )
    .bind(user.id)
    .execute(&state.db)
    .await?;
    let a = Actor { user_id: Some(user.id), ..actor.clone() };
    audit::log(
        &state.db,
        &a,
        ActivityEntry {
            action: "LOGIN",
            module: "auth",
            entity_type: Some("user"),
            entity_id: Some(user.id),
            entity_code: Some(&user.username),
            before: None,
            after: None,
        },
    )
    .await?;
    issue_tokens(&state, jar, &user, &a).await
}

/// Đổi refresh token (xoay vòng). Nếu token đã bị thu hồi mà vẫn được dùng lại
/// (dấu hiệu bị đánh cắp) thì thu hồi toàn bộ phiên của user đó.
async fn refresh(
    State(state): State<AppState>,
    RequestCtx(actor): RequestCtx,
    headers: HeaderMap,
    jar: CookieJar,
) -> ApiResult<(CookieJar, Json<TokenRes>)> {
    let token = jar.get(REFRESH_COOKIE).map(|c| c.value().to_string()).ok_or(AppError::Unauthorized)?;
    check_csrf(&state, &headers, &token)?;
    let hash = sha256_hex(&token);
    let row: Option<(u64, u64, Option<NaiveDateTime>, NaiveDateTime)> =
        sqlx::query_as("SELECT id, user_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = ?")
            .bind(&hash)
            .fetch_optional(&state.db)
            .await?;
    let Some((token_id, user_id, revoked_at, expires_at)) = row else {
        return Err(AppError::Unauthorized.into());
    };
    if revoked_at.is_some() {
        sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL")
            .bind(user_id)
            .execute(&state.db)
            .await?;
        tracing::warn!(user_id, "refresh token đã thu hồi bị dùng lại — thu hồi toàn bộ phiên");
        return Err(AppError::Unauthorized.into());
    }
    if expires_at <= Utc::now().naive_utc() {
        return Err(AppError::Unauthorized.into());
    }
    let user = find_user(&state, "id", &user_id.to_string()).await?.ok_or(AppError::Unauthorized)?;
    if user.status != "ACTIVE" {
        return Err(AppError::Unauthorized.into());
    }
    // Thu hồi có điều kiện: hai request cùng token chạy song song thì chỉ một bên được cấp token mới.
    let claimed =
        sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND revoked_at IS NULL")
            .bind(token_id)
            .execute(&state.db)
            .await?
            .rows_affected();
    if claimed == 0 {
        return Err(AppError::Unauthorized.into());
    }
    let a = Actor { user_id: Some(user.id), ..actor };
    issue_tokens(&state, jar, &user, &a).await
}

#[derive(Deserialize)]
struct ForgotReq {
    username: String,
    #[serde(default)]
    note: Option<String>,
}

const FORGOT_SENT: &str = "Đã gửi yêu cầu tới quản trị. Quản trị sẽ đặt mật khẩu tạm và báo lại cho bạn.";

/// Quên mật khẩu: không gửi email; báo trong app cho người có quyền `admin.user.reset_password` (và ADMIN) để
/// đặt lại mật khẩu tạm trên màn Người dùng. Tài khoản quản trị chỉ báo cho ADMIN (chỉ ADMIN đặt lại được).
/// Luôn trả cùng một câu (không lộ tài khoản có tồn tại hay không); mỗi tài khoản chỉ báo 1 lần / 15 phút.
async fn forgot_password(
    State(state): State<AppState>,
    RequestCtx(actor): RequestCtx,
    Json(req): Json<ForgotReq>,
) -> ApiResult<Json<serde_json::Value>> {
    let ip = actor.ip.clone().unwrap_or_default();
    hit(&state, &format!("rl:forgot:{ip}"), 5, 15 * 60_000).await?;
    let note = req.note.map(|n| n.trim().chars().take(255).collect::<String>()).filter(|n| !n.is_empty());
    let username = req.username.trim().to_lowercase();
    let done = Json(json!({ "ok": true, "message": FORGOT_SENT }));
    let Some(user) = find_user(&state, "username", &username).await? else {
        return Ok(done);
    };
    if hit(&state, &format!("rl:forgot:user:{}", user.id), 1, 15 * 60_000).await.is_err() {
        return Ok(done);
    }
    let mut tx = state.db.begin().await?;
    let (is_admin,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.code = 'ADMIN')",
    )
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;
    let users = if is_admin {
        let rows: Vec<(u64,)> = sqlx::query_as(
            "SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
              WHERE r.code = 'ADMIN' AND u.status = 'ACTIVE' AND u.id <> ?",
        )
        .bind(user.id)
        .fetch_all(&mut *tx)
        .await?;
        rows.into_iter().map(|(id,)| id).collect()
    } else {
        notify::recipients(&mut tx, "admin.user.reset_password", Scope::Company, true, Some(user.id)).await?
    };
    let mut body = format!("Gửi từ IP {ip}.");
    if user.status != "ACTIVE" {
        body.push_str(" Tài khoản đang bị khoá.");
    }
    if let Some(n) = &note {
        body.push_str(&format!(" Ghi chú: {n}"));
    }
    let note_msg = Note {
        kind: "PASSWORD_RESET_REQUEST",
        title: format!("Yêu cầu đặt lại mật khẩu: {} ({})", user.username, user.full_name),
        body: Some(body),
        link: Some(format!("/admin/users?open={}", user.id)),
    };
    let sent = notify::send(&mut tx, users, &note_msg).await?;
    let a = Actor { user_id: Some(user.id), ..actor };
    audit::log(
        &mut *tx,
        &a,
        ActivityEntry {
            action: "FORGOT_PASSWORD",
            module: "auth",
            entity_type: Some("user"),
            entity_id: Some(user.id),
            entity_code: Some(&user.username),
            before: None,
            after: Some(json!({ "note": note, "notified": sent.len() })),
        },
    )
    .await?;
    tx.commit().await?;
    notify::publish(&state, &sent).await;
    Ok(done)
}

async fn logout(
    State(state): State<AppState>,
    RequestCtx(actor): RequestCtx,
    headers: HeaderMap,
    jar: CookieJar,
) -> ApiResult<(CookieJar, Json<serde_json::Value>)> {
    if let Some(c) = jar.get(REFRESH_COOKIE) {
        check_csrf(&state, &headers, c.value())?;
        let row: Option<(u64,)> = sqlx::query_as("SELECT user_id FROM refresh_tokens WHERE token_hash = ?")
            .bind(sha256_hex(c.value()))
            .fetch_optional(&state.db)
            .await?;
        sqlx::query(
            "UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE token_hash = ? AND revoked_at IS NULL",
        )
        .bind(sha256_hex(c.value()))
        .execute(&state.db)
        .await?;
        if let Some((uid,)) = row {
            let a = Actor { user_id: Some(uid), ..actor };
            audit::log(
                &state.db,
                &a,
                ActivityEntry {
                    action: "LOGOUT",
                    module: "auth",
                    entity_type: Some("user"),
                    entity_id: Some(uid),
                    entity_code: None,
                    before: None,
                    after: None,
                },
            )
            .await?;
        }
    }
    let removal = Cookie::build((REFRESH_COOKIE, "")).path(COOKIE_PATH).build();
    let csrf_removal = Cookie::build((CSRF_COOKIE, "")).path("/").build();
    Ok((jar.remove(removal).remove(csrf_removal), Json(json!({ "ok": true }))))
}

async fn me(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<UserInfo>> {
    let row: (String, bool, Option<u64>) =
        sqlx::query_as("SELECT full_name, must_change_password, avatar_file_id FROM users WHERE id = ?")
            .bind(user.id)
            .fetch_one(&state.db)
            .await?;
    let mut permissions: Vec<String> = user.authz.permissions.iter().cloned().collect();
    permissions.sort();
    Ok(Json(UserInfo {
        id: user.id,
        username: user.username,
        full_name: row.0,
        avatar_url: row.2.map(|id| signed_url(&state, id)),
        must_change_password: row.1,
        roles: user.authz.roles,
        permissions,
        data_scope: user.authz.data_scope,
        warehouse_ids: user.authz.warehouse_ids,
    }))
}

#[derive(Deserialize)]
struct ChangePasswordReq {
    current_password: String,
    new_password: String,
}

/// Đổi mật khẩu: thu hồi mọi refresh token và tăng version (đăng xuất các thiết bị khác).
async fn change_password(
    State(state): State<AppState>,
    user: AuthUser,
    jar: CookieJar,
    Json(req): Json<ChangePasswordReq>,
) -> ApiResult<(CookieJar, Json<TokenRes>)> {
    let row = find_user(&state, "id", &user.id.to_string()).await?.ok_or(AppError::Unauthorized)?;
    if !verify_password(&req.current_password, &row.password_hash) {
        return Err(AppError::field("current_password", "Mật khẩu hiện tại không đúng").into());
    }
    if req.current_password == req.new_password {
        return Err(AppError::field("new_password", "Mật khẩu mới phải khác mật khẩu hiện tại").into());
    }
    settings::password_policy(&state).await?.check("new_password", &req.new_password)?;
    let hash = hash_password(&req.new_password)?;

    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE users SET password_hash = ?, must_change_password = 0, version = version + 1 WHERE id = ?")
        .bind(&hash)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    audit::log(
        &mut *tx,
        &user.actor,
        ActivityEntry {
            action: "CHANGE_PASSWORD",
            module: "auth",
            entity_type: Some("user"),
            entity_id: Some(user.id),
            entity_code: Some(&user.username),
            before: None,
            after: None,
        },
    )
    .await?;
    tx.commit().await?;

    let fresh = find_user(&state, "id", &user.id.to_string()).await?.ok_or(AppError::Unauthorized)?;
    issue_tokens(&state, jar, &fresh, &user.actor).await
}
