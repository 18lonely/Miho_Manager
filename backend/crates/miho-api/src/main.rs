use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use miho_core::config::Config;
use miho_core::security::JwtKeys;
use sqlx::mysql::MySqlPoolOptions;
use tokio::sync::RwLock;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::trace::TraceLayer;
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

mod auth;
mod bootstrap;
mod common;
mod error;
mod idempotency;
mod middleware;
mod migrations;
mod notify;
mod routes;
mod state;
mod storage;
mod tech_log;

use state::{AppState, RateLimitSettings};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // RUST_LOG chỉ lọc log in ra; bảng tech_logs luôn nhận WARN trở lên.
    let env = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer().json().with_current_span(false).with_filter(env))
        .with(tech_log::TechLogLayer.with_filter(LevelFilter::WARN))
        .init();
    tech_log::install_panic_hook();

    let cfg = Config::from_env()?;

    let db = connect_db(&cfg).await?;
    migrations::run(&db).await?;
    tracing::info!("migration CSDL hoàn tất");
    tech_log::spawn_writer(db.clone());

    let n = miho_core::permissions::sync(&db).await?;
    tracing::info!(permissions = n, "đã đồng bộ danh mục quyền");
    let seeded = miho_core::permissions::seed_default_roles(&db).await?;
    if seeded > 0 {
        tracing::info!(added = seeded, "đã gán quyền mặc định cho các vai trò dựng sẵn");
    }
    bootstrap::ensure_admin(&db, cfg.admin_initial_password.as_deref()).await?;

    let storage = Arc::new(storage::Storage::connect(&cfg).await?);
    let redis = redis::Client::open(cfg.redis_url.as_str())?.get_connection_manager().await?;

    let state = AppState {
        jwt: JwtKeys::new(&cfg.jwt_secret, cfg.access_token_minutes),
        trusted_proxy: cfg.trusted_proxy_cidr.parse()?,
        cfg: Arc::new(cfg.clone()),
        db,
        redis,
        rate: Arc::new(RwLock::new(RateLimitSettings::default())),
        ip_rules: Arc::new(RwLock::new(Vec::new())),
        storage,
        notify: tokio::sync::broadcast::channel(256).0,
    };
    state.reload_settings().await?;
    spawn_settings_reloader(state.clone());
    notify::spawn_listener(cfg.redis_url.clone(), state.notify.clone());
    notify::spawn_daily_alerts(state.clone());
    routes::backups::spawn_alerts(state.clone());

    let app = Router::new()
        .nest("/api/v1", routes::api_router())
        .layer(axum::middleware::from_fn_with_state(state.clone(), idempotency::idempotency))
        .layer(axum::middleware::from_fn_with_state(state.clone(), middleware::ip_rate_limit))
        .layer(axum::extract::DefaultBodyLimit::disable())
        .layer(RequestBodyLimitLayer::new(cfg.max_upload_bytes + 64 * 1024))
        .layer(TraceLayer::new_for_http())
        .layer(axum::middleware::from_fn_with_state(state.clone(), tech_log::track))
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(SetRequestIdLayer::x_request_id(MakeRequestUuid))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&cfg.bind_addr).await?;
    tracing::info!(addr = %cfg.bind_addr, "Miho API đang chạy");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

/// Kết nối MySQL, thử lại tối đa ~60 giây khi container CSDL đang khởi động.
async fn connect_db(cfg: &Config) -> anyhow::Result<sqlx::MySqlPool> {
    let mut attempt = 0;
    loop {
        match MySqlPoolOptions::new()
            .max_connections(cfg.db_max_connections)
            .acquire_timeout(Duration::from_secs(5))
            .connect(&cfg.database_url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(e) if attempt < 30 => {
                attempt += 1;
                tracing::warn!(error = %e, attempt, "chưa kết nối được MySQL, thử lại sau 2 giây");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            Err(e) => return Err(e.into()),
        }
    }
}

fn spawn_settings_reloader(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        tick.tick().await;
        loop {
            tick.tick().await;
            if let Err(e) = state.reload_settings().await {
                tracing::warn!(error = %e, "không tải lại được cấu hình");
            }
        }
    });
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
    tracing::info!("đang dừng Miho API");
}
