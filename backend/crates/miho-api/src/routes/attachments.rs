//! File đính kèm trên chứng từ (bảng `attachments`): hoá đơn, biên bản, ảnh giao nhận...
//!
//! - Xem: đúng quyền và phạm vi dữ liệu như mở chi tiết chứng từ (`ensure_view` của từng module). Link tải chỉ cấp ở đây.
//! - Thêm / gỡ: xem được chứng từ và có quyền thêm hoặc sửa loại chứng từ đó. Không phụ thuộc trạng thái vì hoá đơn, biên
//!   bản thường về sau khi đã ghi sổ; mọi lần thêm / gỡ đều ghi nhật ký.
//! - Chỉ gắn được file do chính mình tải lên, nếu không thì đoán id là lấy được link file của người khác.

use axum::extract::{Path, Query, State};
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::routes::files::{signed_url, thumb_url};
use crate::routes::{
    cash_vouchers, cod_settlements, debt_reconciliations, expenses, landed_costs, purchase_orders, returns,
    sales_orders, stock_documents, stock_transfers,
};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(list).post(create)).route("/{id}", delete(remove))
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum Entity {
    SalesOrder,
    PurchaseOrder,
    StockDocument,
    StockTransfer,
    ReturnOrder,
    LandedCost,
    CodSettlement,
    CashVoucher,
    Expense,
    DebtReconciliation,
}

impl Entity {
    const ALL: [Self; 10] = [
        Self::SalesOrder,
        Self::PurchaseOrder,
        Self::StockDocument,
        Self::StockTransfer,
        Self::ReturnOrder,
        Self::LandedCost,
        Self::CodSettlement,
        Self::CashVoucher,
        Self::Expense,
        Self::DebtReconciliation,
    ];

    /// Mã lưu trong `attachments.entity_type`.
    fn code(self) -> &'static str {
        match self {
            Self::SalesOrder => "SALES_ORDER",
            Self::PurchaseOrder => "PURCHASE_ORDER",
            Self::StockDocument => "STOCK_DOCUMENT",
            Self::StockTransfer => "STOCK_TRANSFER",
            Self::ReturnOrder => "RETURN_ORDER",
            Self::LandedCost => "LANDED_COST",
            Self::CodSettlement => "COD_SETTLEMENT",
            Self::CashVoucher => "CASH_VOUCHER",
            Self::Expense => "EXPENSE",
            Self::DebtReconciliation => "DEBT_RECONCILIATION",
        }
    }

    /// (bảng, cột loại chứng từ nếu quyền phụ thuộc loại)
    fn table(self) -> (&'static str, &'static str) {
        match self {
            Self::SalesOrder => ("sales_orders", "''"),
            Self::PurchaseOrder => ("purchase_orders", "''"),
            Self::StockDocument => ("stock_documents", "doc_type"),
            Self::StockTransfer => ("stock_transfers", "''"),
            Self::ReturnOrder => ("return_orders", "return_type"),
            Self::LandedCost => ("landed_costs", "''"),
            Self::CodSettlement => ("cod_settlements", "''"),
            Self::CashVoucher => ("cash_vouchers", "''"),
            Self::Expense => ("expenses", "''"),
            Self::DebtReconciliation => ("debt_reconciliations", "''"),
        }
    }

    fn perm(self, kind: &str, action: &str) -> ApiResult<String> {
        Ok(match self {
            Self::SalesOrder => format!("sales.order.{action}"),
            Self::PurchaseOrder => format!("purchase.order.{action}"),
            Self::StockDocument => stock_documents::perm(stock_documents::dir_of(kind), action),
            Self::StockTransfer => format!("inventory.transfer.{action}"),
            Self::ReturnOrder => returns::perm(kind, action)?,
            Self::LandedCost => format!("purchase.landed_cost.{action}"),
            Self::CodSettlement => format!("sales.cod.{action}"),
            Self::CashVoucher => format!("cash.voucher.{action}"),
            Self::Expense => format!("expense.expense.{action}"),
            Self::DebtReconciliation => format!("debt.reconciliation.{action}"),
        })
    }

    async fn ensure_view(self, state: &AppState, user: &AuthUser, id: u64) -> ApiResult<()> {
        match self {
            Self::SalesOrder => sales_orders::ensure_view(state, user, id).await,
            Self::PurchaseOrder => purchase_orders::ensure_view(state, user, id).await,
            Self::StockDocument => stock_documents::ensure_view(state, user, id).await,
            Self::StockTransfer => stock_transfers::ensure_view(state, user, id).await,
            Self::ReturnOrder => returns::ensure_view(state, user, id).await,
            Self::LandedCost => landed_costs::ensure_view(state, user, id).await,
            Self::CodSettlement => cod_settlements::ensure_view(state, user, id).await,
            Self::CashVoucher => cash_vouchers::ensure_view(state, user, id).await,
            Self::Expense => expenses::ensure_view(state, user, id).await,
            Self::DebtReconciliation => debt_reconciliations::ensure_view(state, user, id).await,
        }
    }
}

/// Kiểm quyền xem chứng từ; trả (số chứng từ, được thêm / gỡ file hay không).
async fn access(state: &AppState, user: &AuthUser, entity: Entity, id: u64) -> ApiResult<(String, bool)> {
    entity.ensure_view(state, user, id).await?;
    let (table, kind) = entity.table();
    let (code, kind): (String, String) = sqlx::query_as(&format!("SELECT code, {kind} FROM {table} WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy chứng từ".into()))?;
    let can_edit = user.can(&entity.perm(&kind, "create")?) || user.can(&entity.perm(&kind, "update")?);
    Ok((code, can_edit))
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    file_id: u64,
    original_name: String,
    mime_type: String,
    size_bytes: u64,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    #[sqlx(skip)]
    url: String,
    /// Bản thu nhỏ 200px (chỉ với ảnh).
    #[sqlx(skip)]
    thumb_url: Option<String>,
}

async fn load(state: &AppState, entity: Entity, id: u64) -> ApiResult<Vec<Row>> {
    let mut rows: Vec<Row> = sqlx::query_as(
        "SELECT a.id, a.file_id, f.original_name, f.mime_type, f.size_bytes, u.full_name AS created_by_name, a.created_at
           FROM attachments a JOIN files f ON f.id = a.file_id LEFT JOIN users u ON u.id = a.created_by
          WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id",
    )
    .bind(entity.code())
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    for r in rows.iter_mut() {
        r.url = signed_url(state, r.file_id);
        r.thumb_url = r.mime_type.starts_with("image/").then(|| thumb_url(state, r.file_id));
    }
    Ok(rows)
}

#[derive(Deserialize)]
struct ListQuery {
    entity_type: Entity,
    entity_id: u64,
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let (_, can_edit) = access(&state, &user, q.entity_type, q.entity_id).await?;
    let items = load(&state, q.entity_type, q.entity_id).await?;
    Ok(Json(json!({ "items": items, "can_edit": can_edit })))
}

#[derive(Deserialize)]
struct CreateReq {
    entity_type: Entity,
    entity_id: u64,
    file_id: u64,
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<CreateReq>) -> ApiResult<Json<Value>> {
    let (code, can_edit) = access(&state, &user, req.entity_type, req.entity_id).await?;
    if !can_edit {
        return Err(AppError::Forbidden.into());
    }
    let mut tx = state.db.begin().await?;
    // Khoá dòng file: hai yêu cầu gắn cùng file chạy lần lượt nên không tạo hai dòng trùng.
    let file: Option<(String, Option<u64>)> =
        sqlx::query_as("SELECT original_name, uploaded_by FROM files WHERE id = ? FOR UPDATE")
            .bind(req.file_id)
            .fetch_optional(&mut *tx)
            .await?;
    let name = match file {
        Some((name, Some(owner))) if owner == user.id => name,
        _ => return Err(AppError::field("file_id", "File không tồn tại hoặc không phải do bạn tải lên").into()),
    };
    let (used,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM attachments WHERE entity_type = ? AND entity_id = ? AND file_id = ?)",
    )
    .bind(req.entity_type.code())
    .bind(req.entity_id)
    .bind(req.file_id)
    .fetch_one(&mut *tx)
    .await?;
    if !used {
        sqlx::query("INSERT INTO attachments (entity_type, entity_id, file_id, created_by) VALUES (?, ?, ?, ?)")
            .bind(req.entity_type.code())
            .bind(req.entity_id)
            .bind(req.file_id)
            .bind(user.id)
            .execute(&mut *tx)
            .await?;
        log(&mut tx, &user, "ATTACH", req.entity_type, (req.entity_id, &code), &name).await?;
    }
    tx.commit().await?;
    let items = load(&state, req.entity_type, req.entity_id).await?;
    Ok(Json(json!({ "items": items, "can_edit": can_edit })))
}

/// Gỡ file khỏi chứng từ; file gốc vẫn giữ trong kho file để tra lại theo nhật ký.
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    let not_found = || AppError::NotFound("Không tìm thấy file đính kèm".into());
    let row: Option<(String, u64, String)> = sqlx::query_as(
        "SELECT a.entity_type, a.entity_id, f.original_name FROM attachments a JOIN files f ON f.id = a.file_id WHERE a.id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    let (kind, entity_id, name) = row.ok_or_else(not_found)?;
    let entity = Entity::ALL.into_iter().find(|e| e.code() == kind).ok_or_else(not_found)?;
    let (code, can_edit) = access(&state, &user, entity, entity_id).await?;
    if !can_edit {
        return Err(AppError::Forbidden.into());
    }
    let mut tx = state.db.begin().await?;
    let done = sqlx::query("DELETE FROM attachments WHERE id = ?").bind(id).execute(&mut *tx).await?.rows_affected();
    if done == 0 {
        return Err(not_found().into());
    }
    log(&mut tx, &user, "DETACH", entity, (entity_id, &code), &name).await?;
    tx.commit().await?;
    Ok(Json(json!({ "items": load(&state, entity, entity_id).await?, "can_edit": can_edit })))
}

/// Nhật ký thêm (`ATTACH`) / gỡ (`DETACH`) file, `doc` = (id, số chứng từ).
async fn log(
    tx: &mut sqlx::Transaction<'_, sqlx::MySql>,
    user: &AuthUser,
    action: &str,
    entity: Entity,
    doc: (u64, &str),
    file: &str,
) -> sqlx::Result<()> {
    let data = Some(json!({ "file": file }));
    let (before, after) = if action == "DETACH" { (data, None) } else { (None, data) };
    let entity_type = entity.code().to_lowercase();
    log_change(&mut **tx, &user.actor, action, "attachments", &entity_type, doc.0, Some(doc.1), before, after).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use miho_core::permissions::FEATURES;

    #[test]
    fn code_matches_request_value() {
        for e in Entity::ALL {
            assert_eq!(serde_json::from_value::<Entity>(json!(e.code())).unwrap(), e);
        }
    }

    /// Quyền gõ sai thì chỉ ADMIN thêm được file mà không ai biết: mọi mã phải có trong danh mục quyền.
    #[test]
    fn permissions_exist() {
        for e in Entity::ALL {
            for kind in ["RECEIPT", "ISSUE", "CUSTOMER_RETURN", "EXCHANGE", "SUPPLIER_RETURN"] {
                for action in ["create", "update"] {
                    let Ok(code) = e.perm(kind, action) else { continue };
                    let parts: Vec<&str> = code.split('.').collect();
                    let found = FEATURES
                        .iter()
                        .any(|f| f.0 == parts[0] && f.1 == parts[1] && f.3.iter().any(|a| a.0 == parts[2]));
                    assert!(found, "{code}");
                }
            }
        }
    }
}
