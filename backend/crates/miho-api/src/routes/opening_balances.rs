//! Số dư đầu kỳ tài khoản (§5.12, giai đoạn 9): một bút toán duy nhất ngày số dư đầu (`source_type` OPENING, ghi sổ ngay,
//! không qua duyệt). Chỉ TK chi tiết loại 1–4; tổng Nợ = tổng Có (phần chênh ghi vào TK vốn, vd 4111 / 4211).
//! - Sổ cái / Bảng CĐPS tính bút toán này vào số dư đầu kỳ; dựng lại sổ không xoá nó.
//! - Sửa / xoá được khi kỳ chứa ngày số dư đầu (cả ngày cũ và ngày mới) đang mở; thay toàn bộ dòng.
//! - Gợi ý điền sẵn từ số dư đầu của quỹ (TK của quỹ) và công nợ đầu kỳ (TK 131 / 331 theo đối tượng).
//!   Tồn kho đầu kỳ vào sổ qua phiếu kiểm kê / nhập khác nên không nằm trong gợi ý.

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::journal::{is_balance_sheet_account, opening_lines, SRC_OPENING};
use miho_core::sequence::next_number;
use miho_core::stock::open_period;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::routes::manual_journal::{check_lines, LineReq};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

const DESCRIPTION: &str = "Số dư đầu kỳ tài khoản";

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(get_opening).put(save).delete(remove)).route("/suggest", get(suggest))
}

#[derive(Serialize, sqlx::FromRow)]
struct Head {
    id: u64,
    code: String,
    entry_date: NaiveDate,
    period_code: String,
    period_status: String,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineOut {
    account_id: u64,
    account_code: String,
    account_name: String,
    debit: Decimal,
    credit: Decimal,
    partner_id: Option<u64>,
    partner_name: Option<String>,
    description: Option<String>,
}

async fn get_opening(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.opening.view")?;
    let head: Option<Head> = sqlx::query_as(
        "SELECT e.id, e.code, e.entry_date, p.code AS period_code, p.status AS period_status, u.full_name AS created_by_name,
                e.created_at
           FROM journal_entries e JOIN fiscal_periods p ON p.id = e.period_id LEFT JOIN users u ON u.id = e.created_by
          WHERE e.source_type = ? ORDER BY e.id LIMIT 1",
    )
    .bind(SRC_OPENING)
    .fetch_optional(&state.db)
    .await?;
    let lines: Vec<LineOut> = match &head {
        Some(h) => {
            sqlx::query_as(
                "SELECT l.gl_account_id AS account_id, a.code AS account_code, a.name AS account_name, l.debit, l.credit,
                        l.partner_id, p.name AS partner_name, l.description
                   FROM journal_lines l JOIN gl_accounts a ON a.id = l.gl_account_id LEFT JOIN partners p ON p.id = l.partner_id
                  WHERE l.entry_id = ? ORDER BY l.id",
            )
            .bind(h.id)
            .fetch_all(&state.db)
            .await?
        }
        None => Vec::new(),
    };
    Ok(Json(json!({ "entry": head, "lines": lines })))
}

#[derive(Deserialize, Serialize)]
struct SaveReq {
    entry_date: NaiveDate,
    lines: Vec<LineReq>,
}

/// Bút toán số dư đầu hiện có (khoá để sửa): (id, số, ngày).
async fn lock_existing(tx: &mut Tx<'_>) -> ApiResult<Option<(u64, String, NaiveDate)>> {
    Ok(sqlx::query_as(
        "SELECT id, code, entry_date FROM journal_entries WHERE source_type = ? ORDER BY id LIMIT 1 FOR UPDATE",
    )
    .bind(SRC_OPENING)
    .fetch_optional(&mut **tx)
    .await?)
}

/// Dòng hiện có, để ghi nhật ký trước / sau.
async fn current_lines(tx: &mut Tx<'_>, id: u64) -> ApiResult<Value> {
    let rows: Vec<(u64, Decimal, Decimal, Option<u64>)> = sqlx::query_as(
        "SELECT gl_account_id, debit, credit, partner_id FROM journal_lines WHERE entry_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(json!(rows
        .into_iter()
        .map(|(a, d, c, p)| json!({ "account_id": a, "debit": d, "credit": c, "partner_id": p }))
        .collect::<Vec<_>>()))
}

async fn save(State(state): State<AppState>, user: AuthUser, Json(mut req): Json<SaveReq>) -> ApiResult<Json<Value>> {
    user.require("accounting.opening.update")?;
    let mut tx = state.db.begin().await?;
    check_lines(&mut tx, &mut req.lines).await?;
    for (i, l) in req.lines.iter().enumerate() {
        let (code,): (String,) =
            sqlx::query_as("SELECT code FROM gl_accounts WHERE id = ?").bind(l.account_id).fetch_one(&mut *tx).await?;
        if !is_balance_sheet_account(&code) {
            return Err(AppError::business(
                "OPENING_ACCOUNT",
                format!("Dòng {}: TK {code} không có số dư đầu kỳ, chỉ nhập TK loại 1–4", i + 1),
            )
            .into());
        }
    }
    let existing = lock_existing(&mut tx).await?;
    if let Some((_, _, old_date)) = &existing {
        // Ngày cũ cũng phải thuộc kỳ đang mở (không sửa số dư đầu đã khoá sổ).
        open_period(&mut tx, *old_date).await?;
    }
    let (period_id, _) = open_period(&mut tx, req.entry_date).await?;

    let (id, code, before) = match existing {
        Some((id, code, old_date)) => {
            let before = json!({ "entry_date": old_date, "lines": current_lines(&mut tx, id).await? });
            sqlx::query("UPDATE journal_entries SET entry_date = ?, period_id = ? WHERE id = ?")
                .bind(req.entry_date)
                .bind(period_id)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM journal_lines WHERE entry_id = ?").bind(id).execute(&mut *tx).await?;
            (id, code, Some(before))
        }
        None => {
            let code = next_number(&mut tx, "JOURNAL").await?;
            let id = sqlx::query(
                "INSERT INTO journal_entries (code, entry_date, period_id, source_type, source_code, event_code, description,
                                              is_manual, status, created_by)
                 VALUES (?, ?, ?, ?, ?, 'OPENING_BALANCE', ?, 0, 'POSTED', ?)",
            )
            .bind(&code)
            .bind(req.entry_date)
            .bind(period_id)
            .bind(SRC_OPENING)
            .bind(&code)
            .bind(DESCRIPTION)
            .bind(user.id)
            .execute(&mut *tx)
            .await?
            .last_insert_id();
            sqlx::query("UPDATE journal_entries SET source_id = id WHERE id = ?").bind(id).execute(&mut *tx).await?;
            (id, code, None)
        }
    };
    let mut qb = QueryBuilder::<MySql>::new(
        "INSERT INTO journal_lines (entry_id, gl_account_id, debit, credit, partner_id, description) ",
    );
    qb.push_values(&req.lines, |mut b, l| {
        b.push_bind(id)
            .push_bind(l.account_id)
            .push_bind(l.debit)
            .push_bind(l.credit)
            .push_bind(l.partner_id)
            .push_bind(&l.description);
    });
    qb.build().execute(&mut *tx).await?;
    let action = if before.is_some() { "UPDATE" } else { "CREATE" };
    log_change(
        &mut *tx,
        &user.actor,
        action,
        "accounting",
        "opening_balance",
        id,
        Some(&code),
        before,
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    get_opening(State(state), user).await
}

async fn remove(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.opening.update")?;
    let mut tx = state.db.begin().await?;
    let Some((id, code, date)) = lock_existing(&mut tx).await? else {
        return Err(AppError::NotFound("Chưa nhập số dư đầu kỳ".into()).into());
    };
    open_period(&mut tx, date).await?;
    let before = json!({ "entry_date": date, "lines": current_lines(&mut tx, id).await? });
    // Dòng bút toán xoá theo ON DELETE CASCADE.
    sqlx::query("DELETE FROM journal_entries WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "accounting", "opening_balance", id, Some(&code), Some(before), None)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({ "deleted": true })))
}

/// TK chi tiết đang dùng đầu tiên theo số hiệu bắt đầu bằng `prefix` (vd 131 hoặc TK con của 131).
async fn first_postable(db: &sqlx::MySqlPool, prefix: &str) -> ApiResult<Option<u64>> {
    let row: Option<(u64,)> = sqlx::query_as(
        "SELECT id FROM gl_accounts WHERE code LIKE ? AND is_postable = 1 AND is_active = 1 ORDER BY code LIMIT 1",
    )
    .bind(format!("{prefix}%"))
    .fetch_optional(db)
    .await?;
    Ok(row.map(|r| r.0))
}

/// Dòng gợi ý: số dư đầu của quỹ theo TK của quỹ; công nợ đầu kỳ theo đối tượng vào TK 131 (phải thu) / 331 (phải trả).
async fn suggest(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.opening.view")?;
    let db = &state.db;
    let mut balances: Vec<(u64, Option<u64>, Decimal)> = Vec::new();
    let funds: Vec<(u64, Decimal)> = sqlx::query_as(
        "SELECT c.gl_account_id, SUM(c.opening_balance) FROM cash_accounts c JOIN gl_accounts g ON g.id = c.gl_account_id
          GROUP BY c.gl_account_id, g.code ORDER BY g.code",
    )
    .fetch_all(db)
    .await?;
    balances.extend(funds.into_iter().map(|(a, b)| (a, None, b)));
    // debit − credit trên sổ công nợ cùng chiều với số dư Nợ − Có trên TK 131 / 331.
    let debts: Vec<(String, u64, Decimal)> = sqlx::query_as(
        "SELECT d.side, d.partner_id, SUM(d.debit - d.credit) FROM debt_entries d JOIN partners p ON p.id = d.partner_id
          WHERE d.doc_type = 'OPENING' GROUP BY d.side, d.partner_id ORDER BY d.side, MIN(p.code)",
    )
    .fetch_all(db)
    .await?;
    if !debts.is_empty() {
        for (side, prefix) in [("AR", "131"), ("AP", "331")] {
            let rows: Vec<&(String, u64, Decimal)> = debts.iter().filter(|d| d.0 == side).collect();
            if rows.is_empty() {
                continue;
            }
            let account = first_postable(db, prefix).await?.ok_or_else(|| {
                AppError::business("OPENING_ACCOUNT", format!("Chưa có TK {prefix} chi tiết đang dùng"))
            })?;
            balances.extend(rows.into_iter().map(|d| (account, Some(d.1), d.2)));
        }
    }
    let lines: Vec<Value> = opening_lines(&balances)
        .into_iter()
        .map(
            |l| json!({ "account_id": l.account_id, "debit": l.debit, "credit": l.credit, "partner_id": l.partner_id }),
        )
        .collect();
    Ok(Json(json!({ "lines": lines })))
}
