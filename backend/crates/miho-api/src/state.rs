use std::sync::Arc;

use ipnet::IpNet;
use miho_core::config::Config;
use miho_core::security::JwtKeys;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use sqlx::MySqlPool;
use tokio::sync::{broadcast, RwLock};

use crate::middleware::{parse_cidr, IpRule, IpRuleKind};
use crate::storage::Storage;

/// Ngưỡng giới hạn tần suất, đọc từ system_settings['rate_limit'] (Admin sửa được).
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct RateLimitSettings {
    pub ip_per_min: u64,
    pub user_per_min: u64,
    pub login_per_15min: u64,
    pub upload_per_min: u64,
    #[allow(dead_code)] // dùng khi làm chức năng xuất Excel
    pub export_per_min: u64,
    pub lockout_after_failures: i32,
    pub lockout_minutes: i64,
}

impl Default for RateLimitSettings {
    fn default() -> Self {
        Self {
            ip_per_min: 1500,
            user_per_min: 600,
            login_per_15min: 10,
            upload_per_min: 30,
            export_per_min: 10,
            lockout_after_failures: 5,
            lockout_minutes: 15,
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub db: MySqlPool,
    pub redis: ConnectionManager,
    pub jwt: JwtKeys,
    pub trusted_proxy: IpNet,
    pub rate: Arc<RwLock<RateLimitSettings>>,
    /// Quy tắc IP (bảng `ip_rules`), nạp cùng cấu hình.
    pub ip_rules: Arc<RwLock<Vec<IpRule>>>,
    pub storage: Arc<Storage>,
    /// Mã người dùng vừa có thông báo mới (từ kênh Redis), cho các luồng SSE.
    pub notify: broadcast::Sender<u64>,
}

impl AppState {
    pub async fn reload_settings(&self) -> anyhow::Result<()> {
        let row: Option<(serde_json::Value,)> =
            sqlx::query_as("SELECT setting_value FROM system_settings WHERE setting_key = 'rate_limit'")
                .fetch_optional(&self.db)
                .await?;
        if let Some((v,)) = row {
            match serde_json::from_value::<RateLimitSettings>(v) {
                Ok(s) => *self.rate.write().await = s,
                Err(e) => tracing::warn!(error = %e, "cấu hình rate_limit không hợp lệ, giữ giá trị cũ"),
            }
        }
        self.reload_ip_rules().await
    }

    /// Nạp lại quy tắc IP; dòng hỏng (CIDR / loại sai, thiếu hạn mức) bị bỏ qua kèm cảnh báo.
    pub async fn reload_ip_rules(&self) -> anyhow::Result<()> {
        let rows: Vec<(u64, String, String, Option<i32>)> =
            sqlx::query_as("SELECT id, cidr, rule_type, rate_limit_per_min FROM ip_rules").fetch_all(&self.db).await?;
        let mut rules = Vec::with_capacity(rows.len());
        for (id, cidr, kind, limit) in rows {
            let limit = limit.and_then(|l| u64::try_from(l).ok());
            match (parse_cidr(&cidr), IpRuleKind::parse(&kind)) {
                (Some(net), Some(kind)) if kind != IpRuleKind::Trusted || limit.is_some() => {
                    rules.push(IpRule { net, kind, limit_per_min: limit })
                }
                _ => tracing::warn!(id, cidr, kind, "quy tắc IP không hợp lệ, bỏ qua"),
            }
        }
        *self.ip_rules.write().await = rules;
        Ok(())
    }
}
