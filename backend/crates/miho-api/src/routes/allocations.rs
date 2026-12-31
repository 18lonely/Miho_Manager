//! Phân bổ chi phí quản trị (§5.10, UC-ALC-01..03) cho kênh bán và sản phẩm (SKU): quy tắc, xem trước theo kỳ, xác nhận,
//! đảo, và báo cáo lãi lỗ theo kênh / SKU sau phân bổ. Không sinh bút toán.
//!
//! - Chi phí nguồn: dòng 641 / 642 trên bút toán của kỳ (cùng nguồn với báo cáo Chi phí), khớp danh mục và / hoặc bộ phận
//!   của quy tắc (gồm cấp con). Chi phí đơn hàng và phí đối soát đã gắn thẳng vào đơn nên không đem phân bổ.
//! - Tiêu thức: doanh thu thuần hoặc số lượng thuần (đã trừ hàng trả) của kỳ, cùng cách tính với báo cáo Bán hàng.
//! - Xem trước tính tại chỗ, không lưu. Xác nhận tính lại trong giao dịch và phải khớp số người dùng đã xem. Mỗi quy tắc có
//!   tối đa một lượt còn hiệu lực trong một kỳ; kỳ đã đóng không chạy, không đảo được.
//! - Số liệu tính trên toàn công ty (không theo phạm vi kho) như báo cáo Lãi lỗ.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::allocation::{allocate, with_descendants, Source};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::AuthUser;
use crate::common::{log_change, non_empty, require_version};
use crate::error::ApiResult;
use crate::routes::report_finance::push_expense_ledger;
use crate::routes::report_tables::{build_xlsx, limit_export, page_of, titles, xlsx_response, Cell};
use crate::routes::reports::{check_range, percent};
use crate::routes::stock_documents::vn_day_start;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

const CATEGORY: &str = "EXPENSE_CATEGORY";
const DEPARTMENT: &str = "DEPARTMENT";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/rules", get(list_rules).post(create_rule))
        .route("/rules/{id}", put(update_rule).delete(delete_rule))
        .route("/periods", get(list_periods))
        .route("/periods/{id}", get(period_overview))
        .route("/preview", get(preview))
        .route("/runs", post(confirm))
        .route("/runs/{id}", get(get_run))
        .route("/runs/{id}/reverse", post(reverse))
        .route("/report", get(report))
        .route("/report/export", get(report_export))
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum Target {
    Channel,
    Product,
}

impl Target {
    fn as_str(self) -> &'static str {
        match self {
            Self::Channel => "CHANNEL",
            Self::Product => "PRODUCT",
        }
    }

    fn parse(s: &str) -> ApiResult<Self> {
        match s {
            "CHANNEL" => Ok(Self::Channel),
            "PRODUCT" => Ok(Self::Product),
            _ => Err(AppError::field("target_type", "Đích phân bổ phải là kênh bán hoặc sản phẩm").into()),
        }
    }

    /// (bảng của đích, cột mã)
    fn table(self) -> (&'static str, &'static str) {
        match self {
            Self::Channel => ("sales_channels", "code"),
            Self::Product => ("product_variants", "sku"),
        }
    }

    /// Bảng của phạm vi lọc đích: chính kênh bán, hoặc danh mục sản phẩm.
    fn filter_table(self) -> &'static str {
        match self {
            Self::Channel => "sales_channels",
            Self::Product => "product_categories",
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Channel => "Kênh bán",
            Self::Product => "Sản phẩm",
        }
    }
}

// ---------------------------------------------------------------- quy tắc

#[derive(sqlx::FromRow)]
struct RuleRow {
    id: u64,
    code: String,
    name: String,
    target_type: String,
    basis: String,
    target_filter: Option<SqlJson<Vec<u64>>>,
    priority: i32,
    is_active: bool,
    version: u32,
    run_count: i64,
}

#[derive(Serialize)]
struct Rule {
    id: u64,
    code: String,
    name: String,
    target_type: String,
    basis: String,
    /// Kênh bán, hoặc danh mục sản phẩm (gồm danh mục con); trống = mọi đích.
    target_ids: Vec<u64>,
    category_ids: Vec<u64>,
    department_ids: Vec<u64>,
    priority: i32,
    is_active: bool,
    version: u32,
    /// Số lượt đã chạy (kể cả đã đảo): khác 0 thì không xoá được.
    run_count: i64,
}

async fn load_rules(tx: &mut Tx<'_>) -> ApiResult<Vec<Rule>> {
    let rows: Vec<RuleRow> = sqlx::query_as(
        "SELECT r.id, r.code, r.name, r.target_type, r.basis, r.target_filter, r.priority, r.is_active, r.version,
                (SELECT COUNT(*) FROM allocation_runs x WHERE x.rule_id = r.id) AS run_count
           FROM allocation_rules r ORDER BY r.priority, r.code",
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut sources: HashMap<(u64, String), Vec<u64>> = HashMap::new();
    let raw: Vec<(u64, String, u64)> =
        sqlx::query_as("SELECT rule_id, source_type, source_id FROM allocation_rule_sources ORDER BY id")
            .fetch_all(&mut **tx)
            .await?;
    for (rule, kind, id) in raw {
        sources.entry((rule, kind)).or_default().push(id);
    }
    let mut take = |id: u64, kind: &str| sources.remove(&(id, kind.to_string())).unwrap_or_default();
    Ok(rows
        .into_iter()
        .map(|r| Rule {
            category_ids: take(r.id, CATEGORY),
            department_ids: take(r.id, DEPARTMENT),
            id: r.id,
            code: r.code,
            name: r.name,
            target_type: r.target_type,
            basis: r.basis,
            target_ids: r.target_filter.map(|f| f.0).unwrap_or_default(),
            priority: r.priority,
            is_active: r.is_active,
            version: r.version,
            run_count: r.run_count,
        })
        .collect())
}

async fn list_rules(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.view")?;
    let mut tx = state.db.begin().await?;
    let items = load_rules(&mut tx).await?;
    tx.rollback().await?;
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize, Serialize)]
struct RuleReq {
    code: String,
    name: String,
    target_type: String,
    basis: String,
    #[serde(default)]
    target_ids: Vec<u64>,
    #[serde(default)]
    category_ids: Vec<u64>,
    #[serde(default)]
    department_ids: Vec<u64>,
    #[serde(default)]
    priority: i32,
    is_active: bool,
    version: Option<u32>,
}

/// Mọi id phải còn trong bảng danh mục.
async fn check_ids(tx: &mut Tx<'_>, table: &str, ids: &[u64], field: &str) -> ApiResult<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut qb = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*) FROM {table} WHERE id IN ("));
    let mut list = qb.separated(", ");
    ids.iter().for_each(|id| {
        list.push_bind(*id);
    });
    qb.push(")");
    let (n,): (i64,) = qb.build_query_as().fetch_one(&mut **tx).await?;
    if n as usize != ids.len() {
        return Err(AppError::field(field, "Có mục đã chọn không còn tồn tại, vui lòng chọn lại").into());
    }
    Ok(())
}

async fn validate_rule(tx: &mut Tx<'_>, req: &mut RuleReq) -> ApiResult<()> {
    let target = Target::parse(&req.target_type)?;
    if !["REVENUE", "QTY"].contains(&req.basis.as_str()) {
        return Err(AppError::field("basis", "Tiêu thức phải là doanh thu hoặc số lượng").into());
    }
    (req.code, req.name) = (req.code.trim().to_string(), req.name.trim().to_string());
    for (field, value, max, label) in [("code", &req.code, 64, "Mã"), ("name", &req.name, 255, "Tên")] {
        if value.is_empty() || value.chars().count() > max {
            return Err(AppError::field(field, format!("{label} quy tắc bắt buộc, tối đa {max} ký tự")).into());
        }
    }
    for ids in [&mut req.target_ids, &mut req.category_ids, &mut req.department_ids] {
        ids.sort_unstable();
        ids.dedup();
    }
    if req.category_ids.is_empty() && req.department_ids.is_empty() {
        return Err(AppError::field("category_ids", "Chọn ít nhất một danh mục chi phí hoặc bộ phận").into());
    }
    check_ids(tx, "expense_categories", &req.category_ids, "category_ids").await?;
    check_ids(tx, "departments", &req.department_ids, "department_ids").await?;
    check_ids(tx, target.filter_table(), &req.target_ids, "target_ids").await
}

fn filter_json(req: &RuleReq) -> Option<SqlJson<&Vec<u64>>> {
    (!req.target_ids.is_empty()).then_some(SqlJson(&req.target_ids))
}

async fn save_sources(tx: &mut Tx<'_>, id: u64, req: &RuleReq) -> ApiResult<()> {
    sqlx::query("DELETE FROM allocation_rule_sources WHERE rule_id = ?").bind(id).execute(&mut **tx).await?;
    for (kind, ids) in [(CATEGORY, &req.category_ids), (DEPARTMENT, &req.department_ids)] {
        for source in ids {
            sqlx::query("INSERT INTO allocation_rule_sources (rule_id, source_type, source_id) VALUES (?, ?, ?)")
                .bind(id)
                .bind(kind)
                .bind(source)
                .execute(&mut **tx)
                .await?;
        }
    }
    Ok(())
}

async fn log(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    action: &str,
    entity: &str,
    id: u64,
    code: &str,
    (before, after): (Option<Value>, Option<Value>),
) -> sqlx::Result<()> {
    log_change(&mut **tx, &user.actor, action, "expense", entity, id, Some(code), before, after).await
}

async fn check_code(tx: &mut Tx<'_>, code: &str, except: u64) -> ApiResult<()> {
    let (used,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM allocation_rules WHERE code = ? AND id <> ?)")
        .bind(code)
        .bind(except)
        .fetch_one(&mut **tx)
        .await?;
    if used {
        return Err(AppError::field("code", "Mã quy tắc đã tồn tại").into());
    }
    Ok(())
}

async fn create_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Json(mut req): Json<RuleReq>,
) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.create")?;
    let mut tx = state.db.begin().await?;
    validate_rule(&mut tx, &mut req).await?;
    check_code(&mut tx, &req.code, 0).await?;
    let id = sqlx::query(
        "INSERT INTO allocation_rules (code, name, target_type, basis, target_filter, priority, is_active, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&req.code)
    .bind(&req.name)
    .bind(&req.target_type)
    .bind(&req.basis)
    .bind(filter_json(&req))
    .bind(req.priority)
    .bind(req.is_active)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    save_sources(&mut tx, id, &req).await?;
    log(&mut tx, &user, "CREATE", "allocation_rule", id, &req.code, (None, Some(json!(req)))).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

/// Khoá quy tắc rồi đọc bản hiện tại.
async fn lock_rule(tx: &mut Tx<'_>, id: u64) -> ApiResult<Rule> {
    sqlx::query("SELECT id FROM allocation_rules WHERE id = ? FOR UPDATE").bind(id).execute(&mut **tx).await?;
    load_rules(tx)
        .await?
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| AppError::NotFound("Không tìm thấy quy tắc phân bổ".into()).into())
}

async fn update_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(mut req): Json<RuleReq>,
) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.update")?;
    let version = require_version(req.version)?;
    let mut tx = state.db.begin().await?;
    let before = lock_rule(&mut tx, id).await?;
    if before.version != version {
        return Err(AppError::Conflict("Quy tắc đã được người khác sửa, vui lòng tải lại".into()).into());
    }
    validate_rule(&mut tx, &mut req).await?;
    check_code(&mut tx, &req.code, id).await?;
    sqlx::query(
        "UPDATE allocation_rules SET code = ?, name = ?, target_type = ?, basis = ?, target_filter = ?, priority = ?,
                is_active = ?, version = version + 1 WHERE id = ?",
    )
    .bind(&req.code)
    .bind(&req.name)
    .bind(&req.target_type)
    .bind(&req.basis)
    .bind(filter_json(&req))
    .bind(req.priority)
    .bind(req.is_active)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    save_sources(&mut tx, id, &req).await?;
    log(&mut tx, &user, "UPDATE", "allocation_rule", id, &req.code, (Some(json!(before)), Some(json!(req)))).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn delete_rule(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.delete")?;
    let mut tx = state.db.begin().await?;
    let rule = lock_rule(&mut tx, id).await?;
    if rule.run_count > 0 {
        return Err(AppError::business(
            "ALLOCATION_RULE_USED",
            format!("Quy tắc {} đã có lượt phân bổ, chỉ ngừng sử dụng được", rule.code),
        )
        .into());
    }
    sqlx::query("DELETE FROM allocation_rules WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log(&mut tx, &user, "DELETE", "allocation_rule", id, &rule.code, (Some(json!(rule)), None)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- số liệu của kỳ

#[derive(Serialize, sqlx::FromRow, Clone)]
struct Period {
    id: u64,
    code: String,
    start_date: NaiveDate,
    end_date: NaiveDate,
    status: String,
}

const PERIOD_SQL: &str = "SELECT id, code, start_date, end_date, status FROM fiscal_periods";

async fn load_period(tx: &mut Tx<'_>, id: u64, lock: bool) -> ApiResult<Period> {
    sqlx::query_as(&format!("{PERIOD_SQL} WHERE id = ?{}", if lock { " FOR UPDATE" } else { "" }))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy kỳ kế toán".into()).into())
}

fn require_open(p: &Period) -> ApiResult<()> {
    if p.status != "OPEN" {
        return Err(AppError::business(
            "PERIOD_CLOSED",
            format!("Kỳ {} đã đóng, không chạy hay đảo phân bổ được", p.code),
        )
        .into());
    }
    Ok(())
}

/// Chi phí nguồn của kỳ đã cộng theo danh mục × bộ phận.
#[derive(sqlx::FromRow, Serialize, Deserialize, Clone, Debug, PartialEq)]
struct CostCell {
    category_id: Option<u64>,
    category_name: Option<String>,
    department_id: Option<u64>,
    department_name: Option<String>,
    amount: Decimal,
}

/// Chi phí 641 / 642 trong khoảng ngày trừ các khoản đã gắn thẳng vào đơn hàng.
async fn cost_cells(tx: &mut Tx<'_>, from: NaiveDate, to: NaiveDate) -> ApiResult<Vec<CostCell>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT t.category_id, MAX(c.name) AS category_name, t.department_id, MAX(d.name) AS department_name,
                CAST(SUM(t.amount) AS DECIMAL(19,2)) AS amount FROM (",
    );
    push_expense_ledger(&mut qb, from, to);
    qb.push(
        ") t JOIN gl_accounts a ON a.id = t.account_id LEFT JOIN expense_categories c ON c.id = t.category_id
             LEFT JOIN departments d ON d.id = t.department_id
          WHERE (a.code LIKE '641%' OR a.code LIKE '642%') AND t.source NOT IN ('ORDER_COST', 'COD_SETTLEMENT')
          GROUP BY t.category_id, t.department_id HAVING amount <> 0 ORDER BY amount DESC",
    );
    Ok(qb.build_query_as().fetch_all(&mut **tx).await?)
}

/// Bán hàng thuần của một đích (kênh / SKU) trong khoảng ngày, đã trừ hàng trả.
#[derive(sqlx::FromRow)]
struct TargetSales {
    id: u64,
    code: String,
    name: String,
    category_id: Option<u64>,
    revenue: Decimal,
    qty: Decimal,
    cogs: Decimal,
}

/// Cùng ba nguồn và cùng mốc ngày với báo cáo Bán hàng (`report_tables::sales_data`), không lọc phạm vi người xem.
async fn target_sales(tx: &mut Tx<'_>, target: Target, from: NaiveDate, to: NaiveDate) -> ApiResult<Vec<TargetSales>> {
    let (start, end) = (vn_day_start(from), vn_day_start(to + Duration::days(1)));
    let key = if target == Target::Channel { "so.channel_id" } else { "l.variant_id" };
    let (table, code) = target.table();
    let (category, join) = match target {
        Target::Channel => ("CAST(NULL AS UNSIGNED)", ""),
        Target::Product => ("MAX(p.category_id)", "JOIN products p ON p.id = x.product_id"),
    };
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT x.id, MAX(x.{code}) AS code, MAX(x.name) AS name, {category} AS category_id,
                SUM(t.revenue) AS revenue, SUM(t.qty) AS qty, SUM(t.cogs) AS cogs FROM ("
    ));
    for (i, (cols, tables, at)) in [
        (
            "l.taxable_amount AS revenue, l.base_qty AS qty, l.cogs_amount AS cogs",
            "sales_orders so JOIN sales_order_lines l ON l.order_id = so.id WHERE 1 = 1",
            "so.delivered_at",
        ),
        (
            "l.tax_amount - l.line_total, -l.qty * l.factor, 0",
            "return_orders r JOIN sales_orders so ON so.id = r.origin_id
               JOIN return_order_lines l ON l.return_id = r.id AND l.direction = 'IN'
              WHERE r.origin_type = 'SO' AND r.status = 'COMPLETED'",
            "r.completed_at",
        ),
        (
            "0, 0, -l.total_cost",
            "return_orders r JOIN sales_orders so ON so.id = r.origin_id
               JOIN stock_document_lines l ON l.document_id = r.stock_document_id
              WHERE r.origin_type = 'SO' AND r.status = 'COMPLETED'",
            "r.completed_at",
        ),
    ]
    .into_iter()
    .enumerate()
    {
        if i > 0 {
            qb.push(" UNION ALL ");
        }
        qb.push(format!("SELECT {key} AS k, {cols} FROM {tables} AND {at} >= "))
            .push_bind(start)
            .push(format!(" AND {at} < "))
            .push_bind(end);
    }
    qb.push(format!(") t JOIN {table} x ON x.id = t.k {join} GROUP BY x.id"));
    Ok(qb.build_query_as().fetch_all(&mut **tx).await?)
}

type Tree = HashMap<u64, Option<u64>>;

async fn load_tree(tx: &mut Tx<'_>, table: &str) -> ApiResult<Tree> {
    let rows: Vec<(u64, Option<u64>)> =
        sqlx::query_as(&format!("SELECT id, parent_id FROM {table}")).fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().collect())
}

/// Số liệu nguồn của một kỳ, đọc một lần cho mọi quy tắc.
struct PeriodData {
    cells: Vec<CostCell>,
    channels: Vec<TargetSales>,
    products: Vec<TargetSales>,
    expense_tree: Tree,
    department_tree: Tree,
    product_tree: Tree,
}

#[derive(Serialize)]
struct Issue {
    code: &'static str,
    message: &'static str,
}

#[derive(Serialize)]
struct ResultRow {
    target_id: u64,
    code: Option<String>,
    name: Option<String>,
    basis_value: Decimal,
    ratio: Decimal,
    amount: Decimal,
}

/// Kết quả tính một quy tắc trên số liệu hiện tại của kỳ.
struct Outcome {
    pool: Vec<CostCell>,
    pool_amount: Decimal,
    basis_total: Decimal,
    results: Vec<ResultRow>,
    issue: Option<Issue>,
}

fn source_of(rule: &Rule, data: &PeriodData) -> Source {
    let set = |ids: &[u64], tree: &Tree| (!ids.is_empty()).then(|| with_descendants(ids, tree));
    Source {
        categories: set(&rule.category_ids, &data.expense_tree),
        departments: set(&rule.department_ids, &data.department_tree),
    }
}

impl PeriodData {
    async fn load(tx: &mut Tx<'_>, p: &Period) -> ApiResult<Self> {
        Ok(Self {
            cells: cost_cells(tx, p.start_date, p.end_date).await?,
            channels: target_sales(tx, Target::Channel, p.start_date, p.end_date).await?,
            products: target_sales(tx, Target::Product, p.start_date, p.end_date).await?,
            expense_tree: load_tree(tx, "expense_categories").await?,
            department_tree: load_tree(tx, "departments").await?,
            product_tree: load_tree(tx, "product_categories").await?,
        })
    }

    fn compute(&self, rule: &Rule) -> ApiResult<Outcome> {
        let target = Target::parse(&rule.target_type)?;
        let source = source_of(rule, self);
        let pool: Vec<CostCell> =
            self.cells.iter().filter(|c| source.matches(c.category_id, c.department_id)).cloned().collect();
        let pool_amount: Decimal = pool.iter().map(|c| c.amount).sum();
        let sales = if target == Target::Channel { &self.channels } else { &self.products };
        let allowed: Option<HashSet<u64>> = (!rule.target_ids.is_empty()).then(|| match target {
            Target::Channel => rule.target_ids.iter().copied().collect(),
            Target::Product => with_descendants(&rule.target_ids, &self.product_tree),
        });
        let kept: Vec<&TargetSales> = sales
            .iter()
            .filter(|s| {
                let id = if target == Target::Channel { Some(s.id) } else { s.category_id };
                allowed.as_ref().is_none_or(|a| id.is_some_and(|i| a.contains(&i)))
            })
            .collect();
        let basis: Vec<(u64, Decimal)> =
            kept.iter().map(|s| (s.id, if rule.basis == "QTY" { s.qty } else { s.revenue })).collect();
        let shares = if pool_amount > Decimal::ZERO { allocate(pool_amount, &basis) } else { Vec::new() };
        let basis_total: Decimal = basis.iter().map(|b| b.1.max(Decimal::ZERO)).sum();
        let issue = if pool_amount <= Decimal::ZERO {
            Some(Issue {
                code: "ALLOCATION_NO_COST", message: "Kỳ này không có chi phí nguồn để phân bổ"
            })
        } else if shares.is_empty() {
            let message = if rule.basis == "QTY" {
                "Các đích không có số lượng bán trong kỳ, không phân bổ được"
            } else {
                "Các đích không có doanh thu trong kỳ, không phân bổ được"
            };
            Some(Issue { code: "ALLOCATION_NO_BASIS", message })
        } else {
            None
        };
        let names: HashMap<u64, &&TargetSales> = kept.iter().map(|s| (s.id, s)).collect();
        let results = shares
            .into_iter()
            .map(|s| ResultRow {
                target_id: s.target_id,
                code: names.get(&s.target_id).map(|n| n.code.clone()),
                name: names.get(&s.target_id).map(|n| n.name.clone()),
                basis_value: s.basis,
                ratio: s.ratio,
                amount: s.amount,
            })
            .collect();
        Ok(Outcome { pool, pool_amount, basis_total, results, issue })
    }
}

// ---------------------------------------------------------------- xem theo kỳ, xem trước

async fn list_periods(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.view")?;
    let items: Vec<Period> =
        sqlx::query_as(&format!("{PERIOD_SQL} ORDER BY start_date DESC")).fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": items })))
}

#[derive(sqlx::FromRow, Serialize, Clone)]
struct RunRow {
    id: u64,
    period_id: u64,
    rule_id: u64,
    pool_amount: Decimal,
    basis_total: Decimal,
    status: String,
    run_by_name: Option<String>,
    run_at: DateTime<Utc>,
    reversed_by_name: Option<String>,
    reversed_at: Option<DateTime<Utc>>,
    reverse_reason: Option<String>,
    snapshot: SqlJson<Snapshot>,
}

const RUN_SQL: &str =
    "SELECT r.id, r.period_id, r.rule_id, r.pool_amount, r.basis_total, r.status, u.full_name AS run_by_name, r.run_at,
            v.full_name AS reversed_by_name, r.reversed_at, r.reverse_reason, r.snapshot
       FROM allocation_runs r LEFT JOIN users u ON u.id = r.run_by LEFT JOIN users v ON v.id = r.reversed_by";

/// Bản chụp lúc xác nhận: quy tắc có thể đổi sau đó.
#[derive(Serialize, Deserialize, Clone)]
struct Snapshot {
    target_type: String,
    basis: String,
    pool: Vec<CostCell>,
}

/// Trạng thái một quy tắc trong kỳ: số tính theo sổ hiện tại và lượt còn hiệu lực.
struct RuleState {
    rule: Rule,
    now: Outcome,
    run: Option<RunRow>,
    /// Lượt đã xác nhận không còn khớp số liệu / quy tắc hiện tại (chỉ xét khi kỳ còn mở).
    changed: bool,
    warnings: Vec<String>,
}

async fn period_states(tx: &mut Tx<'_>, p: &Period) -> ApiResult<Vec<RuleState>> {
    let runs: Vec<RunRow> = sqlx::query_as(&format!("{RUN_SQL} WHERE r.period_id = ? AND r.status = 'CONFIRMED'"))
        .bind(p.id)
        .fetch_all(&mut **tx)
        .await?;
    let mut runs: HashMap<u64, RunRow> = runs.into_iter().map(|r| (r.rule_id, r)).collect();
    let rules: Vec<Rule> =
        load_rules(tx).await?.into_iter().filter(|r| r.is_active || runs.contains_key(&r.id)).collect();
    if rules.is_empty() {
        return Ok(Vec::new());
    }
    let saved: Vec<(u64, u64, Decimal)> = sqlx::query_as(
        "SELECT x.run_id, x.target_id, x.amount FROM allocation_results x JOIN allocation_runs r ON r.id = x.run_id
          WHERE r.period_id = ? AND r.status = 'CONFIRMED'",
    )
    .bind(p.id)
    .fetch_all(&mut **tx)
    .await?;
    let mut by_run: HashMap<u64, BTreeMap<u64, Decimal>> = HashMap::new();
    for (run, target, amount) in saved {
        by_run.entry(run).or_default().insert(target, amount);
    }
    let data = PeriodData::load(tx, p).await?;
    let mut states = Vec::with_capacity(rules.len());
    for rule in rules {
        let now = data.compute(&rule)?;
        let run = runs.remove(&rule.id);
        let changed = p.status == "OPEN"
            && run.as_ref().is_some_and(|r| {
                let current: BTreeMap<u64, Decimal> = now.results.iter().map(|x| (x.target_id, x.amount)).collect();
                r.snapshot.target_type != rule.target_type
                    || r.pool_amount != now.pool_amount
                    || by_run.get(&r.id).is_none_or(|s| *s != current)
            });
        states.push(RuleState { rule, now, run, changed, warnings: Vec::new() });
    }
    for i in 0..states.len() {
        states[i].warnings = overlaps(&states, i);
    }
    Ok(states)
}

/// Chi phí nguồn nằm trong hai quy tắc cùng loại đích thì bị tính hai lần: báo từng quy tắc trùng kèm số tiền.
fn overlaps(states: &[RuleState], i: usize) -> Vec<String> {
    let me = &states[i];
    let keys = |s: &RuleState| -> HashSet<(Option<u64>, Option<u64>)> {
        s.now.pool.iter().map(|c| (c.category_id, c.department_id)).collect()
    };
    let mine = keys(me);
    states
        .iter()
        .enumerate()
        .filter(|(j, o)| *j != i && o.rule.target_type == me.rule.target_type)
        .filter_map(|(_, o)| {
            let same: Vec<&CostCell> =
                o.now.pool.iter().filter(|c| mine.contains(&(c.category_id, c.department_id))).collect();
            let amount: Decimal = same.iter().map(|c| c.amount).sum();
            (!same.is_empty()).then(|| {
                format!(
                    "{} đồng chi phí nguồn cũng nằm trong quy tắc {} ({}), chạy cả hai sẽ tính trùng",
                    group_digits(amount),
                    o.rule.code,
                    o.rule.name
                )
            })
        })
        .collect()
}

/// 1234567.5 → "1.234.567,5".
fn group_digits(v: Decimal) -> String {
    let s = v.abs().normalize().to_string();
    let (int, frac) = s.split_once('.').map_or((s.as_str(), None), |(i, f)| (i, Some(f)));
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i).is_multiple_of(3) {
            out.push('.');
        }
        out.push(c);
    }
    format!("{}{out}{}", if v < Decimal::ZERO { "-" } else { "" }, frac.map(|f| format!(",{f}")).unwrap_or_default())
}

async fn period_overview(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.view")?;
    let mut tx = state.db.begin().await?;
    let period = load_period(&mut tx, id, false).await?;
    let states = period_states(&mut tx, &period).await?;
    let history: Vec<RunRow> =
        sqlx::query_as(&format!("{RUN_SQL} WHERE r.period_id = ? AND r.status = 'REVERSED' ORDER BY r.id DESC"))
            .bind(id)
            .fetch_all(&mut *tx)
            .await?;
    tx.rollback().await?;
    let items: Vec<Value> = states
        .iter()
        .map(|s| {
            json!({
                "rule": s.rule, "pool_amount": s.now.pool_amount, "basis_total": s.now.basis_total,
                "target_count": s.now.results.len(), "issue": s.now.issue, "run": s.run, "changed": s.changed,
                "warnings": s.warnings,
            })
        })
        .collect();
    Ok(Json(json!({ "period": period, "items": items, "reversed": history })))
}

/// Tên các quy tắc còn phải xử lý trước khi đóng kỳ: chưa chạy dù chạy được, hoặc lượt đã chạy lệch sổ.
pub async fn unfinished_rules(tx: &mut Tx<'_>, period_id: u64) -> ApiResult<Vec<String>> {
    let period = load_period(tx, period_id, false).await?;
    let states = period_states(tx, &period).await?;
    Ok(states
        .into_iter()
        .filter(|s| s.changed || (s.run.is_none() && s.now.issue.is_none()))
        .map(|s| format!("{}{}", s.rule.name, if s.changed { " (số liệu đã đổi)" } else { "" }))
        .collect())
}

#[derive(Deserialize)]
struct PreviewQuery {
    period_id: u64,
    rule_id: u64,
}

async fn preview(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PreviewQuery>,
) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.view")?;
    let mut tx = state.db.begin().await?;
    let period = load_period(&mut tx, q.period_id, false).await?;
    let rule = load_rules(&mut tx)
        .await?
        .into_iter()
        .find(|r| r.id == q.rule_id)
        .ok_or_else(|| AppError::NotFound("Không tìm thấy quy tắc phân bổ".into()))?;
    let o = PeriodData::load(&mut tx, &period).await?.compute(&rule)?;
    tx.rollback().await?;
    Ok(Json(json!({
        "period": period, "rule": rule, "pool": o.pool, "pool_amount": o.pool_amount, "basis_total": o.basis_total,
        "results": o.results, "issue": o.issue,
    })))
}

// ---------------------------------------------------------------- xác nhận, đảo

#[derive(Deserialize)]
struct ConfirmItem {
    rule_id: u64,
    /// Hai số người dùng đã xem trước; lệch với số tính lại thì phải xem lại.
    pool_amount: Decimal,
    basis_total: Decimal,
}

#[derive(Deserialize)]
struct ConfirmReq {
    period_id: u64,
    items: Vec<ConfirmItem>,
}

/// Xác nhận một hoặc nhiều quy tắc của kỳ, được tất cả hoặc không lưu gì. Khoá dòng kỳ để hai người không cùng chạy và
/// không chen vào lúc đóng kỳ.
async fn confirm(State(state): State<AppState>, user: AuthUser, Json(req): Json<ConfirmReq>) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.run")?;
    if req.items.is_empty() {
        return Err(AppError::field("items", "Chọn ít nhất một quy tắc để chạy").into());
    }
    let mut tx = state.db.begin().await?;
    let period = load_period(&mut tx, req.period_id, true).await?;
    require_open(&period)?;
    let mut states: HashMap<u64, RuleState> =
        period_states(&mut tx, &period).await?.into_iter().map(|s| (s.rule.id, s)).collect();
    let mut ids = Vec::with_capacity(req.items.len());
    for item in &req.items {
        // Lấy ra khỏi map nên quy tắc gửi lặp cũng rơi vào nhánh này.
        let Some(s) = states.remove(&item.rule_id).filter(|s| s.rule.is_active) else {
            return Err(AppError::field("items", "Quy tắc không tồn tại, đã ngừng sử dụng hoặc bị lặp").into());
        };
        let name = &s.rule.name;
        if s.run.is_some() {
            return Err(AppError::business(
                "ALLOCATION_ALREADY_RUN",
                format!("Quy tắc \"{name}\" đã phân bổ cho kỳ {}, đảo lượt cũ trước khi chạy lại", period.code),
            )
            .into());
        }
        if let Some(i) = &s.now.issue {
            return Err(AppError::business(i.code, format!("{name}: {}", i.message)).into());
        }
        if (item.pool_amount, item.basis_total) != (s.now.pool_amount, s.now.basis_total) {
            return Err(AppError::business(
                "ALLOCATION_OUTDATED",
                format!("Số liệu của quy tắc \"{name}\" vừa thay đổi, vui lòng xem lại trước khi xác nhận"),
            )
            .into());
        }
        ids.push(save_run(&mut tx, &user, &period, s).await?);
    }
    tx.commit().await?;
    Ok(Json(json!({ "run_ids": ids })))
}

async fn save_run(tx: &mut Tx<'_>, user: &AuthUser, period: &Period, s: RuleState) -> ApiResult<u64> {
    let (rule, o) = (s.rule, s.now);
    let snapshot = Snapshot { target_type: rule.target_type.clone(), basis: rule.basis, pool: o.pool };
    let id = sqlx::query(
        "INSERT INTO allocation_runs (period_id, rule_id, pool_amount, basis_total, snapshot, status, run_by)
         VALUES (?, ?, ?, ?, ?, 'CONFIRMED', ?)",
    )
    .bind(period.id)
    .bind(rule.id)
    .bind(o.pool_amount)
    .bind(o.basis_total)
    .bind(SqlJson(&snapshot))
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    for chunk in o.results.chunks(1000) {
        let mut qb = QueryBuilder::<MySql>::new(
            "INSERT INTO allocation_results (run_id, target_type, target_id, basis_value, ratio, amount) ",
        );
        qb.push_values(chunk, |mut b, r| {
            b.push_bind(id)
                .push_bind(&rule.target_type)
                .push_bind(r.target_id)
                .push_bind(r.basis_value)
                .push_bind(r.ratio)
                .push_bind(r.amount);
        });
        qb.build().execute(&mut **tx).await?;
    }
    let after = json!({ "period": period.code, "pool_amount": o.pool_amount, "basis_total": o.basis_total });
    log(tx, user, "RUN", "allocation_run", id, &rule.code, (None, Some(after))).await?;
    Ok(id)
}

async fn load_run(tx: &mut Tx<'_>, id: u64) -> ApiResult<RunRow> {
    sqlx::query_as(&format!("{RUN_SQL} WHERE r.id = ?"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy lượt phân bổ".into()).into())
}

async fn get_run(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.view")?;
    let mut tx = state.db.begin().await?;
    let run = load_run(&mut tx, id).await?;
    let period = load_period(&mut tx, run.period_id, false).await?;
    let (rule_code, rule_name): (String, String) =
        sqlx::query_as("SELECT code, name FROM allocation_rules WHERE id = ?")
            .bind(run.rule_id)
            .fetch_one(&mut *tx)
            .await?;
    let (table, code) = Target::parse(&run.snapshot.target_type)?.table();
    let rows: Vec<(u64, Option<String>, Option<String>, Decimal, Decimal, Decimal)> = sqlx::query_as(&format!(
        "SELECT x.target_id, t.{code}, t.name, x.basis_value, x.ratio, x.amount
           FROM allocation_results x LEFT JOIN {table} t ON t.id = x.target_id WHERE x.run_id = ? ORDER BY x.id"
    ))
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    tx.rollback().await?;
    let results: Vec<ResultRow> = rows
        .into_iter()
        .map(|(target_id, code, name, basis_value, ratio, amount)| ResultRow {
            target_id,
            code,
            name,
            basis_value,
            ratio,
            amount,
        })
        .collect();
    Ok(Json(json!({
        "run": run, "period": period, "rule_code": rule_code, "rule_name": rule_name, "results": results,
    })))
}

#[derive(Deserialize)]
struct ReverseReq {
    #[serde(default)]
    reason: String,
}

async fn reverse(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<ReverseReq>,
) -> ApiResult<Json<Value>> {
    user.require("expense.allocation.run")?;
    let reason = non_empty(Some(&req.reason))
        .filter(|r| r.chars().count() <= 512)
        .ok_or_else(|| AppError::field("reason", "Nhập lý do đảo, tối đa 512 ký tự"))?;
    let mut tx = state.db.begin().await?;
    let found: Option<(u64,)> =
        sqlx::query_as("SELECT period_id FROM allocation_runs WHERE id = ?").bind(id).fetch_optional(&mut *tx).await?;
    let (period_id,) = found.ok_or_else(|| AppError::NotFound("Không tìm thấy lượt phân bổ".into()))?;
    let period = load_period(&mut tx, period_id, true).await?;
    require_open(&period)?;
    // Điều kiện trạng thái nằm trong câu ghi nên hai người cùng đảo thì chỉ một người thành công.
    let done = sqlx::query(
        "UPDATE allocation_runs SET status = 'REVERSED', reversed_by = ?, reversed_at = CURRENT_TIMESTAMP(3), reverse_reason = ?
          WHERE id = ? AND status = 'CONFIRMED'",
    )
    .bind(user.id)
    .bind(reason)
    .bind(id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::Conflict("Lượt phân bổ này đã được đảo".into()).into());
    }
    let (code,): (String,) = sqlx::query_as(
        "SELECT u.code FROM allocation_runs r JOIN allocation_rules u ON u.id = r.rule_id WHERE r.id = ?",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let after = json!({ "period": period.code, "status": "REVERSED", "reason": reason });
    log(&mut tx, &user, "REVERSE", "allocation_run", id, &code, (Some(json!({ "status": "CONFIRMED" })), Some(after)))
        .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------- lãi lỗ theo kênh / SKU sau phân bổ

#[derive(Deserialize)]
struct ReportQuery {
    /// Tháng đầu, tháng cuối dạng `YYYY-MM`: chi phí phân bổ theo kỳ nên báo cáo chỉ xem theo tháng trọn.
    from: String,
    to: String,
    target_type: String,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, Default, Clone)]
struct ProfitRow {
    key: u64,
    code: Option<String>,
    name: String,
    net_qty: Decimal,
    net_revenue: Decimal,
    cogs: Decimal,
    gross_profit: Decimal,
    /// Phí ship thu của khách và chi phí đơn hàng: chỉ có theo kênh (không chia được cho từng SKU).
    shipping_revenue: Option<Decimal>,
    order_costs: Option<Decimal>,
    allocated: Decimal,
    profit: Decimal,
    /// Lãi sau phân bổ / doanh thu thuần (%).
    margin: Option<Decimal>,
}

impl ProfitRow {
    fn finish(&mut self) {
        self.gross_profit = self.net_revenue - self.cogs;
        self.profit = self.gross_profit + self.shipping_revenue.unwrap_or_default()
            - self.order_costs.unwrap_or_default()
            - self.allocated;
        self.margin = percent(self.profit, self.net_revenue);
    }

    fn add(&mut self, o: &Self) {
        self.net_qty += o.net_qty;
        self.net_revenue += o.net_revenue;
        self.cogs += o.cogs;
        self.shipping_revenue = self.shipping_revenue.map(|v| v + o.shipping_revenue.unwrap_or_default());
        self.order_costs = self.order_costs.map(|v| v + o.order_costs.unwrap_or_default());
        self.allocated += o.allocated;
    }

    fn cells(&self, target: Target) -> Vec<Cell> {
        let mut v = vec![
            self.code.clone().map_or(Cell::Empty, Cell::Text),
            Cell::Text(self.name.clone()),
            Cell::Num(self.net_qty),
            Cell::Num(self.net_revenue),
            Cell::Num(self.cogs),
            Cell::Num(self.gross_profit),
        ];
        if target == Target::Channel {
            v.extend([self.shipping_revenue.into(), self.order_costs.into()]);
        }
        v.extend([Cell::Num(self.allocated), Cell::Num(self.profit), self.margin.into()]);
        v
    }
}

/// Đối chiếu với báo cáo Lãi lỗ: tổng chi phí 641 / 642 = chi phí đơn hàng + đã phân bổ + chưa phân bổ.
#[derive(Serialize)]
struct Summary {
    total_expense: Decimal,
    order_costs: Decimal,
    allocated: Decimal,
    /// Âm khi có chi phí bị phân bổ trùng, hoặc sổ giảm sau khi phân bổ.
    unallocated: Decimal,
    shipping_revenue: Decimal,
}

fn month_range(q: &ReportQuery) -> ApiResult<(NaiveDate, NaiveDate)> {
    let first = |s: &str, field: &str| {
        NaiveDate::parse_from_str(&format!("{s}-01"), "%Y-%m-%d")
            .map_err(|_| AppError::field(field, "Tháng không hợp lệ"))
    };
    let (from, to) = (first(&q.from, "from")?, first(&q.to, "to")?);
    check_range(from, to)?;
    let last = to
        .checked_add_months(chrono::Months::new(1))
        .and_then(|d| d.pred_opt())
        .ok_or_else(|| AppError::field("to", "Tháng không hợp lệ"))?;
    Ok((from, last))
}

/// Phí ship thu của khách theo kênh (ngày giao).
async fn shipping_by_channel(tx: &mut Tx<'_>, from: NaiveDate, to: NaiveDate) -> ApiResult<Vec<(u64, Decimal)>> {
    Ok(sqlx::query_as(
        "SELECT channel_id, SUM(shipping_fee) FROM sales_orders
          WHERE delivered_at >= ? AND delivered_at < ? AND shipping_fee <> 0 GROUP BY channel_id",
    )
    .bind(vn_day_start(from))
    .bind(vn_day_start(to + Duration::days(1)))
    .fetch_all(&mut **tx)
    .await?)
}

/// Chi phí gắn thẳng vào đơn theo kênh, cùng ngày ghi với bút toán: chi phí nhập tay theo ngày ghi nhận, phí đối soát theo
/// ngày phiếu; huỷ thì trừ ở ngày huỷ.
async fn order_costs_by_channel(tx: &mut Tx<'_>, from: NaiveDate, to: NaiveDate) -> ApiResult<Vec<(u64, Decimal)>> {
    let (start, end) = (vn_day_start(from), vn_day_start(to + Duration::days(1)));
    let fees = "l.shipping_fee + l.cod_fee + l.marketplace_fee + l.other_fee";
    let cod = "cod_settlement_lines l JOIN cod_settlements s ON s.id = l.settlement_id JOIN sales_orders so ON so.id = l.order_id";
    Ok(sqlx::query_as(&format!(
        "SELECT t.channel_id, SUM(t.amount) FROM (
            SELECT so.channel_id, c.amount FROM sales_order_costs c JOIN sales_orders so ON so.id = c.order_id
             WHERE c.cod_settlement_line_id IS NULL AND c.created_at >= ? AND c.created_at < ?
            UNION ALL
            SELECT so.channel_id, -c.amount FROM sales_order_costs c JOIN sales_orders so ON so.id = c.order_id
             WHERE c.cod_settlement_line_id IS NULL AND c.cancelled_at >= ? AND c.cancelled_at < ?
            UNION ALL
            SELECT so.channel_id, {fees} FROM {cod} WHERE s.confirmed_at IS NOT NULL AND s.doc_date BETWEEN ? AND ?
            UNION ALL
            SELECT so.channel_id, -({fees}) FROM {cod}
             WHERE s.confirmed_at IS NOT NULL AND s.cancelled_at >= ? AND s.cancelled_at < ?
         ) t GROUP BY t.channel_id"
    ))
    .bind(start)
    .bind(end)
    .bind(start)
    .bind(end)
    .bind(from)
    .bind(to)
    .bind(start)
    .bind(end)
    .fetch_all(&mut **tx)
    .await?)
}

async fn report_data(state: &AppState, q: &ReportQuery) -> ApiResult<(Target, Vec<ProfitRow>, ProfitRow, Summary)> {
    let target = Target::parse(&q.target_type)?;
    let (from, to) = month_range(q)?;
    let mut tx = state.db.begin().await?;
    let sales = target_sales(&mut tx, target, from, to).await?;
    let shipping = shipping_by_channel(&mut tx, from, to).await?;
    let order_costs = order_costs_by_channel(&mut tx, from, to).await?;
    let (table, code) = target.table();
    let allocated: Vec<(u64, Decimal)> = sqlx::query_as(
        "SELECT x.target_id, SUM(x.amount) FROM allocation_results x JOIN allocation_runs r ON r.id = x.run_id
           JOIN fiscal_periods p ON p.id = r.period_id
          WHERE r.status = 'CONFIRMED' AND x.target_type = ? AND p.start_date BETWEEN ? AND ? GROUP BY x.target_id",
    )
    .bind(target.as_str())
    .bind(from)
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    let general: Decimal = cost_cells(&mut tx, from, to).await?.iter().map(|c| c.amount).sum();

    let by_channel = target == Target::Channel;
    let blank = |key: u64| ProfitRow {
        key,
        shipping_revenue: by_channel.then_some(Decimal::ZERO),
        order_costs: by_channel.then_some(Decimal::ZERO),
        ..Default::default()
    };
    let mut map: BTreeMap<u64, ProfitRow> = sales
        .into_iter()
        .map(|s| {
            let row = ProfitRow {
                code: Some(s.code),
                name: s.name,
                net_qty: s.qty,
                net_revenue: s.revenue,
                cogs: s.cogs,
                ..blank(s.id)
            };
            (s.id, row)
        })
        .collect();
    let total_of = |v: &[(u64, Decimal)]| -> Decimal { v.iter().map(|x| x.1).sum() };
    let (ship_total, cost_total, alloc_total) = (total_of(&shipping), total_of(&order_costs), total_of(&allocated));
    if by_channel {
        for (id, v) in shipping {
            map.entry(id).or_insert_with(|| blank(id)).shipping_revenue = Some(v);
        }
        for (id, v) in order_costs {
            map.entry(id).or_insert_with(|| blank(id)).order_costs = Some(v);
        }
    }
    for (id, v) in allocated {
        map.entry(id).or_insert_with(|| blank(id)).allocated = v;
    }
    // Đích chỉ có chi phí, không bán trong kỳ: tra tên riêng.
    for row in map.values_mut().filter(|r| r.code.is_none()) {
        let found: Option<(String, String)> = sqlx::query_as(&format!("SELECT {code}, name FROM {table} WHERE id = ?"))
            .bind(row.key)
            .fetch_optional(&mut *tx)
            .await?;
        match found {
            Some((c, n)) => (row.code, row.name) = (Some(c), n),
            None => row.name = "(Đã xoá)".into(),
        }
    }
    tx.rollback().await?;

    let mut total = ProfitRow { name: "Tổng cộng".into(), ..blank(0) };
    let mut rows: Vec<ProfitRow> = map.into_values().collect();
    for r in rows.iter_mut() {
        r.finish();
        total.add(r);
    }
    total.finish();
    rows.sort_by(|a, b| b.net_revenue.cmp(&a.net_revenue).then(a.key.cmp(&b.key)));
    let summary = Summary {
        total_expense: general + cost_total,
        order_costs: cost_total,
        allocated: alloc_total,
        unallocated: general - alloc_total,
        shipping_revenue: ship_total,
    };
    Ok((target, rows, total, summary))
}

async fn report(State(state): State<AppState>, user: AuthUser, Query(q): Query<ReportQuery>) -> ApiResult<Json<Value>> {
    user.require("report.profit.view")?;
    user.require("sales.order.view_cost")?;
    let (_, rows, totals, summary) = report_data(&state, &q).await?;
    Ok(Json(json!({ "page": page_of(rows, q.page, q.page_size), "totals": totals, "summary": summary })))
}

async fn report_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ReportQuery>,
) -> ApiResult<Response> {
    user.require("report.profit.export")?;
    user.require("sales.order.view_cost")?;
    limit_export(&state, &user).await?;
    let (target, rows, totals, _) = report_data(&state, &q).await?;
    let (from, to) = month_range(&q)?;
    let mut names = vec!["Mã", target.title(), "SL thuần", "Doanh thu thuần", "Giá vốn", "Lãi gộp"];
    if target == Target::Channel {
        names.extend(["Phí ship thu khách", "Chi phí đơn hàng"]);
    }
    names.extend(["Chi phí phân bổ", "Lãi sau phân bổ", "Biên lãi (%)"]);
    let cells: Vec<Vec<Cell>> = rows.iter().map(|r| r.cells(target)).collect();
    let title = format!(
        "Lãi lỗ theo {} sau phân bổ, từ tháng {} đến tháng {}",
        target.title().to_lowercase(),
        from.format("%m/%Y"),
        to.format("%m/%Y")
    );
    let file = if target == Target::Channel { "lai-lo-theo-kenh" } else { "lai-lo-theo-san-pham" };
    xlsx_response(file, from, to, build_xlsx(&title, &titles(&names), &cells, &totals.cells(target)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn cell(category: u64, amount: i64) -> CostCell {
        CostCell {
            category_id: Some(category),
            category_name: None,
            department_id: None,
            department_name: None,
            amount: d(amount),
        }
    }

    fn rule(id: u64, target: Target, categories: &[u64]) -> Rule {
        Rule {
            id,
            code: format!("QT{id}"),
            name: format!("Quy tắc {id}"),
            target_type: target.as_str().into(),
            basis: "REVENUE".into(),
            target_ids: vec![],
            category_ids: categories.to_vec(),
            department_ids: vec![],
            priority: 0,
            is_active: true,
            version: 1,
            run_count: 0,
        }
    }

    fn sales(id: u64, category: Option<u64>, revenue: i64, qty: i64) -> TargetSales {
        TargetSales {
            id,
            code: format!("D{id}"),
            name: format!("Đích {id}"),
            category_id: category,
            revenue: d(revenue),
            qty: d(qty),
            cogs: d(0),
        }
    }

    /// Chi phí: danh mục 1 (cha của 2) 100, danh mục 2 50, danh mục 3 30.
    fn data() -> PeriodData {
        PeriodData {
            cells: vec![cell(1, 100), cell(2, 50), cell(3, 30)],
            channels: vec![sales(1, None, 600, 1), sales(2, None, 300, 9), sales(3, None, -50, 0)],
            products: vec![sales(11, Some(7), 10, 1), sales(12, Some(8), 90, 1), sales(13, None, 100, 1)],
            expense_tree: HashMap::from([(1, None), (2, Some(1)), (3, None)]),
            department_tree: HashMap::new(),
            product_tree: HashMap::from([(6, None), (7, Some(6)), (8, None)]),
        }
    }

    fn amounts(o: &Outcome) -> Vec<(u64, Decimal)> {
        o.results.iter().map(|r| (r.target_id, r.amount)).collect()
    }

    #[test]
    fn compute_uses_child_categories_and_filters() {
        let data = data();
        let mut r = rule(1, Target::Channel, &[1]);
        let o = data.compute(&r).unwrap();
        assert_eq!((o.pool_amount, o.basis_total), (d(150), d(900)));
        assert_eq!(amounts(&o), [(1, d(100)), (2, d(50))]);
        r.basis = "QTY".into();
        assert_eq!(amounts(&data.compute(&r).unwrap()), [(2, d(135)), (1, d(15))]);
        r.target_ids = vec![1];
        assert_eq!(amounts(&data.compute(&r).unwrap()), [(1, d(150))]);
        // Lọc sản phẩm theo danh mục cha; SKU không có danh mục bị loại khi có lọc.
        let p = Rule { target_ids: vec![6], ..rule(2, Target::Product, &[3]) };
        assert_eq!(amounts(&data.compute(&p).unwrap()), [(11, d(30))]);
    }

    #[test]
    fn compute_reports_missing_cost_or_basis() {
        let data = data();
        let code = |r: Rule| data.compute(&r).unwrap().issue.map(|i| i.code);
        assert_eq!(code(rule(1, Target::Channel, &[99])), Some("ALLOCATION_NO_COST"));
        assert_eq!(code(Rule { target_ids: vec![3], ..rule(1, Target::Channel, &[1]) }), Some("ALLOCATION_NO_BASIS"));
        assert_eq!(code(rule(1, Target::Channel, &[1])), None);
    }

    #[test]
    fn overlap_only_within_same_target_type() {
        let data = data();
        let states: Vec<RuleState> =
            [rule(1, Target::Channel, &[1]), rule(2, Target::Channel, &[2, 3]), rule(3, Target::Product, &[1])]
                .into_iter()
                .map(|rule| RuleState {
                    now: data.compute(&rule).unwrap(),
                    rule,
                    run: None,
                    changed: false,
                    warnings: vec![],
                })
                .collect();
        let w = overlaps(&states, 0);
        assert_eq!(w.len(), 1);
        assert!(w[0].starts_with("50 đồng") && w[0].contains("QT2"));
        assert!(overlaps(&states, 2).is_empty());
    }

    #[test]
    fn profit_row_and_month_range() {
        let mut r = ProfitRow {
            net_revenue: d(1000),
            cogs: d(600),
            shipping_revenue: Some(d(30)),
            order_costs: Some(d(50)),
            allocated: d(80),
            ..Default::default()
        };
        r.finish();
        assert_eq!((r.gross_profit, r.profit, r.margin), (d(400), d(300), Some(d(30))));
        assert_eq!((r.cells(Target::Channel).len(), r.cells(Target::Product).len()), (11, 9));
        let q = |from: &str, to: &str| ReportQuery {
            from: from.into(),
            to: to.into(),
            target_type: "CHANNEL".into(),
            page: None,
            page_size: None,
        };
        let (from, to) = month_range(&q("2026-12", "2027-02")).unwrap();
        assert_eq!((from.to_string(), to.to_string()), ("2026-12-01".into(), "2027-02-28".into()));
        assert!(month_range(&q("2026-13", "2027-02")).is_err());
        assert!(month_range(&q("2027-02", "2026-12")).is_err());
    }

    #[test]
    fn digits_are_grouped() {
        assert_eq!(group_digits(d(1_234_567)), "1.234.567");
        assert_eq!(group_digits(Decimal::new(-12345, 1)), "-1.234,5");
        assert_eq!(group_digits(d(100)), "100");
    }
}
