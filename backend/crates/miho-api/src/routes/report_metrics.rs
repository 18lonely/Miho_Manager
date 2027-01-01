//! Chỉ số tồn kho (ABC, vòng quay, số ngày tồn, hàng lâu không bán) và công nợ (DSO / DPO) (§5.13).
//!
//! - Tồn kho: theo SKU, cùng nguồn giá trị với báo cáo Xuất nhập tồn (sổ kho cộng chi phí mua phân bổ vào tồn), doanh thu và
//!   giá vốn lấy từ báo cáo Bán hàng. ABC xếp trên mọi SKU của kho / danh mục đang lọc; ô tìm và các bộ lọc khác chỉ thu gọn
//!   danh sách, không đổi nhóm.
//! - Công nợ: DSO = phải thu bình quân × số ngày / doanh số (đơn đã giao gồm VAT và phí ship, trừ hàng trả); DPO = phải trả
//!   bình quân × số ngày / giá trị mua (hàng, chi phí ghi nợ, trừ hàng trả NCC). Phần trả trước không bù vào nợ của người khác.
//! - Bình quân lấy số dư cuối mỗi ngày. Kỳ còn đang chạy thì chỉ tính tới hôm nay.

use std::collections::{BTreeMap, HashMap};

use axum::extract::{Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::metrics::{abc, average_balance, days_outstanding, period_days, turnover};
use miho_core::stock::vn_date;
use miho_core::text::normalize_search;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, non_empty};
use crate::error::ApiResult;
use crate::routes::debts::{parse_side, push_owner_scope, require_side};
use crate::routes::report_tables::{
    build_xlsx, limit_export, page_of, period_label, product_sales, push_category, titles, xlsx_response, Cell,
};
use crate::routes::reports::check_range;
use crate::routes::stock_documents::{push_warehouse_scope, vn_day_start};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/inventory/analysis", get(analysis))
        .route("/inventory/analysis/export", get(analysis_export))
        .route("/debt/turnover", get(debt_turnover))
        .route("/debt/turnover/export", get(debt_turnover_export))
}

/// Ngày cuối thực tính: những ngày chưa tới không được kéo số dư bình quân.
fn effective_end(from: NaiveDate, to: NaiveDate) -> ApiResult<NaiveDate> {
    check_range(from, to)?;
    let today = vn_date(Utc::now());
    if from > today {
        return Err(AppError::field("from", "Ngày bắt đầu không được sau hôm nay").into());
    }
    Ok(to.min(today))
}

// ---------------------------------------------------------------- tồn kho

#[derive(Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "snake_case")]
enum Sort {
    #[default]
    Revenue,
    ClosingValue,
    DaysOfStock,
    IdleDays,
}

#[derive(Deserialize)]
struct AnalysisQuery {
    from: NaiveDate,
    to: NaiveDate,
    warehouse_id: Option<u64>,
    category_id: Option<u64>,
    q: Option<String>,
    /// A | B | C | N (không bán trong kỳ)
    abc: Option<String>,
    /// Chỉ hàng còn tồn mà không bán từ chừng này ngày.
    idle_from: Option<i64>,
    #[serde(default)]
    sort: Sort,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Mốc "lâu không bán" của phần tóm tắt.
const IDLE_DAYS: i64 = 90;

#[derive(Serialize, Default, Clone)]
struct AnalysisRow {
    variant_id: u64,
    sku: String,
    name: String,
    unit_name: String,
    /// A | B | C | N
    abc: String,
    sold_qty: Decimal,
    net_revenue: Decimal,
    /// % doanh thu và % luỹ kế trong tập SKU đang phân loại.
    share: Decimal,
    cumulative: Option<Decimal>,
    cogs: Decimal,
    average_value: Decimal,
    closing_qty: Decimal,
    closing_value: Decimal,
    /// Số vòng quay trong kỳ và số ngày tồn = tồn bình quân × số ngày / giá vốn.
    turnover: Option<Decimal>,
    days_of_stock: Option<Decimal>,
    last_sale: Option<NaiveDate>,
    /// Số ngày chưa bán của hàng còn tồn; chưa từng bán thì đếm từ ngày nhập đầu tiên.
    idle_days: Option<i64>,
    #[serde(skip)]
    search: String,
    #[serde(skip)]
    barcode: Option<String>,
}

impl AnalysisRow {
    fn finish(&mut self, days: i64) {
        self.turnover = turnover(self.cogs, self.average_value);
        self.days_of_stock = days_outstanding(self.average_value, self.cogs, days);
        self.average_value = self.average_value.round_dp(2);
    }

    fn cells(&self) -> Vec<Cell> {
        let date = |d: Option<NaiveDate>| d.map_or(Cell::Empty, |d| Cell::Text(d.format("%d/%m/%Y").to_string()));
        vec![
            Cell::Text(self.sku.clone()),
            Cell::Text(self.name.clone()),
            Cell::Text(self.unit_name.clone()),
            Cell::Text(self.abc.clone()),
            Cell::Num(self.sold_qty),
            Cell::Num(self.net_revenue),
            Cell::Num(self.share),
            self.cumulative.into(),
            Cell::Num(self.cogs),
            Cell::Num(self.average_value),
            self.turnover.into(),
            self.days_of_stock.into(),
            Cell::Num(self.closing_qty),
            Cell::Num(self.closing_value),
            date(self.last_sale),
            self.idle_days.map(Decimal::from).into(),
        ]
    }
}

#[derive(Serialize, Clone)]
struct ClassSummary {
    abc: &'static str,
    count: usize,
    net_revenue: Decimal,
    closing_value: Decimal,
    turnover: Option<Decimal>,
    days_of_stock: Option<Decimal>,
}

#[derive(Serialize)]
struct Analysis {
    /// Ngày cuối thực tính và số ngày của kỳ.
    to: NaiveDate,
    days: i64,
    classes: Vec<ClassSummary>,
    idle: Value,
    #[serde(skip)]
    rows: Vec<AnalysisRow>,
    /// Tổng các dòng sau bộ lọc.
    totals: AnalysisRow,
}

#[derive(sqlx::FromRow)]
struct StockSide {
    variant_id: u64,
    sku: String,
    name: String,
    unit_name: String,
    barcode: Option<String>,
    search_text: String,
    closing_qty: Decimal,
    closing_value: Decimal,
    average_value: Decimal,
    first_in: Option<NaiveDate>,
}

/// Tồn cuối kỳ và giá trị tồn bình quân theo ngày của từng SKU. Phát sinh ngày d nằm trong số dư từ d tới cuối kỳ nên có
/// trọng số (cuối kỳ − d + 1) / số ngày; phát sinh trước kỳ có trọng số 1.
async fn stock_side(
    db: &MySqlPool,
    user: &AuthUser,
    q: &AnalysisQuery,
    end: NaiveDate,
    days: i64,
) -> ApiResult<Vec<StockSide>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT t.variant_id, v.sku, v.name, u.name AS unit_name, v.barcode, v.search_text, SUM(t.qty) AS closing_qty,
                SUM(t.value) AS closing_value, SUM(t.weighted) / ",
    );
    qb.push_bind(days).push(" AS average_value, MIN(t.first_in) AS first_in FROM (");
    let push_sums = |qb: &mut QueryBuilder<'_, MySql>, day: &str, qty: &str, value: &str, first_in: &str| {
        qb.push(format!("SUM({qty}) AS qty, SUM({value}) AS value, SUM(({value}) * (CASE WHEN {day} < "))
            .push_bind(q.from)
            .push(" THEN ")
            .push_bind(days)
            .push(" ELSE DATEDIFF(")
            .push_bind(end)
            .push(format!(", {day}) + 1 END)) AS weighted, {first_in} AS first_in"));
    };
    let day = "DATE(m.move_date + INTERVAL 7 HOUR)";
    qb.push("SELECT m.variant_id, ");
    push_sums(
        &mut qb,
        day,
        "m.qty_in - m.qty_out",
        "m.value_in - m.value_out",
        "DATE(MIN(CASE WHEN m.qty_in > 0 THEN m.move_date END) + INTERVAL 7 HOUR)",
    );
    qb.push(
        " FROM stock_moves m JOIN stock_document_lines l ON l.id = m.document_line_id
            JOIN stock_documents d ON d.id = l.document_id
           WHERE d.doc_type NOT IN ('TRANSFER_IN', 'STATUS_CHANGE') AND m.move_date < ",
    )
    .push_bind(vn_day_start(end + Duration::days(1)));
    push_warehouse_scope(&mut qb, user, "m.warehouse_id");
    if let Some(w) = q.warehouse_id {
        qb.push(" AND m.warehouse_id = ").push_bind(w);
    }
    qb.push(" GROUP BY m.variant_id");
    for (value, day, status) in [
        ("a.amount_to_inventory", "lc.cost_date", "lc.status IN ('POSTED', 'CANCELLED')"),
        ("-a.amount_to_inventory", "DATE(lc.cancelled_at + INTERVAL 7 HOUR)", "lc.status = 'CANCELLED'"),
    ] {
        qb.push(" UNION ALL SELECT l.variant_id, ");
        push_sums(&mut qb, day, "0", value, "NULL");
        qb.push(format!(
            " FROM landed_costs lc JOIN landed_cost_allocations a ON a.landed_cost_id = lc.id
                JOIN stock_document_lines l ON l.id = a.receipt_line_id JOIN stock_documents d ON d.id = l.document_id
               WHERE {status} AND {day} <= "
        ))
        .push_bind(end);
        push_warehouse_scope(&mut qb, user, "d.warehouse_id");
        if let Some(w) = q.warehouse_id {
            qb.push(" AND d.warehouse_id = ").push_bind(w);
        }
        qb.push(" GROUP BY l.variant_id");
    }
    qb.push(
        ") t JOIN product_variants v ON v.id = t.variant_id JOIN products p ON p.id = v.product_id
             JOIN units u ON u.id = p.base_unit_id WHERE 1 = 1",
    );
    push_category(&mut qb, q.category_id);
    qb.push(" GROUP BY t.variant_id, v.sku, v.name, u.name, v.barcode, v.search_text ORDER BY v.sku");
    Ok(qb.build_query_as().fetch_all(db).await?)
}

/// Lần giao hàng gần nhất tới cuối kỳ của từng SKU.
async fn last_sales(
    db: &MySqlPool,
    user: &AuthUser,
    q: &AnalysisQuery,
    end: NaiveDate,
) -> ApiResult<HashMap<u64, NaiveDate>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT l.variant_id, MAX(so.delivered_at) FROM sales_orders so JOIN sales_order_lines l ON l.order_id = so.id
          WHERE so.delivered_at < ",
    );
    qb.push_bind(vn_day_start(end + Duration::days(1)));
    push_warehouse_scope(&mut qb, user, "so.warehouse_id");
    if let Some(w) = q.warehouse_id {
        qb.push(" AND so.warehouse_id = ").push_bind(w);
    }
    qb.push(" GROUP BY l.variant_id");
    let rows: Vec<(u64, DateTime<Utc>)> = qb.build_query_as().fetch_all(db).await?;
    Ok(rows.into_iter().map(|(id, at)| (id, vn_date(at))).collect())
}

/// Cộng các dòng rồi tính lại vòng quay, số ngày tồn trên số tổng.
fn sum_rows<'a>(rows: impl Iterator<Item = &'a AnalysisRow>, days: i64) -> AnalysisRow {
    let mut t = AnalysisRow { name: "Tổng cộng".into(), ..Default::default() };
    for r in rows {
        t.sold_qty += r.sold_qty;
        t.net_revenue += r.net_revenue;
        t.share += r.share;
        t.cogs += r.cogs;
        t.average_value += r.average_value;
        t.closing_qty += r.closing_qty;
        t.closing_value += r.closing_value;
    }
    t.finish(days);
    t
}

/// Xếp nhóm ABC cho các SKU có bán; SKU không bán trong kỳ là N.
fn classify(rows: &mut [AnalysisRow]) {
    let sold: Vec<usize> =
        (0..rows.len()).filter(|i| !rows[*i].net_revenue.is_zero() || !rows[*i].sold_qty.is_zero()).collect();
    let ranks = abc(&sold.iter().map(|i| rows[*i].net_revenue).collect::<Vec<_>>());
    rows.iter_mut().for_each(|r| r.abc = "N".into());
    for (i, rank) in sold.into_iter().zip(ranks) {
        rows[i].abc = rank.class.to_string();
        rows[i].share = rank.share;
        rows[i].cumulative = Some(rank.cumulative);
    }
}

fn sort_rows(rows: &mut [AnalysisRow], sort: Sort) {
    rows.sort_by(|a, b| {
        let by = match sort {
            Sort::Revenue => b.net_revenue.cmp(&a.net_revenue),
            Sort::ClosingValue => b.closing_value.cmp(&a.closing_value),
            // Còn tồn mà không bán trong kỳ là chậm nhất nên xếp trước.
            Sort::DaysOfStock => {
                let key =
                    |r: &AnalysisRow| (r.days_of_stock.is_none() && r.average_value > Decimal::ZERO, r.days_of_stock);
                key(b).cmp(&key(a))
            }
            Sort::IdleDays => b.idle_days.cmp(&a.idle_days),
        };
        by.then(b.closing_value.cmp(&a.closing_value)).then(a.sku.cmp(&b.sku))
    });
}

/// Người chỉ xem đơn của mình thì doanh số thiếu mà tồn kho lại đủ: chỉ số sai nên không cho xem.
fn require_analysis(user: &AuthUser, action: &str) -> ApiResult<()> {
    user.require(&format!("report.inventory.{action}"))?;
    for perm in ["report.sales.view", "sales.order.view_cost", "inventory.stock.view_value"] {
        user.require(perm)?;
    }
    if user.authz.data_scope == DataScope::Own {
        return Err(AppError::Forbidden.into());
    }
    Ok(())
}

async fn analysis_data(db: &MySqlPool, user: &AuthUser, q: &AnalysisQuery) -> ApiResult<Analysis> {
    let end = effective_end(q.from, q.to)?;
    let days = period_days(q.from, end);
    let abc_filter = non_empty(q.abc.as_deref());
    if abc_filter.is_some_and(|c| !["A", "B", "C", "N"].contains(&c)) {
        return Err(AppError::field("abc", "Nhóm phải là A, B, C hoặc N").into());
    }
    let stock = stock_side(db, user, q, end, days).await?;
    let mut sales: HashMap<u64, _> = product_sales(db, user, q.from, end, q.warehouse_id, q.category_id)
        .await?
        .into_iter()
        .map(|s| (s.variant_id, s))
        .collect();
    let last = last_sales(db, user, q, end).await?;
    let mut rows: Vec<AnalysisRow> = Vec::with_capacity(stock.len());
    for s in stock {
        let sale = sales.remove(&s.variant_id);
        let last_sale = last.get(&s.variant_id).copied();
        let in_stock = s.closing_qty > Decimal::ZERO;
        rows.push(AnalysisRow {
            variant_id: s.variant_id,
            sku: s.sku,
            name: s.name,
            unit_name: s.unit_name,
            sold_qty: sale.as_ref().map_or(Decimal::ZERO, |x| x.qty),
            net_revenue: sale.as_ref().map_or(Decimal::ZERO, |x| x.revenue),
            cogs: sale.as_ref().map_or(Decimal::ZERO, |x| x.cogs),
            average_value: s.average_value,
            closing_qty: s.closing_qty,
            closing_value: s.closing_value,
            last_sale,
            idle_days: last_sale.or(s.first_in).filter(|_| in_stock).map(|d| (end - d).num_days()),
            search: s.search_text,
            barcode: s.barcode,
            ..Default::default()
        });
    }
    // Hàng bán mà kho không có phát sinh (không xảy ra ở luồng thường) vẫn phải có trong tổng doanh thu.
    rows.extend(sales.into_values().map(|s| AnalysisRow {
        variant_id: s.variant_id,
        search: normalize_search(&format!("{} {}", s.sku, s.name)),
        sku: s.sku,
        name: s.name,
        sold_qty: s.qty,
        net_revenue: s.revenue,
        cogs: s.cogs,
        ..Default::default()
    }));
    rows.retain(|r| {
        [r.sold_qty, r.net_revenue, r.cogs, r.average_value, r.closing_qty, r.closing_value]
            .iter()
            .any(|v| !v.is_zero())
    });
    classify(&mut rows);
    rows.iter_mut().for_each(|r| r.finish(days));

    let classes = ["A", "B", "C", "N"]
        .into_iter()
        .map(|abc| {
            let t = sum_rows(rows.iter().filter(|r| r.abc == abc), days);
            ClassSummary {
                abc,
                count: rows.iter().filter(|r| r.abc == abc).count(),
                net_revenue: t.net_revenue,
                closing_value: t.closing_value,
                turnover: t.turnover,
                days_of_stock: t.days_of_stock,
            }
        })
        .collect();
    let idle: Vec<&AnalysisRow> = rows.iter().filter(|r| r.idle_days.is_some_and(|d| d >= IDLE_DAYS)).collect();
    let idle_value: Decimal = idle.iter().map(|r| r.closing_value).sum();
    let idle = json!({ "days": IDLE_DAYS, "count": idle.len(), "value": idle_value });

    let text = non_empty(q.q.as_deref());
    let needle = text.map(normalize_search);
    rows.retain(|r| {
        abc_filter.is_none_or(|c| r.abc == c)
            && q.idle_from.is_none_or(|n| r.idle_days.is_some_and(|d| d >= n))
            && needle.as_ref().is_none_or(|n| r.search.contains(n.as_str()) || r.barcode.as_deref() == text)
    });
    sort_rows(&mut rows, q.sort);
    let totals = sum_rows(rows.iter(), days);
    Ok(Analysis { to: end, days, classes, idle, rows, totals })
}

async fn analysis(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<AnalysisQuery>,
) -> ApiResult<Json<Value>> {
    require_analysis(&user, "view")?;
    let mut a = analysis_data(&state.db, &user, &q).await?;
    let page = page_of(std::mem::take(&mut a.rows), q.page, q.page_size);
    let mut out = json!(a);
    out["page"] = json!(page);
    Ok(Json(out))
}

async fn analysis_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<AnalysisQuery>,
) -> ApiResult<Response> {
    require_analysis(&user, "export")?;
    limit_export(&state, &user).await?;
    let a = analysis_data(&state.db, &user, &q).await?;
    let columns = titles(&[
        "SKU",
        "Tên hàng",
        "ĐVT",
        "Nhóm ABC",
        "SL bán thuần",
        "Doanh thu thuần",
        "Tỷ trọng (%)",
        "Luỹ kế (%)",
        "Giá vốn",
        "Tồn bình quân",
        "Vòng quay",
        "Số ngày tồn",
        "Tồn cuối (SL)",
        "Tồn cuối (giá trị)",
        "Bán gần nhất",
        "Số ngày chưa bán",
    ]);
    let cells: Vec<Vec<Cell>> = a.rows.iter().map(AnalysisRow::cells).collect();
    let title = format!("Chỉ số tồn kho {} ({} ngày)", period_label(q.from, a.to), a.days);
    xlsx_response("chi-so-ton-kho", q.from, a.to, build_xlsx(&title, &columns, &cells, &a.totals.cells()))
}

// ---------------------------------------------------------------- công nợ

#[derive(Deserialize)]
struct TurnoverQuery {
    /// AR (phải thu → DSO) | AP (phải trả → DPO)
    side: String,
    from: NaiveDate,
    to: NaiveDate,
    q: Option<String>,
    owner_user_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Chứng từ làm nên doanh số bán / giá trị mua; tiền thu chi, số dư đầu kỳ, đối soát COD (chỉ chuyển nợ giữa hai đối tượng)
/// không tính.
fn flow_docs(side: &str) -> &'static [&'static str] {
    if side == "AR" {
        &["SALES_ORDER", "CUSTOMER_RETURN", "EXCHANGE"]
    } else {
        &["STOCK_RECEIPT", "LANDED_COST", "SUPPLIER_RETURN", "ORDER_COST", "EXPENSE"]
    }
}

#[derive(Serialize, Default, Clone)]
struct TurnoverRow {
    partner_id: u64,
    code: String,
    name: String,
    owner_name: Option<String>,
    /// Số ngày được nợ đã thoả thuận trên hồ sơ đối tác.
    term_days: Option<i32>,
    opening: Decimal,
    /// Doanh số bán / giá trị mua thuần trong kỳ (gồm VAT).
    flow: Decimal,
    average: Decimal,
    closing: Decimal,
    turnover: Option<Decimal>,
    /// DSO / DPO.
    days: Option<Decimal>,
}

impl TurnoverRow {
    fn finish(&mut self, days: i64) {
        self.turnover = turnover(self.flow, self.average);
        self.days = days_outstanding(self.average, self.flow, days);
        self.average = self.average.round_dp(2);
    }

    fn cells(&self) -> Vec<Cell> {
        vec![
            Cell::Text(self.code.clone()),
            Cell::Text(self.name.clone()),
            self.owner_name.clone().map_or(Cell::Empty, Cell::Text),
            self.term_days.map(Decimal::from).into(),
            Cell::Num(self.opening),
            Cell::Num(self.flow),
            Cell::Num(self.average),
            Cell::Num(self.closing),
            self.turnover.into(),
            self.days.into(),
        ]
    }
}

struct Turnover {
    side: &'static str,
    to: NaiveDate,
    days: i64,
    rows: Vec<TurnoverRow>,
    totals: TurnoverRow,
}

async fn turnover_data(db: &MySqlPool, user: &AuthUser, q: &TurnoverQuery) -> ApiResult<Turnover> {
    let side = parse_side(&q.side)?;
    let end = effective_end(q.from, q.to)?;
    let days = period_days(q.from, end);
    let (net, term) = if side == "AR" {
        ("e.debit - e.credit", "p.payment_term_days")
    } else {
        ("e.credit - e.debit", "p.supplier_payment_term_days")
    };
    // Trước kỳ gom vào một dòng (day NULL) = đầu kỳ; trong kỳ một dòng mỗi ngày.
    let docs = flow_docs(side).iter().map(|d| format!("'{d}'")).collect::<Vec<_>>().join(", ");
    let mut qb = QueryBuilder::<MySql>::new("SELECT e.partner_id, IF(e.doc_date < ");
    qb.push_bind(q.from).push(format!(
        ", NULL, e.doc_date) AS day, SUM({net}) AS net, SUM(IF(e.doc_type IN ({docs}), {net}, 0)) AS flow
           FROM debt_entries e JOIN partners p ON p.id = e.partner_id WHERE e.side = "
    ));
    qb.push_bind(side).push(" AND e.doc_date <= ").push_bind(end);
    push_owner_scope(&mut qb, user, side);
    if let Some(id) = q.owner_user_id {
        qb.push(" AND p.owner_user_id = ").push_bind(id);
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        qb.push(" AND p.search_text LIKE ").push_bind(like_pattern(&normalize_search(s)));
    }
    qb.push(" GROUP BY e.partner_id, day ORDER BY e.partner_id, day");
    let raw: Vec<(u64, Option<NaiveDate>, Decimal, Decimal)> = qb.build_query_as().fetch_all(db).await?;
    let partners: Vec<(u64, String, String, Option<String>, i32)> = sqlx::query_as(&format!(
        "SELECT p.id, p.code, p.name, u.full_name, {term} FROM partners p LEFT JOIN users u ON u.id = p.owner_user_id
          WHERE EXISTS (SELECT 1 FROM debt_entries e WHERE e.partner_id = p.id AND e.side = ?)"
    ))
    .bind(side)
    .fetch_all(db)
    .await?;
    let mut info: HashMap<u64, _> = partners.into_iter().map(|p| (p.0, p)).collect();

    let mut grouped: BTreeMap<u64, (Decimal, Vec<(NaiveDate, Decimal)>, Decimal)> = BTreeMap::new();
    for (id, day, net, flow) in raw {
        let g = grouped.entry(id).or_default();
        match day {
            None => g.0 = net,
            Some(d) => {
                g.1.push((d, net));
                g.2 += flow;
            }
        }
    }
    let mut rows = Vec::with_capacity(grouped.len());
    let mut totals = TurnoverRow { name: "Tổng cộng".into(), ..Default::default() };
    for (id, (opening, moves, flow)) in grouped {
        if opening.is_zero() && moves.is_empty() {
            continue;
        }
        // Chứng từ ghi xen giữa hai câu đọc có thể thuộc đối tác chưa có ở câu sau: lần xem sau sẽ có.
        let Some((_, code, name, owner_name, term_days)) = info.remove(&id) else { continue };
        let closing = opening + moves.iter().map(|m| m.1).sum::<Decimal>();
        let average = average_balance(opening, &moves, q.from, end);
        totals.opening += opening;
        totals.flow += flow;
        totals.average += average;
        totals.closing += closing;
        let mut row = TurnoverRow {
            partner_id: id,
            code,
            name,
            owner_name,
            term_days: Some(term_days),
            opening,
            flow,
            average,
            closing,
            ..Default::default()
        };
        row.finish(days);
        rows.push(row);
    }
    totals.finish(days);
    rows.sort_by(|a, b| b.average.cmp(&a.average).then(a.code.cmp(&b.code)));
    Ok(Turnover { side, to: end, days, rows, totals })
}

async fn debt_turnover(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<TurnoverQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.debt.view")?;
    require_side(&user, parse_side(&q.side)?)?;
    let t = turnover_data(&state.db, &user, &q).await?;
    Ok(Json(json!({
        "page": page_of(t.rows, q.page, q.page_size), "totals": t.totals, "to": t.to, "days": t.days,
    })))
}

async fn debt_turnover_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<TurnoverQuery>,
) -> ApiResult<Response> {
    user.require("report.debt.export")?;
    require_side(&user, parse_side(&q.side)?)?;
    limit_export(&state, &user).await?;
    let t = turnover_data(&state.db, &user, &q).await?;
    let (flow, days, label, file) = if t.side == "AR" {
        ("Doanh số trong kỳ", "Số ngày thu tiền (DSO)", "thu tiền", "so-ngay-thu-tien")
    } else {
        ("Giá trị mua trong kỳ", "Số ngày trả tiền (DPO)", "trả tiền", "so-ngay-tra-tien")
    };
    let columns = titles(&[
        "Mã",
        "Đối tác",
        "NV phụ trách",
        "Số ngày được nợ",
        "Đầu kỳ",
        flow,
        "Dư nợ bình quân",
        "Cuối kỳ",
        "Vòng quay",
        days,
    ]);
    let cells: Vec<Vec<Cell>> = t.rows.iter().map(TurnoverRow::cells).collect();
    let title = format!("Số ngày {label} bình quân {} ({} ngày)", period_label(q.from, t.to), t.days);
    xlsx_response(file, q.from, t.to, build_xlsx(&title, &columns, &cells, &t.totals.cells()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn row(sku: &str, revenue: i64, cogs: i64, average: i64, idle: Option<i64>) -> AnalysisRow {
        let mut r = AnalysisRow {
            sku: sku.into(),
            net_revenue: d(revenue),
            sold_qty: d(revenue.signum()),
            cogs: d(cogs),
            average_value: d(average),
            closing_value: d(average),
            idle_days: idle,
            ..Default::default()
        };
        r.finish(30);
        r
    }

    fn skus(rows: &[AnalysisRow]) -> Vec<&str> {
        rows.iter().map(|r| r.sku.as_str()).collect()
    }

    #[test]
    fn classify_marks_unsold_and_total_recomputes() {
        let mut rows =
            vec![row("A1", 900, 300, 100, Some(1)), row("B1", 100, 50, 100, Some(9)), row("N1", 0, 0, 200, Some(200))];
        classify(&mut rows);
        assert_eq!(rows.iter().map(|r| r.abc.as_str()).collect::<Vec<_>>(), ["A", "B", "N"]);
        assert_eq!((rows[0].days_of_stock, rows[2].days_of_stock, rows[2].cumulative), (Some(d(10)), None, None));
        // Tổng: tồn bình quân 400, giá vốn 350 → 400 × 30 / 350 = 34,3 ngày.
        let t = sum_rows(rows.iter(), 30);
        assert_eq!((t.share, t.days_of_stock), (d(100), Some(Decimal::new(343, 1))));
    }

    #[test]
    fn sorts_put_slowest_first() {
        let mut rows = vec![
            row("NHANH", 900, 300, 100, Some(1)),
            row("CHAM", 100, 50, 100, Some(9)),
            row("KHONG_BAN", 0, 0, 200, Some(200)),
            row("HET_HANG", 10, 5, 0, None),
        ];
        sort_rows(&mut rows, Sort::DaysOfStock);
        assert_eq!(skus(&rows), ["KHONG_BAN", "CHAM", "NHANH", "HET_HANG"]);
        sort_rows(&mut rows, Sort::IdleDays);
        assert_eq!(skus(&rows), ["KHONG_BAN", "CHAM", "NHANH", "HET_HANG"]);
        sort_rows(&mut rows, Sort::Revenue);
        assert_eq!(skus(&rows), ["NHANH", "CHAM", "HET_HANG", "KHONG_BAN"]);
    }

    #[test]
    fn end_is_capped_at_today() {
        let today = vn_date(Utc::now());
        assert_eq!(effective_end(today, today + Duration::days(20)).unwrap(), today);
        assert!(effective_end(today + Duration::days(1), today + Duration::days(2)).is_err());
        let past = today - Duration::days(40);
        assert_eq!(effective_end(past, past + Duration::days(5)).unwrap(), past + Duration::days(5));
    }

    #[test]
    fn export_columns_match_cells() {
        assert_eq!(AnalysisRow::default().cells().len(), 16);
        assert_eq!(TurnoverRow::default().cells().len(), 10);
    }
}
