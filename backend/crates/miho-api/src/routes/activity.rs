//! Nhật ký hoạt động (ai làm gì, lúc nào, dữ liệu trước/sau).

use axum::extract::{Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::permissions::MODULES;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{MySql, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty, CursorPage, PageQuery};
use crate::error::ApiResult;
use crate::routes::list_export::{self, opt, text, time, Line, EXPORT_MAX};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list)).route("/export", get(export))
}

#[derive(Deserialize)]
struct ListQuery {
    user_id: Option<u64>,
    module: Option<String>,
    action: Option<String>,
    entity_type: Option<String>,
    entity_id: Option<u64>,
    q: Option<String>,
    /// Ngày theo giờ Việt Nam (YYYY-MM-DD), bao gồm cả hai đầu.
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Con trỏ: id dòng cuối của trang trước (`next_cursor`); bỏ trống là trang đầu.
    before: Option<u64>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    user_id: Option<u64>,
    username: Option<String>,
    full_name: Option<String>,
    action: String,
    module: String,
    entity_type: Option<String>,
    entity_id: Option<u64>,
    entity_code: Option<String>,
    before_data: Option<Value>,
    after_data: Option<Value>,
    ip: Option<String>,
    user_agent: Option<String>,
    request_id: Option<String>,
    created_at: DateTime<Utc>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery) {
    qb.push(" WHERE 1 = 1");
    if let Some(v) = q.user_id {
        qb.push(" AND a.user_id = ").push_bind(v);
    }
    if let Some(v) = non_empty(q.module.as_deref()) {
        qb.push(" AND a.module = ").push_bind(v.to_string());
    }
    if let Some(v) = non_empty(q.action.as_deref()) {
        qb.push(" AND a.action = ").push_bind(v.to_string());
    }
    if let Some(v) = non_empty(q.entity_type.as_deref()) {
        qb.push(" AND a.entity_type = ").push_bind(v.to_string());
    }
    if let Some(v) = q.entity_id {
        qb.push(" AND a.entity_id = ").push_bind(v);
    }
    if let Some(v) = non_empty(q.q.as_deref()) {
        qb.push(" AND a.entity_code LIKE ").push_bind(like_pattern(v));
    }
    // Ngày giờ VN (UTC+7) → UTC
    if let Some(d) = q.from {
        qb.push(" AND a.created_at >= ").push_bind(d.and_hms_opt(0, 0, 0).map(|t| t - chrono::Duration::hours(7)));
    }
    if let Some(d) = q.to {
        qb.push(" AND a.created_at < ")
            .push_bind(d.succ_opt().and_then(|n| n.and_hms_opt(0, 0, 0)).map(|t| t - chrono::Duration::hours(7)));
    }
}

async fn list_rows(state: &AppState, q: &ListQuery, limit: u32) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT a.id, a.user_id, u.username, u.full_name, a.action, a.module, a.entity_type, a.entity_id, a.entity_code,
                a.before_data, a.after_data, a.ip, a.user_agent, a.request_id, a.created_at
           FROM activity_logs a LEFT JOIN users u ON u.id = a.user_id",
    );
    push_filters(&mut qb, q);
    if let Some(v) = q.before {
        qb.push(" AND a.id < ").push_bind(v);
    }
    qb.push(" ORDER BY a.id DESC LIMIT ").push_bind(limit);
    Ok(qb.build_query_as::<Row>().fetch_all(&state.db).await?)
}

/// Phân trang keyset theo id (id tăng theo thời gian ghi), không đếm tổng: bảng nhật ký lớn nhanh nhất hệ thống.
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<CursorPage<Row>>> {
    user.require("monitor.activity.view")?;
    let size = PageQuery { page: None, page_size: q.page_size }.size();
    let rows = list_rows(&state, &q, size + 1).await?;
    Ok(Json(CursorPage::new(rows, size, |r| r.id)))
}

/// Tên thao tác như màn Nhật ký hoạt động; thao tác khác giữ nguyên mã.
fn action_name(action: &str) -> &str {
    match action {
        "CREATE" => "Thêm",
        "UPDATE" => "Sửa",
        "DELETE" => "Xoá",
        "LOGIN" => "Đăng nhập",
        "LOGOUT" => "Đăng xuất",
        "LOGIN_FAILED" => "Đăng nhập sai",
        "CHANGE_PASSWORD" => "Đổi mật khẩu",
        "RESET_PASSWORD" => "Đặt lại mật khẩu",
        "LOCK" => "Khoá",
        "UNLOCK" => "Mở khoá",
        "UPLOAD" => "Tải file lên",
        "UPLOAD_BLOCKED" => "Chặn file độc",
        "SEND" => "Đánh dấu đã gửi",
        "DISPUTE" => "Báo chênh lệch",
        "ATTACH" => "Đính kèm file",
        "DETACH" => "Gỡ file đính kèm",
        other => other,
    }
}

/// Không gồm dữ liệu trước / sau (xem từng dòng trên màn hình). Bỏ qua con trỏ trang.
async fn export(State(state): State<AppState>, user: AuthUser, Query(mut q): Query<ListQuery>) -> ApiResult<Response> {
    list_export::begin(&state, &user, "monitor.activity").await?;
    q.before = None;
    let lines = list_rows(&state, &q, EXPORT_MAX + 1)
        .await?
        .into_iter()
        .map(|r| {
            Line::new(vec![
                time(r.created_at),
                opt(r.username),
                opt(r.full_name),
                text(action_name(&r.action)),
                text(MODULES.iter().find(|(code, _)| *code == r.module).map_or(r.module.as_str(), |(_, name)| name)),
                opt(r.entity_type),
                opt(r.entity_code),
                opt(r.ip),
                opt(r.user_agent),
            ])
        })
        .collect();
    let columns = [
        "Thời gian",
        "Tài khoản",
        "Họ tên",
        "Thao tác",
        "Phân hệ",
        "Đối tượng",
        "Mã",
        "Địa chỉ IP",
        "Trình duyệt / thiết bị",
    ];
    list_export::finish("nhat-ky-hoat-dong", "Nhật ký hoạt động", (q.from, q.to), &columns, &[], lines)
}
