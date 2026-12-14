//! Header `Idempotency-Key` cho request POST (chống tạo trùng chứng từ khi bấm 2 lần / gửi lại sau lỗi mạng).
//!
//! Khoá lưu trên Redis theo người dùng (`idem:{user}:{key}`): lần đầu đánh dấu "đang xử lý", xong mà thành công (2xx)
//! thì lưu phản hồi 24 giờ để trả lại y nguyên cho request trùng khoá; không thành công thì xoá khoá để gửi lại được.

use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use miho_core::AppError;
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};

use crate::error::ApiError;
use crate::state::AppState;

/// Thời gian giữ phản hồi đã lưu.
const DONE_TTL_SECS: u64 = 24 * 3600;
/// Thời gian giữ dấu "đang xử lý" (dài hơn mọi request), để request bị đứt giữa chừng không khoá mãi.
const PENDING_TTL_SECS: u64 = 300;
/// Phản hồi lớn hơn thì không lưu (phản hồi tạo chứng từ chỉ vài KB).
const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize)]
struct Entry {
    /// `POST /api/v1/...` của request đầu tiên dùng khoá.
    target: String,
    /// `None` = đang xử lý.
    done: Option<Saved>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Saved {
    status: u16,
    content_type: Option<String>,
    body: String,
}

/// Khoá hợp lệ: 8–100 ký tự chữ, số, `-`, `_` (vd UUID).
fn valid_key(k: &str) -> bool {
    (8..=100).contains(&k.len()) && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Xử lý request trùng khoá với bản ghi đã có trên Redis.
fn replay(entry: Option<Entry>, target: &str) -> Response {
    let Some(entry) = entry else {
        // Khoá vừa bị xoá (request đầu lỗi) giữa hai lệnh Redis: coi như đang xử lý, client gửi lại.
        return ApiError(AppError::Retry("Yêu cầu trước đó đang được xử lý, vui lòng thử lại".into())).into_response();
    };
    if entry.target != target {
        return ApiError(AppError::business(
            "IDEMPOTENCY_KEY_REUSED",
            "Idempotency-Key đã được dùng cho một yêu cầu khác",
        ))
        .into_response();
    }
    let Some(saved) = entry.done else {
        return ApiError(AppError::Retry("Yêu cầu trước đó đang được xử lý, vui lòng chờ trong giây lát".into()))
            .into_response();
    };
    let mut res = Response::new(Body::from(saved.body));
    *res.status_mut() = StatusCode::from_u16(saved.status).unwrap_or(StatusCode::OK);
    if let Some(ct) = saved.content_type.and_then(|c| HeaderValue::from_str(&c).ok()) {
        res.headers_mut().insert(CONTENT_TYPE, ct);
    }
    res.headers_mut().insert("idempotent-replayed", HeaderValue::from_static("true"));
    res
}

/// Phản hồi lưu thay cho phản hồi thành công quá lớn: lần gửi lại nhận 409 báo yêu cầu đã xử lý xong.
async fn done_too_large() -> Option<Saved> {
    let res = ApiError(AppError::Conflict("Yêu cầu này đã được xử lý xong; tải lại trang để xem kết quả".into()))
        .into_response();
    let (parts, body) = res.into_parts();
    let bytes = to_bytes(body, MAX_BODY).await.ok()?;
    Some(Saved {
        status: parts.status.as_u16(),
        content_type: parts.headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(str::to_string),
        body: String::from_utf8(bytes.to_vec()).ok()?,
    })
}

/// Middleware: chỉ áp cho POST có header `Idempotency-Key` và access token hợp lệ (không có token thì để handler trả 401).
/// Redis lỗi thì bỏ qua (fail-open) như rate limit.
pub async fn idempotency(State(state): State<AppState>, req: Request, next: Next) -> Response {
    if req.method() != Method::POST {
        return next.run(req).await;
    }
    let Some(raw) = req.headers().get("idempotency-key") else {
        return next.run(req).await;
    };
    let key = match raw.to_str() {
        Ok(k) if valid_key(k.trim()) => k.trim().to_string(),
        _ => {
            return ApiError(AppError::BadRequest(
                "Idempotency-Key không hợp lệ (8–100 ký tự chữ, số, '-', '_')".into(),
            ))
            .into_response()
        }
    };
    let claims = req
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .and_then(|t| state.jwt.verify(t).ok());
    let Some(claims) = claims else {
        return next.run(req).await;
    };
    let rkey = format!("idem:{}:{key}", claims.sub);
    let target = format!("POST {}", req.uri().path());
    let mut conn = state.redis.clone();

    let pending = serde_json::to_string(&Entry { target: target.clone(), done: None }).unwrap_or_default();
    let claimed: redis::RedisResult<bool> = redis::cmd("SET")
        .arg(&rkey)
        .arg(&pending)
        .arg("NX")
        .arg("EX")
        .arg(PENDING_TTL_SECS)
        .query_async::<Option<String>>(&mut conn)
        .await
        .map(|r| r.is_some());
    match claimed {
        Err(e) => {
            tracing::warn!(error = %e, "idempotency: Redis lỗi, tạm bỏ qua");
            return next.run(req).await;
        }
        Ok(false) => {
            let stored: Option<String> = conn.get(&rkey).await.unwrap_or(None);
            return replay(stored.and_then(|s| serde_json::from_str(&s).ok()), &target);
        }
        Ok(true) => {}
    }

    let res = next.run(req).await;
    if !res.status().is_success() {
        let _: redis::RedisResult<()> = conn.del(&rkey).await;
        return res;
    }
    let (parts, body) = res.into_parts();
    // Đọc hết phản hồi (handler đã dựng xong trong bộ nhớ): giới hạn ở đây mà vượt thì trả 500 dù chứng từ đã commit
    // (vd kết quả import nhiều dòng), người dùng gửi lại sẽ ghi trùng.
    let bytes = match to_bytes(body, usize::MAX).await {
        Ok(b) => b,
        Err(e) => {
            let _: redis::RedisResult<()> = conn.del(&rkey).await;
            return ApiError(AppError::Internal(anyhow::anyhow!("idempotency: không đọc được phản hồi: {e}")))
                .into_response();
        }
    };
    let saved = match std::str::from_utf8(&bytes) {
        Ok(body) if bytes.len() <= MAX_BODY => Some(Saved {
            status: parts.status.as_u16(),
            content_type: parts.headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(str::to_string),
            body: body.to_string(),
        }),
        // Phản hồi quá lớn để lưu (hoặc không phải văn bản): vẫn đánh dấu đã xong, gửi lại thì báo đã xử lý thay vì chạy lại handler.
        _ => done_too_large().await,
    };
    let saved = saved.map(|done| Entry { target, done: Some(done) });
    let stored = match saved.and_then(|e| serde_json::to_string(&e).ok()) {
        Some(s) => conn.set_ex::<_, _, ()>(&rkey, s, DONE_TTL_SECS).await,
        None => conn.del::<_, ()>(&rkey).await,
    };
    if let Err(e) = stored {
        tracing::warn!(error = %e, "idempotency: không lưu được phản hồi");
    }
    Response::from_parts(parts, Body::from(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_format() {
        assert!(valid_key("3f2b8c1e-9d4a-4b6e-8f00-123456789abc"));
        assert!(valid_key("abc_DEF-12"));
        assert!(!valid_key("short"));
        assert!(!valid_key("có dấu cách 123"));
        assert!(!valid_key(&"a".repeat(101)));
    }

    #[test]
    fn replay_cases() {
        let t = "POST /api/v1/sales-orders";
        assert_eq!(replay(None, t).status(), StatusCode::CONFLICT);
        let pending = Entry { target: t.into(), done: None };
        assert_eq!(replay(Some(pending), t).status(), StatusCode::CONFLICT);
        let other = Entry { target: "POST /api/v1/expenses".into(), done: None };
        assert_eq!(replay(Some(other), t).status(), StatusCode::UNPROCESSABLE_ENTITY);
        let done = Entry {
            target: t.into(),
            done: Some(Saved { status: 201, content_type: Some("application/json".into()), body: "{\"id\":7}".into() }),
        };
        let res = replay(Some(done), t);
        assert_eq!(res.status(), StatusCode::CREATED);
        assert_eq!(res.headers()["idempotent-replayed"], "true");
        assert_eq!(res.headers()[CONTENT_TYPE], "application/json");
    }

    /// Phản hồi thành công quá lớn: lần gửi lại nhận 409 "đã xử lý xong", không chạy lại handler.
    #[tokio::test]
    async fn too_large_replays_conflict() {
        let t = "POST /api/v1/imports/stock_receipt/commit";
        let done = done_too_large().await.expect("dựng được phản hồi thay thế");
        assert!(done.body.contains("đã được xử lý xong"));
        let res = replay(Some(Entry { target: t.into(), done: Some(done) }), t);
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert_eq!(res.headers()["idempotent-replayed"], "true");
    }
}
