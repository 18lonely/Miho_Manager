//! Chỉ số vận hành (§5.13): xử lý đơn & giao hàng, hiệu suất nhân viên / bộ phận bán hàng.
//!
//! - Xử lý đơn: các đơn giao xong trong kỳ (cả đơn giao đổi), thời gian từng chặng lấy từ lịch sử đơn. Đơn giao thất bại rồi
//!   giao lại tính từ lần xuất kho, bàn giao đầu tiên nên thời gian giao gồm cả lúc giao lại.
//! - Tỷ lệ giao thất bại tính theo lượt giao có kết quả trong kỳ: thất bại / (thất bại + giao xong). Lượt thất bại thuộc ĐVVC
//!   đã nhận bàn giao lượt đó, không phải ĐVVC hiện tại của đơn.
//! - Hiệu suất: số đơn theo ngày đơn, cùng cách đếm với Tổng quan; doanh thu, lãi gộp cùng số với báo cáo Bán hàng; nợ quá hạn
//!   là số hiện tại của khách nhân viên phụ trách; chi phí theo bộ phận cùng số với báo cáo Chi phí.

use std::collections::{BTreeMap, HashMap};

use axum::extract::{Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::stock::vn_date;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::routes::debts::push_owner_scope;
use crate::routes::report_finance::push_expense_ledger;
use crate::routes::report_tables::{
    build_xlsx, limit_export, page_of, period_label, staff_sales, titles, xlsx_response, Cell,
};
use crate::routes::reports::{check_range, percent, push_order_scope};
use crate::routes::stock_documents::vn_day_start;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/sales/fulfillment", get(fulfillment))
        .route("/sales/fulfillment/export", get(fulfillment_export))
        .route("/sales/staff", get(staff))
        .route("/sales/staff/export", get(staff_export))
}

// ---------------------------------------------------------------- xử lý đơn & giao hàng

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Group {
    Carrier,
    Warehouse,
    Channel,
    Day,
    Month,
}

impl Group {
    /// (bảng lấy tên, bí danh `x`; cột trên đơn). Nhóm theo thời gian không có bảng tên.
    fn table(self) -> Option<(&'static str, &'static str)> {
        match self {
            Self::Carrier => Some(("shipping_carriers", "carrier_id")),
            Self::Warehouse => Some(("warehouses", "warehouse_id")),
            Self::Channel => Some(("sales_channels", "channel_id")),
            Self::Day | Self::Month => None,
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Carrier => "Đơn vị vận chuyển",
            Self::Warehouse => "Kho",
            Self::Channel => "Kênh bán",
            Self::Day => "Ngày",
            Self::Month => "Tháng",
        }
    }

    /// Khoá và tên của nhóm thời gian theo giờ VN.
    fn period(self, at: DateTime<Utc>) -> (String, String) {
        let d = vn_date(at);
        if self == Self::Month {
            (d.format("%Y%m").to_string(), d.format("%m/%Y").to_string())
        } else {
            (d.format("%Y%m%d").to_string(), d.format("%d/%m/%Y").to_string())
        }
    }
}

#[derive(Deserialize)]
struct FulfillmentQuery {
    from: NaiveDate,
    to: NaiveDate,
    group_by: Group,
    warehouse_id: Option<u64>,
    channel_id: Option<u64>,
    carrier_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Một đơn giao xong hoặc một lượt giao thất bại, kèm khoá nhóm.
#[derive(sqlx::FromRow)]
struct DeliveredOrder {
    key_id: Option<u64>,
    confirmed_at: Option<DateTime<Utc>>,
    first_ship: Option<DateTime<Utc>>,
    first_handover: Option<DateTime<Utc>>,
    delivered_at: DateTime<Utc>,
    expected_delivery_date: Option<NaiveDate>,
}

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
struct FulfillmentRow {
    key: String,
    code: Option<String>,
    name: String,
    delivered: i64,
    /// Giờ trung bình từng chặng: xác nhận → xuất kho → bàn giao → giao xong, và cả quãng.
    ship_hours: Option<Decimal>,
    handover_hours: Option<Decimal>,
    delivery_hours: Option<Decimal>,
    total_hours: Option<Decimal>,
    /// 90% đơn giao xong trong chừng này giờ.
    p90_hours: Option<Decimal>,
    /// Trên các đơn có hẹn ngày giao.
    on_time_rate: Option<Decimal>,
    failed: i64,
    fail_rate: Option<Decimal>,
}

impl FulfillmentRow {
    fn cells(&self) -> Vec<Cell> {
        vec![
            self.code.clone().map_or(Cell::Empty, Cell::Text),
            Cell::Text(self.name.clone()),
            Cell::Num(self.delivered.into()),
            self.ship_hours.into(),
            self.handover_hours.into(),
            self.delivery_hours.into(),
            self.total_hours.into(),
            self.p90_hours.into(),
            self.on_time_rate.into(),
            Cell::Num(self.failed.into()),
            self.fail_rate.into(),
        ]
    }
}

/// Bộ cộng dồn của một nhóm; thời gian tính bằng giây.
#[derive(Default)]
struct Tally {
    stages: [(i64, i64); 3],
    totals: Vec<i64>,
    delivered: i64,
    promised: i64,
    on_time: i64,
    failed: i64,
}

fn hours(seconds: i64, count: i64) -> Option<Decimal> {
    (count > 0).then(|| (Decimal::from(seconds) / Decimal::from(count * 3600)).round_dp(1))
}

impl Tally {
    fn add(&mut self, o: &DeliveredOrder) {
        self.delivered += 1;
        let marks = [o.confirmed_at, o.first_ship, o.first_handover, Some(o.delivered_at)];
        for (i, w) in marks.windows(2).enumerate() {
            if let (Some(a), Some(b)) = (w[0], w[1]) {
                self.stages[i].0 += (b - a).num_seconds();
                self.stages[i].1 += 1;
            }
        }
        if let Some(c) = o.confirmed_at {
            self.totals.push((o.delivered_at - c).num_seconds());
        }
        if let Some(d) = o.expected_delivery_date {
            self.promised += 1;
            self.on_time += i64::from(vn_date(o.delivered_at) <= d);
        }
    }

    fn row(mut self, key: String, code: Option<String>, name: String) -> FulfillmentRow {
        self.totals.sort_unstable();
        let n = self.totals.len();
        // Bậc 90%: đơn thứ ⌈0,9n⌉ khi xếp tăng dần.
        let p90 = (n > 0).then(|| self.totals[(n * 9).div_ceil(10) - 1]);
        let [ship, handover, delivery] = self.stages.map(|(s, c)| hours(s, c));
        FulfillmentRow {
            key,
            code,
            name,
            delivered: self.delivered,
            ship_hours: ship,
            handover_hours: handover,
            delivery_hours: delivery,
            total_hours: hours(self.totals.iter().sum(), n as i64),
            p90_hours: p90.and_then(|s| hours(s, 1)),
            on_time_rate: percent(self.on_time.into(), self.promised.into()),
            failed: self.failed,
            fail_rate: percent(self.failed.into(), (self.failed + self.delivered).into()),
        }
    }
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser, q: &FulfillmentQuery) {
    push_order_scope(qb, user);
    for (col, v) in [("so.warehouse_id", q.warehouse_id), ("so.channel_id", q.channel_id)] {
        if let Some(v) = v {
            qb.push(format!(" AND {col} = ")).push_bind(v);
        }
    }
}

async fn fulfillment_data(
    db: &MySqlPool,
    user: &AuthUser,
    q: &FulfillmentQuery,
) -> ApiResult<(Vec<FulfillmentRow>, FulfillmentRow)> {
    check_range(q.from, q.to)?;
    let (start, end) = (vn_day_start(q.from), vn_day_start(q.to + Duration::days(1)));
    let key_col = q.group_by.table().map_or("NULL".to_string(), |(_, col)| format!("so.{col}"));
    let first = |kind: &str| {
        format!(
            "(SELECT MIN(e.created_at) FROM sales_order_events e
               WHERE e.order_id = so.id AND e.event_type = '{kind}' AND e.created_at >= so.confirmed_at)"
        )
    };
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT CAST({key_col} AS UNSIGNED) AS key_id, so.confirmed_at, {} AS first_ship, {} AS first_handover, so.delivered_at,
                so.expected_delivery_date FROM sales_orders so WHERE so.delivered_at >= ",
        first("SHIP"),
        first("HANDOVER")
    ));
    qb.push_bind(start).push(" AND so.delivered_at < ").push_bind(end);
    push_filters(&mut qb, user, q);
    if let Some(c) = q.carrier_id {
        qb.push(" AND so.carrier_id = ").push_bind(c);
    }
    let orders: Vec<DeliveredOrder> = qb.build_query_as().fetch_all(db).await?;

    // ĐVVC của lượt thất bại: lần bàn giao gần nhất trước đó.
    let key_col = if q.group_by == Group::Carrier { "f.carrier_id" } else { "f.key_id" };
    let order_key = q.group_by.table().map_or("NULL".to_string(), |(_, col)| format!("so.{col}"));
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT CAST({key_col} AS UNSIGNED), f.created_at FROM (
            SELECT {order_key} AS key_id, e.created_at,
                   COALESCE((SELECT CAST(h.changes->>'$.carrier_id' AS UNSIGNED) FROM sales_order_events h
                              WHERE h.order_id = e.order_id AND h.event_type = 'HANDOVER' AND h.id < e.id
                              ORDER BY h.id DESC LIMIT 1), so.carrier_id) AS carrier_id
              FROM sales_order_events e JOIN sales_orders so ON so.id = e.order_id
             WHERE e.event_type = 'FAIL' AND e.created_at >= "
    ));
    qb.push_bind(start).push(" AND e.created_at < ").push_bind(end);
    push_filters(&mut qb, user, q);
    qb.push(") f WHERE 1 = 1");
    if let Some(c) = q.carrier_id {
        qb.push(" AND f.carrier_id = ").push_bind(c);
    }
    let fails: Vec<(Option<u64>, DateTime<Utc>)> = qb.build_query_as().fetch_all(db).await?;

    let names: HashMap<u64, (String, String)> = match q.group_by.table() {
        Some((table, _)) => {
            let rows: Vec<(u64, String, String)> =
                sqlx::query_as(&format!("SELECT id, code, name FROM {table}")).fetch_all(db).await?;
            rows.into_iter().map(|(id, code, name)| (id, (code, name))).collect()
        }
        None => HashMap::new(),
    };
    let key_of = |id: Option<u64>, at: DateTime<Utc>| match q.group_by.table() {
        Some(_) => id.map_or_else(|| "none".to_string(), |i| i.to_string()),
        None => q.group_by.period(at).0,
    };
    let mut groups: BTreeMap<String, (Option<u64>, DateTime<Utc>, Tally)> = BTreeMap::new();
    let mut total = Tally::default();
    for o in &orders {
        let g = groups.entry(key_of(o.key_id, o.delivered_at));
        g.or_insert_with(|| (o.key_id, o.delivered_at, Tally::default())).2.add(o);
        total.add(o);
    }
    for (id, at) in fails {
        groups.entry(key_of(id, at)).or_insert_with(|| (id, at, Tally::default())).2.failed += 1;
        total.failed += 1;
    }
    let mut rows: Vec<FulfillmentRow> = groups
        .into_iter()
        .map(|(key, (id, at, tally))| {
            let (code, name) = match q.group_by.table() {
                None => (None, q.group_by.period(at).1),
                Some(_) => id.and_then(|i| names.get(&i).cloned()).map_or_else(
                    || (None, format!("(Chưa có {})", q.group_by.title().to_lowercase())),
                    |(c, n)| (Some(c), n),
                ),
            };
            tally.row(key, code, name)
        })
        .collect();
    if q.group_by.table().is_some() {
        rows.sort_by(|a, b| b.delivered.cmp(&a.delivered).then(b.failed.cmp(&a.failed)).then(a.key.cmp(&b.key)));
    }
    Ok((rows, total.row("total".into(), None, "Tổng cộng".into())))
}

async fn fulfillment(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<FulfillmentQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.sales.view")?;
    let (rows, totals) = fulfillment_data(&state.db, &user, &q).await?;
    Ok(Json(json!({ "page": page_of(rows, q.page, q.page_size), "totals": totals })))
}

async fn fulfillment_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<FulfillmentQuery>,
) -> ApiResult<Response> {
    user.require("report.sales.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals) = fulfillment_data(&state.db, &user, &q).await?;
    let columns = titles(&[
        "Mã",
        q.group_by.title(),
        "Đơn giao xong",
        "Xác nhận → xuất kho (giờ)",
        "Xuất kho → bàn giao (giờ)",
        "Bàn giao → giao xong (giờ)",
        "Tổng thời gian (giờ)",
        "90% đơn xong trong (giờ)",
        "Giao đúng hẹn (%)",
        "Lượt giao thất bại",
        "Tỷ lệ thất bại (%)",
    ]);
    let cells: Vec<Vec<Cell>> = rows.iter().map(FulfillmentRow::cells).collect();
    let title =
        format!("Xử lý đơn và giao hàng theo {} {}", q.group_by.title().to_lowercase(), period_label(q.from, q.to));
    xlsx_response("xu-ly-don-giao-hang", q.from, q.to, build_xlsx(&title, &columns, &cells, &totals.cells()))
}

// ---------------------------------------------------------------- hiệu suất nhân viên / bộ phận

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum StaffGroup {
    Employee,
    Department,
}

#[derive(Deserialize)]
struct StaffQuery {
    from: NaiveDate,
    to: NaiveDate,
    group_by: StaffGroup,
    department_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize, Default, Clone)]
struct StaffRow {
    /// Id nhân viên / bộ phận; "none" = nhân viên chưa gắn bộ phận.
    key: String,
    code: Option<String>,
    name: String,
    department_name: Option<String>,
    orders: i64,
    order_value: Decimal,
    average_order: Option<Decimal>,
    cancelled: i64,
    cancel_rate: Option<Decimal>,
    net_revenue: Decimal,
    /// Chỉ có khi được xem giá vốn.
    gross_profit: Option<Decimal>,
    gross_margin: Option<Decimal>,
    /// Chỉ có khi được xem công nợ phải thu.
    overdue: Option<Decimal>,
    /// Chỉ có khi nhóm theo bộ phận và được xem báo cáo chi phí.
    expense: Option<Decimal>,
    expense_rate: Option<Decimal>,
}

impl StaffRow {
    fn add(&mut self, o: &Self) {
        let sum = |a: Option<Decimal>, b: Option<Decimal>| b.map_or(a, |b| Some(a.unwrap_or_default() + b));
        self.orders += o.orders;
        self.order_value += o.order_value;
        self.cancelled += o.cancelled;
        self.net_revenue += o.net_revenue;
        self.gross_profit = sum(self.gross_profit, o.gross_profit);
        self.overdue = sum(self.overdue, o.overdue);
        self.expense = sum(self.expense, o.expense);
    }

    fn finish(&mut self) {
        self.average_order = (self.orders > 0).then(|| (self.order_value / Decimal::from(self.orders)).round_dp(0));
        self.cancel_rate = percent(self.cancelled.into(), (self.orders + self.cancelled).into());
        self.gross_margin = self.gross_profit.and_then(|g| percent(g, self.net_revenue));
        self.expense_rate =
            self.expense.filter(|_| self.net_revenue > Decimal::ZERO).and_then(|e| percent(e, self.net_revenue));
    }

    fn cells(&self, by_department: bool) -> Vec<Cell> {
        let mut v = vec![self.code.clone().map_or(Cell::Empty, Cell::Text), Cell::Text(self.name.clone())];
        if !by_department {
            v.push(self.department_name.clone().map_or(Cell::Empty, Cell::Text));
        }
        v.extend([
            Cell::Num(self.orders.into()),
            Cell::Num(self.order_value),
            self.average_order.into(),
            Cell::Num(self.cancelled.into()),
            self.cancel_rate.into(),
            Cell::Num(self.net_revenue),
            self.gross_profit.into(),
            self.gross_margin.into(),
            self.overdue.into(),
        ]);
        if by_department {
            v.extend([self.expense.into(), self.expense_rate.into()]);
        }
        v
    }
}

/// (số đơn không tính Nháp / Đã huỷ, giá trị, số đơn huỷ) theo nhân viên phụ trách; bỏ đơn giao đổi như Tổng quan.
async fn order_counts(
    db: &MySqlPool,
    user: &AuthUser,
    q: &StaffQuery,
) -> ApiResult<Vec<(u64, Decimal, Decimal, Decimal)>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT so.salesperson_id, SUM(so.status <> 'CANCELLED'),
                SUM(CASE WHEN so.status <> 'CANCELLED' THEN so.total_amount ELSE 0 END), SUM(so.status = 'CANCELLED')
           FROM sales_orders so WHERE so.source_return_id IS NULL AND so.status <> 'DRAFT' AND so.order_date >= ",
    );
    qb.push_bind(vn_day_start(q.from)).push(" AND so.order_date < ").push_bind(vn_day_start(q.to + Duration::days(1)));
    push_order_scope(&mut qb, user);
    qb.push(" GROUP BY so.salesperson_id");
    Ok(qb.build_query_as().fetch_all(db).await?)
}

/// Nợ phải thu quá hạn hiện tại theo nhân viên phụ trách khách.
async fn overdue_by_owner(db: &MySqlPool, user: &AuthUser) -> ApiResult<Vec<(u64, Decimal)>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT p.owner_user_id, SUM(e.open_amount) FROM debt_entries e JOIN partners p ON p.id = e.partner_id
          WHERE e.side = 'AR' AND e.debit > 0 AND e.open_amount > 0 AND p.owner_user_id IS NOT NULL
            AND COALESCE(e.due_date, e.doc_date) < ",
    );
    qb.push_bind(vn_date(Utc::now()));
    push_owner_scope(&mut qb, user, "AR");
    qb.push(" GROUP BY p.owner_user_id");
    Ok(qb.build_query_as().fetch_all(db).await?)
}

/// Chi phí 641 / 642 theo bộ phận (khoá `None` = chưa gắn bộ phận).
async fn expense_by_department(
    db: &MySqlPool,
    from: NaiveDate,
    to: NaiveDate,
) -> ApiResult<Vec<(Option<u64>, Decimal)>> {
    let mut qb =
        QueryBuilder::<MySql>::new("SELECT t.department_id, CAST(SUM(t.amount) AS DECIMAL(19,2)) AS amount FROM (");
    push_expense_ledger(&mut qb, from, to);
    qb.push(
        ") t JOIN gl_accounts a ON a.id = t.account_id WHERE (a.code LIKE '641%' OR a.code LIKE '642%')
          GROUP BY t.department_id HAVING amount <> 0",
    );
    Ok(qb.build_query_as().fetch_all(db).await?)
}

async fn staff_data(db: &MySqlPool, user: &AuthUser, q: &StaffQuery) -> ApiResult<(Vec<StaffRow>, StaffRow)> {
    check_range(q.from, q.to)?;
    let show_cost = user.can("sales.order.view_cost");
    let show_debt = user.can("debt.receivable.view");
    let by_department = q.group_by == StaffGroup::Department;
    let blank = || StaffRow {
        gross_profit: show_cost.then_some(Decimal::ZERO),
        overdue: show_debt.then_some(Decimal::ZERO),
        ..Default::default()
    };
    let mut people: BTreeMap<u64, StaffRow> = BTreeMap::new();
    for (id, orders, value, cancelled) in order_counts(db, user, q).await? {
        let r = people.entry(id).or_insert_with(blank);
        r.orders = orders.try_into().unwrap_or_default();
        r.order_value = value;
        r.cancelled = cancelled.try_into().unwrap_or_default();
    }
    for s in staff_sales(db, user, q.from, q.to).await? {
        let r = people.entry(s.user_id).or_insert_with(blank);
        r.net_revenue = s.net_revenue;
        r.gross_profit = s.gross_profit;
    }
    if show_debt {
        for (id, amount) in overdue_by_owner(db, user).await? {
            people.entry(id).or_insert_with(blank).overdue = Some(amount);
        }
    }

    type UserInfo = (u64, String, String, Option<u64>, Option<String>, Option<String>);
    let info: Vec<UserInfo> = sqlx::query_as(
        "SELECT u.id, u.username, u.full_name, d.id, d.code, d.name FROM users u LEFT JOIN departments d ON d.id = u.department_id",
    )
    .fetch_all(db)
    .await?;
    let mut rows: Vec<StaffRow> = Vec::new();
    let mut departments: BTreeMap<Option<u64>, StaffRow> = BTreeMap::new();
    for (id, username, full_name, dept_id, dept_code, dept_name) in info {
        let Some(mut r) = people.remove(&id) else { continue };
        if q.department_id.is_some_and(|d| Some(d) != dept_id) {
            continue;
        }
        if by_department {
            let d = departments.entry(dept_id).or_insert_with(|| StaffRow {
                code: dept_code,
                name: dept_name.unwrap_or_default(),
                ..blank()
            });
            d.add(&r);
        } else {
            (r.key, r.code, r.name, r.department_name) = (id.to_string(), Some(username), full_name, dept_name);
            rows.push(r);
        }
    }
    if by_department {
        if user.can("report.expense.view") {
            let names: Vec<(u64, String, String)> =
                sqlx::query_as("SELECT id, code, name FROM departments").fetch_all(db).await?;
            departments.values_mut().for_each(|d| d.expense = Some(Decimal::ZERO));
            for (id, amount) in expense_by_department(db, q.from, q.to).await? {
                if q.department_id.is_some_and(|d| Some(d) != id) {
                    continue;
                }
                let d = departments.entry(id).or_insert_with(|| {
                    let found = names.iter().find(|n| Some(n.0) == id);
                    StaffRow {
                        code: found.map(|n| n.1.clone()),
                        name: found.map(|n| n.2.clone()).unwrap_or_default(),
                        ..blank()
                    }
                });
                d.expense = Some(amount);
            }
        }
        rows = departments
            .into_iter()
            .map(|(id, mut r)| {
                r.key = id.map_or_else(|| "none".into(), |i| i.to_string());
                if id.is_none() {
                    r.name = "(Chưa gắn bộ phận)".into();
                }
                r
            })
            .collect();
    }
    let mut total = StaffRow { name: "Tổng cộng".into(), ..blank() };
    for r in rows.iter_mut() {
        r.finish();
        total.add(r);
    }
    total.finish();
    rows.sort_by(|a, b| b.net_revenue.cmp(&a.net_revenue).then(b.orders.cmp(&a.orders)).then(a.code.cmp(&b.code)));
    Ok((rows, total))
}

async fn staff(State(state): State<AppState>, user: AuthUser, Query(q): Query<StaffQuery>) -> ApiResult<Json<Value>> {
    user.require("report.sales.view")?;
    let (rows, totals) = staff_data(&state.db, &user, &q).await?;
    Ok(Json(json!({ "page": page_of(rows, q.page, q.page_size), "totals": totals })))
}

async fn staff_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<StaffQuery>,
) -> ApiResult<Response> {
    user.require("report.sales.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals) = staff_data(&state.db, &user, &q).await?;
    let by_department = q.group_by == StaffGroup::Department;
    let mut names = vec!["Mã", if by_department { "Bộ phận" } else { "Nhân viên" }];
    if !by_department {
        names.push("Bộ phận");
    }
    names.extend([
        "Số đơn",
        "Giá trị đơn",
        "Giá trị TB/đơn",
        "Đơn huỷ",
        "Tỷ lệ huỷ (%)",
        "Doanh thu thuần",
        "Lãi gộp",
        "Biên lãi gộp (%)",
        "Nợ quá hạn hiện tại",
    ]);
    if by_department {
        names.extend(["Chi phí (641, 642)", "Chi phí / doanh thu (%)"]);
    }
    let cells: Vec<Vec<Cell>> = rows.iter().map(|r| r.cells(by_department)).collect();
    let what = if by_department { "bộ phận" } else { "nhân viên" };
    let title = format!("Hiệu suất bán hàng theo {what} {}", period_label(q.from, q.to));
    let bytes = build_xlsx(&title, &titles(&names), &cells, &totals.cells(by_department));
    xlsx_response("hieu-suat-ban-hang", q.from, q.to, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn at(hour: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_798_700_400 + hour * 3600, 0).unwrap()
    }

    fn order(ship: i64, handover: i64, delivered: i64, expected: Option<NaiveDate>) -> DeliveredOrder {
        DeliveredOrder {
            key_id: Some(1),
            confirmed_at: Some(at(0)),
            first_ship: Some(at(ship)),
            first_handover: Some(at(handover)),
            delivered_at: at(delivered),
            expected_delivery_date: expected,
        }
    }

    #[test]
    fn stage_hours_and_rates() {
        let mut t = Tally::default();
        t.add(&order(2, 3, 24, Some(vn_date(at(24)))));
        t.add(&order(4, 6, 72, Some(vn_date(at(24)))));
        // Thiếu mốc bàn giao: bỏ hai chặng liên quan, vẫn tính tổng thời gian.
        t.add(&DeliveredOrder { first_handover: None, ..order(6, 0, 30, None) });
        t.failed = 1;
        let r = t.row("1".into(), None, String::new());
        assert_eq!((r.delivered, r.ship_hours, r.handover_hours), (3, Some(d(4)), Some(Decimal::new(15, 1))));
        assert_eq!(
            (r.delivery_hours, r.total_hours, r.p90_hours),
            (Some(Decimal::new(435, 1)), Some(d(42)), Some(d(72)))
        );
        assert_eq!((r.on_time_rate, r.fail_rate), (Some(d(50)), Some(d(25))));
    }

    #[test]
    fn p90_is_nearest_rank() {
        let mut t = Tally::default();
        (1..=10).for_each(|h| t.add(&order(0, 0, h, None)));
        assert_eq!(t.row(String::new(), None, String::new()).p90_hours, Some(d(9)));
        let empty = Tally { failed: 2, ..Default::default() }.row(String::new(), None, String::new());
        assert_eq!((empty.total_hours, empty.p90_hours, empty.fail_rate), (None, None, Some(d(100))));
    }

    #[test]
    fn staff_row_totals_and_hidden_columns() {
        let mut a = StaffRow {
            orders: 3,
            order_value: d(900),
            cancelled: 1,
            net_revenue: d(800),
            expense: Some(d(200)),
            ..Default::default()
        };
        a.finish();
        assert_eq!((a.average_order, a.cancel_rate, a.expense_rate), (Some(d(300)), Some(d(25)), Some(d(25))));
        let mut total = StaffRow::default();
        total.add(&a);
        total.add(&a);
        total.finish();
        assert_eq!((total.orders, total.expense, total.gross_profit, total.overdue), (6, Some(d(400)), None, None));
        assert_eq!((a.cells(false).len(), a.cells(true).len()), (12, 13));
    }
}
