//! Báo cáo quản trị (§5.13): Tổng quan, Lãi lỗ theo tháng và Đối chiếu sổ chi tiết với sổ cái.
//!
//! - Doanh thu thuần, giá vốn, lãi gộp, lãi lỗ đọc từ bút toán đã ghi sổ (`miho_core::report::build_pnl`) nên khớp
//!   Bảng cân đối phát sinh; bỏ qua bút toán nháp và bút toán kết chuyển (có dòng TK 911).
//! - Tổng quan chỉ trả phần người dùng có quyền xem; số đơn, tồn kho lọc theo phạm vi dữ liệu.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Duration, NaiveDate, Utc};
use miho_core::metrics::{change_percent, Compare};
use miho_core::report::{build_pnl, pnl_prefixes, recon_by_key, PnlAccount, PnlCell, PnlRow, ReconLine};
use miho_core::stock::{cost_method_at, vn_date};
use miho_core::totals::{cash_amounts, closed_through, FIRST_DAY, LAST_DAY};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};
use std::collections::{BTreeMap, HashMap};

use crate::auth::{AuthUser, DataScope};
use crate::error::ApiResult;
use crate::routes::cash_accounts::movement_sql;
use crate::routes::debts::push_owner_scope;
use crate::routes::inventory::{unit_cost_sql, WH_GOOD};
use crate::routes::stock_documents::{push_warehouse_scope, vn_day_start};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/overview", get(overview))
        .route("/pnl", get(pnl))
        .route("/reconciliation", get(reconciliation))
}

/// Đọc bút toán theo ngày trước (`STRAIGHT_JOIN`) để không quét mọi dòng của TK từ đầu sổ.
/// Phát sinh các TK của báo cáo lãi lỗ trong khoảng ngày; `monthly` thì cột = tháng − 1, không thì một cột.
async fn pnl_cells(db: &MySqlPool, from: NaiveDate, to: NaiveDate, monthly: bool) -> ApiResult<Vec<PnlCell>> {
    let col = if monthly { "MONTH(e.entry_date) - 1" } else { "0" };
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT a.code, CAST({col} AS UNSIGNED), SUM(l.debit), SUM(l.credit)
           FROM journal_entries e STRAIGHT_JOIN journal_lines l ON l.entry_id = e.id JOIN gl_accounts a ON a.id = l.gl_account_id
          WHERE e.status <> 'DRAFT' AND e.entry_date BETWEEN "
    ));
    qb.push_bind(from).push(" AND ").push_bind(to).push(" AND (");
    let mut sep = qb.separated(" OR ");
    for p in pnl_prefixes() {
        sep.push("a.code LIKE ").push_bind_unseparated(format!("{p}%"));
    }
    qb.push(
        ") AND NOT EXISTS (SELECT 1 FROM journal_lines x JOIN gl_accounts xa ON xa.id = x.gl_account_id
                            WHERE x.entry_id = e.id AND xa.code LIKE '911%')
          GROUP BY a.code, 2",
    );
    let rows: Vec<(String, u64, Decimal, Decimal)> = qb.build_query_as().fetch_all(db).await?;
    Ok(rows.into_iter().map(|(code, col, debit, credit)| PnlCell { code, col: col as usize, debit, credit }).collect())
}

async fn pnl_accounts(db: &MySqlPool) -> ApiResult<Vec<PnlAccount>> {
    let rows: Vec<(u64, String, String, i8)> =
        sqlx::query_as("SELECT id, code, name, level FROM gl_accounts ORDER BY code").fetch_all(db).await?;
    Ok(rows.into_iter().map(|(id, code, name, level)| PnlAccount { id, code, name, level }).collect())
}

pub fn check_range(from: NaiveDate, to: NaiveDate) -> ApiResult<()> {
    if from > to {
        return Err(AppError::field("from", "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc").into());
    }
    Ok(())
}

/// Khoảng ngày so sánh; không có khi không yêu cầu so sánh.
pub fn compare_range(
    compare: Option<Compare>,
    from: NaiveDate,
    to: NaiveDate,
) -> ApiResult<Option<(NaiveDate, NaiveDate)>> {
    check_range(from, to)?;
    let Some(c) = compare else { return Ok(None) };
    Ok(Some(c.range(from, to).ok_or_else(|| AppError::field("from", "Ngày không hợp lệ"))?))
}

/// Phần `compare` trong phản hồi: khoảng ngày so sánh, null khi không so sánh.
pub fn compare_json(range: Option<(NaiveDate, NaiveDate)>) -> Value {
    range.map_or(Value::Null, |(from, to)| json!({ "from": from, "to": to }))
}

// ---------------------------------------------------------------- lãi lỗ theo tháng

#[derive(Deserialize)]
struct PnlQuery {
    year: i32,
    /// Kèm cột năm trước; năm đang chạy thì chỉ lấy tới cùng ngày hôm nay của năm trước.
    #[serde(default)]
    compare: bool,
}

/// Dòng Lãi lỗ kèm số cả năm trước (`previous`) và % tăng giảm khi có so sánh.
#[derive(Serialize)]
struct PnlCompareRow {
    #[serde(flatten)]
    row: PnlRow,
    previous: Option<Decimal>,
    change: Option<Decimal>,
}

/// Tách cột so sánh (cột 13) khỏi 12 tháng; cột tổng đang gồm cả nó nên trừ ra.
fn split_previous(mut row: PnlRow) -> PnlCompareRow {
    let previous = row.amounts.remove(12);
    row.amounts[12] -= previous;
    let change = change_percent(row.amounts[12], previous);
    PnlCompareRow { row, previous: Some(previous), change }
}

/// Lãi lỗ 12 tháng của một năm (năm tài chính bắt đầu tháng 1) kèm cột cả năm.
async fn pnl(State(state): State<AppState>, user: AuthUser, Query(q): Query<PnlQuery>) -> ApiResult<Json<Value>> {
    user.require("report.profit.view")?;
    let (Some(from), Some(to)) = (NaiveDate::from_ymd_opt(q.year, 1, 1), NaiveDate::from_ymd_opt(q.year, 12, 31))
    else {
        return Err(AppError::field("year", "Năm không hợp lệ").into());
    };
    let mut cells = pnl_cells(&state.db, from, to, true).await?;
    let accounts = pnl_accounts(&state.db).await?;
    let today = vn_date(Utc::now());
    let until = if from <= today { to.min(today) } else { to };
    let range = compare_range(q.compare.then_some(Compare::LastYear), from, until)?;
    let rows: Vec<PnlCompareRow> = match range {
        None => build_pnl(&accounts, &cells, 12)
            .into_iter()
            .map(|row| PnlCompareRow { row, previous: None, change: None })
            .collect(),
        // Năm trước thành một cột nữa để TK chỉ phát sinh năm trước vẫn có dòng.
        Some((start, end)) => {
            let before = pnl_cells(&state.db, start, end, false).await?;
            cells.extend(before.into_iter().map(|c| PnlCell { col: 12, ..c }));
            build_pnl(&accounts, &cells, 13).into_iter().map(split_previous).collect()
        }
    };
    Ok(Json(json!({ "year": q.year, "items": rows, "compare": compare_json(range) })))
}

// ---------------------------------------------------------------- tổng quan

#[derive(Deserialize)]
struct OverviewQuery {
    from: NaiveDate,
    to: NaiveDate,
    compare: Option<Compare>,
}

fn total_of(rows: &[PnlRow], key: &str) -> Decimal {
    rows.iter().find(|r| r.key == key).and_then(|r| r.amounts.last().copied()).unwrap_or_default()
}

/// Tỷ lệ % làm tròn 2 chữ số; mẫu số 0 thì không có.
pub fn percent(part: Decimal, whole: Decimal) -> Option<Decimal> {
    (!whole.is_zero()).then(|| (part * Decimal::from(100) / whole).round_dp(2))
}

/// Lọc đơn bán theo phạm vi: kho được gán, Sales (OWN) chỉ đơn mình phụ trách.
pub fn push_order_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    push_warehouse_scope(qb, user, "so.warehouse_id");
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND so.salesperson_id = ").push_bind(user.id);
    }
}

/// Số dư và phần quá hạn của công nợ phải thu (AR) / phải trả (AP); Sales (OWN) chỉ KH mình phụ trách.
async fn debt_totals(state: &AppState, user: &AuthUser, side: &str, today: NaiveDate) -> ApiResult<Value> {
    let due_col = if side == "AR" { "debit" } else { "credit" };
    let sign = if side == "AR" { Decimal::ONE } else { Decimal::NEGATIVE_ONE };
    let mut tx = state.db.begin().await?;
    let through = closed_through(&mut tx).await?;
    // Số dư: kỳ đã đóng lấy số cộng sẵn, sau đó cộng trực tiếp.
    let mut qb = QueryBuilder::<MySql>::new("SELECT COALESCE(SUM(t.amount), 0) FROM (");
    for (i, (table, cond)) in
        [("period_debt_totals", ""), ("debt_entries", " AND e.doc_date > ")].into_iter().enumerate()
    {
        if i > 0 {
            qb.push(" UNION ALL ");
        }
        qb.push(format!(
            "SELECT SUM(e.debit - e.credit) AS amount FROM {table} e JOIN partners p ON p.id = e.partner_id"
        ));
        qb.push(" WHERE e.side = ").push_bind(side.to_string());
        if !cond.is_empty() {
            qb.push(cond).push_bind(through);
        }
        push_owner_scope(&mut qb, user, side);
    }
    qb.push(") t");
    let (balance,): (Decimal,) = qb.build_query_as().fetch_one(&mut *tx).await?;
    // Quá hạn: chỉ đọc các khoản tăng nợ còn mở.
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT COALESCE(SUM(e.open_amount), 0), COUNT(DISTINCT e.partner_id)
           FROM debt_entries e JOIN partners p ON p.id = e.partner_id
          WHERE e.open_amount > 0 AND e.{due_col} > 0 AND COALESCE(e.due_date, e.doc_date) < "
    ));
    qb.push_bind(today).push(" AND e.side = ").push_bind(side.to_string());
    push_owner_scope(&mut qb, user, side);
    let (overdue, overdue_partners): (Decimal, i64) = qb.build_query_as().fetch_one(&mut *tx).await?;
    tx.rollback().await?;
    let balance = balance * sign;
    Ok(json!({ "balance": balance, "overdue": overdue, "overdue_partners": overdue_partners }))
}

/// Phần "Kinh doanh trong kỳ" của Tổng quan: `profit` theo sổ và `orders` theo ngày đơn, mỗi phần chỉ có khi đủ quyền.
async fn business_figures(
    db: &MySqlPool,
    user: &AuthUser,
    from: NaiveDate,
    to: NaiveDate,
) -> ApiResult<serde_json::Map<String, Value>> {
    let mut out = serde_json::Map::new();
    // Doanh thu thuần, giá vốn, lãi gộp theo sổ.
    if user.can("report.profit.view") {
        let rows = build_pnl(&pnl_accounts(db).await?, &pnl_cells(db, from, to, false).await?, 1);
        let net_revenue = total_of(&rows, "net_revenue");
        let gross_profit = total_of(&rows, "gross_profit");
        out.insert(
            "profit".into(),
            json!({
                "net_revenue": net_revenue,
                "cogs": total_of(&rows, "cogs"),
                "gross_profit": gross_profit,
                "gross_margin": percent(gross_profit, net_revenue),
                "profit_before_tax": total_of(&rows, "profit_before_tax"),
            }),
        );
    }

    // Đơn bán theo ngày đơn (không tính đơn giao đổi).
    if user.can("sales.order.view") {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT COALESCE(SUM(so.status NOT IN ('DRAFT', 'CANCELLED')), 0),
                    COALESCE(SUM(CASE WHEN so.status NOT IN ('DRAFT', 'CANCELLED') THEN so.total_amount ELSE 0 END), 0),
                    COALESCE(SUM(so.status = 'CANCELLED'), 0),
                    COALESCE(SUM(so.status <> 'DRAFT'), 0),
                    COALESCE(SUM(so.status NOT IN ('DRAFT', 'CANCELLED') AND EXISTS (
                        SELECT 1 FROM return_orders r WHERE r.origin_type = 'SO' AND r.origin_id = so.id
                           AND r.return_type IN ('CUSTOMER_RETURN', 'EXCHANGE') AND r.status = 'COMPLETED')), 0)
               FROM sales_orders so WHERE so.source_return_id IS NULL AND so.order_date >= ",
        );
        qb.push_bind(vn_day_start(from)).push(" AND so.order_date < ").push_bind(vn_day_start(to + Duration::days(1)));
        push_order_scope(&mut qb, user);
        let (orders, value, cancelled, all, returned): (Decimal, Decimal, Decimal, Decimal, Decimal) =
            qb.build_query_as().fetch_one(db).await?;
        out.insert(
            "orders".into(),
            json!({
                "count": orders,
                "value": value,
                "aov": (!orders.is_zero()).then(|| (value / orders).round_dp(0)),
                "cancelled": cancelled,
                "cancel_rate": percent(cancelled, all),
                "returned": returned,
                "return_rate": percent(returned, orders),
            }),
        );
    }
    Ok(out)
}

/// Tổng quan trong khoảng ngày: doanh thu thuần, lãi gộp, đơn hàng; tiền quỹ, công nợ, giá trị tồn và các cảnh báo hiện tại.
async fn overview(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<OverviewQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.dashboard.view")?;
    check_range(q.from, q.to)?;
    let today = vn_date(Utc::now());
    let mut out = serde_json::Map::new();

    let range = compare_range(q.compare, q.from, q.to)?;
    out.extend(business_figures(&state.db, &user, q.from, q.to).await?);
    out.insert("compare".into(), compare_json(range));
    if let Some((from, to)) = range {
        out.insert("previous".into(), Value::Object(business_figures(&state.db, &user, from, to).await?));
    }

    if user.can("sales.order.view") {
        let mut qb =
            QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM sales_orders so WHERE so.status = 'PENDING_APPROVAL'");
        push_order_scope(&mut qb, &user);
        let (pending,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
        out.insert("pending_approval".into(), json!(pending));
    }

    // Tiền hiện có các quỹ đang dùng.
    if user.can("cash.account.view") || user.can("cash.book.view") {
        let mut tx = state.db.begin().await?;
        let mut rows: Vec<(u64, String, Decimal)> = sqlx::query_as(
            "SELECT id, name, opening_balance FROM cash_accounts WHERE is_active = 1 ORDER BY is_default DESC, code",
        )
        .fetch_all(&mut *tx)
        .await?;
        let moves = cash_amounts(&mut tx, FIRST_DAY, LAST_DAY, None).await?;
        tx.rollback().await?;
        for r in rows.iter_mut() {
            r.2 += moves.get(&r.0).map_or(Decimal::ZERO, |m| m.receipt - m.payment);
        }
        let total: Decimal = rows.iter().map(|r| r.2).sum();
        let accounts: Vec<Value> =
            rows.into_iter().map(|(id, name, balance)| json!({ "id": id, "name": name, "balance": balance })).collect();
        out.insert("cash".into(), json!({ "total": total, "accounts": accounts }));
    }

    if user.can("debt.receivable.view") {
        out.insert("receivable".into(), debt_totals(&state, &user, "AR", today).await?);
    }
    if user.can("debt.payable.view") {
        out.insert("payable".into(), debt_totals(&state, &user, "AP", today).await?);
    }

    // Tồn kho: giá trị (theo quyền), số SKU × kho dưới tồn tối thiểu, số dòng tồn cận date / hết hạn.
    if user.can("inventory.stock.view") {
        if user.can("inventory.stock.view_value") {
            let mut qb = QueryBuilder::<MySql>::new(format!(
                "SELECT CAST(COALESCE(SUM(b.qty_on_hand * {}), 0) AS DECIMAL(19,2)) FROM stock_balances b WHERE b.qty_on_hand > 0",
                unit_cost_sql(cost_method_at(&state.db, today).await?)
            ));
            push_warehouse_scope(&mut qb, &user, "b.warehouse_id");
            let (value,): (Decimal,) = qb.build_query_as().fetch_one(&state.db).await?;
            out.insert("stock_value".into(), json!(value.round_dp(0)));
        }
        let mut qb = QueryBuilder::<MySql>::new(format!(
            "SELECT COUNT(DISTINCT b.variant_id, b.warehouse_id) FROM stock_balances b
               JOIN variant_min_stocks ms ON ms.variant_id = b.variant_id AND ms.warehouse_id = b.warehouse_id
              WHERE b.stock_status = 'GOOD' AND ms.min_qty IS NOT NULL AND COALESCE({WH_GOOD}, 0) < ms.min_qty"
        ));
        push_warehouse_scope(&mut qb, &user, "b.warehouse_id");
        let (low,): (i64,) = qb.build_query_as().fetch_one(&state.db).await?;
        let mut qb = QueryBuilder::<MySql>::new("SELECT COALESCE(SUM(lo.exp_date >= ");
        qb.push_bind(today)
            .push(" AND lo.exp_date <= DATE_ADD(")
            .push_bind(today)
            .push(", INTERVAL COALESCE(p.expiry_warning_days, 0) DAY)), 0), COALESCE(SUM(lo.exp_date < ")
            .push_bind(today)
            .push(
                "), 0) FROM stock_balances b JOIN lots lo ON lo.id = b.lot_id
               JOIN product_variants v ON v.id = b.variant_id JOIN products p ON p.id = v.product_id
              WHERE b.qty_on_hand > 0",
            );
        push_warehouse_scope(&mut qb, &user, "b.warehouse_id");
        let (expiring, expired): (Decimal, Decimal) = qb.build_query_as().fetch_one(&state.db).await?;
        out.insert("stock_alerts".into(), json!({ "low": low, "expiring": expiring, "expired": expired }));
    }

    Ok(Json(Value::Object(out)))
}

// ---------------------------------------------------------------- đối chiếu sổ chi tiết với sổ cái

/// Điều kiện dòng bút toán đã ghi sổ (bỏ nháp; bút toán gốc đã đảo vẫn tính vì bút toán đảo triệt tiêu nó).
const POSTED_LINES: &str = "FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
    JOIN gl_accounts a ON a.id = l.gl_account_id WHERE e.status <> 'DRAFT'";

/// Số dư Nợ − Có của TK (gồm TK con) trên mọi bút toán đã ghi sổ, kèm id TK.
async fn gl_balance(db: &MySqlPool, code: &str) -> ApiResult<(Option<u64>, Decimal)> {
    let (balance,): (Decimal,) =
        sqlx::query_as(&format!("SELECT COALESCE(SUM(l.debit - l.credit), 0) {POSTED_LINES} AND a.code LIKE ?"))
            .bind(format!("{code}%"))
            .fetch_one(db)
            .await?;
    let id: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM gl_accounts WHERE code = ?").bind(code).fetch_optional(db).await?;
    Ok((id.map(|r| r.0), balance))
}

/// Công nợ phải thu (AR ↔ 131) hoặc phải trả (AP ↔ 331): dòng tổng và các đối tượng có chênh lệch.
/// Số dư theo chiều tự nhiên: phải thu Nợ − Có, phải trả Có − Nợ. Công nợ đầu kỳ tách riêng khi chưa nhập số dư đầu kỳ TK
/// (`has_opening` = false); đã nhập thì coi như đã có bút toán.
async fn recon_debt(db: &MySqlPool, side: &str, has_opening: bool) -> ApiResult<Value> {
    let (code, label, sign) = if side == "AR" {
        ("131", "Phải thu khách hàng", Decimal::ONE)
    } else {
        ("331", "Phải trả người bán", -Decimal::ONE)
    };
    let book: Vec<(u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT partner_id, SUM(debit - credit), SUM(CASE WHEN doc_type = 'OPENING' THEN debit - credit ELSE 0 END)
           FROM debt_entries WHERE side = ? GROUP BY partner_id",
    )
    .bind(side)
    .fetch_all(db)
    .await?;
    let unposted_sign = if has_opening { Decimal::ZERO } else { sign };
    let book: Vec<(u64, Decimal, Decimal)> =
        book.into_iter().map(|(p, b, u)| (p, b * sign, u * unposted_sign)).collect();
    let gl: Vec<(u64, Decimal)> = sqlx::query_as(&format!(
        "SELECT CAST(COALESCE(l.partner_id, 0) AS UNSIGNED), SUM(l.debit - l.credit) {POSTED_LINES} AND a.code LIKE ? GROUP BY 1"
    ))
    .bind(format!("{code}%"))
    .fetch_all(db)
    .await?;
    let gl: Vec<(u64, Decimal)> = gl.into_iter().map(|(p, g)| (p, g * sign)).collect();

    let (account_id, _) = gl_balance(db, code).await?;
    let total = ReconLine::new(
        code,
        format!("{code} - {label}"),
        account_id,
        book.iter().map(|r| r.1).sum(),
        gl.iter().map(|r| r.1).sum(),
        book.iter().map(|r| r.2).sum(),
    );

    let mut names: HashMap<u64, String> = HashMap::new();
    let ids: Vec<u64> = book.iter().map(|r| r.0).chain(gl.iter().map(|r| r.0)).filter(|id| *id > 0).collect();
    if !ids.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new("SELECT id, code, name FROM partners WHERE id IN (");
        let mut sep = qb.separated(", ");
        for id in &ids {
            sep.push_bind(*id);
        }
        qb.push(")");
        let rows: Vec<(u64, String, String)> = qb.build_query_as().fetch_all(db).await?;
        names.extend(rows.into_iter().map(|(id, c, n)| (id, format!("{c} - {n}"))));
    }
    let partners = recon_by_key(&book, &gl, |id| {
        names.get(&id).cloned().unwrap_or_else(|| {
            if id == 0 {
                "(Không có đối tượng)".into()
            } else {
                format!("Đối tượng #{id}")
            }
        })
    });
    Ok(json!({ "total": total, "partners": partners }))
}

/// Đối chiếu tại thời điểm hiện tại: sổ kho ↔ TK 1561 / 1562, công nợ ↔ TK 131 / 331, sổ quỹ ↔ TK của từng quỹ (111 / 112).
async fn reconciliation(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("report.ledger.view")?;
    let db = &state.db;
    // Đã nhập số dư đầu kỳ TK: số dư đầu quỹ và công nợ đầu kỳ coi như đã vào sổ cái (lệch thì hiện ở chênh lệch).
    let (has_opening,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM journal_entries WHERE source_type = 'OPENING' AND status <> 'DRAFT')",
    )
    .fetch_one(db)
    .await?;

    // Giá trị tồn theo sổ kho: avg_costs giữ phần giá mua (1561) và chi phí mua (1562) của hàng còn tồn ở mọi phương pháp
    // (gồm hàng lỗi, hàng đang chuyển kho).
    let (purchase, landed): (Decimal, Decimal) = sqlx::query_as(
        "SELECT CAST(COALESCE(SUM(purchase_value), 0) AS DECIMAL(19,2)), CAST(COALESCE(SUM(landed_value), 0) AS DECIMAL(19,2))
           FROM avg_costs",
    )
    .fetch_one(db)
    .await?;
    let mut stock = Vec::new();
    for (code, label, book) in [("1561", "Giá mua hàng hoá", purchase), ("1562", "Chi phí mua hàng", landed)] {
        let (id, gl) = gl_balance(db, code).await?;
        stock.push(ReconLine::new(code, format!("{code} - {label}"), id, book, gl, Decimal::ZERO));
    }

    // Sổ quỹ theo TK của quỹ (nhiều quỹ có thể chung một TK); TK 111 / 112 có số dư mà không gắn quỹ nào cũng hiện.
    let funds: Vec<(u64, String, String, String, Decimal, Decimal)> = sqlx::query_as(&format!(
        "SELECT g.id, g.code, g.name, a.name, a.opening_balance + {}, a.opening_balance
           FROM cash_accounts a JOIN gl_accounts g ON g.id = a.gl_account_id ORDER BY a.code",
        movement_sql(false)
    ))
    .fetch_all(db)
    .await?;
    let gl_cash: Vec<(u64, String, String, Decimal)> = sqlx::query_as(&format!(
        "SELECT a.id, a.code, a.name, SUM(l.debit - l.credit) {POSTED_LINES}
            AND (a.code LIKE '111%' OR a.code LIKE '112%' OR a.id IN (SELECT gl_account_id FROM cash_accounts))
          GROUP BY a.id, a.code, a.name"
    ))
    .fetch_all(db)
    .await?;
    // id TK → (số hiệu, tên TK, tên các quỹ, sổ quỹ, số dư đầu quỹ, sổ cái)
    let mut cash: BTreeMap<u64, (String, String, Vec<String>, Decimal, Decimal, Decimal)> = BTreeMap::new();
    for (id, code, name, fund, balance, opening) in funds {
        let e = cash.entry(id).or_insert_with(|| (code, name, vec![], Decimal::ZERO, Decimal::ZERO, Decimal::ZERO));
        e.2.push(fund);
        e.3 += balance;
        if !has_opening {
            e.4 += opening;
        }
    }
    for (id, code, name, balance) in gl_cash {
        cash.entry(id).or_insert_with(|| (code, name, vec![], Decimal::ZERO, Decimal::ZERO, Decimal::ZERO)).5 +=
            balance;
    }
    let mut cash: Vec<ReconLine> = cash
        .into_iter()
        .filter(|(_, e)| !e.2.is_empty() || !e.5.is_zero())
        .map(|(id, (code, name, funds, book, opening, gl))| {
            let label = if funds.is_empty() {
                format!("{code} - {name} (không gắn quỹ)")
            } else {
                format!("{code} - {name} ({})", funds.join(", "))
            };
            ReconLine::new(code, label, Some(id), book, gl, opening)
        })
        .collect();
    cash.sort_by(|a, b| a.key.cmp(&b.key));

    Ok(Json(json!({
        "as_of": vn_date(Utc::now()),
        "stock": stock,
        "receivable": recon_debt(db, "AR", has_opening).await?,
        "payable": recon_debt(db, "AP", has_opening).await?,
        "cash": cash,
        "has_opening": has_opening,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_previous_keeps_year_total() {
        let mut amounts = vec![Decimal::ZERO; 12];
        (amounts[0], amounts[1]) = (Decimal::from(100), Decimal::from(50));
        // Cột 13 = năm trước 120, cột tổng = 100 + 50 + 120.
        amounts.extend([Decimal::from(120), Decimal::from(270)]);
        let row = PnlRow {
            key: "revenue".into(),
            label: String::new(),
            kind: "GROUP",
            account_id: None,
            code: None,
            amounts,
        };
        let r = split_previous(row);
        assert_eq!((r.row.amounts.len(), r.row.amounts[12]), (13, Decimal::from(150)));
        assert_eq!((r.previous, r.change), (Some(Decimal::from(120)), Some(Decimal::from(25))));
    }
}
