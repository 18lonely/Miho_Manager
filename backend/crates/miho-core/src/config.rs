use anyhow::{Context, Result};

/// Cấu hình đọc từ biến môi trường (xem deploy/docker-compose.yml).
#[derive(Clone, Debug)]
pub struct Config {
    pub bind_addr: String,
    pub database_url: String,
    pub redis_url: String,
    pub jwt_secret: String,
    pub admin_initial_password: Option<String>,
    /// Dải IP của reverse proxy được tin cậy để đọc header IP gốc.
    pub trusted_proxy_cidr: String,
    pub max_upload_bytes: usize,
    pub access_token_minutes: i64,
    pub refresh_token_days: i64,
    pub db_max_connections: u32,
    pub s3_endpoint: String,
    pub s3_access_key: String,
    pub s3_secret_key: String,
    pub s3_bucket: String,
    pub clamav_addr: String,
}

fn env(key: &str) -> Result<String> {
    std::env::var(key).with_context(|| format!("thiếu biến môi trường {key}"))
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let jwt_secret = env("JWT_SECRET")?;
        anyhow::ensure!(jwt_secret.len() >= 32, "JWT_SECRET phải dài ít nhất 32 ký tự");
        Ok(Self {
            bind_addr: env_or("BIND_ADDR", "0.0.0.0:8000"),
            database_url: env("DATABASE_URL")?,
            redis_url: env("REDIS_URL")?,
            jwt_secret,
            admin_initial_password: std::env::var("ADMIN_INITIAL_PASSWORD").ok().filter(|s| !s.is_empty()),
            trusted_proxy_cidr: env_or("TRUSTED_PROXY_CIDR", "172.28.0.0/16"),
            max_upload_bytes: env_or("MAX_UPLOAD_BYTES", "10485760").parse().context("MAX_UPLOAD_BYTES")?,
            access_token_minutes: env_or("ACCESS_TOKEN_MINUTES", "15").parse().context("ACCESS_TOKEN_MINUTES")?,
            refresh_token_days: env_or("REFRESH_TOKEN_DAYS", "7").parse().context("REFRESH_TOKEN_DAYS")?,
            db_max_connections: env_or("DB_MAX_CONNECTIONS", "50").parse().context("DB_MAX_CONNECTIONS")?,
            s3_endpoint: env_or("S3_ENDPOINT", "http://minio:9000"),
            s3_access_key: env("S3_ACCESS_KEY")?,
            s3_secret_key: env("S3_SECRET_KEY")?,
            s3_bucket: env_or("S3_BUCKET", "miho"),
            clamav_addr: env_or("CLAMAV_ADDR", "clamav:3310"),
        })
    }
}
