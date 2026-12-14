//! Bút toán thủ công có duyệt (§5.12, UC-ACC-06): Nháp → Chờ duyệt → Đã ghi sổ (bị từ chối thì về sửa lại) → Đã huỷ.
//! - Lưu ngay trong `journal_entries` (`is_manual` = 1, nguồn MANUAL = chính nó); chưa duyệt thì status DRAFT
//!   nên không vào sổ, báo cáo; trạng thái duyệt ở `approval_status`.
//! - Dòng: TK chi tiết đang dùng, đúng một bên Nợ / Có, đối tượng chỉ giữ trên TK theo dõi đối tượng; tổng Nợ = tổng Có.
//! - Duyệt: kiểm lại dòng, kỳ chứa ngày bút toán phải đang mở. Huỷ bút toán đã ghi sổ = bút toán đảo ngày hôm nay.
//! - Bút toán tay không ghi sổ công nợ / sổ quỹ / thẻ kho: điều chỉnh TK 131, 331, 111, 112, 156 sẽ làm lệch
//!   báo cáo Đối chiếu sổ (đúng mục đích: thấy được phần điều chỉnh ngoài sổ chi tiết).

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::journal::{check_manual_lines, reverse_manual, SRC_MANUAL};
use miho_core::sequence::next_number;
use miho_core::stock::{open_period, vn_date};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::notify::{self, Note, Scope};
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/submit", post(submit))
        .route("/{id}/approve", post(approve))
        .route("/{id}/reject", post(reject))
        .route("/{id}/cancel", post(cancel))
}

/// Trạng thái hiển thị: DRAFT, PENDING, REJECTED (chưa vào sổ), POSTED, REVERSED.
const STATE_SQL: &str = "IF(e.status = 'DRAFT', COALESCE(e.approval_status, 'DRAFT'), e.status)";

// ---------------------------------------------------------------- danh sách

#[derive(Deserialize)]
struct ListQuery {
    q: Option<String>,
    state: Option<String>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    entry_date: NaiveDate,
    description: String,
    state: String,
    amount: Decimal,
    reversal_of_id: Option<u64>,
    reversal_of_code: Option<String>,
    created_by_name: Option<String>,
    approved_by_name: Option<String>,
}

fn push_filter(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery) {
    qb.push(" WHERE e.is_manual = 1");
    if let Some(s) = non_empty(q.state.as_deref()) {
        qb.push(format!(" AND {STATE_SQL} = ")).push_bind(s.to_string());
    }
    if let Some(f) = q.from {
        qb.push(" AND e.entry_date >= ").push_bind(f);
    }
    if let Some(t) = q.to {
        qb.push(" AND e.entry_date <= ").push_bind(t);
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        let p = like_pattern(text);
        qb.push(" AND (e.code LIKE ").push_bind(p.clone()).push(" OR e.description LIKE ").push_bind(p).push(")");
    }
}

async fn list(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Page<Row>>> {
    user.require("accounting.journal.view")?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };
    let mut qb = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM journal_entries e");
    push_filter(&mut qb, &q);
    let (total,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT e.id, e.code, e.entry_date, e.description, {STATE_SQL} AS state,
                (SELECT COALESCE(SUM(l.debit), 0) FROM journal_lines l WHERE l.entry_id = e.id) AS amount,
                e.reversal_of_id, r.code AS reversal_of_code, cu.full_name AS created_by_name, au.full_name AS approved_by_name
           FROM journal_entries e
           LEFT JOIN journal_entries r ON r.id = e.reversal_of_id
           LEFT JOIN users cu ON cu.id = e.created_by
           LEFT JOIN users au ON au.id = e.approved_by"
    ));
    push_filter(&mut qb, &q);
    qb.push(" ORDER BY e.entry_date DESC, e.id DESC LIMIT ")
        .push_bind(paging.size())
        .push(" OFFSET ")
        .push_bind(paging.offset());
    let rows: Vec<Row> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows, total, &paging)))
}

// ---------------------------------------------------------------- chi tiết

#[derive(Serialize, sqlx::FromRow)]
struct Detail {
    id: u64,
    code: String,
    entry_date: NaiveDate,
    description: String,
    state: String,
    reversal_of_id: Option<u64>,
    reversal_of_code: Option<String>,
    /// Bút toán đảo (khi đã huỷ).
    reversed_by_id: Option<u64>,
    reversed_by_code: Option<String>,
    created_by: Option<u64>,
    created_by_name: Option<String>,
    created_at: DateTime<Utc>,
    submitted_by_name: Option<String>,
    submitted_at: Option<DateTime<Utc>>,
    approved_by_name: Option<String>,
    approved_at: Option<DateTime<Utc>>,
    reject_reason: Option<String>,
    cancelled_at: Option<DateTime<Utc>>,
    cancel_reason: Option<String>,
    version: u32,
    #[sqlx(skip)]
    lines: Vec<LineOut>,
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

async fn load_detail(state: &AppState, id: u64) -> ApiResult<Detail> {
    let mut d: Detail = sqlx::query_as(&format!(
        "SELECT e.id, e.code, e.entry_date, e.description, {STATE_SQL} AS state, e.reversal_of_id, r.code AS reversal_of_code,
                rv.id AS reversed_by_id, rv.code AS reversed_by_code, e.created_by, cu.full_name AS created_by_name, e.created_at,
                su.full_name AS submitted_by_name, e.submitted_at, au.full_name AS approved_by_name, e.approved_at,
                e.reject_reason, e.cancelled_at, e.cancel_reason, e.version
           FROM journal_entries e
           LEFT JOIN journal_entries r ON r.id = e.reversal_of_id
           LEFT JOIN journal_entries rv ON rv.reversal_of_id = e.id
           LEFT JOIN users cu ON cu.id = e.created_by
           LEFT JOIN users su ON su.id = e.submitted_by
           LEFT JOIN users au ON au.id = e.approved_by
          WHERE e.id = ? AND e.is_manual = 1"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy bút toán thủ công".into()))?;
    d.lines = sqlx::query_as(
        "SELECT l.gl_account_id AS account_id, a.code AS account_code, a.name AS account_name, l.debit, l.credit,
                l.partner_id, p.name AS partner_name, l.description
           FROM journal_lines l JOIN gl_accounts a ON a.id = l.gl_account_id LEFT JOIN partners p ON p.id = l.partner_id
          WHERE l.entry_id = ? ORDER BY l.id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(d)
}

async fn get_one(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.view")?;
    Ok(Json(load_detail(&state, id).await?))
}

// ---------------------------------------------------------------- thêm / sửa nháp

#[derive(Deserialize, Serialize)]
pub(crate) struct LineReq {
    pub(crate) account_id: u64,
    #[serde(default)]
    pub(crate) debit: Decimal,
    #[serde(default)]
    pub(crate) credit: Decimal,
    pub(crate) partner_id: Option<u64>,
    pub(crate) description: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct EntryReq {
    entry_date: NaiveDate,
    description: String,
    lines: Vec<LineReq>,
    #[serde(skip_serializing)]
    version: Option<u32>,
}

const MAX_LINES: usize = 200;

fn lines_error(msg: impl Into<String>) -> AppError {
    AppError::business("MANUAL_ENTRY_LINES", msg)
}

/// Kiểm tra dòng theo hệ thống TK hiện tại: TK chi tiết đang dùng; đối tượng chỉ giữ trên TK theo dõi đối tượng.
pub(crate) async fn check_lines(tx: &mut Tx<'_>, lines: &mut [LineReq]) -> ApiResult<()> {
    if lines.len() > MAX_LINES {
        return Err(lines_error(format!("Bút toán tối đa {MAX_LINES} dòng")).into());
    }
    let amounts: Vec<(Decimal, Decimal)> = lines.iter().map(|l| (l.debit, l.credit)).collect();
    check_manual_lines(&amounts).map_err(lines_error)?;
    for (i, l) in lines.iter_mut().enumerate() {
        let n = i + 1;
        let acc: Option<(String, bool, bool, bool)> = sqlx::query_as(
            "SELECT code, is_postable = 1, is_active = 1, track_partner = 1 FROM gl_accounts WHERE id = ?",
        )
        .bind(l.account_id)
        .fetch_optional(&mut **tx)
        .await?;
        let Some((code, postable, active, track_partner)) = acc else {
            return Err(lines_error(format!("Dòng {n}: không tìm thấy tài khoản")).into());
        };
        if !postable {
            return Err(lines_error(format!("Dòng {n}: TK {code} là TK tổng hợp, chọn TK chi tiết")).into());
        }
        if !active {
            return Err(lines_error(format!("Dòng {n}: TK {code} đã ngừng dùng")).into());
        }
        if !track_partner {
            l.partner_id = None;
        }
        if let Some(p) = l.partner_id {
            let (ok,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM partners WHERE id = ?)")
                .bind(p)
                .fetch_one(&mut **tx)
                .await?;
            if !ok {
                return Err(lines_error(format!("Dòng {n}: không tìm thấy đối tượng")).into());
            }
        }
        l.description = non_empty(l.description.as_deref()).map(|s| s.chars().take(512).collect());
    }
    Ok(())
}

async fn validate(tx: &mut Tx<'_>, req: &mut EntryReq) -> ApiResult<u64> {
    req.description = req.description.trim().chars().take(512).collect();
    if req.description.is_empty() {
        return Err(AppError::field("description", "Nhập diễn giải").into());
    }
    check_lines(tx, &mut req.lines).await?;
    // Ngày bút toán phải thuộc kỳ đang mở (tự tạo kỳ của tháng nếu chưa có).
    let (period_id, _) = open_period(tx, req.entry_date).await?;
    Ok(period_id)
}

/// Ghi phần đầu và thay toàn bộ dòng của bút toán nháp.
async fn write(tx: &mut Tx<'_>, id: u64, period_id: u64, req: &EntryReq) -> ApiResult<()> {
    sqlx::query("UPDATE journal_entries SET entry_date = ?, period_id = ?, description = ? WHERE id = ?")
        .bind(req.entry_date)
        .bind(period_id)
        .bind(&req.description)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM journal_lines WHERE entry_id = ?").bind(id).execute(&mut **tx).await?;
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
    qb.build().execute(&mut **tx).await?;
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<EntryReq>,
) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.create")?;
    let mut tx = state.db.begin().await?;
    let period_id = validate(&mut tx, &mut req).await?;
    let code = next_number(&mut tx, "JOURNAL").await?;
    let id = sqlx::query(
        "INSERT INTO journal_entries (code, entry_date, period_id, source_type, source_code, event_code, description,
                                      is_manual, status, approval_status, created_by)
         VALUES (?, ?, ?, ?, ?, 'MANUAL', ?, 1, 'DRAFT', 'DRAFT', ?)",
    )
    .bind(&code)
    .bind(req.entry_date)
    .bind(period_id)
    .bind(SRC_MANUAL)
    .bind(&code)
    .bind(&req.description)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    sqlx::query("UPDATE journal_entries SET source_id = id WHERE id = ?").bind(id).execute(&mut *tx).await?;
    write(&mut tx, id, period_id, &req).await?;
    log_change(&mut *tx, &user.actor, "CREATE", "accounting", "manual_entry", id, Some(&code), None, Some(json!(req)))
        .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

/// Bút toán tay đã khoá để thao tác.
struct Locked {
    code: String,
    entry_date: NaiveDate,
    description: String,
    created_by: Option<u64>,
    submitted_by: Option<u64>,
    version: u32,
}

/// Khoá bút toán tay, trạng thái hiển thị phải nằm trong `allowed`.
async fn lock(tx: &mut Tx<'_>, id: u64, allowed: &[&str]) -> ApiResult<Locked> {
    type LockRow = (String, NaiveDate, String, Option<u64>, Option<u64>, u32, String, Option<u64>);
    let row: Option<LockRow> = sqlx::query_as(&format!(
        "SELECT e.code, e.entry_date, e.description, e.created_by, e.submitted_by, e.version, {STATE_SQL}, e.reversal_of_id
           FROM journal_entries e WHERE e.id = ? AND e.is_manual = 1 FOR UPDATE"
    ))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let (code, entry_date, description, created_by, submitted_by, version, state, reversal_of) =
        row.ok_or_else(|| AppError::NotFound("Không tìm thấy bút toán thủ công".into()))?;
    if !allowed.contains(&state.as_str()) || reversal_of.is_some() {
        return Err(AppError::Conflict(format!("Bút toán {code} đang ở trạng thái không cho phép thao tác này")).into());
    }
    Ok(Locked { code, entry_date, description, created_by, submitted_by, version })
}

fn check_version(req: Option<u32>, x: &Locked) -> ApiResult<()> {
    if require_version(req)? != x.version {
        return Err(AppError::Conflict("Bút toán đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    Ok(())
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<EntryReq>,
) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.create")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["DRAFT", "REJECTED"]).await?;
    check_version(req.version, &x)?;
    let period_id = validate(&mut tx, &mut req).await?;
    write(&mut tx, id, period_id, &req).await?;
    sqlx::query("UPDATE journal_entries SET version = version + 1 WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "accounting",
        "manual_entry",
        id,
        Some(&x.code),
        None,
        Some(json!(req)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}

async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("accounting.journal.create")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["DRAFT", "REJECTED"]).await?;
    sqlx::query("DELETE FROM journal_entries WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(&mut *tx, &user.actor, "DELETE", "accounting", "manual_entry", id, Some(&x.code), None, None).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- gửi duyệt / duyệt / từ chối / huỷ

/// Đọc lại dòng đã lưu và kiểm như lúc lưu (TK có thể đã đổi từ lúc lập).
async fn recheck(tx: &mut Tx<'_>, id: u64) -> ApiResult<()> {
    type LineRow = (u64, Decimal, Decimal, Option<u64>, Option<String>);
    let rows: Vec<LineRow> =
        sqlx::query_as("SELECT gl_account_id, debit, credit, partner_id, description FROM journal_lines WHERE entry_id = ? ORDER BY id")
            .bind(id)
            .fetch_all(&mut **tx)
            .await?;
    let mut lines: Vec<LineReq> = rows
        .into_iter()
        .map(|(account_id, debit, credit, partner_id, description)| LineReq {
            account_id,
            debit,
            credit,
            partner_id,
            description,
        })
        .collect();
    check_lines(tx, &mut lines).await
}

fn link(id: u64) -> Option<String> {
    Some(format!("/accounting/manual-entries?open={id}"))
}

async fn submit(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.create")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["DRAFT", "REJECTED"]).await?;
    recheck(&mut tx, id).await?;
    open_period(&mut tx, x.entry_date).await?;
    sqlx::query(
        "UPDATE journal_entries SET approval_status = 'PENDING', submitted_at = NOW(3), submitted_by = ?, reject_reason = NULL,
                version = version + 1
          WHERE id = ?",
    )
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(&mut *tx, &user.actor, "SUBMIT", "accounting", "manual_entry", id, Some(&x.code), None, None).await?;
    let note = Note {
        kind: "JOURNAL_PENDING_APPROVAL",
        title: format!("Bút toán tay {} chờ duyệt", x.code),
        body: Some(x.description.clone()),
        link: link(id),
    };
    let notified =
        notify::to_permission(&mut tx, "accounting.journal.approve", Scope::Company, true, Some(user.id), &note)
            .await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, id).await?))
}

/// Báo người gửi duyệt (không có thì người lập) kết quả duyệt.
async fn notify_requester(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    id: u64,
    x: &Locked,
    approved: bool,
    reason: Option<&str>,
) -> ApiResult<Vec<u64>> {
    let Some(to) = x.submitted_by.or(x.created_by).filter(|&u| u != user.id) else { return Ok(Vec::new()) };
    let note = Note {
        kind: if approved { "JOURNAL_APPROVED" } else { "JOURNAL_REJECTED" },
        title: format!(
            "Bút toán tay {} {}",
            x.code,
            if approved { "đã được duyệt, ghi sổ" } else { "bị từ chối duyệt" }
        ),
        body: reason.map(str::to_string),
        link: link(id),
    };
    Ok(notify::send(tx, vec![to], &note).await?)
}

async fn approve(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.approve")?;
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["PENDING"]).await?;
    // Tách người lập / người duyệt: người lập hoặc người gửi duyệt không tự duyệt (trừ ADMIN, cho công ty chỉ có một quản trị).
    let is_admin = user.authz.roles.iter().any(|r| r == "ADMIN");
    if !is_admin && (x.created_by == Some(user.id) || x.submitted_by == Some(user.id)) {
        return Err(AppError::business(
            "SELF_APPROVAL",
            format!("Không được tự duyệt bút toán {} do mình lập hoặc gửi duyệt", x.code),
        )
        .into());
    }
    recheck(&mut tx, id).await?;
    let (period_id, _) = open_period(&mut tx, x.entry_date).await?;
    sqlx::query(
        "UPDATE journal_entries SET status = 'POSTED', approval_status = 'APPROVED', period_id = ?, approved_at = NOW(3),
                approved_by = ?, version = version + 1
          WHERE id = ?",
    )
    .bind(period_id)
    .bind(user.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(&mut *tx, &user.actor, "APPROVE", "accounting", "manual_entry", id, Some(&x.code), None, None).await?;
    let notified = notify_requester(&mut tx, &user, id, &x, true, None).await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, id).await?))
}

#[derive(Deserialize)]
struct ReasonReq {
    reason: Option<String>,
}

async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.approve")?;
    let reason = non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do từ chối"))?;
    let reason: String = reason.chars().take(512).collect();
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["PENDING"]).await?;
    sqlx::query("UPDATE journal_entries SET approval_status = 'REJECTED', reject_reason = ?, version = version + 1 WHERE id = ?")
        .bind(&reason)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "REJECT",
        "accounting",
        "manual_entry",
        id,
        Some(&x.code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    let notified = notify_requester(&mut tx, &user, id, &x, false, Some(&reason)).await?;
    tx.commit().await?;
    notify::publish(&state, &notified).await;
    Ok(Json(load_detail(&state, id).await?))
}

/// Huỷ bút toán tay đã ghi sổ: bút toán đảo ngày hôm nay (kỳ hiện tại phải đang mở).
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReasonReq>,
) -> ApiResult<Json<Detail>> {
    user.require("accounting.journal.cancel")?;
    let reason = non_empty(req.reason.as_deref()).ok_or_else(|| AppError::field("reason", "Nhập lý do huỷ"))?;
    let reason: String = reason.chars().take(512).collect();
    let mut tx = state.db.begin().await?;
    let x = lock(&mut tx, id, &["POSTED"]).await?;
    let today = vn_date(Utc::now());
    reverse_manual(&mut tx, id, &x.code, today, format!("Huỷ bút toán {}: {reason}", x.code), Some(user.id)).await?;
    sqlx::query(
        "UPDATE journal_entries SET cancelled_at = NOW(3), cancel_reason = ?, version = version + 1 WHERE id = ?",
    )
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "CANCEL",
        "accounting",
        "manual_entry",
        id,
        Some(&x.code),
        None,
        Some(json!({ "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load_detail(&state, id).await?))
}
