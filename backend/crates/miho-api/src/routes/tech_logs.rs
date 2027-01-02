//! Nhật ký kỹ thuật: danh sách lỗi / cảnh báo của API (`crate::tech_log`) và số liệu nhanh. Chỉ xem, giữ 30 ngày.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty, CursorPage, PageQuery};
use crate::error::ApiResult;
use crate::routes::stock_documents::vn_day_start;
use crate::state::AppState;
use crate::tech_log;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list)).route("/stats", get(stats))
}

#[derive(Deserialize)]
struct ListQuery {
    /// WARN | ERROR
    level: Option<String>,
    /// Mã yêu cầu (đúng cả chuỗi), hoặc một phần thông điệp / đường dẫn.
    q: Option<String>,
    /// Ngày theo giờ Việt Nam, bao gồm cả hai đầu.
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Con trỏ: id dòng cuối của trang trước (`next_cursor`).
    before: Option<u64>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    ts: DateTime<Utc>,
    level: String,
    service: String,
    request_id: Option<String>,
    method: Option<String>,
    path: Option<String>,
    status_code: Option<i32>,
    duration_ms: Option<i32>,
    message: String,
    stack: Option<String>,
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<CursorPage<Row>>> {
    user.require("monitor.tech.view")?;
    let size = PageQuery { page: None, page_size: q.page_size }.size();
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT id, ts, level, service, request_id, method, path, status_code, duration_ms, message, stack FROM tech_logs WHERE 1 = 1",
    );
    if let Some(v) = non_empty(q.level.as_deref()) {
        qb.push(" AND level = ").push_bind(v.to_string());
    }
    if let Some(v) = non_empty(q.q.as_deref()) {
        let pat = like_pattern(v);
        qb.push(" AND (request_id = ").push_bind(v.to_string());
        qb.push(" OR message LIKE ").push_bind(pat.clone()).push(" OR path LIKE ").push_bind(pat).push(")");
    }
    if let Some(d) = q.from {
        qb.push(" AND ts >= ").push_bind(vn_day_start(d));
    }
    if let Some(d) = q.to {
        qb.push(" AND ts < ").push_bind(vn_day_start(d) + Duration::days(1));
    }
    if let Some(v) = q.before {
        qb.push(" AND id < ").push_bind(v);
    }
    qb.push(" ORDER BY id DESC LIMIT ").push_bind(size + 1);
    let rows = qb.build_query_as::<Row>().fetch_all(&state.db).await?;
    Ok(Json(CursorPage::new(rows, size, |r| r.id)))
}

/// Số lỗi / cảnh báo 24 giờ qua (theo bảng) và số liệu request gần đây của tiến trình API đang chạy.
async fn stats(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("monitor.tech.view")?;
    let (errors, warnings): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(IF(level = 'ERROR', 1, NULL)), COUNT(IF(level = 'WARN', 1, NULL)) FROM tech_logs WHERE ts >= ?",
    )
    .bind(Utc::now() - Duration::hours(24))
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "errors_24h": errors,
        "warnings_24h": warnings,
        "keep_days": tech_log::KEEP_DAYS,
        "window_minutes": tech_log::WINDOW.as_secs() / 60,
        "recent": tech_log::stats(),
    })))
}
