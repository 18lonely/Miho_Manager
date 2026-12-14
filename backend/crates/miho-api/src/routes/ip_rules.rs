//! Quy tắc IP (§3.3): chặn (BLACKLIST), bỏ giới hạn theo IP (WHITELIST), hạn mức theo IP riêng (TRUSTED,
//! vd IP văn phòng nhiều người dùng chung). Giới hạn theo người dùng / đăng nhập / upload vẫn áp với mọi IP.
//!
//! - Dải cụ thể nhất chứa IP thắng; cùng độ cụ thể thì chặn > bỏ giới hạn > hạn mức riêng (`middleware::effective_rule`).
//! - Lưu xong nạp lại ngay vào bộ nhớ của API (các tiến trình khác nạp lại sau tối đa 60 giây).
//! - Không cho lưu / xoá nếu kết quả làm IP của chính người thao tác bị chặn.

use std::net::IpAddr;

use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::middleware::{effective_rule, parse_cidr, IpRule, IpRuleKind};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list).post(create)).route("/{id}", put(update).delete(remove))
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    cidr: String,
    rule_type: String,
    rate_limit_per_min: Option<i32>,
    note: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct Input {
    cidr: String,
    rule_type: String,
    rate_limit_per_min: Option<i32>,
    note: Option<String>,
}

const SELECT: &str = "SELECT id, cidr, rule_type, rate_limit_per_min, note, created_at FROM ip_rules";

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("monitor.ip.view")?;
    let items: Vec<Row> = sqlx::query_as(&format!("{SELECT} ORDER BY rule_type, cidr")).fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": items, "your_ip": user.actor.ip })))
}

async fn load(state: &AppState, id: u64) -> ApiResult<Row> {
    sqlx::query_as(&format!("{SELECT} WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy quy tắc IP".into()).into())
}

/// Kiểm và chuẩn hoá: CIDR hợp lệ (lưu dạng đã bỏ bit host), loại đúng, hạn mức chỉ cho TRUSTED (60–100.000 / phút).
fn validate(i: Input) -> Result<Input, AppError> {
    let net = parse_cidr(&i.cidr)
        .ok_or_else(|| AppError::field("cidr", "Nhập một IP (1.2.3.4) hoặc dải CIDR (1.2.3.0/24)"))?;
    let kind =
        IpRuleKind::parse(&i.rule_type).ok_or_else(|| AppError::field("rule_type", "Loại quy tắc không hợp lệ"))?;
    let rate_limit_per_min = match kind {
        IpRuleKind::Trusted => match i.rate_limit_per_min {
            Some(l @ 60..=100_000) => Some(l),
            _ => return Err(AppError::field("rate_limit_per_min", "Nhập hạn mức từ 60 đến 100.000 request / phút")),
        },
        _ => None,
    };
    let note = i.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if note.as_ref().is_some_and(|n| n.chars().count() > 255) {
        return Err(AppError::field("note", "Tối đa 255 ký tự"));
    }
    Ok(Input { cidr: net.to_string(), rule_type: i.rule_type, rate_limit_per_min, note })
}

/// Chặn thao tác làm IP của người thao tác rơi vào quy tắc chặn. `change`: (id bị thay / xoá, quy tắc mới).
async fn guard_self(state: &AppState, user: &AuthUser, change: (Option<u64>, Option<&Input>)) -> ApiResult<()> {
    let Some(ip) = user.actor.ip.as_deref().and_then(|s| s.parse::<IpAddr>().ok()) else {
        return Ok(());
    };
    let rows: Vec<Row> = sqlx::query_as(SELECT).fetch_all(&state.db).await?;
    let mut rules: Vec<IpRule> = rows
        .iter()
        .filter(|r| Some(r.id) != change.0)
        .filter_map(|r| to_rule(&r.cidr, &r.rule_type, r.rate_limit_per_min))
        .collect();
    if let Some(i) = change.1 {
        rules.extend(to_rule(&i.cidr, &i.rule_type, i.rate_limit_per_min));
    }
    if effective_rule(ip, &rules).is_some_and(|r| r.kind == IpRuleKind::Blacklist) {
        return Err(
            AppError::business("IP_RULE_SELF_BLOCK", format!("Thao tác này sẽ chặn chính IP của bạn ({ip})")).into()
        );
    }
    Ok(())
}

fn to_rule(cidr: &str, kind: &str, limit: Option<i32>) -> Option<IpRule> {
    Some(IpRule {
        net: parse_cidr(cidr)?,
        kind: IpRuleKind::parse(kind)?,
        limit_per_min: limit.and_then(|l| u64::try_from(l).ok()),
    })
}

async fn reload(state: &AppState) -> ApiResult<()> {
    state.reload_ip_rules().await.map_err(AppError::Internal)?;
    Ok(())
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(body): Json<Input>) -> ApiResult<Json<Value>> {
    user.require("monitor.ip.create")?;
    let i = validate(body)?;
    guard_self(&state, &user, (None, Some(&i))).await?;
    let mut tx = state.db.begin().await?;
    let id = sqlx::query("INSERT INTO ip_rules (cidr, rule_type, rate_limit_per_min, note) VALUES (?, ?, ?, ?)")
        .bind(&i.cidr)
        .bind(&i.rule_type)
        .bind(i.rate_limit_per_min)
        .bind(&i.note)
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    let after =
        json!({ "cidr": i.cidr, "rule_type": i.rule_type, "rate_limit_per_min": i.rate_limit_per_min, "note": i.note });
    log_change(&mut *tx, &user.actor, "CREATE", "monitor", "ip_rule", id, Some(&i.cidr), None, Some(after)).await?;
    tx.commit().await?;
    reload(&state).await?;
    Ok(Json(json!({ "id": id })))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(body): Json<Input>,
) -> ApiResult<Json<Value>> {
    user.require("monitor.ip.update")?;
    let before = load(&state, id).await?;
    let i = validate(body)?;
    guard_self(&state, &user, (Some(id), Some(&i))).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE ip_rules SET cidr = ?, rule_type = ?, rate_limit_per_min = ?, note = ? WHERE id = ?")
        .bind(&i.cidr)
        .bind(&i.rule_type)
        .bind(i.rate_limit_per_min)
        .bind(&i.note)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let after =
        json!({ "cidr": i.cidr, "rule_type": i.rule_type, "rate_limit_per_min": i.rate_limit_per_min, "note": i.note });
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "monitor",
        "ip_rule",
        id,
        Some(&i.cidr),
        Some(json!(before)),
        Some(after),
    )
    .await?;
    tx.commit().await?;
    reload(&state).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("monitor.ip.delete")?;
    let before = load(&state, id).await?;
    guard_self(&state, &user, (Some(id), None)).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM ip_rules WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "monitor",
        "ip_rule",
        id,
        Some(&before.cidr),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    reload(&state).await?;
    Ok(Json(json!({ "ok": true })))
}
