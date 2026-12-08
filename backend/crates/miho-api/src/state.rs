use std::sync::Arc;

use ipnet::IpNet;
use miho_core::config::Config;
use miho_core::security::JwtKeys;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use sqlx::MySqlPool;
use tokio::sync::{broadcast, RwLock};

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
        Ok(())
    }
}
