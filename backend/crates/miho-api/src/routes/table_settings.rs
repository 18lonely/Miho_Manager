//! Cài đặt cột bảng dữ liệu của người đang đăng nhập: ẩn / thứ tự / ghim / độ rộng cột, mật độ hiển thị.
//! Chỉ là tuỳ chọn hiển thị cá nhân nên không cần quyền riêng và không ghi nhật ký hoạt động.

use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list)).route("/{key}", put(save).delete(reset))
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct TableConfig {
    /// Thứ tự cột theo mã cột; cột không có trong danh sách giữ vị trí mặc định ở cuối.
    #[serde(default)]
    order: Vec<String>,
    #[serde(default)]
    hidden: Vec<String>,
    /// Ghim cột: `left` / `right`, `none` = bỏ ghim cột mặc định được ghim.
    #[serde(default)]
    fixed: BTreeMap<String, String>,
    /// Độ rộng cột (px).
    #[serde(default)]
    widths: BTreeMap<String, u32>,
    /// Mật độ hiển thị: `small` / `middle` / `large`.
    #[serde(default)]
    size: Option<String>,
}

const MAX_COLUMNS: usize = 100;

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 64 && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn valid_col(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64
}

/// Kiểm cấu hình gửi lên; trả về cấu hình chuẩn hoá để lưu.
fn validate(body: Value) -> Result<TableConfig, AppError> {
    let cfg: TableConfig =
        serde_json::from_value(body).map_err(|_| AppError::field("config", "Cấu hình bảng không hợp lệ"))?;
    let too_many = cfg.order.len() > MAX_COLUMNS
        || cfg.hidden.len() > MAX_COLUMNS
        || cfg.fixed.len() > MAX_COLUMNS
        || cfg.widths.len() > MAX_COLUMNS;
    if too_many {
        return Err(AppError::field("config", "Quá nhiều cột"));
    }
    let ids_ok =
        cfg.order.iter().chain(&cfg.hidden).chain(cfg.fixed.keys()).chain(cfg.widths.keys()).all(|c| valid_col(c));
    if !ids_ok {
        return Err(AppError::field("config", "Mã cột không hợp lệ"));
    }
    if cfg.fixed.values().any(|v| !["left", "right", "none"].contains(&v.as_str())) {
        return Err(AppError::field("fixed", "Ghim cột chỉ nhận left / right / none"));
    }
    if cfg.widths.values().any(|w| !(40..=1200).contains(w)) {
        return Err(AppError::field("widths", "Độ rộng cột từ 40 đến 1.200 px"));
    }
    if cfg.size.as_deref().is_some_and(|s| !["small", "middle", "large"].contains(&s)) {
        return Err(AppError::field("size", "Mật độ hiển thị chỉ nhận small / middle / large"));
    }
    Ok(cfg)
}

/// Kiểm và chuẩn hoá cấu hình cột để lưu (dùng chung với bộ lọc đã lưu).
pub fn normalize(body: Value) -> Result<Value, AppError> {
    serde_json::to_value(validate(body)?).map_err(|e| AppError::Internal(e.into()))
}

/// Mọi cài đặt bảng của người dùng: `{ khoá bảng: cấu hình }`.
async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<(String, Value)> =
        sqlx::query_as("SELECT table_key, config FROM user_table_settings WHERE user_id = ?")
            .bind(user.id)
            .fetch_all(&state.db)
            .await?;
    Ok(Json(Value::Object(rows.into_iter().collect::<Map<String, Value>>())))
}

async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !valid_key(&key) {
        return Err(AppError::BadRequest("Khoá bảng không hợp lệ".into()).into());
    }
    let cfg = normalize(body)?;
    sqlx::query(
        "INSERT INTO user_table_settings (user_id, table_key, config) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE config = VALUES(config)",
    )
    .bind(user.id)
    .bind(&key)
    .bind(&cfg)
    .execute(&state.db)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

/// Về mặc định: xoá cài đặt của bảng.
async fn reset(State(state): State<AppState>, user: AuthUser, Path(key): Path<String>) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM user_table_settings WHERE user_id = ? AND table_key = ?")
        .bind(user.id)
        .bind(&key)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::{valid_key, validate};
    use serde_json::json;

    #[test]
    fn table_key() {
        assert!(valid_key("sales-orders"));
        assert!(!valid_key(""));
        assert!(!valid_key("Sales"));
        assert!(!valid_key("a/b"));
        assert!(!valid_key(&"a".repeat(65)));
    }

    #[test]
    fn config() {
        let ok = json!({ "order": ["code", "name"], "hidden": ["name"], "fixed": { "code": "left", "name": "none" }, "widths": { "code": 120 }, "size": "small" });
        assert!(validate(ok).is_ok());
        assert!(validate(json!({})).is_ok());
        assert!(validate(json!({ "fixed": { "code": "top" } })).is_err());
        assert!(validate(json!({ "widths": { "code": 10 } })).is_err());
        assert!(validate(json!({ "size": "huge" })).is_err());
        assert!(validate(json!({ "other": 1 })).is_err());
        assert!(validate(json!({ "hidden": [""] })).is_err());
        assert!(validate(json!("x")).is_err());
    }
}
