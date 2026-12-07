use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use miho_core::AppError;

use crate::error::ApiError;
use crate::state::AppState;

/// IP gốc của client. Chỉ tin header `X-Real-IP` khi kết nối đến từ reverse proxy
/// nằm trong dải TRUSTED_PROXY_CIDR (Nginx đã lấy IP từ CF-Connecting-IP của Cloudflare).
#[derive(Clone, Copy, Debug)]
pub struct ClientIp(pub IpAddr);

pub fn resolve_client_ip(state: &AppState, req: &Request) -> IpAddr {
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip())
        .unwrap_or(IpAddr::from([0, 0, 0, 0]));
    if state.trusted_proxy.contains(&peer) {
        if let Some(ip) = req
            .headers()
            .get("x-real-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<IpAddr>().ok())
        {
            return ip;
        }
    }
    peer
}

const WINDOW_SCRIPT: &str = r"
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {c, ttl}
";

/// Đếm theo cửa sổ cố định trên Redis. Trả về Err(TooManyRequests) khi vượt `limit`.
/// Nếu Redis lỗi thì cho qua (fail-open) và ghi cảnh báo, để hệ thống vẫn phục vụ được.
pub async fn hit(state: &AppState, key: &str, limit: u64, window_ms: u64) -> Result<(), AppError> {
    let mut conn = state.redis.clone();
    let res: redis::RedisResult<(u64, i64)> =
        redis::Script::new(WINDOW_SCRIPT).key(key).arg(window_ms).invoke_async(&mut conn).await;
    match res {
        Ok((count, ttl_ms)) if count > limit => {
            Err(AppError::TooManyRequests { retry_after: (ttl_ms.max(1000) as u64).div_ceil(1000) })
        }
        Ok(_) => Ok(()),
        Err(e) => {
            tracing::warn!(error = %e, key, "rate limit: Redis lỗi, tạm bỏ qua giới hạn");
            Ok(())
        }
    }
}

/// Middleware: xác định IP gốc + giới hạn tần suất theo IP cho mọi request API (trừ /health).
pub async fn ip_rate_limit(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let ip = resolve_client_ip(&state, &req);
    req.extensions_mut().insert(ClientIp(ip));
    if req.uri().path().ends_with("/health") {
        return next.run(req).await;
    }
    let limit = state.rate.read().await.ip_per_min;
    if let Err(e) = hit(&state, &format!("rl:ip:{ip}"), limit, 60_000).await {
        tracing::info!(%ip, "vượt giới hạn tần suất theo IP");
        return ApiError(e).into_response();
    }
    next.run(req).await
}
