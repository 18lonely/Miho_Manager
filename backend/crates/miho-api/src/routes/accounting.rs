//! Kế toán (§5.12): hệ thống tài khoản, ánh xạ tài khoản (định khoản tự động), sổ nhật ký chung, dựng lại sổ.
//! Bút toán do engine `miho_core::journal` sinh khi ghi sổ chứng từ; ở đây chỉ đọc và dựng lại.
//! Bút toán thủ công có duyệt ở `manual_journal.rs` (`/accounting/manual-entries`).
//!
//! - Chỉ TK không có TK con mới hạch toán được (`is_postable`): thêm TK con thì TK cha thôi hạch toán, nên TK cha
//!   đang được dùng (bút toán, ánh xạ, quỹ, phiếu, danh mục chi phí) thì không thêm TK con được.
//! - Mỗi sự kiện engine đang dùng phải còn ít nhất một quy tắc ánh xạ đang dùng không điều kiện (quy tắc mặc định).
//! - Sửa ánh xạ không tự sửa bút toán cũ: bấm "Dựng lại sổ" để sinh lại bút toán của các kỳ đang mở.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::NaiveDate;
use miho_core::journal::{rebuild_open_periods, roll_up, split_balance, TbAmounts, CONDITION_KEYS, EVENTS};
use miho_core::totals::gl_amounts;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{like_pattern, log_change, non_empty, prefix_pattern, CursorPage, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::list_export::{self, date, num, opt, text, Line, EXPORT_MAX};
use crate::routes::report_tables::Cell;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts", get(list_accounts).post(create_account))
        .route("/accounts/{id}", put(update_account).delete(remove_account))
        .route("/mappings", get(list_mappings).post(create_mapping))
        .route("/mappings/{id}", put(update_mapping).delete(remove_mapping))
        .route("/journal", get(journal))
        .route("/journal/export", get(export_journal))
        .route("/journal/rebuild", post(rebuild))
        .nest("/manual-entries", crate::routes::manual_journal::router())
        .nest("/opening", crate::routes::opening_balances::router())
        .route("/trial-balance", get(trial_balance))
        .route("/trial-balance/export", get(export_trial_balance))
        .route("/ledger", get(ledger))
        .route("/ledger/export", get(export_ledger))
        .nest("/periods", crate::routes::periods::router())
}

fn invalid(e: &mut BTreeMap<String, Vec<String>>, field: &str, msg: impl Into<String>) {
    e.entry(field.into()).or_default().push(msg.into());
}

// ---------------------------------------------------------------- hệ thống tài khoản

#[derive(Serialize, sqlx::FromRow)]
struct Account {
    id: u64,
    code: String,
    name: String,
    parent_id: Option<u64>,
    level: i8,
    nature: String,
    is_postable: bool,
    track_partner: bool,
    is_system: bool,
    is_active: bool,
}

const ACCOUNT_SQL: &str = "SELECT id, code, name, parent_id, level, nature, is_postable = 1 AS is_postable,
        track_partner = 1 AS track_partner, is_system = 1 AS is_system, is_active = 1 AS is_active FROM gl_accounts";

async fn list_accounts(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.account.view")?;
    let rows: Vec<Account> = sqlx::query_as(&format!("{ACCOUNT_SQL} ORDER BY code")).fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows })))
}

async fn load_account(tx: &mut Tx<'_>, id: u64) -> ApiResult<Account> {
    sqlx::query_as(&format!("{ACCOUNT_SQL} WHERE id = ? FOR UPDATE"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy tài khoản".into()).into())
}

/// TK đã được dùng ở bút toán, ánh xạ, quỹ, phiếu thu chi, danh mục chi phí hoặc số dư đầu kỳ.
async fn account_used(tx: &mut Tx<'_>, id: u64) -> ApiResult<bool> {
    let sql = "SELECT EXISTS(SELECT 1 FROM journal_lines WHERE gl_account_id = ?)
                   OR EXISTS(SELECT 1 FROM account_mappings WHERE debit_account_id = ? OR credit_account_id = ?)
                   OR EXISTS(SELECT 1 FROM cash_accounts WHERE gl_account_id = ?)
                   OR EXISTS(SELECT 1 FROM cash_vouchers WHERE debit_account_id = ? OR credit_account_id = ?)
                   OR EXISTS(SELECT 1 FROM expense_categories WHERE gl_account_id = ?)
                   OR EXISTS(SELECT 1 FROM opening_balances WHERE gl_account_id = ?)";
    let mut q = sqlx::query_as::<_, (bool,)>(sql);
    for _ in 0..8 {
        q = q.bind(id);
    }
    Ok(q.fetch_one(&mut **tx).await?.0)
}

#[derive(Deserialize, Serialize)]
struct AccountReq {
    #[serde(default)]
    code: String,
    name: String,
    parent_id: Option<u64>,
    nature: String,
    #[serde(default)]
    track_partner: bool,
    #[serde(default = "yes")]
    is_active: bool,
}

fn yes() -> bool {
    true
}

fn check_account(req: &mut AccountReq, e: &mut BTreeMap<String, Vec<String>>) {
    req.name = req.name.trim().to_string();
    if req.name.is_empty() || req.name.chars().count() > 255 {
        invalid(e, "name", "Nhập tên tài khoản (tối đa 255 ký tự)");
    }
    if !matches!(req.nature.as_str(), "DEBIT" | "CREDIT" | "BOTH") {
        invalid(e, "nature", "Tính chất phải là Dư Nợ, Dư Có hoặc Lưỡng tính");
    }
}

async fn create_account(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<AccountReq>,
) -> ApiResult<Json<Account>> {
    user.require("accounting.account.create")?;
    let mut e = BTreeMap::new();
    req.code = req.code.trim().to_string();
    check_account(&mut req, &mut e);
    if req.code.len() < 3 || req.code.len() > 20 || !req.code.chars().all(|c| c.is_ascii_digit()) {
        invalid(&mut e, "code", "Số hiệu TK gồm 3–20 chữ số");
    }
    let mut tx = state.db.begin().await?;
    let parent = match req.parent_id {
        Some(p) => Some(load_account(&mut tx, p).await?),
        None => None,
    };
    let level = match &parent {
        Some(p) => {
            if !req.code.starts_with(&p.code) || req.code.len() <= p.code.len() {
                invalid(&mut e, "code", format!("Số hiệu TK con phải bắt đầu bằng {} và dài hơn", p.code));
            }
            p.level + 1
        }
        None => {
            if req.code.len() != 3 {
                invalid(&mut e, "code", "TK cấp 1 có 3 chữ số; TK chi tiết hãy chọn TK cha");
            }
            1
        }
    };
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    if let Some(p) = &parent {
        if p.is_postable {
            if account_used(&mut tx, p.id).await? {
                return Err(AppError::business(
                    "ACCOUNT_IN_USE",
                    format!("TK {} đang được dùng để hạch toán, không thêm TK con được", p.code),
                )
                .into());
            }
            sqlx::query("UPDATE gl_accounts SET is_postable = 0 WHERE id = ?").bind(p.id).execute(&mut *tx).await?;
        }
    }
    let id = sqlx::query(
        "INSERT INTO gl_accounts (code, name, parent_id, level, nature, is_postable, track_partner, is_system, is_active)
         VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?)",
    )
    .bind(&req.code)
    .bind(&req.name)
    .bind(req.parent_id)
    .bind(level)
    .bind(&req.nature)
    .bind(req.track_partner)
    .bind(req.is_active)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "accounting",
        "gl_account",
        id,
        Some(&req.code),
        None,
        Some(json!(req)),
    )
    .await?;
    let row = load_account(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// Sửa tên, tính chất, theo dõi đối tượng, trạng thái (số hiệu và TK cha không đổi).
async fn update_account(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<AccountReq>,
) -> ApiResult<Json<Account>> {
    user.require("accounting.account.update")?;
    let mut e = BTreeMap::new();
    check_account(&mut req, &mut e);
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    let mut tx = state.db.begin().await?;
    let before = load_account(&mut tx, id).await?;
    if before.is_active && !req.is_active {
        let (n,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM account_mappings WHERE is_active = 1 AND (debit_account_id = ? OR credit_account_id = ?)",
        )
        .bind(id)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if n > 0 {
            return Err(AppError::business(
                "ACCOUNT_IN_USE",
                format!("TK {} đang dùng trong ánh xạ tài khoản", before.code),
            )
            .into());
        }
    }
    sqlx::query("UPDATE gl_accounts SET name = ?, nature = ?, track_partner = ?, is_active = ? WHERE id = ?")
        .bind(&req.name)
        .bind(&req.nature)
        .bind(req.track_partner)
        .bind(req.is_active)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "accounting",
        "gl_account",
        id,
        Some(&before.code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    let row = load_account(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// Xoá TK chi tiết tự thêm, chưa dùng, không có TK con; TK cha hết TK con thì hạch toán lại được.
async fn remove_account(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("accounting.account.delete")?;
    let mut tx = state.db.begin().await?;
    let a = load_account(&mut tx, id).await?;
    if a.is_system {
        return Err(
            AppError::business("ACCOUNT_SYSTEM", "TK mẫu của hệ thống không xoá được, chỉ ngừng sử dụng").into()
        );
    }
    let (children,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM gl_accounts WHERE parent_id = ?").bind(id).fetch_one(&mut *tx).await?;
    if children > 0 || account_used(&mut tx, id).await? {
        return Err(AppError::business(
            "ACCOUNT_IN_USE",
            format!("TK {} có TK con hoặc đã được dùng, chỉ ngừng sử dụng", a.code),
        )
        .into());
    }
    sqlx::query("DELETE FROM gl_accounts WHERE id = ?").bind(id).execute(&mut *tx).await?;
    if let Some(p) = a.parent_id {
        sqlx::query(
            "UPDATE gl_accounts SET is_postable = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM (SELECT parent_id FROM gl_accounts) c WHERE c.parent_id = ?)",
        )
        .bind(p)
        .bind(p)
        .execute(&mut *tx)
        .await?;
    }
    log_change(&mut *tx, &user.actor, "DELETE", "accounting", "gl_account", id, Some(&a.code), Some(json!(a)), None)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- ánh xạ tài khoản

#[derive(Serialize, sqlx::FromRow)]
struct MappingRow {
    id: u64,
    event_code: String,
    description: Option<String>,
    conditions: Option<SqlJson<Value>>,
    debit_account_id: u64,
    debit_code: String,
    debit_name: String,
    credit_account_id: u64,
    credit_code: String,
    credit_name: String,
    priority: i32,
    is_active: bool,
}

const MAPPING_SQL: &str = "SELECT m.id, m.event_code, m.description, m.conditions, m.debit_account_id, d.code AS debit_code,
        d.name AS debit_name, m.credit_account_id, c.code AS credit_code, c.name AS credit_name, m.priority, m.is_active = 1 AS is_active
   FROM account_mappings m JOIN gl_accounts d ON d.id = m.debit_account_id JOIN gl_accounts c ON c.id = m.credit_account_id";

async fn list_mappings(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.mapping.view")?;
    let rows: Vec<MappingRow> = sqlx::query_as(&format!("{MAPPING_SQL} ORDER BY m.event_code, m.priority DESC, m.id"))
        .fetch_all(&state.db)
        .await?;
    let events: Vec<Value> = EVENTS.iter().map(|(code, label)| json!({ "code": code, "label": label })).collect();
    Ok(Json(json!({ "events": events, "condition_keys": CONDITION_KEYS, "items": rows })))
}

#[derive(Deserialize, Serialize)]
struct MappingReq {
    #[serde(default)]
    event_code: String,
    description: Option<String>,
    #[serde(default)]
    conditions: Map<String, Value>,
    debit_account_id: u64,
    credit_account_id: u64,
    #[serde(default)]
    priority: i32,
    #[serde(default = "yes")]
    is_active: bool,
}

/// Kiểm tra quy tắc; trả về điều kiện đã chuẩn hoá (bỏ giá trị rỗng, rỗng hết thì NULL).
async fn check_mapping(tx: &mut Tx<'_>, req: &MappingReq) -> ApiResult<Option<Value>> {
    let mut e = BTreeMap::new();
    let mut cond = Map::new();
    for (k, v) in &req.conditions {
        if v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) {
            continue;
        }
        if !CONDITION_KEYS.contains(&k.as_str()) {
            invalid(&mut e, "conditions", format!("Điều kiện {k} không được hỗ trợ"));
        }
        cond.insert(k.clone(), v.clone());
    }
    for (field, id) in [("debit_account_id", req.debit_account_id), ("credit_account_id", req.credit_account_id)] {
        let ok: Option<(u64,)> =
            sqlx::query_as("SELECT id FROM gl_accounts WHERE id = ? AND is_postable = 1 AND is_active = 1")
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?;
        if ok.is_none() {
            invalid(&mut e, field, "Chọn TK chi tiết đang sử dụng");
        }
    }
    if req.debit_account_id == req.credit_account_id {
        invalid(&mut e, "credit_account_id", "TK Có phải khác TK Nợ");
    }
    if !e.is_empty() {
        return Err(AppError::Validation(e).into());
    }
    Ok((!cond.is_empty()).then_some(Value::Object(cond)))
}

/// Sự kiện engine đang dùng phải còn quy tắc mặc định (không điều kiện) đang dùng.
async fn require_default(tx: &mut Tx<'_>, event: &str) -> ApiResult<()> {
    if !EVENTS.iter().any(|(c, _)| *c == event) {
        return Ok(());
    }
    let (n,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM account_mappings
          WHERE event_code = ? AND is_active = 1 AND (conditions IS NULL OR JSON_LENGTH(conditions) = 0)",
    )
    .bind(event)
    .fetch_one(&mut **tx)
    .await?;
    if n == 0 {
        return Err(AppError::business(
            "MAPPING_DEFAULT_REQUIRED",
            format!("Nghiệp vụ {event} cần ít nhất một quy tắc mặc định (không điều kiện) đang dùng"),
        )
        .into());
    }
    Ok(())
}

async fn load_mapping(tx: &mut Tx<'_>, id: u64) -> ApiResult<MappingRow> {
    sqlx::query_as(&format!("{MAPPING_SQL} WHERE m.id = ?"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy quy tắc ánh xạ".into()).into())
}

async fn create_mapping(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<MappingReq>,
) -> ApiResult<Json<MappingRow>> {
    user.require("accounting.mapping.update")?;
    if !EVENTS.iter().any(|(c, _)| *c == req.event_code) {
        return Err(AppError::field("event_code", "Chọn nghiệp vụ").into());
    }
    let mut tx = state.db.begin().await?;
    let cond = check_mapping(&mut tx, &req).await?;
    let id = sqlx::query(
        "INSERT INTO account_mappings (event_code, description, conditions, debit_account_id, credit_account_id, priority, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&req.event_code)
    .bind(non_empty(req.description.as_deref()))
    .bind(cond.map(SqlJson))
    .bind(req.debit_account_id)
    .bind(req.credit_account_id)
    .bind(req.priority)
    .bind(req.is_active)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "accounting",
        "account_mapping",
        id,
        Some(&req.event_code),
        None,
        Some(json!(req)),
    )
    .await?;
    let row = load_mapping(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// Sửa quy tắc (không đổi nghiệp vụ).
async fn update_mapping(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<MappingReq>,
) -> ApiResult<Json<MappingRow>> {
    user.require("accounting.mapping.update")?;
    let mut tx = state.db.begin().await?;
    let before = load_mapping(&mut tx, id).await?;
    let cond = check_mapping(&mut tx, &req).await?;
    sqlx::query(
        "UPDATE account_mappings SET description = ?, conditions = ?, debit_account_id = ?, credit_account_id = ?, priority = ?,
                is_active = ? WHERE id = ?",
    )
    .bind(non_empty(req.description.as_deref()))
    .bind(cond.map(SqlJson))
    .bind(req.debit_account_id)
    .bind(req.credit_account_id)
    .bind(req.priority)
    .bind(req.is_active)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    require_default(&mut tx, &before.event_code).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "accounting",
        "account_mapping",
        id,
        Some(&before.event_code),
        Some(json!(before)),
        Some(json!(req)),
    )
    .await?;
    let row = load_mapping(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(row))
}

async fn remove_mapping(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("accounting.mapping.update")?;
    let mut tx = state.db.begin().await?;
    let before = load_mapping(&mut tx, id).await?;
    sqlx::query("DELETE FROM account_mappings WHERE id = ?").bind(id).execute(&mut *tx).await?;
    require_default(&mut tx, &before.event_code).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "accounting",
        "account_mapping",
        id,
        Some(&before.event_code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- sổ nhật ký chung

#[derive(Deserialize)]
struct JournalQuery {
    /// Bắt buộc như sổ cái: đếm / cộng phát sinh luôn gói trong khoảng ngày (index ngày bút toán), không quét cả sổ.
    from: NaiveDate,
    to: NaiveDate,
    account_id: Option<u64>,
    q: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct EntryRow {
    id: u64,
    code: String,
    entry_date: NaiveDate,
    source_type: Option<String>,
    source_id: Option<u64>,
    source_code: Option<String>,
    event_code: Option<String>,
    description: String,
    is_manual: bool,
    status: String,
    reversal_of_code: Option<String>,
    /// Đường dẫn màn hình chứng từ gốc trên giao diện.
    link: Option<String>,
    #[sqlx(skip)]
    lines: Vec<LineRow>,
}

#[derive(Serialize, sqlx::FromRow)]
struct LineRow {
    #[serde(skip)]
    entry_id: u64,
    account_code: String,
    account_name: String,
    debit: Decimal,
    credit: Decimal,
    partner_name: Option<String>,
}

/// Đường dẫn màn hình chứng từ gốc của bút toán `e` (cần `LEFT JOIN stock_documents sd`).
const LINK_SQL: &str = "CASE e.source_type
                  WHEN 'STOCK_DOC' THEN IF(sd.doc_type IN ('RECEIPT', 'RETURN_IN', 'TRANSFER_IN'), '/inventory/receipts', '/inventory/issues')
                  WHEN 'SALES_ORDER' THEN '/sales/orders'
                  WHEN 'CASH_VOUCHER' THEN '/cash/vouchers'
                  WHEN 'LANDED_COST' THEN '/purchase/landed-costs'
                  WHEN 'COD_SETTLEMENT' THEN '/sales/cod'
                  WHEN 'EXPENSE' THEN '/expenses/list'
                  WHEN 'PAYROLL' THEN '/expenses/payrolls'
                  WHEN 'FISCAL_PERIOD' THEN '/accounting/periods'
                  WHEN 'MANUAL' THEN '/accounting/manual-entries'
                  WHEN 'OPENING' THEN '/accounting/opening'
                  WHEN 'RETURN_ORDER' THEN (SELECT IF(ro.return_type = 'EXCHANGE', '/sales/exchanges', '/sales/returns')
                                             FROM return_orders ro WHERE ro.id = e.source_id) END AS link";

fn push_journal_filter(qb: &mut QueryBuilder<'_, MySql>, q: &JournalQuery) {
    // Bút toán tay chưa duyệt (nháp / chờ duyệt / bị từ chối) chưa vào sổ.
    qb.push(" WHERE NOT (e.is_manual = 1 AND e.status = 'DRAFT')");
    qb.push(" AND e.entry_date >= ").push_bind(q.from);
    qb.push(" AND e.entry_date <= ").push_bind(q.to);
    if let Some(a) = q.account_id {
        // TK đã chọn hoặc TK con của nó. NO_SEMIJOIN: dò dòng của từng bút toán trong khoảng ngày; để MySQL tự đổi thành
        // semijoin thì nó đọc mọi dòng của TK từ đầu sổ.
        qb.push(
            " AND EXISTS (SELECT /*+ NO_SEMIJOIN() */ 1 FROM journal_lines fl JOIN gl_accounts fa ON fa.id = fl.gl_account_id
                               JOIN gl_accounts sel ON sel.id = ",
        )
        .push_bind(a)
        .push(" WHERE fl.entry_id = e.id AND fa.code LIKE CONCAT(sel.code, '%'))");
    }
    if let Some(text) = non_empty(q.q.as_deref()) {
        // Số bút toán / số chứng từ tìm theo tiền tố; diễn giải vẫn tìm một phần, gói trong khoảng ngày.
        let p = prefix_pattern(text);
        qb.push(" AND (e.code LIKE ").push_bind(p.clone()).push(" OR e.source_code LIKE ").push_bind(p);
        qb.push(" OR e.description LIKE ").push_bind(like_pattern(text)).push(")");
    }
}

/// Sổ nhật ký chung: bút toán theo ngày, mỗi bút toán kèm các dòng Nợ / Có; tổng phát sinh theo bộ lọc.
async fn journal(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<JournalQuery>,
) -> ApiResult<Json<Value>> {
    user.require("accounting.journal.view")?;
    check_range(q.from, q.to)?;
    let paging = PageQuery { page: q.page, page_size: q.page_size };

    let mut qb = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM journal_entries e");
    push_journal_filter(&mut qb, &q);
    let (total,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT COALESCE(SUM(l.debit), 0), COALESCE(SUM(l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id",
    );
    push_journal_filter(&mut qb, &q);
    let (total_debit, total_credit): (Decimal, Decimal) = qb.build_query_as().fetch_one(&state.db).await?;

    // Deferred join: lấy id của trang theo index ngày trước, rồi mới join bút toán gốc / phiếu kho cho đúng các dòng đó.
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT e.id, e.code, e.entry_date, e.source_type, e.source_id, e.source_code, e.event_code, e.description,
                e.is_manual = 1 AS is_manual, e.status, r.code AS reversal_of_code,
                {LINK_SQL}
           FROM (SELECT e.id FROM journal_entries e"
    ));
    push_journal_filter(&mut qb, &q);
    qb.push(" ORDER BY e.entry_date, e.id LIMIT ").push_bind(paging.size()).push(" OFFSET ").push_bind(paging.offset());
    qb.push(
        ") pg JOIN journal_entries e ON e.id = pg.id
           LEFT JOIN journal_entries r ON r.id = e.reversal_of_id
           LEFT JOIN stock_documents sd ON e.source_type = 'STOCK_DOC' AND sd.id = e.source_id
          ORDER BY e.entry_date, e.id",
    );
    let mut entries: Vec<EntryRow> = qb.build_query_as().fetch_all(&state.db).await?;

    if !entries.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT l.entry_id, a.code AS account_code, a.name AS account_name, l.debit, l.credit, p.name AS partner_name
               FROM journal_lines l JOIN gl_accounts a ON a.id = l.gl_account_id LEFT JOIN partners p ON p.id = l.partner_id
              WHERE l.entry_id IN (",
        );
        let mut sep = qb.separated(", ");
        for e in &entries {
            sep.push_bind(e.id);
        }
        qb.push(") ORDER BY l.entry_id, l.credit > 0, l.id");
        let lines: Vec<LineRow> = qb.build_query_as().fetch_all(&state.db).await?;
        for l in lines {
            if let Some(e) = entries.iter_mut().find(|e| e.id == l.entry_id) {
                e.lines.push(l);
            }
        }
    }
    let page = Page::new(entries, total, &paging);
    Ok(Json(json!({
        "items": page.items, "total": page.total, "page": page.page, "page_size": page.page_size,
        "total_debit": total_debit, "total_credit": total_credit,
    })))
}

#[derive(sqlx::FromRow)]
struct JournalExportRow {
    entry_date: NaiveDate,
    code: String,
    source_code: Option<String>,
    description: String,
    account_code: String,
    account_name: String,
    partner_name: Option<String>,
    debit: Decimal,
    credit: Decimal,
}

/// Mỗi dòng Nợ / Có một dòng, cùng bộ lọc và thứ tự với Sổ nhật ký chung.
async fn export_journal(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<JournalQuery>,
) -> ApiResult<Response> {
    list_export::begin(&state, &user, "accounting.journal").await?;
    check_range(q.from, q.to)?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT e.entry_date, e.code, e.source_code, e.description, a.code AS account_code, a.name AS account_name,
                p.name AS partner_name, l.debit, l.credit
           FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN gl_accounts a ON a.id = l.gl_account_id
           LEFT JOIN partners p ON p.id = l.partner_id",
    );
    push_journal_filter(&mut qb, &q);
    qb.push(" ORDER BY e.entry_date, e.id, l.credit > 0, l.id LIMIT ").push_bind(EXPORT_MAX + 1);
    let lines = qb
        .build_query_as::<JournalExportRow>()
        .fetch_all(&state.db)
        .await?
        .into_iter()
        .map(|r| {
            Line::new(vec![
                date(Some(r.entry_date)),
                text(r.code),
                opt(r.source_code),
                text(r.description),
                text(r.account_code),
                text(r.account_name),
                opt(r.partner_name),
                num(Some(r.debit)),
                num(Some(r.credit)),
            ])
        })
        .collect();
    let columns = ["Ngày", "Số bút toán", "Chứng từ", "Diễn giải", "TK", "Tên TK", "Đối tượng", "Nợ", "Có"];
    list_export::finish("so-nhat-ky-chung", "Sổ nhật ký chung", (Some(q.from), Some(q.to)), &columns, &[7, 8], lines)
}

/// Dựng lại sổ các kỳ đang mở theo ánh xạ hiện tại (một giao dịch).
async fn rebuild(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("accounting.journal.regenerate")?;
    let mut tx = state.db.begin().await?;
    let (deleted, created) = rebuild_open_periods(&mut tx, Some(user.id)).await?;
    let result = json!({ "deleted": deleted, "created": created });
    log_change(&mut *tx, &user.actor, "REBUILD", "accounting", "journal", 0, None, None, Some(result.clone())).await?;
    tx.commit().await?;
    Ok(Json(result))
}

// ---------------------------------------------------------------- sổ cái, bảng cân đối phát sinh
// Số dư đầu kỳ = bút toán trước ngày bắt đầu + bút toán số dư đầu kỳ TK (OPENING) có ngày tới hết khoảng xem
// (hệ thống bắt đầu trắng nên không có phát sinh trước ngày số dư đầu). Bỏ qua bút toán nháp.

#[derive(Deserialize)]
struct RangeQuery {
    from: NaiveDate,
    to: NaiveDate,
}

fn check_range(from: NaiveDate, to: NaiveDate) -> ApiResult<()> {
    if from > to {
        return Err(AppError::field("from", "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc").into());
    }
    Ok(())
}

#[derive(Serialize)]
struct TbRow {
    id: u64,
    code: String,
    name: String,
    level: i8,
    is_postable: bool,
    opening_debit: Decimal,
    opening_credit: Decimal,
    debit: Decimal,
    credit: Decimal,
    closing_debit: Decimal,
    closing_credit: Decimal,
}

/// Các dòng và dòng tổng (đầu kỳ, phát sinh, cuối kỳ: Nợ / Có) của Bảng cân đối phát sinh.
async fn tb_rows(state: &AppState, q: &RangeQuery) -> ApiResult<(Vec<TbRow>, [Decimal; 6])> {
    check_range(q.from, q.to)?;
    let accounts: Vec<(u64, String, String, i8, Option<u64>, bool)> =
        sqlx::query_as("SELECT id, code, name, level, parent_id, is_postable = 1 FROM gl_accounts ORDER BY code")
            .fetch_all(&state.db)
            .await?;
    let mut tx = state.db.begin().await?;
    let own = gl_amounts(&mut tx, q.from, q.to, None).await?;
    tx.rollback().await?;
    let parents: BTreeMap<u64, Option<u64>> = accounts.iter().map(|a| (a.0, a.4)).collect();
    let totals = roll_up(&parents, &own);

    let mut rows = Vec::new();
    let mut sum = [Decimal::ZERO; 6];
    for (id, code, name, level, parent_id, is_postable) in accounts {
        let Some(t) = totals.get(&id) else { continue };
        if t.opening.is_zero() && t.debit.is_zero() && t.credit.is_zero() {
            continue;
        }
        let (opening_debit, opening_credit) = split_balance(t.opening);
        let (closing_debit, closing_credit) = split_balance(t.closing());
        let row = TbRow {
            id,
            code,
            name,
            level,
            is_postable,
            opening_debit,
            opening_credit,
            debit: t.debit,
            credit: t.credit,
            closing_debit,
            closing_credit,
        };
        if parent_id.is_none() {
            for (s, v) in
                sum.iter_mut().zip([opening_debit, opening_credit, t.debit, t.credit, closing_debit, closing_credit])
            {
                *s += v;
            }
        }
        rows.push(row);
    }
    Ok((rows, sum))
}

/// Bảng cân đối phát sinh: mọi TK có số dư hoặc phát sinh, TK cha cộng dồn TK con; dòng tổng cộng TK cấp 1.
async fn trial_balance(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<RangeQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.ledger.view")?;
    let (rows, sum) = tb_rows(&state, &q).await?;
    Ok(Json(json!({
        "items": rows,
        "total": {
            "opening_debit": sum[0], "opening_credit": sum[1], "debit": sum[2], "credit": sum[3],
            "closing_debit": sum[4], "closing_credit": sum[5],
        },
    })))
}

async fn export_trial_balance(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<RangeQuery>,
) -> ApiResult<Response> {
    list_export::begin(&state, &user, "report.ledger").await?;
    let (rows, sum) = tb_rows(&state, &q).await?;
    let amounts = |v: [Decimal; 6]| v.into_iter().map(|v| num(Some(v)));
    let lines = rows
        .into_iter()
        .map(|r| {
            let v = [r.opening_debit, r.opening_credit, r.debit, r.credit, r.closing_debit, r.closing_credit];
            Line::new([text(r.code), text(r.name)].into_iter().chain(amounts(v)).collect())
        })
        .collect();
    let totals = [text("Tổng cộng (TK cấp 1)"), Cell::Empty].into_iter().chain(amounts(sum)).collect();
    let columns =
        ["TK", "Tên tài khoản", "Đầu kỳ Nợ", "Đầu kỳ Có", "Phát sinh Nợ", "Phát sinh Có", "Cuối kỳ Nợ", "Cuối kỳ Có"];
    list_export::finish_with(
        "can-doi-phat-sinh",
        "Bảng cân đối phát sinh",
        (Some(q.from), Some(q.to)),
        &columns,
        totals,
        lines,
    )
}

#[derive(Deserialize)]
struct LedgerQuery {
    account_id: u64,
    from: NaiveDate,
    to: NaiveDate,
    /// Con trỏ keyset: id dòng bút toán cuối trang trước (sổ sắp theo `(ngày, bút toán, dòng)` tăng dần).
    after: Option<u64>,
    page_size: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct LedgerLine {
    line_id: u64,
    entry_id: u64,
    entry_date: NaiveDate,
    entry_code: String,
    source_id: Option<u64>,
    source_code: Option<String>,
    link: Option<String>,
    description: String,
    account_code: String,
    /// TK đối ứng: các TK bên kia của bút toán (ngoài TK đang xem).
    contra: Option<String>,
    debit: Decimal,
    credit: Decimal,
    partner_name: Option<String>,
    /// Số dư luỹ kế sau dòng (Nợ − Có).
    #[sqlx(skip)]
    balance: Decimal,
}

#[derive(Serialize)]
struct LedgerAccount {
    id: u64,
    code: String,
    name: String,
}

#[derive(Serialize)]
struct Ledger {
    account: LedgerAccount,
    opening: Decimal,
    debit: Decimal,
    credit: Decimal,
    closing: Decimal,
    #[serde(flatten)]
    page: CursorPage<LedgerLine>,
}

/// TK có không quá chừng này dòng bút toán thì sổ cái đọc thẳng theo TK.
const LEDGER_SMALL: i64 = 50_000;

fn sum_amounts(accounts: BTreeMap<u64, TbAmounts>) -> TbAmounts {
    accounts.into_values().fold(TbAmounts::default(), |s, a| TbAmounts {
        opening: s.opening + a.opening,
        debit: s.debit + a.debit,
        credit: s.credit + a.credit,
    })
}

/// Sổ cái một TK (gồm TK con): số dư đầu kỳ, từng dòng phát sinh kèm TK đối ứng và số dư luỹ kế, số dư cuối kỳ.
/// Phân trang keyset (§3.5 đặc tả): `after` là id dòng cuối trang trước, `LIMIT n + 1`, không đếm tổng;
/// số dư đầu trang = số dư đầu kỳ + phát sinh trong kỳ tới hết dòng con trỏ.
async fn ledger_page(state: &AppState, q: &LedgerQuery, size: u32) -> ApiResult<Ledger> {
    check_range(q.from, q.to)?;
    let (code, name): (String, String) = sqlx::query_as("SELECT code, name FROM gl_accounts WHERE id = ?")
        .bind(q.account_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy tài khoản".into()))?;
    let prefix = format!("{code}%");
    let cursor: Option<(NaiveDate, u64, u64)> = match q.after {
        Some(after) => {
            let row: Option<(NaiveDate, u64)> = sqlx::query_as(
                "SELECT e.entry_date, e.id FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
                   JOIN gl_accounts a ON a.id = l.gl_account_id WHERE l.id = ? AND a.code LIKE ?",
            )
            .bind(after)
            .bind(&prefix)
            .fetch_optional(&state.db)
            .await?;
            let (date, entry) = row.ok_or_else(|| {
                AppError::business("CURSOR_INVALID", "Con trỏ trang không hợp lệ, hãy tải lại sổ cái")
            })?;
            Some((date, entry, after))
        }
        None => None,
    };

    // Kỳ đã đóng lấy số cộng sẵn, phần còn lại cộng trực tiếp, trong một ảnh chụp. Số dư trước con trỏ = số dư tới hết
    // ngày liền trước ngày con trỏ + các dòng trong ngày đó tới hết dòng con trỏ.
    let mut tx = state.db.begin().await?;
    let t = sum_amounts(gl_amounts(&mut tx, q.from, q.to, Some(&code)).await?);
    let upto = match cursor {
        Some((date, entry, line)) => {
            let before = match date.pred_opt().filter(|d| *d >= q.from) {
                Some(prev) => {
                    let b = sum_amounts(gl_amounts(&mut tx, q.from, prev, Some(&code)).await?);
                    b.debit - b.credit
                }
                None => Decimal::ZERO,
            };
            let (day,): (Decimal,) = sqlx::query_as(
                "SELECT COALESCE(SUM(l.debit - l.credit), 0)
                   FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN gl_accounts a ON a.id = l.gl_account_id
                  WHERE e.entry_date = ? AND e.status <> 'DRAFT' AND COALESCE(e.source_type, '') <> 'OPENING' AND a.code LIKE ?
                    AND (e.id < ? OR (e.id = ? AND l.id <= ?))",
            )
            .bind(date)
            .bind(&prefix)
            .bind(entry)
            .bind(entry)
            .bind(line)
            .fetch_one(&mut *tx)
            .await?;
            before + day
        }
        None => Decimal::ZERO,
    };
    tx.rollback().await?;
    let (opening, debit, credit) = (t.opening, t.debit, t.credit);

    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT l.id AS line_id, e.id AS entry_id, e.entry_date, e.code AS entry_code, e.source_id, e.source_code, {LINK_SQL},
                e.description, a.code AS account_code,
                (SELECT GROUP_CONCAT(DISTINCT oa.code ORDER BY oa.code SEPARATOR ', ')
                   FROM journal_lines ol JOIN gl_accounts oa ON oa.id = ol.gl_account_id
                  WHERE ol.entry_id = l.entry_id AND (ol.debit > 0) <> (l.debit > 0) AND oa.code NOT LIKE "
    ));
    qb.push_bind(&prefix);
    qb.push(
        ") AS contra,
                l.debit, l.credit, p.name AS partner_name
           FROM journal_lines l
           JOIN journal_entries e ON e.id = l.entry_id
           JOIN gl_accounts a ON a.id = l.gl_account_id
           LEFT JOIN partners p ON p.id = l.partner_id
           LEFT JOIN stock_documents sd ON e.source_type = 'STOCK_DOC' AND sd.id = e.source_id",
    );
    // TK nhiều dòng: chọn trước các bút toán của trang theo index ngày (mỗi bút toán có ít nhất một dòng của TK, bút toán
    // của con trỏ có thể đã hết dòng nên lấy dư một). TK ít dòng thì đọc thẳng các dòng của TK nhanh hơn.
    let (lines,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM (SELECT 1 FROM journal_lines l JOIN gl_accounts a ON a.id = l.gl_account_id WHERE a.code LIKE ? LIMIT ?) t",
    )
    .bind(&prefix)
    .bind(LEDGER_SMALL + 1)
    .fetch_one(&state.db)
    .await?;
    if lines > LEDGER_SMALL {
        qb.push(
            " JOIN (SELECT pe.id FROM journal_entries pe FORCE INDEX (ix_je_date)
                     WHERE pe.status <> 'DRAFT' AND COALESCE(pe.source_type, '') <> 'OPENING' AND pe.entry_date BETWEEN ",
        );
        qb.push_bind(cursor.map_or(q.from, |c| c.0)).push(" AND ").push_bind(q.to);
        if let Some((date, entry, _)) = cursor {
            qb.push(" AND (pe.entry_date > ").push_bind(date).push(" OR pe.id >= ").push_bind(entry).push(")");
        }
        qb.push(
            " AND EXISTS (SELECT /*+ NO_SEMIJOIN() */ 1 FROM journal_lines pl JOIN gl_accounts pa ON pa.id = pl.gl_account_id
                           WHERE pl.entry_id = pe.id AND pa.code LIKE ",
        );
        qb.push_bind(&prefix).push(") ORDER BY pe.entry_date, pe.id LIMIT ").push_bind(size as i64 + 2);
        qb.push(") pick ON pick.id = e.id");
    }
    qb.push(" WHERE a.code LIKE ")
        .push_bind(&prefix)
        .push(" AND e.status <> 'DRAFT' AND e.entry_date BETWEEN ")
        .push_bind(q.from);
    qb.push(" AND ").push_bind(q.to).push(" AND COALESCE(e.source_type, '') <> 'OPENING'");
    if let Some((date, entry, line)) = cursor {
        qb.push(" AND (e.entry_date > ").push_bind(date);
        qb.push(" OR (e.entry_date = ").push_bind(date).push(" AND (e.id > ").push_bind(entry);
        qb.push(" OR (e.id = ").push_bind(entry).push(" AND l.id > ").push_bind(line).push("))))");
    }
    qb.push(" ORDER BY e.entry_date, e.id, l.id LIMIT ").push_bind(size as i64 + 1);
    let rows = qb.build_query_as::<LedgerLine>().fetch_all(&state.db).await?;
    let mut page = CursorPage::new(rows, size, |l| l.line_id);
    let mut balance = opening + upto;
    for l in page.items.iter_mut() {
        balance += l.debit - l.credit;
        l.balance = balance;
    }
    Ok(Ledger {
        account: LedgerAccount { id: q.account_id, code, name },
        opening,
        debit,
        credit,
        closing: opening + debit - credit,
        page,
    })
}

async fn ledger(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<LedgerQuery>,
) -> ApiResult<Json<Ledger>> {
    user.require("report.ledger.view")?;
    Ok(Json(ledger_page(&state, &q, q.page_size.unwrap_or(100).clamp(1, 500)).await?))
}

/// Cả sổ cái trong kỳ: dòng đầu là số dư đầu kỳ, dòng cuối là cộng phát sinh và số dư cuối kỳ (Nợ − Có).
async fn export_ledger(
    State(state): State<AppState>,
    user: AuthUser,
    Query(mut q): Query<LedgerQuery>,
) -> ApiResult<Response> {
    list_export::begin(&state, &user, "report.ledger").await?;
    q.after = None;
    let b = ledger_page(&state, &q, EXPORT_MAX + 1).await?;
    let sum = |label: &str, debit: Option<Decimal>, credit: Option<Decimal>, balance: Decimal| {
        let mut cells = vec![Cell::Empty, Cell::Empty, Cell::Empty, text(label), Cell::Empty, Cell::Empty, Cell::Empty];
        cells.extend([num(debit), num(credit), num(Some(balance))]);
        cells
    };
    let mut lines: Vec<Line> = b
        .page
        .items
        .into_iter()
        .map(|r| {
            Line::new(vec![
                date(Some(r.entry_date)),
                text(r.entry_code),
                opt(r.source_code),
                text(r.description),
                text(r.account_code),
                opt(r.contra),
                opt(r.partner_name),
                num(Some(r.debit)),
                num(Some(r.credit)),
                num(Some(r.balance)),
            ])
        })
        .collect();
    list_export::check_size(lines.len())?;
    lines.insert(0, Line::new(sum("Số dư đầu kỳ", None, None, b.opening)));
    let totals = sum("Cộng phát sinh, số dư cuối kỳ", Some(b.debit), Some(b.credit), b.closing);
    let title = format!("Sổ cái TK {} - {}", b.account.code, b.account.name);
    let columns = [
        "Ngày",
        "Số bút toán",
        "Chứng từ",
        "Diễn giải",
        "TK",
        "TK đối ứng",
        "Đối tượng",
        "Nợ",
        "Có",
        "Số dư (Nợ - Có)",
    ];
    list_export::finish_with("so-cai", &title, (Some(q.from), Some(q.to)), &columns, totals, lines)
}
