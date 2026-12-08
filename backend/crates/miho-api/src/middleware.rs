use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use ipnet::IpNet;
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

/// Tăng bộ đếm cửa sổ cố định trên Redis, trả về (số lần trong cửa sổ, ms còn lại của cửa sổ).
/// Redis lỗi thì trả `None` (fail-open) và ghi cảnh báo, để hệ thống vẫn phục vụ được.
async fn count(state: &AppState, key: &str, window_ms: u64) -> Option<(u64, i64)> {
    let mut conn = state.redis.clone();
    let res: redis::RedisResult<(u64, i64)> =
        redis::Script::new(WINDOW_SCRIPT).key(key).arg(window_ms).invoke_async(&mut conn).await;
    match res {
        Ok(v) => Some(v),
        Err(e) => {
            tracing::warn!(error = %e, key, "rate limit: Redis lỗi, tạm bỏ qua giới hạn");
            None
        }
    }
}

fn secs(ttl_ms: i64) -> u64 {
    (ttl_ms.max(1000) as u64).div_ceil(1000)
}

/// Đếm theo cửa sổ cố định trên Redis. Trả về Err(TooManyRequests) khi vượt `limit`.
pub async fn hit(state: &AppState, key: &str, limit: u64, window_ms: u64) -> Result<(), AppError> {
    match count(state, key, window_ms).await {
        Some((c, ttl_ms)) if c > limit => Err(AppError::TooManyRequests { retry_after: secs(ttl_ms) }),
        _ => Ok(()),
    }
}

/// Loại quy tắc IP (bảng `ip_rules`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IpRuleKind {
    /// Chặn mọi request API (403).
    Blacklist,
    /// Bỏ qua giới hạn theo IP (giới hạn theo người dùng, đăng nhập, upload vẫn áp).
    Whitelist,
    /// Hạn mức theo IP riêng (vd IP văn phòng nhiều người dùng chung).
    Trusted,
}

impl IpRuleKind {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "BLACKLIST" => Some(Self::Blacklist),
            "WHITELIST" => Some(Self::Whitelist),
            "TRUSTED" => Some(Self::Trusted),
            _ => None,
        }
    }

    /// Thứ tự ưu tiên khi hai quy tắc cùng độ cụ thể: chặn > bỏ giới hạn > hạn mức riêng.
    fn rank(self) -> u8 {
        match self {
            Self::Blacklist => 0,
            Self::Whitelist => 1,
            Self::Trusted => 2,
        }
    }
}

#[derive(Clone, Debug)]
pub struct IpRule {
    pub net: IpNet,
    pub kind: IpRuleKind,
    pub limit_per_min: Option<u64>,
}

/// Nhận một IP (`1.2.3.4`) hoặc dải CIDR (`1.2.3.0/24`), trả về dải đã chuẩn hoá (bỏ bit host).
pub fn parse_cidr(s: &str) -> Option<IpNet> {
    let s = s.trim();
    if let Ok(ip) = s.parse::<IpAddr>() {
        return Some(IpNet::from(ip));
    }
    s.parse::<IpNet>().ok().map(|n| n.trunc())
}

/// Quy tắc áp cho `ip`: dải cụ thể nhất (prefix dài nhất) chứa IP thắng; cùng độ dài thì theo `rank`.
pub fn effective_rule(ip: IpAddr, rules: &[IpRule]) -> Option<&IpRule> {
    rules
        .iter()
        .filter(|r| r.net.contains(&ip))
        .min_by_key(|r| (std::cmp::Reverse(r.net.prefix_len()), r.kind.rank()))
}

/// 403 theo RFC 7807, mã `IP_BLOCKED`.
fn blocked() -> Response {
    let body = serde_json::json!({
        "type": "https://miho/errors/ip_blocked",
        "title": "Địa chỉ IP của bạn bị chặn truy cập hệ thống",
        "status": 403,
        "code": "IP_BLOCKED",
    });
    let mut res = (StatusCode::FORBIDDEN, axum::Json(body)).into_response();
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/problem+json"));
    res
}

fn rate_headers(res: &mut Response, limit: u64, used: u64, ttl_ms: i64) {
    let h = res.headers_mut();
    for (name, v) in [
        ("x-ratelimit-limit", limit),
        ("x-ratelimit-remaining", limit.saturating_sub(used)),
        ("x-ratelimit-reset", secs(ttl_ms)),
    ] {
        h.insert(name, HeaderValue::from(v));
    }
}

/// Middleware: xác định IP gốc, áp quy tắc IP và giới hạn tần suất theo IP cho mọi request API (trừ /health).
/// Header `X-RateLimit-*` phản ánh hạn mức theo IP (IP được bỏ giới hạn thì không có).
pub async fn ip_rate_limit(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let ip = resolve_client_ip(&state, &req);
    req.extensions_mut().insert(ClientIp(ip));
    if req.uri().path().ends_with("/health") {
        return next.run(req).await;
    }
    let rule = effective_rule(ip, &state.ip_rules.read().await).cloned();
    let limit = match rule {
        Some(IpRule { kind: IpRuleKind::Blacklist, .. }) => {
            tracing::info!(%ip, "IP bị chặn theo quy tắc IP");
            return blocked();
        }
        Some(IpRule { kind: IpRuleKind::Whitelist, .. }) => return next.run(req).await,
        Some(IpRule { kind: IpRuleKind::Trusted, limit_per_min: Some(l), .. }) => l,
        _ => state.rate.read().await.ip_per_min,
    };
    let Some((used, ttl_ms)) = count(&state, &format!("rl:ip:{ip}"), 60_000).await else {
        return next.run(req).await;
    };
    let mut res = if used > limit {
        tracing::info!(%ip, "vượt giới hạn tần suất theo IP");
        ApiError(AppError::TooManyRequests { retry_after: secs(ttl_ms) }).into_response()
    } else {
        next.run(req).await
    };
    rate_headers(&mut res, limit, used, ttl_ms);
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(cidr: &str, kind: IpRuleKind) -> IpRule {
        IpRule { net: parse_cidr(cidr).unwrap(), kind, limit_per_min: None }
    }

    #[test]
    fn cidr() {
        assert_eq!(parse_cidr("1.2.3.4").unwrap().to_string(), "1.2.3.4/32");
        assert_eq!(parse_cidr(" 10.0.5.7/16 ").unwrap().to_string(), "10.0.0.0/16");
        assert_eq!(parse_cidr("2001:db8::1").unwrap().to_string(), "2001:db8::1/128");
        assert!(parse_cidr("1.2.3").is_none());
        assert!(parse_cidr("1.2.3.4/33").is_none());
        assert!(parse_cidr("").is_none());
    }

    #[test]
    fn most_specific_wins() {
        let rules = vec![
            rule("10.0.0.0/8", IpRuleKind::Blacklist),
            rule("10.1.0.0/16", IpRuleKind::Trusted),
            rule("10.1.2.3", IpRuleKind::Whitelist),
        ];
        let kind = |ip: &str| effective_rule(ip.parse().unwrap(), &rules).map(|r| r.kind);
        assert_eq!(kind("10.9.9.9"), Some(IpRuleKind::Blacklist));
        assert_eq!(kind("10.1.9.9"), Some(IpRuleKind::Trusted));
        assert_eq!(kind("10.1.2.3"), Some(IpRuleKind::Whitelist));
        assert_eq!(kind("11.0.0.1"), None);
    }

    #[test]
    fn same_prefix_blacklist_first() {
        let rules = vec![rule("1.2.3.0/24", IpRuleKind::Trusted), rule("1.2.3.0/24", IpRuleKind::Whitelist), rule("1.2.3.0/24", IpRuleKind::Blacklist)];
        assert_eq!(effective_rule("1.2.3.9".parse().unwrap(), &rules).unwrap().kind, IpRuleKind::Blacklist);
        let rules = &rules[..2];
        assert_eq!(effective_rule("1.2.3.9".parse().unwrap(), rules).unwrap().kind, IpRuleKind::Whitelist);
    }
}
