//! Xác thực (JWT access token) và phân quyền theo mã quyền + phạm vi dữ liệu.

use std::collections::HashSet;

use axum::extract::{FromRequestParts, OriginalUri};
use axum::http::header::{AUTHORIZATION, USER_AGENT};
use axum::http::request::Parts;
use miho_core::audit::Actor;
use miho_core::AppError;
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use tower_http::request_id::RequestId;

use crate::error::ApiError;
use crate::middleware::{hit, ClientIp};
use crate::state::AppState;

/// Phạm vi dữ liệu: ALL (toàn bộ) > WAREHOUSE (kho được gán) > OWN (KH/đơn mình phụ trách).
/// Người có nhiều vai trò lấy phạm vi rộng nhất.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum DataScope {
    Own,
    Warehouse,
    All,
}

impl DataScope {
    pub fn parse(s: &str) -> Self {
        match s {
            "ALL" => Self::All,
            "WAREHOUSE" => Self::Warehouse,
            _ => Self::Own,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Authz {
    pub roles: Vec<String>,
    pub permissions: HashSet<String>,
    pub data_scope: DataScope,
    pub warehouse_ids: Vec<u64>,
}

impl Authz {
    pub async fn load(state: &AppState, user_id: u64, ver: u32) -> Result<Self, AppError> {
        let key = format!("authz:{user_id}:{ver}");
        let mut conn = state.redis.clone();
        if let Ok(Some(cached)) = conn.get::<_, Option<String>>(&key).await {
            if let Ok(a) = serde_json::from_str(&cached) {
                return Ok(a);
            }
        }
        let roles: Vec<(String, String)> = sqlx::query_as(
            "SELECT r.code, r.data_scope FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?",
        )
        .bind(user_id)
        .fetch_all(&state.db)
        .await?;
        let permissions: Vec<(String,)> = sqlx::query_as(
            "SELECT DISTINCT p.code FROM user_roles ur
               JOIN role_permissions rp ON rp.role_id = ur.role_id
               JOIN permissions p ON p.id = rp.permission_id
              WHERE ur.user_id = ?",
        )
        .bind(user_id)
        .fetch_all(&state.db)
        .await?;
        let warehouses: Vec<(u64,)> = sqlx::query_as("SELECT warehouse_id FROM user_warehouses WHERE user_id = ?")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?;
        let authz = Self {
            data_scope: roles.iter().map(|(_, s)| DataScope::parse(s)).max().unwrap_or(DataScope::Own),
            roles: roles.into_iter().map(|(c, _)| c).collect(),
            permissions: permissions.into_iter().map(|(c,)| c).collect(),
            warehouse_ids: warehouses.into_iter().map(|(w,)| w).collect(),
        };
        if let Ok(s) = serde_json::to_string(&authz) {
            let _: redis::RedisResult<()> = conn.set_ex(&key, s, 300).await;
        }
        Ok(authz)
    }
}

/// Người dùng đã đăng nhập. Khi quyền / vai trò / kho của user thay đổi, tăng `users.version`
/// để token cũ hết hiệu lực (client tự gọi /auth/refresh lấy token mới với quyền mới).
#[derive(Clone, Debug)]
pub struct AuthUser {
    pub id: u64,
    pub username: String,
    pub authz: Authz,
    pub actor: Actor,
}

impl AuthUser {
    pub fn can(&self, code: &str) -> bool {
        self.authz.roles.iter().any(|r| r == "ADMIN") || self.authz.permissions.contains(code)
    }

    pub fn require(&self, code: &str) -> Result<(), ApiError> {
        if self.can(code) {
            Ok(())
        } else {
            Err(ApiError(AppError::Forbidden))
        }
    }
}

pub fn actor_from_parts(parts: &Parts, user_id: Option<u64>) -> Actor {
    Actor {
        user_id,
        ip: parts.extensions.get::<ClientIp>().map(|c| c.0.to_string()),
        user_agent: parts.headers.get(USER_AGENT).and_then(|v| v.to_str().ok()).map(str::to_string),
        request_id: parts
            .extensions
            .get::<RequestId>()
            .and_then(|r| r.header_value().to_str().ok())
            .map(str::to_string),
    }
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or(AppError::Unauthorized)?;
        let claims = state.jwt.verify(token)?;

        let row: Option<(String, u32, bool)> =
            sqlx::query_as("SELECT status, version, must_change_password FROM users WHERE id = ?")
                .bind(claims.sub)
                .fetch_optional(&state.db)
                .await?;
        let must_change = match row {
            Some((status, version, must_change)) if status == "ACTIVE" && version == claims.ver => must_change,
            _ => return Err(AppError::Unauthorized.into()),
        };
        // Tài khoản phải đổi mật khẩu thì chỉ được gọi nhóm /auth (me, đổi mật khẩu, đăng xuất).
        if must_change {
            let path = parts.extensions.get::<OriginalUri>().map(|u| u.0.path().to_string()).unwrap_or_default();
            if !path.starts_with("/api/v1/auth/") {
                return Err(AppError::business(
                    "PASSWORD_CHANGE_REQUIRED",
                    "Bạn cần đổi mật khẩu trước khi sử dụng hệ thống",
                )
                .into());
            }
        }

        let limit = state.rate.read().await.user_per_min;
        hit(state, &format!("rl:user:{}", claims.sub), limit, 60_000).await?;

        let authz = Authz::load(state, claims.sub, claims.ver).await?;
        Ok(Self { id: claims.sub, username: claims.username, authz, actor: actor_from_parts(parts, Some(claims.sub)) })
    }
}

/// Ngữ cảnh request chưa cần đăng nhập (IP, user-agent, request id) — dùng cho đăng nhập.
pub struct RequestCtx(pub Actor);

impl FromRequestParts<AppState> for RequestCtx {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _state: &AppState) -> Result<Self, Self::Rejection> {
        Ok(Self(actor_from_parts(parts, None)))
    }
}
