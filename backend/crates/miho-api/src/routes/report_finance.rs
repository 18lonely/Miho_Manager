//! Báo cáo Dòng tiền và Chi phí (§5.13), bản xem phân trang và bản xuất Excel dùng chung một hàm lấy số liệu.
//!
//! - Dòng tiền: phiếu quỹ đã ghi sổ theo ngày hạch toán, cùng cách tính với Sổ quỹ. Chuyển quỹ nội bộ tách cột riêng,
//!   không tính là thu / chi. Dự kiến thu / chi lấy từ khoản công nợ còn mở theo hạn thanh toán.
//! - Chi phí: phát sinh TK 641, 642 trên bút toán đã ghi sổ nên tổng khớp báo cáo Lãi lỗ cùng kỳ. Danh mục, bộ phận,
//!   nhân viên lấy từ chứng từ gốc (chi phí hoạt động, bảng lương, phiếu chi); nguồn khác xếp theo loại chứng từ.

use std::collections::BTreeMap;

use axum::extract::{Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Duration, NaiveDate, Utc};
use miho_core::metrics::{change_percent, Compare};
use miho_core::stock::vn_date;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::routes::cash_accounts::movement_sql;
use crate::routes::debts::push_owner_scope;
use crate::routes::report_tables::{
    build_xlsx, compare_label, limit_export, page_of, period_label, titles, xlsx_response, Cell,
};
use crate::routes::reports::{check_range, compare_json, compare_range, percent};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/cash", get(cash))
        .route("/cash/export", get(cash_export))
        .route("/cash/forecast", get(cash_forecast))
        .route("/expense", get(expense))
        .route("/expense/export", get(expense_export))
}

// ---------------------------------------------------------------- dòng tiền

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum CashGroup {
    Day,
    Month,
    Account,
    Type,
}

impl CashGroup {
    fn title(self) -> &'static str {
        match self {
            Self::Day => "Ngày",
            Self::Month => "Tháng",
            Self::Account => "Quỹ",
            Self::Type => "Loại thu / chi",
        }
    }
}

#[derive(Deserialize, Clone)]
struct CashQuery {
    from: NaiveDate,
    to: NaiveDate,
    group_by: CashGroup,
    compare: Option<Compare>,
    cash_account_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Thu, chi của kỳ so sánh.
#[derive(Serialize, Clone, Debug, PartialEq)]
struct CashPrevious {
    receipts: Decimal,
    payments: Decimal,
    receipts_change: Option<Decimal>,
    payments_change: Option<Decimal>,
}

/// Một dòng dòng tiền; số dư bỏ trống khi nhóm theo loại thu / chi.
#[derive(Serialize, Default, Clone, Debug, PartialEq)]
struct CashRow {
    key: String,
    code: Option<String>,
    name: String,
    opening: Option<Decimal>,
    receipts: Decimal,
    payments: Decimal,
    transfer_in: Decimal,
    transfer_out: Decimal,
    net: Decimal,
    closing: Option<Decimal>,
    /// Trống khi không so sánh, và ở từng dòng khi nhóm theo ngày / tháng (chỉ so sánh dòng tổng).
    previous: Option<CashPrevious>,
}

impl CashRow {
    fn compare_with(&mut self, before: &Self) {
        self.previous = Some(CashPrevious {
            receipts: before.receipts,
            payments: before.payments,
            receipts_change: change_percent(self.receipts, before.receipts),
            payments_change: change_percent(self.payments, before.payments),
        });
    }

    fn add(&mut self, kind: &str, amount: Decimal) {
        match kind {
            "RECEIPT" => self.receipts += amount,
            "PAYMENT" => self.payments += amount,
            "TRANSFER_IN" => self.transfer_in += amount,
            _ => self.transfer_out += amount,
        }
        self.net = self.receipts - self.payments + self.transfer_in - self.transfer_out;
    }

    fn balance(&mut self, opening: Decimal) -> Decimal {
        let closing = opening + self.net;
        (self.opening, self.closing) = (Some(opening), Some(closing));
        closing
    }

    fn cells(&self) -> Vec<Cell> {
        vec![
            self.code.clone().map_or(Cell::Empty, Cell::Text),
            Cell::Text(self.name.clone()),
            self.opening.into(),
            Cell::Num(self.receipts),
            Cell::Num(self.payments),
            Cell::Num(self.transfer_in),
            Cell::Num(self.transfer_out),
            Cell::Num(self.net),
            self.closing.into(),
        ]
    }
}

/// Phát sinh trong kỳ đã cộng theo ngày × quỹ × loại.
#[derive(sqlx::FromRow)]
struct CashMove {
    day: NaiveDate,
    account_id: u64,
    /// RECEIPT | PAYMENT | TRANSFER_IN | TRANSFER_OUT
    kind: String,
    category_id: Option<u64>,
    category_name: Option<String>,
    amount: Decimal,
}

struct CashOpening {
    id: u64,
    code: String,
    name: String,
    opening: Decimal,
}

/// Gộp phát sinh theo nhóm. Ngày / tháng có số dư luỹ kế; quỹ có số dư riêng (kể cả quỹ không phát sinh mà còn tiền).
fn build_cash(group: CashGroup, accounts: &[CashOpening], moves: &[CashMove]) -> (Vec<CashRow>, CashRow) {
    let mut total = CashRow { name: "Tổng cộng".into(), ..Default::default() };
    let mut map: BTreeMap<String, CashRow> = BTreeMap::new();
    if group == CashGroup::Account {
        for a in accounts {
            let row = CashRow { code: Some(a.code.clone()), name: a.name.clone(), ..Default::default() };
            map.insert(a.id.to_string(), row);
        }
    }
    for m in moves {
        let (key, name) = match group {
            CashGroup::Day => (m.day.format("%Y%m%d").to_string(), m.day.format("%d/%m/%Y").to_string()),
            CashGroup::Month => (m.day.format("%Y%m").to_string(), m.day.format("%m/%Y").to_string()),
            CashGroup::Account => (m.account_id.to_string(), String::new()),
            CashGroup::Type if m.kind.starts_with("TRANSFER") => ("transfer".into(), "Chuyển quỹ nội bộ".into()),
            CashGroup::Type => (
                m.category_id.map_or_else(|| "none".into(), |c| c.to_string()),
                m.category_name.clone().unwrap_or_else(|| "(Chưa phân loại)".into()),
            ),
        };
        map.entry(key).or_insert_with(|| CashRow { name, ..Default::default() }).add(&m.kind, m.amount);
        total.add(&m.kind, m.amount);
    }
    let opening: Decimal = accounts.iter().map(|a| a.opening).sum();
    total.balance(opening);
    let mut rows: Vec<CashRow> = map.into_iter().map(|(key, r)| CashRow { key, ..r }).collect();
    match group {
        CashGroup::Day | CashGroup::Month => {
            rows.iter_mut().fold(opening, |bal, r| r.balance(bal));
        }
        CashGroup::Account => {
            for (r, a) in
                rows.iter_mut().filter_map(|r| accounts.iter().find(|a| a.id.to_string() == r.key).map(|a| (r, a)))
            {
                r.balance(a.opening);
            }
            rows.retain(|r| {
                [r.opening.unwrap_or_default(), r.receipts, r.payments, r.transfer_in, r.transfer_out]
                    .iter()
                    .any(|v| !v.is_zero())
            });
            rows.sort_by(|a, b| a.code.cmp(&b.code));
        }
        CashGroup::Type => {
            rows.sort_by(|a, b| b.receipts.cmp(&a.receipts).then(b.payments.cmp(&a.payments)).then(a.key.cmp(&b.key)));
        }
    }
    (rows, total)
}

async fn cash_data(db: &MySqlPool, q: &CashQuery) -> ApiResult<(Vec<CashRow>, CashRow)> {
    check_range(q.from, q.to)?;
    let mut qb = QueryBuilder::<MySql>::new("SELECT a.id, a.code, a.name, a.opening_balance + ");
    let movement = movement_sql(true);
    let (head, tail) = movement.split_once('?').expect("movement_sql(true) có tham số ngày");
    qb.push(head).push_bind(q.from).push(tail).push(" FROM cash_accounts a WHERE 1 = 1");
    if let Some(id) = q.cash_account_id {
        qb.push(" AND a.id = ").push_bind(id);
    }
    let accounts: Vec<(u64, String, String, Decimal)> = qb.build_query_as().fetch_all(db).await?;
    let accounts: Vec<CashOpening> =
        accounts.into_iter().map(|(id, code, name, opening)| CashOpening { id, code, name, opening }).collect();

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT t.day, t.account_id, t.kind, t.category_id, MAX(lv.name) AS category_name, SUM(t.amount) AS amount FROM (",
    );
    for (i, (account, kind, cond)) in [
        ("v.cash_account_id", "IF(v.voucher_type = 'TRANSFER', 'TRANSFER_OUT', v.voucher_type)", ""),
        ("v.to_cash_account_id", "'TRANSFER_IN'", " AND v.voucher_type = 'TRANSFER'"),
    ]
    .into_iter()
    .enumerate()
    {
        if i > 0 {
            qb.push(" UNION ALL ");
        }
        qb.push(format!(
            "SELECT v.posting_date AS day, {account} AS account_id, {kind} AS kind, v.category_id, v.amount
               FROM cash_vouchers v WHERE v.status = 'POSTED'{cond} AND v.posting_date BETWEEN "
        ))
        .push_bind(q.from)
        .push(" AND ")
        .push_bind(q.to);
        if let Some(id) = q.cash_account_id {
            qb.push(format!(" AND {account} = ")).push_bind(id);
        }
    }
    qb.push(
        ") t LEFT JOIN lookup_values lv ON lv.id = t.category_id GROUP BY t.day, t.account_id, t.kind, t.category_id",
    );
    let moves: Vec<CashMove> = qb.build_query_as().fetch_all(db).await?;
    Ok(build_cash(q.group_by, &accounts, &moves))
}

/// Ghép số kỳ trước vào từng dòng; nhóm chỉ có ở kỳ trước thành dòng mới. Quỹ không còn tiền và không phát sinh kỳ này thì
/// số dư bằng 0.
fn merge_cash(rows: &mut Vec<CashRow>, before: Vec<CashRow>) {
    let mut map: BTreeMap<String, CashRow> = before.into_iter().map(|r| (r.key.clone(), r)).collect();
    for r in rows.iter_mut() {
        let b = map.remove(&r.key).unwrap_or_default();
        r.compare_with(&b);
    }
    rows.extend(map.into_values().filter(|b| !b.receipts.is_zero() || !b.payments.is_zero()).map(|b| {
        let zero = b.opening.map(|_| Decimal::ZERO);
        let mut r = CashRow {
            key: b.key.clone(),
            code: b.code.clone(),
            name: b.name.clone(),
            opening: zero,
            closing: zero,
            ..Default::default()
        };
        r.compare_with(&b);
        r
    }));
}

type DateRange = (NaiveDate, NaiveDate);

/// Số liệu báo cáo Dòng tiền kèm kỳ so sánh (nếu có).
async fn cash_compared(db: &MySqlPool, q: &CashQuery) -> ApiResult<(Vec<CashRow>, CashRow, Option<DateRange>)> {
    let range = compare_range(q.compare, q.from, q.to)?;
    let (mut rows, mut total) = cash_data(db, q).await?;
    if let Some((from, to)) = range {
        let (before, before_total) = cash_data(db, &CashQuery { from, to, ..q.clone() }).await?;
        total.compare_with(&before_total);
        if !matches!(q.group_by, CashGroup::Day | CashGroup::Month) {
            merge_cash(&mut rows, before);
        }
    }
    Ok((rows, total, range))
}

async fn cash(State(state): State<AppState>, user: AuthUser, Query(q): Query<CashQuery>) -> ApiResult<Json<Value>> {
    user.require("report.cash.view")?;
    let (rows, totals, range) = cash_compared(&state.db, &q).await?;
    Ok(Json(json!({
        "page": page_of(rows, q.page, q.page_size), "totals": totals, "compare": compare_json(range),
    })))
}

async fn cash_export(State(state): State<AppState>, user: AuthUser, Query(q): Query<CashQuery>) -> ApiResult<Response> {
    user.require("report.cash.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals, range) = cash_compared(&state.db, &q).await?;
    let mut columns = titles(&[
        "Mã",
        q.group_by.title(),
        "Số dư đầu",
        "Thu",
        "Chi",
        "Chuyển quỹ đến",
        "Chuyển quỹ đi",
        "Dòng tiền thuần",
        "Số dư cuối",
    ]);
    if range.is_some() {
        columns.extend(titles(&["Thu kỳ trước", "Thu tăng / giảm (%)", "Chi kỳ trước", "Chi tăng / giảm (%)"]));
    }
    let line = |r: &CashRow| -> Vec<Cell> {
        let mut cells = r.cells();
        if range.is_some() {
            let p = r.previous.as_ref();
            cells.extend([
                p.map(|p| p.receipts).into(),
                p.and_then(|p| p.receipts_change).into(),
                p.map(|p| p.payments).into(),
                p.and_then(|p| p.payments_change).into(),
            ]);
        }
        cells
    };
    let cells: Vec<Vec<Cell>> = rows.iter().map(line).collect();
    let title = format!(
        "Báo cáo dòng tiền theo {} {}{}",
        q.group_by.title().to_lowercase(),
        period_label(q.from, q.to),
        compare_label(range)
    );
    xlsx_response("dong-tien", q.from, q.to, build_xlsx(&title, &columns, &cells, &line(&totals)))
}

#[derive(Deserialize)]
struct ForecastQuery {
    days: Option<i64>,
}

/// Dự kiến thu / chi theo hạn của công nợ còn mở: phần đã quá hạn và từng ngày trong N ngày tới (kể cả hôm nay).
/// Phía nào không có quyền xem công nợ thì trả null.
async fn cash_forecast(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ForecastQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.cash.view")?;
    let days = q.days.unwrap_or(30).clamp(1, 180);
    let today = vn_date(Utc::now());
    let to = today + Duration::days(days);
    let (balance,): (Decimal,) = sqlx::query_as(&format!(
        "SELECT CAST(COALESCE(SUM(a.opening_balance + {}), 0) AS DECIMAL(19,2)) FROM cash_accounts a WHERE a.is_active = 1",
        movement_sql(false)
    ))
    .fetch_one(&state.db)
    .await?;

    let mut overdue = [None, None];
    let mut totals = [None, None];
    let mut by_day: BTreeMap<NaiveDate, [Decimal; 2]> = BTreeMap::new();
    for (i, (side, col, perm)) in
        [("AR", "debit", "debt.receivable.view"), ("AP", "credit", "debt.payable.view")].into_iter().enumerate()
    {
        if !user.can(perm) {
            continue;
        }
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT COALESCE(e.due_date, e.doc_date) AS due, SUM(e.open_amount)
               FROM debt_entries e JOIN partners p ON p.id = e.partner_id WHERE e.side = ",
        );
        qb.push_bind(side).push(format!(" AND e.open_amount > 0 AND e.{col} > 0"));
        push_owner_scope(&mut qb, &user, side);
        qb.push(" AND COALESCE(e.due_date, e.doc_date) <= ").push_bind(to).push(" GROUP BY due");
        let rows: Vec<(NaiveDate, Decimal)> = qb.build_query_as().fetch_all(&state.db).await?;
        let (mut late, mut coming) = (Decimal::ZERO, Decimal::ZERO);
        for (due, amount) in rows {
            if due < today {
                late += amount;
            } else {
                coming += amount;
                by_day.entry(due).or_default()[i] += amount;
            }
        }
        (overdue[i], totals[i]) = (Some(late), Some(coming));
    }
    let items: Vec<Value> = by_day
        .into_iter()
        .map(|(date, v)| {
            json!({ "date": date, "receivable": totals[0].map(|_| v[0]), "payable": totals[1].map(|_| v[1]) })
        })
        .collect();
    let side = |v: [Option<Decimal>; 2]| json!({ "receivable": v[0], "payable": v[1] });
    Ok(Json(json!({
        "as_of": today, "to": to, "balance": balance, "overdue": side(overdue), "totals": side(totals), "items": items,
    })))
}

// ---------------------------------------------------------------- chi phí

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum ExpenseGroup {
    Category,
    Department,
    Employee,
    Account,
    Month,
}

impl ExpenseGroup {
    /// (biểu thức khoá, mã, tên) trên bảng dẫn xuất `t`.
    fn sql(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Category => ("COALESCE(CAST(t.category_id AS CHAR), t.source)", "c.code", "c.name"),
            Self::Department => ("COALESCE(CAST(t.department_id AS CHAR), 'none')", "d.code", "d.name"),
            Self::Employee => ("COALESCE(CAST(t.employee_id AS CHAR), 'none')", "u.username", "u.full_name"),
            Self::Account => ("CAST(t.account_id AS CHAR)", "a.code", "a.name"),
            Self::Month => ("DATE_FORMAT(t.entry_date, '%Y%m')", "NULL", "DATE_FORMAT(t.entry_date, '%m/%Y')"),
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Category => "Danh mục chi phí",
            Self::Department => "Bộ phận",
            Self::Employee => "Nhân viên",
            Self::Account => "Tài khoản",
            Self::Month => "Tháng",
        }
    }

    /// Tên nhóm khi chứng từ không gắn danh mục / bộ phận / nhân viên.
    fn fallback_name(self, key: &str) -> String {
        match (self, key) {
            (Self::Department, _) => "(Chưa gắn bộ phận)",
            (Self::Employee, _) => "(Chưa gắn nhân viên)",
            (_, "ORDER_COST") => "Chi phí đơn hàng",
            (_, "COD_SETTLEMENT") => "Phí đối soát COD / sàn",
            (_, "STOCK_DOC") => "Xuất kho dùng nội bộ, xuất khác",
            (_, "MANUAL") => "Bút toán thủ công",
            (_, "CASH_VOUCHER") => "Phiếu chi chưa gắn danh mục",
            _ => "Khác",
        }
        .into()
    }
}

#[derive(Deserialize, Clone)]
struct ExpenseQuery {
    from: NaiveDate,
    to: NaiveDate,
    group_by: ExpenseGroup,
    compare: Option<Compare>,
    category_id: Option<u64>,
    department_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Tổng chi phí của kỳ so sánh.
#[derive(Serialize, Clone, Debug, PartialEq)]
struct ExpensePrevious {
    amount: Decimal,
    change: Option<Decimal>,
}

#[derive(Serialize, Default, Clone)]
struct ExpenseRow {
    key: String,
    code: Option<String>,
    name: String,
    /// Phát sinh TK 641 (chi phí bán hàng) và 642 (quản lý doanh nghiệp).
    selling: Decimal,
    admin: Decimal,
    amount: Decimal,
    /// Tỷ trọng (%) trên tổng chi phí đang lọc.
    share: Option<Decimal>,
    /// Trống khi không so sánh, và ở từng dòng khi nhóm theo tháng (chỉ so sánh dòng tổng).
    previous: Option<ExpensePrevious>,
}

impl ExpenseRow {
    fn compare_with(&mut self, before: Decimal) {
        self.previous = Some(ExpensePrevious { amount: before, change: change_percent(self.amount, before) });
    }

    fn cells(&self) -> Vec<Cell> {
        vec![
            self.code.clone().map_or(Cell::Empty, Cell::Text),
            Cell::Text(self.name.clone()),
            Cell::Num(self.selling),
            Cell::Num(self.admin),
            Cell::Num(self.amount),
            self.share.into(),
        ]
    }
}

/// Thân bảng dẫn xuất các dòng chi phí 641 / 642: `entry_date, account_id, amount, source, category_id, department_id,
/// employee_id`. Nơi gọi tự đặt trong ngoặc và lọc lại TK 641 / 642 (danh mục lương có thể gắn TK khác).
/// Bút toán lương gộp theo TK nên tách theo từng dòng bảng lương (bút toán đảo mang dấu trừ); nguồn khác lấy thẳng dòng
/// bút toán. Bỏ bút toán nháp và bút toán kết chuyển (có dòng TK 911) như báo cáo Lãi lỗ.
pub fn push_expense_ledger(qb: &mut QueryBuilder<'_, MySql>, from: NaiveDate, to: NaiveDate) {
    qb.push(
        "SELECT e.entry_date, l.gl_account_id AS account_id, l.debit - l.credit AS amount,
                        CASE WHEN e.source_type = 'CASH_VOUCHER'
                                  AND EXISTS (SELECT 1 FROM sales_order_costs oc WHERE oc.cash_voucher_id = e.source_id)
                             THEN 'ORDER_COST' ELSE COALESCE(e.source_type, 'OTHER') END AS source,
                        COALESCE(x.category_id, xv.category_id, v.expense_category_id) AS category_id,
                        COALESCE(x.department_id, xv.department_id, v.department_id, l.department_id) AS department_id,
                        COALESCE(x.employee_id, xv.employee_id, v.employee_id, l.employee_id) AS employee_id
                   FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
                   JOIN gl_accounts ga ON ga.id = l.gl_account_id
                   LEFT JOIN cash_vouchers v ON e.source_type = 'CASH_VOUCHER' AND v.id = e.source_id
                   LEFT JOIN expenses x ON e.source_type = 'EXPENSE' AND x.id = e.source_id
                   LEFT JOIN expenses xv ON xv.cash_voucher_id = v.id
                  WHERE e.status <> 'DRAFT' AND COALESCE(e.source_type, '') <> 'PAYROLL'
                    AND (ga.code LIKE '641%' OR ga.code LIKE '642%') AND e.entry_date BETWEEN ",
    )
    .push_bind(from)
    .push(" AND ")
    .push_bind(to);
    qb.push(
        " AND NOT EXISTS (SELECT 1 FROM journal_lines y JOIN gl_accounts ya ON ya.id = y.gl_account_id
                           WHERE y.entry_id = e.id AND ya.code LIKE '911%')
          UNION ALL
          SELECT e.entry_date, c.gl_account_id, IF(e.reversal_of_id IS NULL, pl.net_amount, -pl.net_amount), 'PAYROLL',
                 pl.category_id, pl.department_id, pl.employee_id
            FROM journal_entries e JOIN payroll_lines pl ON pl.payroll_id = e.source_id
            JOIN expense_categories c ON c.id = pl.category_id
           WHERE e.status <> 'DRAFT' AND e.source_type = 'PAYROLL' AND e.entry_date BETWEEN ",
    )
    .push_bind(from)
    .push(" AND ")
    .push_bind(to);
}

async fn expense_data(db: &MySqlPool, q: &ExpenseQuery) -> ApiResult<(Vec<ExpenseRow>, ExpenseRow)> {
    check_range(q.from, q.to)?;
    let (key, code, name) = q.group_by.sql();
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT CAST({key} AS CHAR) AS k, CAST(MAX({code}) AS CHAR), CAST(MAX({name}) AS CHAR),
                CAST(SUM(IF(a.code LIKE '641%', t.amount, 0)) AS DECIMAL(19,2)),
                CAST(SUM(IF(a.code LIKE '642%', t.amount, 0)) AS DECIMAL(19,2))
           FROM ("
    ));
    push_expense_ledger(&mut qb, q.from, q.to);
    qb.push(
        ") t JOIN gl_accounts a ON a.id = t.account_id LEFT JOIN expense_categories c ON c.id = t.category_id
             LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN users u ON u.id = t.employee_id
          WHERE (a.code LIKE '641%' OR a.code LIKE '642%')",
    );
    if let Some(id) = q.department_id {
        qb.push(" AND t.department_id = ").push_bind(id);
    }
    if let Some(id) = q.category_id {
        qb.push(" AND t.category_id IN (WITH RECURSIVE s AS (SELECT id FROM expense_categories WHERE id = ")
            .push_bind(id)
            .push(
                " UNION ALL SELECT ec.id FROM expense_categories ec JOIN s ON ec.parent_id = s.id) SELECT id FROM s)",
            );
    }
    qb.push(" GROUP BY k");
    type Raw = (String, Option<String>, Option<String>, Decimal, Decimal);
    let raw: Vec<Raw> = qb.build_query_as().fetch_all(db).await?;

    let mut total = ExpenseRow { name: "Tổng cộng".into(), ..Default::default() };
    let mut rows = Vec::with_capacity(raw.len());
    for (key, code, name, selling, admin) in raw {
        if selling.is_zero() && admin.is_zero() {
            continue;
        }
        total.selling += selling;
        total.admin += admin;
        let name = name.unwrap_or_else(|| q.group_by.fallback_name(&key));
        rows.push(ExpenseRow { key, code, name, selling, admin, amount: selling + admin, share: None, previous: None });
    }
    total.amount = total.selling + total.admin;
    total.share = percent(total.amount, total.amount);
    rows.iter_mut().for_each(|r| r.share = percent(r.amount, total.amount));
    if q.group_by == ExpenseGroup::Month {
        rows.sort_by(|a, b| a.key.cmp(&b.key));
    } else {
        rows.sort_by(|a, b| b.amount.cmp(&a.amount).then_with(|| a.key.cmp(&b.key)));
    }
    Ok((rows, total))
}

/// Ghép số kỳ trước vào từng dòng; nhóm chỉ có ở kỳ trước thành dòng mới với số kỳ này bằng 0.
fn merge_expense(rows: &mut Vec<ExpenseRow>, before: Vec<ExpenseRow>, total: Decimal) {
    let mut map: BTreeMap<String, ExpenseRow> = before.into_iter().map(|r| (r.key.clone(), r)).collect();
    for r in rows.iter_mut() {
        let b = map.remove(&r.key).map_or(Decimal::ZERO, |b| b.amount);
        r.compare_with(b);
    }
    let mut gone: Vec<ExpenseRow> = map.into_values().collect();
    gone.sort_by(|a, b| b.amount.cmp(&a.amount).then_with(|| a.key.cmp(&b.key)));
    rows.extend(gone.into_iter().map(|b| {
        let share = percent(Decimal::ZERO, total);
        let mut r = ExpenseRow { key: b.key, code: b.code, name: b.name, share, ..Default::default() };
        r.compare_with(b.amount);
        r
    }));
}

/// Số liệu báo cáo Chi phí kèm kỳ so sánh (nếu có).
async fn expense_compared(
    db: &MySqlPool,
    q: &ExpenseQuery,
) -> ApiResult<(Vec<ExpenseRow>, ExpenseRow, Option<DateRange>)> {
    let range = compare_range(q.compare, q.from, q.to)?;
    let (mut rows, mut total) = expense_data(db, q).await?;
    if let Some((from, to)) = range {
        let (before, before_total) = expense_data(db, &ExpenseQuery { from, to, ..q.clone() }).await?;
        total.compare_with(before_total.amount);
        if q.group_by != ExpenseGroup::Month {
            merge_expense(&mut rows, before, total.amount);
        }
    }
    Ok((rows, total, range))
}

async fn expense(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ExpenseQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.expense.view")?;
    let (rows, totals, range) = expense_compared(&state.db, &q).await?;
    Ok(Json(json!({
        "page": page_of(rows, q.page, q.page_size), "totals": totals, "compare": compare_json(range),
    })))
}

async fn expense_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ExpenseQuery>,
) -> ApiResult<Response> {
    user.require("report.expense.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals, range) = expense_compared(&state.db, &q).await?;
    let mut columns = titles(&[
        "Mã",
        q.group_by.title(),
        "Chi phí bán hàng (641)",
        "Chi phí quản lý (642)",
        "Tổng chi phí",
        "Tỷ trọng (%)",
    ]);
    if range.is_some() {
        columns.extend(titles(&["Tổng chi phí kỳ trước", "Tăng / giảm (%)"]));
    }
    let line = |r: &ExpenseRow| -> Vec<Cell> {
        let mut cells = r.cells();
        if range.is_some() {
            let p = r.previous.as_ref();
            cells.extend([p.map(|p| p.amount).into(), p.and_then(|p| p.change).into()]);
        }
        cells
    };
    let cells: Vec<Vec<Cell>> = rows.iter().map(line).collect();
    let title = format!(
        "Báo cáo chi phí theo {} {}{}",
        q.group_by.title().to_lowercase(),
        period_label(q.from, q.to),
        compare_label(range)
    );
    xlsx_response("chi-phi", q.from, q.to, build_xlsx(&title, &columns, &cells, &line(&totals)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn day(n: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, n).unwrap()
    }

    fn mv(n: u32, account_id: u64, kind: &str, category: Option<u64>, amount: i64) -> CashMove {
        CashMove {
            day: day(n),
            account_id,
            kind: kind.into(),
            category_id: category,
            category_name: category.map(|c| format!("Loại {c}")),
            amount: d(amount),
        }
    }

    /// Hai quỹ đầu kỳ 100 / 50; ngày 1 thu 40, chuyển 30 từ quỹ 1 sang quỹ 2; ngày 3 chi 20 từ quỹ 2.
    fn sample() -> (Vec<CashOpening>, Vec<CashMove>) {
        let acc = |id: u64, opening: i64| CashOpening {
            id,
            code: format!("Q{id}"),
            name: format!("Quỹ {id}"),
            opening: d(opening),
        };
        let moves = vec![
            mv(1, 1, "RECEIPT", Some(7), 40),
            mv(1, 1, "TRANSFER_OUT", None, 30),
            mv(1, 2, "TRANSFER_IN", None, 30),
            mv(3, 2, "PAYMENT", Some(8), 20),
        ];
        (vec![acc(1, 100), acc(2, 50), acc(3, 0)], moves)
    }

    #[test]
    fn cash_by_day_runs_balance() {
        let (accounts, moves) = sample();
        let (rows, total) = build_cash(CashGroup::Day, &accounts, &moves);
        assert_eq!(rows.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["01/12/2026", "03/12/2026"]);
        // Chuyển quỹ nội bộ không đổi tổng tiền.
        assert_eq!((rows[0].opening, rows[0].net, rows[0].closing), (Some(d(150)), d(40), Some(d(190))));
        assert_eq!((rows[1].opening, rows[1].closing), (Some(d(190)), Some(d(170))));
        assert_eq!((total.receipts, total.payments, total.closing), (d(40), d(20), Some(d(170))));
    }

    #[test]
    fn cash_by_account_matches_total() {
        let (accounts, moves) = sample();
        let (rows, total) = build_cash(CashGroup::Account, &accounts, &moves);
        // Quỹ 3 không có tiền, không phát sinh: bỏ.
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].closing, rows[1].closing), (Some(d(110)), Some(d(60))));
        assert_eq!(rows.iter().filter_map(|r| r.closing).sum::<Decimal>(), total.closing.unwrap());
    }

    #[test]
    fn cash_by_type_separates_transfers() {
        let (accounts, moves) = sample();
        let (rows, _) = build_cash(CashGroup::Type, &accounts, &moves);
        let t = rows.iter().find(|r| r.key == "transfer").unwrap();
        assert_eq!((t.receipts, t.payments, t.transfer_in, t.transfer_out, t.net), (d(0), d(0), d(30), d(30), d(0)));
        assert!(rows.iter().all(|r| r.opening.is_none() && r.closing.is_none()));
    }

    #[test]
    fn merges_add_groups_only_in_previous_period() {
        let (accounts, moves) = sample();
        let (mut rows, _) = build_cash(CashGroup::Type, &accounts, &moves);
        let (before, _) = build_cash(
            CashGroup::Type,
            &accounts,
            &[mv(2, 1, "RECEIPT", Some(7), 20), mv(2, 1, "PAYMENT", Some(9), 5)],
        );
        merge_cash(&mut rows, before);
        let p = |key: &str| rows.iter().find(|r| r.key == key).unwrap().previous.clone().unwrap();
        assert_eq!((p("7").receipts, p("7").receipts_change), (d(20), Some(d(100))));
        assert_eq!((p("8").payments, p("8").payments_change), (d(0), None));
        assert_eq!((p("9").payments, p("9").payments_change), (d(5), Some(d(-100))));

        let row = |key: &str, amount: i64| ExpenseRow { key: key.into(), amount: d(amount), ..Default::default() };
        let mut rows = vec![row("1", 30)];
        merge_expense(&mut rows, vec![row("1", 40), row("2", 10)], d(30));
        let got: Vec<_> = rows.iter().map(|r| (r.key.as_str(), r.amount, r.previous.clone().unwrap())).collect();
        assert_eq!(got[0].2, ExpensePrevious { amount: d(40), change: Some(d(-25)) });
        assert_eq!((got[1].0, got[1].1, got[1].2.amount), ("2", d(0), d(10)));
    }

    #[test]
    fn expense_source_names() {
        assert_eq!(ExpenseGroup::Category.fallback_name("ORDER_COST"), "Chi phí đơn hàng");
        assert_eq!(ExpenseGroup::Department.fallback_name("none"), "(Chưa gắn bộ phận)");
    }
}
