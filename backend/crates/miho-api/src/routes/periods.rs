//! Kỳ kế toán (UC-ACC-01, UC-ACC-02): danh sách kỳ, checklist đóng kỳ, đóng kỳ (kết chuyển 911), mở lại kỳ.
//!
//! - Kỳ (tháng) tự tạo khi có chứng từ đầu tiên trong tháng (`stock::open_period`).
//! - Đóng kỳ theo thứ tự: mọi kỳ trước phải đã đóng; mở lại chỉ kỳ đóng gần nhất (không còn kỳ sau đã đóng).
//! - Đóng kỳ: chạy checklist (mục chặn phải đạt), ghi bút toán kết chuyển 911 → 421 ngày cuối kỳ, kỳ thành CLOSED.
//!   Kỳ đã đóng thì mọi bút toán / phiếu kho / phiếu thu chi có ngày trong kỳ bị chặn (`PERIOD_CLOSED`).
//! - Mở lại: bắt buộc lý do, xoá bút toán kết chuyển của kỳ, ghi nhật ký.
//! - Đóng kỳ ghi số cộng sẵn của kỳ cho sổ sách / báo cáo, mở lại thì xoá (`miho_core::totals`).

use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Duration, NaiveDate, Utc};
use miho_core::journal::{closing_accounts, closing_lines, pnl_balances, post_period_close, remove_period_close};
use miho_core::stock::vn_date;
use miho_core::{totals, AppError};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, Transaction};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::routes::allocations::unfinished_rules;
use crate::routes::stock_documents::vn_day_start;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list))
        .route("/{id}/checklist", get(checklist))
        .route("/{id}/close", post(close))
        .route("/{id}/reopen", post(reopen))
}

#[derive(Serialize, sqlx::FromRow)]
struct PeriodRow {
    id: u64,
    code: String,
    fiscal_year: i16,
    start_date: NaiveDate,
    end_date: NaiveDate,
    status: String,
    cost_method: String,
    closed_by_name: Option<String>,
    closed_at: Option<chrono::DateTime<Utc>>,
    entry_count: i64,
}

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.period.view")?;
    let rows: Vec<PeriodRow> = sqlx::query_as(
        "SELECT p.id, p.code, p.fiscal_year, p.start_date, p.end_date, p.status, p.cost_method, u.full_name AS closed_by_name,
                p.closed_at, (SELECT COUNT(*) FROM journal_entries e WHERE e.period_id = p.id AND e.status <> 'DRAFT') AS entry_count
           FROM fiscal_periods p LEFT JOIN users u ON u.id = p.closed_by
          ORDER BY p.start_date DESC",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "items": rows })))
}

#[derive(sqlx::FromRow)]
struct Period {
    id: u64,
    code: String,
    start_date: NaiveDate,
    end_date: NaiveDate,
    status: String,
    cost_method: String,
}

async fn load(tx: &mut Tx<'_>, id: u64) -> ApiResult<Period> {
    sqlx::query_as(
        "SELECT id, code, start_date, end_date, status, cost_method FROM fiscal_periods WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy kỳ kế toán".into()).into())
}

/// Một mục checklist đóng kỳ. `blocking` = không đạt thì không đóng được.
#[derive(Serialize)]
struct Check {
    key: &'static str,
    label: &'static str,
    ok: bool,
    blocking: bool,
    detail: String,
    /// Chứng từ chưa xử lý: (loại chứng từ, số lượng).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    items: Vec<(String, i64)>,
}

/// Chứng từ nháp / chờ duyệt / đang xử lý có ngày trong kỳ, theo loại.
async fn pending_documents(tx: &mut Tx<'_>, p: &Period) -> ApiResult<Vec<(String, i64)>> {
    let (from, to) = (p.start_date, p.end_date);
    let (at_from, at_to) = (vn_day_start(from), vn_day_start(to + Duration::days(1)));
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT 'Phiếu nhập / xuất kho nháp', COUNT(*) FROM stock_documents WHERE status = 'DRAFT' AND posting_date BETWEEN ? AND ?
         UNION ALL SELECT 'Phiếu thu / chi nháp', COUNT(*) FROM cash_vouchers WHERE status = 'DRAFT' AND posting_date BETWEEN ? AND ?
         UNION ALL SELECT 'Đơn bán nháp / chờ duyệt', COUNT(*) FROM sales_orders
                    WHERE status IN ('DRAFT', 'PENDING_APPROVAL') AND order_date >= ? AND order_date < ?
         UNION ALL SELECT 'Đơn mua nháp / chờ duyệt', COUNT(*) FROM purchase_orders
                    WHERE status IN ('DRAFT', 'PENDING_APPROVAL') AND order_date BETWEEN ? AND ?
         UNION ALL SELECT 'Phiếu chuyển kho nháp', COUNT(*) FROM stock_transfers WHERE status = 'DRAFT' AND created_at >= ? AND created_at < ?
         UNION ALL SELECT 'Phiếu hàng lỗi chưa xử lý', COUNT(*) FROM damage_reports
                    WHERE status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED') AND created_at >= ? AND created_at < ?
         UNION ALL SELECT 'Phiếu kiểm kê chưa duyệt', COUNT(*) FROM stock_counts
                    WHERE status IN ('DRAFT', 'COUNTING', 'REVIEW') AND created_at >= ? AND created_at < ?
         UNION ALL SELECT 'Phiếu trả / đổi hàng chưa hoàn tất', COUNT(*) FROM return_orders
                    WHERE status IN ('DRAFT', 'CONFIRMED', 'STOCKED') AND return_date BETWEEN ? AND ?
         UNION ALL SELECT 'Chi phí mua hàng nháp', COUNT(*) FROM landed_costs WHERE status = 'DRAFT' AND cost_date BETWEEN ? AND ?
         UNION ALL SELECT 'Phiếu đối soát COD / sàn nháp', COUNT(*) FROM cod_settlements WHERE status = 'DRAFT' AND doc_date BETWEEN ? AND ?
         UNION ALL SELECT 'Chi phí hoạt động nháp', COUNT(*) FROM expenses WHERE status = 'DRAFT' AND expense_date BETWEEN ? AND ?
         UNION ALL SELECT 'Bảng lương nháp', COUNT(*) FROM payrolls WHERE status = 'DRAFT' AND posting_date BETWEEN ? AND ?
         UNION ALL SELECT 'Bút toán tay nháp / chờ duyệt', COUNT(*) FROM journal_entries
                    WHERE is_manual = 1 AND status = 'DRAFT' AND entry_date BETWEEN ? AND ?",
    )
    .bind(from).bind(to)
    .bind(from).bind(to)
    .bind(at_from).bind(at_to)
    .bind(from).bind(to)
    .bind(at_from).bind(at_to)
    .bind(at_from).bind(at_to)
    .bind(at_from).bind(at_to)
    .bind(from).bind(to)
    .bind(from).bind(to)
    .bind(from).bind(to)
    .bind(from).bind(to)
    .bind(from).bind(to)
    .bind(from).bind(to)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows.into_iter().filter(|r| r.1 > 0).collect())
}

/// Checklist đóng kỳ (§UC-ACC-02) kèm lãi / lỗ dự kiến của kỳ.
async fn run_checklist(tx: &mut Tx<'_>, p: &Period) -> ApiResult<(Vec<Check>, Decimal)> {
    let mut checks = Vec::new();

    let (prior,): (Option<String>,) = sqlx::query_as(
        "SELECT GROUP_CONCAT(code ORDER BY start_date SEPARATOR ', ') FROM fiscal_periods WHERE status = 'OPEN' AND start_date < ?",
    )
    .bind(p.start_date)
    .fetch_one(&mut **tx)
    .await?;
    checks.push(Check {
        key: "prior",
        label: "Các kỳ trước đã đóng",
        ok: prior.is_none(),
        blocking: true,
        detail: match &prior {
            Some(c) => format!("Đóng trước các kỳ: {c}"),
            None => "Không còn kỳ trước đang mở".into(),
        },
        items: vec![],
    });

    let pending = pending_documents(tx, p).await?;
    let total: i64 = pending.iter().map(|r| r.1).sum();
    checks.push(Check {
        key: "drafts",
        label: "Chứng từ nháp / chờ duyệt trong kỳ",
        ok: total == 0,
        blocking: false,
        detail: if total == 0 {
            "Không còn chứng từ tồn đọng".into()
        } else {
            format!("{total} chứng từ chưa xử lý; sau khi đóng kỳ không ghi sổ được với ngày trong kỳ")
        },
        items: pending,
    });

    let avg_period = p.cost_method == "AVG_PERIOD";
    checks.push(Check {
        key: "cost",
        label: "Giá vốn cuối kỳ",
        ok: !avg_period,
        blocking: true,
        detail: if avg_period {
            "Kỳ dùng bình quân cuối kỳ: chưa có chức năng tính lại giá vốn cuối kỳ, chưa đóng được".into()
        } else {
            "Giá vốn đã chốt khi xuất kho (FIFO / bình quân di động)".into()
        },
        items: vec![],
    });

    let unfinished = unfinished_rules(tx, p.id).await?;
    checks.push(Check {
        key: "allocation",
        label: "Phân bổ chi phí quản trị",
        ok: unfinished.is_empty(),
        blocking: false,
        detail: if unfinished.is_empty() {
            "Không còn quy tắc phân bổ cần chạy".into()
        } else {
            format!("Chưa chạy hoặc cần chạy lại: {}; sau khi đóng kỳ không phân bổ được", unfinished.join(", "))
        },
        items: vec![],
    });

    let (debit, credit): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(l.debit), 0), COALESCE(SUM(l.credit), 0)
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE e.period_id = ? AND e.status <> 'DRAFT'",
    )
    .bind(p.id)
    .fetch_one(&mut **tx)
    .await?;
    checks.push(Check {
        key: "balance",
        label: "Cân đối Nợ = Có",
        ok: debit == credit,
        blocking: true,
        detail: format!("Phát sinh Nợ {debit}, phát sinh Có {credit}"),
        items: vec![],
    });

    let (acc_911, acc_profit) = closing_accounts(&mut **tx).await?;
    checks.push(Check {
        key: "accounts",
        label: "TK kết chuyển",
        ok: acc_911.is_some() && acc_profit.is_some(),
        blocking: true,
        detail: match (&acc_911, &acc_profit) {
            (Some(_), Some((_, code))) => format!("Kết chuyển qua TK 911 sang TK {code}"),
            _ => "Thiếu TK 911 hoặc TK 421 / 4212 hạch toán được (TK chi tiết đang dùng)".into(),
        },
        items: vec![],
    });

    let today = vn_date(Utc::now());
    checks.push(Check {
        key: "ended",
        label: "Kỳ đã kết thúc",
        ok: today > p.end_date,
        blocking: false,
        detail: if today > p.end_date {
            "Đã qua ngày cuối kỳ".into()
        } else {
            "Kỳ chưa hết: sau khi đóng, chứng từ các ngày còn lại của kỳ sẽ bị chặn".into()
        },
        items: vec![],
    });

    let balances = pnl_balances(&mut **tx, p.end_date).await?;
    let (_, _, profit) = closing_lines(&balances, 0, 0);
    Ok((checks, profit))
}

async fn checklist(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("accounting.period.view")?;
    let mut tx = state.db.begin().await?;
    let p = load(&mut tx, id).await?;
    let (checks, profit) = run_checklist(&mut tx, &p).await?;
    tx.rollback().await?;
    let can_close = p.status == "OPEN" && checks.iter().all(|c| c.ok || !c.blocking);
    Ok(Json(json!({ "status": p.status, "checks": checks, "profit": profit, "can_close": can_close })))
}

async fn close(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("accounting.period.close")?;
    let mut tx = state.db.begin().await?;
    // Khoá mọi kỳ theo thứ tự để hai lần đóng / mở đồng thời không chen nhau.
    sqlx::query("SELECT id FROM fiscal_periods ORDER BY id FOR UPDATE").fetch_all(&mut *tx).await?;
    let p = load(&mut tx, id).await?;
    if p.status != "OPEN" {
        return Err(AppError::business("PERIOD_NOT_OPEN", format!("Kỳ {} không ở trạng thái mở", p.code)).into());
    }
    let (checks, _) = run_checklist(&mut tx, &p).await?;
    if let Some(c) = checks.iter().find(|c| c.blocking && !c.ok) {
        return Err(AppError::business("PERIOD_CHECKLIST", format!("{}: {}", c.label, c.detail)).into());
    }
    let profit = post_period_close(&mut tx, p.id, &p.code, p.end_date, Some(user.id)).await?;
    totals::store(&mut tx, p.id, p.end_date).await?;
    sqlx::query(
        "UPDATE fiscal_periods SET status = 'CLOSED', closed_by = ?, closed_at = CURRENT_TIMESTAMP(3) WHERE id = ?",
    )
    .bind(user.id)
    .bind(p.id)
    .execute(&mut *tx)
    .await?;
    let result = json!({ "profit": profit });
    log_change(
        &mut *tx,
        &user.actor,
        "CLOSE",
        "accounting",
        "fiscal_period",
        p.id,
        Some(&p.code),
        Some(json!({ "status": "OPEN" })),
        Some(json!({ "status": "CLOSED", "profit": profit })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
struct ReopenReq {
    #[serde(default)]
    reason: String,
}

async fn reopen(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReopenReq>,
) -> ApiResult<Json<Value>> {
    user.require("accounting.period.reopen")?;
    let reason = req.reason.trim();
    if reason.is_empty() {
        return Err(AppError::field("reason", "Nhập lý do mở lại kỳ").into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT id FROM fiscal_periods ORDER BY id FOR UPDATE").fetch_all(&mut *tx).await?;
    let p = load(&mut tx, id).await?;
    if p.status != "CLOSED" {
        return Err(AppError::business("PERIOD_NOT_CLOSED", format!("Kỳ {} không ở trạng thái đã đóng", p.code)).into());
    }
    let (later,): (Option<String>,) = sqlx::query_as(
        "SELECT GROUP_CONCAT(code ORDER BY start_date SEPARATOR ', ') FROM fiscal_periods WHERE status <> 'OPEN' AND start_date > ?",
    )
    .bind(p.start_date)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(c) = later {
        return Err(AppError::business("PERIOD_ORDER", format!("Mở lại các kỳ sau trước: {c}")).into());
    }
    let removed = remove_period_close(&mut tx, p.id).await?;
    totals::clear(&mut tx, p.id).await?;
    sqlx::query("UPDATE fiscal_periods SET status = 'OPEN', closed_by = NULL, closed_at = NULL WHERE id = ?")
        .bind(p.id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "REOPEN",
        "accounting",
        "fiscal_period",
        p.id,
        Some(&p.code),
        Some(json!({ "status": "CLOSED" })),
        Some(json!({ "status": "OPEN", "reason": reason, "removed_entries": removed })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
