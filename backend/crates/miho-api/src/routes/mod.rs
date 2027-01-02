use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::state::AppState;

pub mod accounting;
pub mod activity;
pub mod allocations;
pub mod attachments;
pub mod auth;
pub mod backups;
pub mod cash_accounts;
pub mod cash_vouchers;
pub mod catalogs;
pub mod cod_settlements;
pub mod damage_reports;
pub mod debt_reconciliations;
pub mod debts;
pub mod expenses;
pub mod files;
pub mod imports;
pub mod inventory;
pub mod ip_rules;
pub mod landed_costs;
pub mod list_export;
pub mod list_filter;
pub mod lookups;
pub mod manual_journal;
pub mod notifications;
pub mod opening_balances;
pub mod options;
pub mod partners;
pub mod payrolls;
pub mod periods;
pub mod price_lists;
pub mod print_templates;
pub mod products;
pub mod purchase_orders;
pub mod report_finance;
pub mod report_metrics;
pub mod report_operations;
pub mod report_tables;
pub mod reports;
pub mod returns;
pub mod roles;
pub mod sales_orders;
pub mod saved_views;
pub mod search;
pub mod settings;
pub mod stock_counts;
pub mod stock_documents;
pub mod stock_transfers;
pub mod table_settings;
pub mod tech_logs;
pub mod users;

pub fn api_router() -> Router<AppState> {
    Router::new()
        .route("/health", get(health))
        .nest("/auth", auth::router())
        .nest("/catalogs", catalogs::router())
        .nest("/lookups", lookups::router())
        .nest("/options", options::router())
        .nest("/files", files::router())
        .nest("/attachments", attachments::router())
        .nest("/imports", imports::router())
        .nest("/partners", partners::router())
        .nest("/print-templates", print_templates::router())
        .nest("/products", products::router())
        .nest("/price-lists", price_lists::router())
        .nest("/inventory", inventory::router())
        .nest("/stock-documents", stock_documents::router())
        .nest("/stock-transfers", stock_transfers::router())
        .nest("/damage-reports", damage_reports::router())
        .nest("/stock-counts", stock_counts::router())
        .nest("/purchase-orders", purchase_orders::router())
        .nest("/landed-costs", landed_costs::router())
        .nest("/sales-orders", sales_orders::router())
        .nest("/returns", returns::router())
        .nest("/cod-settlements", cod_settlements::router())
        .nest("/cash-accounts", cash_accounts::router())
        .nest("/cash-vouchers", cash_vouchers::router())
        .nest("/debts", debts::router())
        .nest("/debt-reconciliations", debt_reconciliations::router())
        .nest("/expenses", expenses::router())
        .nest("/allocations", allocations::router())
        .nest("/payrolls", payrolls::router())
        .nest("/accounting", accounting::router())
        .nest(
            "/reports",
            reports::router()
                .merge(report_tables::router())
                .merge(report_finance::router())
                .merge(report_metrics::router())
                .merge(report_operations::router()),
        )
        .nest("/notifications", notifications::router())
        .nest("/me/table-settings", table_settings::router())
        .nest("/list-filters", list_filter::router())
        .nest("/saved-views", saved_views::router())
        .nest("/admin/users", users::router())
        .nest("/admin/roles", roles::router())
        .nest("/admin/permissions", roles::permissions_router())
        .nest("/search", search::router())
        .nest("/settings", settings::router())
        .nest("/monitor/activity", activity::router())
        .nest("/monitor/tech", tech_logs::router())
        .nest("/monitor/backups", backups::router())
        .nest("/monitor/ip-rules", ip_rules::router())
}

/// Kiểm tra sống: MySQL bắt buộc (503 nếu lỗi), Redis & MinIO báo trạng thái.
async fn health(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    let db_ok = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    let mut conn = state.redis.clone();
    let redis_ok = redis::cmd("PING").query_async::<String>(&mut conn).await.is_ok();
    let storage_ok = state.storage.healthy().await;
    let status = if db_ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (
        status,
        Json(json!({
            "status": if db_ok && redis_ok && storage_ok { "ok" } else { "degraded" },
            "db": db_ok,
            "redis": redis_ok,
            "storage": storage_ok,
            "version": env!("CARGO_PKG_VERSION"),
        })),
    )
}
