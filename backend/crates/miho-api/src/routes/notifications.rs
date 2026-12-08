//! Thông báo trong app của người đang đăng nhập: danh sách, đánh dấu đã đọc, luồng SSE báo có thông báo mới.

use std::convert::Infallible;
use std::time::Duration;

use axum::extract::{Path, Query, State};
use axum::http::header::{HeaderName, HeaderValue};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use futures_util::stream;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use tokio::sync::broadcast::error::RecvError;

use crate::auth::AuthUser;
use crate::common::PageQuery;
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list))
        .route("/stream", get(stream))
        .route("/read-all", post(read_all))
        .route("/{id}/read", post(read_one))
}

#[derive(Deserialize)]
struct ListQuery {
    page: Option<u32>,
    page_size: Option<u32>,
    #[serde(default)]
    unread: bool,
}

#[derive(Serialize, FromRow)]
struct Item {
    id: u64,
    #[sqlx(rename = "type")]
    #[serde(rename = "type")]
    kind: String,
    title: String,
    body: Option<String>,
    link: Option<String>,
    read_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

/// Thông báo mới nhất trước, kèm tổng số chưa đọc.
async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let page = PageQuery { page: q.page, page_size: q.page_size };
    let filter = if q.unread { " AND read_at IS NULL" } else { "" };
    let items: Vec<Item> = sqlx::query_as(&format!(
        "SELECT id, type, title, body, link, read_at, created_at FROM notifications
          WHERE user_id = ?{filter} ORDER BY id DESC LIMIT ? OFFSET ?"
    ))
    .bind(user.id)
    .bind(page.size())
    .bind(page.offset())
    .fetch_all(&state.db)
    .await?;
    let (total, unread): (i64, i64) = sqlx::query_as(&format!(
        "SELECT (SELECT COUNT(*) FROM notifications WHERE user_id = ?{filter}),
                (SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL)"
    ))
    .bind(user.id)
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({ "items": items, "total": total, "page": page.page(), "page_size": page.size(), "unread": unread })))
}

async fn read_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = NOW(3) WHERE id = ? AND user_id = ? AND read_at IS NULL")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

async fn read_all(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = NOW(3) WHERE user_id = ? AND read_at IS NULL")
        .bind(user.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

/// Luồng SSE: gửi sự kiện `notification` (không kèm dữ liệu) mỗi khi người dùng có thông báo mới; client tự tải lại danh sách.
/// Bị trễ quá bộ đệm thì cũng gửi một sự kiện để client tải lại cho chắc.
async fn stream(State(state): State<AppState>, user: AuthUser) -> impl IntoResponse {
    let rx = state.notify.subscribe();
    let events = stream::unfold((rx, user.id), |(mut rx, uid)| async move {
        loop {
            match rx.recv().await {
                Ok(id) if id != uid => continue,
                Ok(_) | Err(RecvError::Lagged(_)) => {
                    let ev: Result<Event, Infallible> = Ok(Event::default().event("notification").data("{}"));
                    return Some((ev, (rx, uid)));
                }
                Err(RecvError::Closed) => return None,
            }
        }
    });
    (
        // nginx không gom bộ đệm luồng này.
        [(HeaderName::from_static("x-accel-buffering"), HeaderValue::from_static("no"))],
        Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(20))),
    )
}
