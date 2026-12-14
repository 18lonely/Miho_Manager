//! Cấu hình hệ thống (`system_settings`): thông tin công ty (kèm logo), phương pháp giá vốn, ngưỡng duyệt đơn bán,
//! % nhận vượt PO, nhóm tuổi nợ, giới hạn tần suất, chính sách mật khẩu.
//!
//! - Mỗi nhóm là một khoá trong `system_settings`; lưu đè các trường của màn hình, giữ nguyên trường khác đang có
//!   trong JSON (vd `sales_approval.approver_role`).
//! - Phương pháp giá vốn chỉ áp cho kỳ kế toán tạo sau đó (kỳ đang có đã chụp phương pháp khi tạo). Chưa cho chọn
//!   bình quân cuối kỳ vì chưa có tính lại giá vốn cuối kỳ (kỳ đó không đóng được).
//! - Lưu rate limit thì nạp lại ngay vào bộ nhớ của API.
//! - `GET /settings/company` cho mọi người đăng nhập (in chứng từ cần tên, địa chỉ đơn vị).
//! - Chính sách mật khẩu áp khi tạo người dùng, đặt lại và đổi mật khẩu; mật khẩu đang dùng không bị bắt đổi.

use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use miho_core::security::PasswordPolicy;
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::routes::files::signed_url;
use crate::state::{AppState, RateLimitSettings};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(get_all))
        // `/company` khớp trước `/{key}` nên phải gắn PUT riêng.
        .route("/company", get(get_company).put(update_company))
        .route("/{key}", put(update))
}

#[derive(Serialize, Deserialize, Default)]
struct Company {
    #[serde(default)]
    name: String,
    #[serde(default)]
    tax_code: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    logo_file_id: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct Costing {
    method: String,
}

/// Số lưu dạng số JSON (không qua Decimal, vốn serialize thành chuỗi).
#[derive(Serialize, Deserialize)]
struct SalesApproval {
    max_discount_percent: Option<f64>,
    order_amount_threshold: Option<f64>,
    check_credit_limit: bool,
    check_below_cost: bool,
}

#[derive(Serialize, Deserialize)]
struct Purchase {
    over_receipt_percent: Option<f64>,
}

const KEYS: &[&str] =
    &["company", "costing", "sales_approval", "purchase", "aging_buckets", "rate_limit", "password_policy"];

async fn read(state: &AppState, key: &str) -> ApiResult<Value> {
    let row: Option<(Value,)> = sqlx::query_as("SELECT setting_value FROM system_settings WHERE setting_key = ?")
        .bind(key)
        .fetch_optional(&state.db)
        .await?;
    Ok(row.map(|(v,)| v).unwrap_or(Value::Null))
}

/// Chính sách mật khẩu hiện hành; chưa có hoặc hỏng thì dùng mặc định (≥ 8 ký tự, có chữ và số).
pub async fn password_policy(state: &AppState) -> ApiResult<PasswordPolicy> {
    Ok(serde_json::from_value(read(state, "password_policy").await?).unwrap_or_default())
}

/// Thông tin công ty kèm link logo (ký HMAC, hết hạn sau 1 giờ).
async fn company_json(state: &AppState) -> ApiResult<Value> {
    let c: Company = serde_json::from_value(read(state, "company").await?).unwrap_or_default();
    let logo_url = c.logo_file_id.map(|id| signed_url(state, id));
    let mut v = serde_json::to_value(&c).map_err(|e| AppError::Internal(e.into()))?;
    v["logo_url"] = json!(logo_url);
    Ok(v)
}

async fn get_company(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    Ok(Json(company_json(&state).await?))
}

async fn get_all(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("admin.setting.view")?;
    let mut out = Map::new();
    for key in KEYS {
        let v = match *key {
            "company" => company_json(&state).await?,
            "password_policy" => to_value(&password_policy(&state).await?)?,
            _ => read(&state, key).await?,
        };
        out.insert(key.to_string(), v);
    }
    Ok(Json(Value::Object(out)))
}

fn bad(field: &str, msg: &str) -> AppError {
    AppError::field(field, msg)
}

/// Mốc nhóm tuổi nợ: bắt đầu từ 0, tăng dần, tối đa 8 mốc, không quá 3.650 ngày.
fn check_aging(b: &[i64]) -> Result<(), &'static str> {
    if b.first() != Some(&0) {
        return Err("Mốc đầu tiên phải là 0 (chưa đến hạn / quá hạn từ 0 ngày)");
    }
    if b.len() > 8 {
        return Err("Tối đa 8 mốc");
    }
    if b.windows(2).any(|w| w[1] <= w[0]) {
        return Err("Các mốc phải tăng dần, không trùng nhau");
    }
    if b.iter().any(|d| *d > 3650) {
        return Err("Mốc không quá 3.650 ngày");
    }
    Ok(())
}

fn check_rate(r: &RateLimitSettings) -> Result<(), AppError> {
    // Ngưỡng tối thiểu để Admin không tự khoá mình khỏi hệ thống.
    let mins: [(&str, u64, u64); 5] = [
        ("ip_per_min", r.ip_per_min, 60),
        ("user_per_min", r.user_per_min, 60),
        ("login_per_15min", r.login_per_15min, 3),
        ("upload_per_min", r.upload_per_min, 1),
        ("export_per_min", r.export_per_min, 1),
    ];
    for (field, v, min) in mins {
        if v < min {
            return Err(bad(field, &format!("Tối thiểu {min}")));
        }
    }
    if r.lockout_after_failures < 3 {
        return Err(bad("lockout_after_failures", "Tối thiểu 3 lần"));
    }
    if !(1..=1440).contains(&r.lockout_minutes) {
        return Err(bad("lockout_minutes", "Từ 1 đến 1.440 phút"));
    }
    Ok(())
}

fn parse<T: serde::de::DeserializeOwned>(v: Value) -> Result<T, AppError> {
    serde_json::from_value(v)
        .map_err(|e| AppError::business("SETTING_INVALID", format!("Dữ liệu cấu hình không hợp lệ: {e}")))
}

fn to_value<T: Serialize>(v: &T) -> Result<Value, AppError> {
    serde_json::to_value(v).map_err(|e| AppError::Internal(e.into()))
}

/// Kiểm và chuẩn hoá dữ liệu gửi lên của một nhóm cấu hình; trả về JSON các trường cần lưu.
async fn validate(state: &AppState, key: &str, body: Value) -> ApiResult<Value> {
    Ok(match key {
        "company" => {
            let mut c: Company = parse(body)?;
            for f in [&mut c.name, &mut c.tax_code, &mut c.address, &mut c.phone, &mut c.email] {
                *f = f.trim().to_string();
            }
            if c.name.is_empty() {
                return Err(bad("name", "Nhập tên công ty").into());
            }
            if !c.email.is_empty() && !c.email.contains('@') {
                return Err(bad("email", "Email không hợp lệ").into());
            }
            if let Some(id) = c.logo_file_id {
                let mime: Option<(String,)> = sqlx::query_as("SELECT mime_type FROM files WHERE id = ?")
                    .bind(id)
                    .fetch_optional(&state.db)
                    .await?;
                if !mime.is_some_and(|(m,)| m.starts_with("image/")) {
                    return Err(bad("logo_file_id", "Logo phải là file ảnh đã tải lên").into());
                }
            }
            to_value(&c)?
        }
        "costing" => {
            let c: Costing = parse(body)?;
            if !matches!(c.method.as_str(), "FIFO" | "AVG_MOVING") {
                return Err(bad(
                    "method",
                    "Chỉ chọn được FIFO hoặc bình quân di động (bình quân cuối kỳ chưa đóng kỳ được)",
                )
                .into());
            }
            to_value(&c)?
        }
        "sales_approval" => {
            let s: SalesApproval = parse(body)?;
            if s.max_discount_percent.is_some_and(|p| !(0.0..=100.0).contains(&p)) {
                return Err(bad("max_discount_percent", "Từ 0 đến 100%").into());
            }
            if s.order_amount_threshold.is_some_and(|a| a < 0.0) {
                return Err(bad("order_amount_threshold", "Không được âm").into());
            }
            to_value(&s)?
        }
        "purchase" => {
            let p: Purchase = parse(body)?;
            if p.over_receipt_percent.is_some_and(|p| p < 0.0) {
                return Err(bad("over_receipt_percent", "Không được âm").into());
            }
            to_value(&p)?
        }
        "aging_buckets" => {
            let b: Vec<i64> = parse(body)?;
            check_aging(&b).map_err(|m| bad("aging_buckets", m))?;
            to_value(&b)?
        }
        "rate_limit" => {
            let r: RateLimitSettings = parse(body)?;
            check_rate(&r)?;
            to_value(&r)?
        }
        "password_policy" => {
            let p: PasswordPolicy = parse(body)?;
            if !(PasswordPolicy::MIN_LENGTH_FLOOR..=PasswordPolicy::MIN_LENGTH_CEIL).contains(&p.min_length) {
                let msg =
                    format!("Từ {} đến {} ký tự", PasswordPolicy::MIN_LENGTH_FLOOR, PasswordPolicy::MIN_LENGTH_CEIL);
                return Err(bad("min_length", &msg).into());
            }
            to_value(&p)?
        }
        _ => return Err(AppError::NotFound("Không có nhóm cấu hình này".into()).into()),
    })
}

async fn update_company(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    save(state, user, "company".into(), body).await
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    save(state, user, key, body).await
}

async fn save(state: AppState, user: AuthUser, key: String, body: Value) -> ApiResult<Json<Value>> {
    user.require("admin.setting.update")?;
    let new = validate(&state, &key, body).await?;
    let mut tx = state.db.begin().await?;
    let before: Option<(Value,)> =
        sqlx::query_as("SELECT setting_value FROM system_settings WHERE setting_key = ? FOR UPDATE")
            .bind(&key)
            .fetch_optional(&mut *tx)
            .await?;
    let before = before.map(|(v,)| v);
    // Nhóm dạng đối tượng: ghi đè các trường của màn hình, giữ trường khác.
    let after = match (before.clone(), new) {
        (Some(Value::Object(mut cur)), Value::Object(fields)) => {
            cur.extend(fields);
            Value::Object(cur)
        }
        (_, v) => v,
    };
    sqlx::query(
        "INSERT INTO system_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)",
    )
    .bind(&key)
    .bind(&after)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;
    log_change(&mut *tx, &user.actor, "UPDATE", "admin", "system_setting", 0, Some(&key), before, Some(after)).await?;
    tx.commit().await?;
    if key == "rate_limit" {
        state.reload_settings().await.map_err(AppError::Internal)?;
    }
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::check_aging;

    #[test]
    fn aging_buckets() {
        assert!(check_aging(&[0, 30, 60, 90]).is_ok());
        assert!(check_aging(&[0]).is_ok());
        assert!(check_aging(&[]).is_err());
        assert!(check_aging(&[1, 30]).is_err());
        assert!(check_aging(&[0, 30, 30]).is_err());
        assert!(check_aging(&[0, 60, 30]).is_err());
        assert!(check_aging(&[0, 4000]).is_err());
        assert!(check_aging(&[0, 1, 2, 3, 4, 5, 6, 7, 8]).is_err());
    }
}
