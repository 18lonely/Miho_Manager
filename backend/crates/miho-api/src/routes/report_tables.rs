//! Báo cáo dạng bảng (§5.13): Bán hàng, Xuất nhập tồn, Công nợ; mỗi báo cáo có bản xem phân trang và bản xuất Excel
//! dùng chung một hàm lấy số liệu, nên hai bản luôn khớp nhau.
//!
//! - Bán hàng: doanh thu, giá vốn ghi theo ngày giao; hàng trả ghi theo ngày hoàn tất phiếu trả (cùng mốc với bút toán,
//!   xem `journal::post_sales_delivery` / `post_customer_return`). Doanh thu chưa VAT, không gồm phí ship. Hàng trả tính
//!   cho kho / kênh / nhân viên / khách của đơn gốc.
//! - Xuất nhập tồn: theo sổ kho (`stock_moves`) cộng chi phí mua hàng phân bổ vào tồn (không có dòng sổ kho). Nhận chuyển
//!   và đổi tình trạng chỉ dời tồn trong cùng kho nên không tính là nhập / xuất. Hàng đang chuyển thuộc kho đích.
//! - Công nợ: đầu kỳ, tăng, giảm, cuối kỳ theo ngày chứng từ; tuổi nợ và quá hạn là số hiện tại (theo khoản còn mở).

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::debt::aging_bucket;
use miho_core::metrics::{change_percent, Compare};
use miho_core::stock::vn_date;
use miho_core::text::normalize_search;
use miho_core::AppError;
use rust_decimal::prelude::ToPrimitive;
use rust_decimal::Decimal;
use rust_xlsxwriter::{Format, Workbook, XlsxError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::middleware::hit;
use crate::routes::debts::{aging_bounds, parse_side, push_owner_scope, require_side};
use crate::routes::reports::{check_range, compare_json, compare_range, percent, push_order_scope};
use crate::routes::stock_documents::{push_warehouse_scope, vn_day_start};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/sales", get(sales))
        .route("/sales/export", get(sales_export))
        .route("/inventory", get(inventory))
        .route("/inventory/export", get(inventory_export))
        .route("/debt", get(debt))
        .route("/debt/export", get(debt_export))
}

/// Cắt trang từ danh sách đã tính đủ (dòng tổng cần mọi dòng nên không phân trang ở SQL).
pub fn page_of<T: Serialize>(rows: Vec<T>, page: Option<u32>, page_size: Option<u32>) -> Page<T> {
    let pq = PageQuery { page, page_size };
    let total = rows.len() as i64;
    let items = rows.into_iter().skip(pq.offset() as usize).take(pq.size() as usize).collect();
    Page::new(items, total, &pq)
}

pub fn push_category(qb: &mut QueryBuilder<'_, MySql>, category_id: Option<u64>) {
    if let Some(c) = category_id {
        qb.push(" AND p.category_id IN (WITH RECURSIVE c AS (SELECT id FROM product_categories WHERE id = ")
            .push_bind(c)
            .push(
                " UNION ALL SELECT pc.id FROM product_categories pc JOIN c ON pc.parent_id = c.id) SELECT id FROM c)",
            );
    }
}

// ---------------------------------------------------------------- xuất Excel

pub enum Cell {
    Text(String),
    Num(Decimal),
    Empty,
}

impl From<Option<Decimal>> for Cell {
    fn from(v: Option<Decimal>) -> Self {
        v.map_or(Cell::Empty, Cell::Num)
    }
}

/// Một sheet: dòng tên báo cáo kèm kỳ, dòng tiêu đề cột, các dòng số liệu, dòng tổng cuối cùng (in đậm).
pub fn build_xlsx(title: &str, columns: &[String], rows: &[Vec<Cell>], totals: &[Cell]) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let bold = Format::new().set_bold();
    let num = Format::new().set_num_format("#,##0.##");
    let bold_num = Format::new().set_bold().set_num_format("#,##0.##");
    let ws = wb.add_worksheet();
    ws.write_string_with_format(0, 0, title, &bold)?;
    for (i, c) in columns.iter().enumerate() {
        ws.set_column_width(i as u16, (c.chars().count() as f64 + 4.0).max(16.0))?;
        ws.write_string_with_format(2, i as u16, c, &bold)?;
    }
    ws.set_freeze_panes(3, 0)?;
    let total_row = rows.len();
    for (r, row) in rows.iter().map(Vec::as_slice).chain([totals]).enumerate() {
        let is_total = r == total_row;
        for (c, cell) in row.iter().enumerate() {
            let (r, c) = (r as u32 + 3, c as u16);
            match cell {
                Cell::Text(s) if is_total => ws.write_string_with_format(r, c, s, &bold)?,
                Cell::Text(s) => ws.write_string(r, c, s)?,
                Cell::Num(v) => ws.write_number_with_format(
                    r,
                    c,
                    v.to_f64().unwrap_or_default(),
                    if is_total { &bold_num } else { &num },
                )?,
                Cell::Empty => ws,
            };
        }
    }
    wb.save_to_buffer()
}

pub fn xlsx_response(
    name: &str,
    from: NaiveDate,
    to: NaiveDate,
    bytes: Result<Vec<u8>, XlsxError>,
) -> ApiResult<Response> {
    let bytes = bytes.map_err(|e| AppError::Internal(anyhow::anyhow!("tạo file Excel: {e}")))?;
    let file = format!("{name}-{}-{}.xlsx", from.format("%Y%m%d"), to.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{file}\"")),
        ],
        bytes,
    )
        .into_response())
}

pub async fn limit_export(state: &AppState, user: &AuthUser) -> ApiResult<()> {
    let limit = state.rate.read().await.export_per_min;
    Ok(hit(state, &format!("rl:export:{}", user.id), limit, 60_000).await?)
}

pub fn period_label(from: NaiveDate, to: NaiveDate) -> String {
    format!("từ {} đến {}", from.format("%d/%m/%Y"), to.format("%d/%m/%Y"))
}

/// Tên kỳ so sánh trên tiêu đề file Excel; rỗng khi không so sánh.
pub fn compare_label(range: Option<(NaiveDate, NaiveDate)>) -> String {
    range.map_or_else(String::new, |(from, to)| format!(", so với {}", period_label(from, to)))
}

pub fn titles(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------- bán hàng

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum SalesGroup {
    Product,
    Category,
    Channel,
    Salesperson,
    Customer,
    Day,
    Month,
}

impl SalesGroup {
    /// (khoá nhóm; bảng lấy tên; cột mã; cột tên). `{variant}` và `{at}` thay theo từng nhánh bán / trả.
    fn sql(self) -> (&'static str, &'static str, &'static str, &'static str) {
        match self {
            Self::Product => ("{variant}", "LEFT JOIN product_variants x ON x.id = t.k", "x.sku", "x.name"),
            Self::Category => {
                ("COALESCE(p.category_id, 0)", "LEFT JOIN product_categories x ON x.id = t.k", "x.code", "x.name")
            }
            Self::Channel => ("so.channel_id", "LEFT JOIN sales_channels x ON x.id = t.k", "x.code", "x.name"),
            Self::Salesperson => ("so.salesperson_id", "LEFT JOIN users x ON x.id = t.k", "x.username", "x.full_name"),
            Self::Customer => ("so.customer_id", "LEFT JOIN partners x ON x.id = t.k", "x.code", "x.name"),
            Self::Day => {
                ("CAST(DATE_FORMAT({at} + INTERVAL 7 HOUR, '%Y%m%d') AS UNSIGNED)", "", "CAST(NULL AS CHAR)", "NULL")
            }
            Self::Month => {
                ("CAST(DATE_FORMAT({at} + INTERVAL 7 HOUR, '%Y%m') AS UNSIGNED)", "", "CAST(NULL AS CHAR)", "NULL")
            }
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Product => "Sản phẩm",
            Self::Category => "Danh mục",
            Self::Channel => "Kênh bán",
            Self::Salesperson => "Nhân viên",
            Self::Customer => "Khách hàng",
            Self::Day => "Ngày",
            Self::Month => "Tháng",
        }
    }

    fn by_time(self) -> bool {
        matches!(self, Self::Day | Self::Month)
    }

    /// Tên dòng khi không có bảng tên (ngày, tháng) hoặc nhóm trống.
    fn fallback_name(self, key: u64) -> String {
        match self {
            Self::Day => format!("{:02}/{:02}/{}", key % 100, key / 100 % 100, key / 10_000),
            Self::Month => format!("{:02}/{}", key % 100, key / 100),
            _ => "(Chưa phân loại)".into(),
        }
    }
}

#[derive(Deserialize, Clone)]
struct SalesQuery {
    from: NaiveDate,
    to: NaiveDate,
    group_by: SalesGroup,
    compare: Option<Compare>,
    warehouse_id: Option<u64>,
    channel_id: Option<u64>,
    salesperson_id: Option<u64>,
    category_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Số của kỳ so sánh; lãi gộp chỉ có khi được xem giá vốn.
#[derive(Serialize, Clone, Debug, PartialEq)]
struct SalesPrevious {
    net_revenue: Decimal,
    gross_profit: Option<Decimal>,
    net_revenue_change: Option<Decimal>,
    gross_profit_change: Option<Decimal>,
}

/// Một dòng báo cáo bán hàng; giá vốn, lãi gộp chỉ có khi được xem giá vốn.
#[derive(Serialize, Default, Clone)]
struct SalesRow {
    key: u64,
    code: Option<String>,
    name: String,
    orders: i64,
    qty: Decimal,
    revenue: Decimal,
    returned_qty: Decimal,
    returned_revenue: Decimal,
    net_revenue: Decimal,
    cogs: Option<Decimal>,
    gross_profit: Option<Decimal>,
    gross_margin: Option<Decimal>,
    /// Trống khi không so sánh, và ở từng dòng khi nhóm theo ngày / tháng (chỉ so sánh dòng tổng).
    previous: Option<SalesPrevious>,
}

impl SalesRow {
    fn compare_with(&mut self, before: &Self) {
        self.previous = Some(SalesPrevious {
            net_revenue: before.net_revenue,
            gross_profit: before.gross_profit,
            net_revenue_change: change_percent(self.net_revenue, before.net_revenue),
            gross_profit_change: self.gross_profit.zip(before.gross_profit).and_then(|(a, b)| change_percent(a, b)),
        });
    }

    /// Tính các cột suy ra; `cogs` là giá vốn sau khi trừ hàng trả.
    fn finish(mut self, cogs: Option<Decimal>) -> Self {
        self.net_revenue = self.revenue - self.returned_revenue;
        self.cogs = cogs;
        self.gross_profit = cogs.map(|c| self.net_revenue - c);
        self.gross_margin = self.gross_profit.and_then(|g| percent(g, self.net_revenue));
        self
    }

    fn cells(&self) -> Vec<Cell> {
        vec![
            self.code.clone().map_or(Cell::Empty, Cell::Text),
            Cell::Text(self.name.clone()),
            Cell::Num(self.orders.into()),
            Cell::Num(self.qty),
            Cell::Num(self.revenue),
            Cell::Num(self.returned_qty),
            Cell::Num(self.returned_revenue),
            Cell::Num(self.net_revenue),
            self.cogs.into(),
            self.gross_profit.into(),
            self.gross_margin.into(),
        ]
    }
}

/// Ba nguồn: dòng đơn đã giao, dòng hàng khách trả, giá vốn phiếu nhập hoàn. Trả các dòng nhóm và dòng tổng.
async fn sales_data(db: &MySqlPool, user: &AuthUser, q: &SalesQuery) -> ApiResult<(Vec<SalesRow>, SalesRow)> {
    check_range(q.from, q.to)?;
    let (start, end) = (vn_day_start(q.from), vn_day_start(q.to + Duration::days(1)));
    let (key, join, code, name) = q.group_by.sql();
    let branches = [
        (
            "l.variant_id",
            "so.delivered_at",
            "so.id AS order_id, l.base_qty AS qty, l.taxable_amount AS revenue, l.cogs_amount AS cogs,
             0 AS returned_qty, 0 AS returned_revenue",
            "sales_orders so JOIN sales_order_lines l ON l.order_id = so.id",
            "",
        ),
        (
            "l.variant_id",
            "r.completed_at",
            "NULL, 0, 0, 0, l.qty * l.factor, l.line_total - l.tax_amount",
            "return_orders r JOIN sales_orders so ON so.id = r.origin_id
               JOIN return_order_lines l ON l.return_id = r.id AND l.direction = 'IN'",
            " AND r.origin_type = 'SO' AND r.status = 'COMPLETED'",
        ),
        (
            "l.variant_id",
            "r.completed_at",
            "NULL, 0, 0, -l.total_cost, 0, 0",
            "return_orders r JOIN sales_orders so ON so.id = r.origin_id
               JOIN stock_document_lines l ON l.document_id = r.stock_document_id",
            " AND r.origin_type = 'SO' AND r.status = 'COMPLETED'",
        ),
    ];
    let mut t = QueryBuilder::<MySql>::new("");
    let push_union = |qb: &mut QueryBuilder<'_, MySql>| {
        for (i, (variant, at, cols, from, cond)) in branches.iter().enumerate() {
            if i > 0 {
                qb.push(" UNION ALL ");
            }
            let key = key.replace("{variant}", variant).replace("{at}", at);
            qb.push(format!(
                "SELECT {key} AS k, {cols} FROM {from} JOIN product_variants v ON v.id = {variant}
                   JOIN products p ON p.id = v.product_id WHERE {at} >= "
            ))
            .push_bind(start)
            .push(format!(" AND {at} < "))
            .push_bind(end)
            .push(cond);
            push_order_scope(qb, user);
            for (col, value) in [
                ("so.warehouse_id", q.warehouse_id),
                ("so.channel_id", q.channel_id),
                ("so.salesperson_id", q.salesperson_id),
            ] {
                if let Some(id) = value {
                    qb.push(format!(" AND {col} = ")).push_bind(id);
                }
            }
            push_category(qb, q.category_id);
        }
    };
    t.push(format!(
        "SELECT CAST(t.k AS UNSIGNED), MAX({code}), MAX({name}), COUNT(DISTINCT t.order_id), SUM(t.qty), SUM(t.revenue), SUM(t.cogs),
                SUM(t.returned_qty), SUM(t.returned_revenue) FROM ("
    ));
    push_union(&mut t);
    t.push(format!(") t {join} GROUP BY t.k"));
    type Raw = (u64, Option<String>, Option<String>, i64, Decimal, Decimal, Decimal, Decimal, Decimal);
    let raw: Vec<Raw> = t.build_query_as().fetch_all(db).await?;

    // Một đơn có thể nằm ở nhiều nhóm (sản phẩm, danh mục) nên số đơn của dòng tổng phải đếm riêng.
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(DISTINCT t.order_id) FROM (");
    push_union(&mut c);
    c.push(") t");
    let (orders,): (i64,) = c.build_query_as().fetch_one(db).await?;

    let show_cost = user.can("sales.order.view_cost");
    let mut total = SalesRow { name: "Tổng cộng".into(), orders, ..Default::default() };
    let mut total_cogs = Decimal::ZERO;
    let mut rows: Vec<SalesRow> = raw
        .into_iter()
        .map(|(key, code, name, orders, qty, revenue, cogs, returned_qty, returned_revenue)| {
            total.qty += qty;
            total.revenue += revenue;
            total.returned_qty += returned_qty;
            total.returned_revenue += returned_revenue;
            total_cogs += cogs;
            let name = name.unwrap_or_else(|| q.group_by.fallback_name(key));
            SalesRow { key, code, name, orders, qty, revenue, returned_qty, returned_revenue, ..Default::default() }
                .finish(show_cost.then_some(cogs))
        })
        .collect();
    if q.group_by.by_time() {
        rows.sort_by_key(|r| r.key);
    } else {
        rows.sort_by(|a, b| b.net_revenue.cmp(&a.net_revenue).then_with(|| a.key.cmp(&b.key)));
    }
    Ok((rows, total.finish(show_cost.then_some(total_cogs))))
}

/// Ghép số kỳ trước vào từng dòng; nhóm chỉ có ở kỳ trước thành dòng mới với số kỳ này bằng 0 nên cột kỳ trước cộng đủ tổng.
fn merge_sales(rows: &mut Vec<SalesRow>, before: Vec<SalesRow>, show_cost: bool) {
    let mut map: HashMap<u64, SalesRow> = before.into_iter().map(|r| (r.key, r)).collect();
    let none = || SalesRow::default().finish(show_cost.then_some(Decimal::ZERO));
    for r in rows.iter_mut() {
        let b = map.remove(&r.key).unwrap_or_else(none);
        r.compare_with(&b);
    }
    let mut gone: Vec<SalesRow> = map.into_values().collect();
    gone.sort_by(|a, b| b.net_revenue.cmp(&a.net_revenue).then(a.key.cmp(&b.key)));
    rows.extend(gone.into_iter().map(|b| {
        let mut r = SalesRow { key: b.key, code: b.code.clone(), name: b.name.clone(), ..none() };
        r.compare_with(&b);
        r
    }));
}

type DateRange = (NaiveDate, NaiveDate);

/// Số liệu báo cáo Bán hàng kèm kỳ so sánh (nếu có).
async fn sales_compared(
    db: &MySqlPool,
    user: &AuthUser,
    q: &SalesQuery,
) -> ApiResult<(Vec<SalesRow>, SalesRow, Option<DateRange>)> {
    let range = compare_range(q.compare, q.from, q.to)?;
    let (mut rows, mut total) = sales_data(db, user, q).await?;
    if let Some((from, to)) = range {
        let (before, before_total) = sales_data(db, user, &SalesQuery { from, to, ..q.clone() }).await?;
        total.compare_with(&before_total);
        if !q.group_by.by_time() {
            merge_sales(&mut rows, before, user.can("sales.order.view_cost"));
        }
    }
    Ok((rows, total, range))
}

/// Bán hàng thuần theo SKU (đã trừ hàng trả), cho báo cáo chỉ số tồn kho.
pub struct ProductSale {
    pub variant_id: u64,
    pub sku: String,
    pub name: String,
    pub qty: Decimal,
    pub revenue: Decimal,
    pub cogs: Decimal,
}

/// Cùng số liệu với báo cáo Bán hàng nhóm theo sản phẩm. Người gọi phải có quyền xem giá vốn (không thì giá vốn bằng 0).
pub async fn product_sales(
    db: &MySqlPool,
    user: &AuthUser,
    from: NaiveDate,
    to: NaiveDate,
    warehouse_id: Option<u64>,
    category_id: Option<u64>,
) -> ApiResult<Vec<ProductSale>> {
    let q = SalesQuery {
        from,
        to,
        group_by: SalesGroup::Product,
        compare: None,
        warehouse_id,
        channel_id: None,
        salesperson_id: None,
        category_id,
        page: None,
        page_size: None,
    };
    let (rows, _) = sales_data(db, user, &q).await?;
    Ok(rows
        .into_iter()
        .map(|r| ProductSale {
            variant_id: r.key,
            sku: r.code.unwrap_or_default(),
            name: r.name,
            qty: r.qty - r.returned_qty,
            revenue: r.net_revenue,
            cogs: r.cogs.unwrap_or_default(),
        })
        .collect())
}

/// Doanh thu thuần, lãi gộp theo nhân viên phụ trách, cho báo cáo hiệu suất.
pub struct StaffSale {
    pub user_id: u64,
    pub net_revenue: Decimal,
    pub gross_profit: Option<Decimal>,
}

/// Cùng số liệu với báo cáo Bán hàng nhóm theo nhân viên; lãi gộp chỉ có khi được xem giá vốn.
pub async fn staff_sales(db: &MySqlPool, user: &AuthUser, from: NaiveDate, to: NaiveDate) -> ApiResult<Vec<StaffSale>> {
    let q = SalesQuery {
        from,
        to,
        group_by: SalesGroup::Salesperson,
        compare: None,
        warehouse_id: None,
        channel_id: None,
        salesperson_id: None,
        category_id: None,
        page: None,
        page_size: None,
    };
    let (rows, _) = sales_data(db, user, &q).await?;
    Ok(rows
        .into_iter()
        .map(|r| StaffSale { user_id: r.key, net_revenue: r.net_revenue, gross_profit: r.gross_profit })
        .collect())
}

async fn sales(State(state): State<AppState>, user: AuthUser, Query(q): Query<SalesQuery>) -> ApiResult<Json<Value>> {
    user.require("report.sales.view")?;
    let (rows, totals, range) = sales_compared(&state.db, &user, &q).await?;
    Ok(Json(json!({
        "page": page_of(rows, q.page, q.page_size), "totals": totals, "compare": compare_json(range),
    })))
}

async fn sales_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SalesQuery>,
) -> ApiResult<Response> {
    user.require("report.sales.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals, range) = sales_compared(&state.db, &user, &q).await?;
    let mut columns = titles(&[
        "Mã",
        q.group_by.title(),
        "Số đơn",
        "SL bán",
        "Doanh thu",
        "SL trả",
        "Hàng trả lại",
        "Doanh thu thuần",
        "Giá vốn",
        "Lãi gộp",
        "Biên lãi gộp (%)",
    ]);
    let show_cost = user.can("sales.order.view_cost");
    if !show_cost {
        columns.truncate(8);
    }
    if range.is_some() {
        columns.extend(titles(&["Doanh thu thuần kỳ trước", "Doanh thu tăng / giảm (%)"]));
        if show_cost {
            columns.extend(titles(&["Lãi gộp kỳ trước", "Lãi gộp tăng / giảm (%)"]));
        }
    }
    let line = |r: &SalesRow| -> Vec<Cell> {
        let mut cells = r.cells();
        if !show_cost {
            cells.truncate(8);
        }
        if range.is_some() {
            let p = r.previous.as_ref();
            cells.extend([p.map(|p| p.net_revenue).into(), p.and_then(|p| p.net_revenue_change).into()]);
            if show_cost {
                cells.extend([p.and_then(|p| p.gross_profit).into(), p.and_then(|p| p.gross_profit_change).into()]);
            }
        }
        cells
    };
    let (rows, totals): (Vec<Vec<Cell>>, Vec<Cell>) = (rows.iter().map(line).collect(), line(&totals));
    let title = format!(
        "Báo cáo bán hàng theo {} {}{}",
        q.group_by.title().to_lowercase(),
        period_label(q.from, q.to),
        compare_label(range)
    );
    xlsx_response("bao-cao-ban-hang", q.from, q.to, build_xlsx(&title, &columns, &rows, &totals))
}

// ---------------------------------------------------------------- xuất nhập tồn

#[derive(Deserialize)]
struct InventoryQuery {
    from: NaiveDate,
    to: NaiveDate,
    q: Option<String>,
    warehouse_id: Option<u64>,
    category_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow, Serialize)]
struct InventoryRow {
    variant_id: u64,
    warehouse_id: u64,
    sku: String,
    variant_name: String,
    unit_name: String,
    warehouse_name: String,
    #[sqlx(flatten)]
    #[serde(flatten)]
    amounts: StockAmounts,
}

/// Số lượng và giá trị đầu kỳ, nhập, xuất, cuối kỳ; giá trị bỏ trống khi không được xem giá trị tồn.
#[derive(sqlx::FromRow, Serialize, Default, Clone)]
struct StockAmounts {
    opening_qty: Decimal,
    in_qty: Decimal,
    out_qty: Decimal,
    #[sqlx(default)]
    closing_qty: Decimal,
    opening_value: Option<Decimal>,
    in_value: Option<Decimal>,
    out_value: Option<Decimal>,
    #[sqlx(default)]
    closing_value: Option<Decimal>,
}

impl StockAmounts {
    fn close(&mut self) {
        self.closing_qty = self.opening_qty + self.in_qty - self.out_qty;
        self.closing_value = match (self.opening_value, self.in_value, self.out_value) {
            (Some(o), Some(i), Some(x)) => Some(o + i - x),
            _ => None,
        };
    }

    fn is_empty(&self) -> bool {
        [
            Some(self.opening_qty),
            Some(self.in_qty),
            Some(self.out_qty),
            self.opening_value,
            self.in_value,
            self.out_value,
        ]
        .into_iter()
        .flatten()
        .all(|v| v.is_zero())
    }

    fn add(&mut self, o: &Self) {
        let sum = |a: Option<Decimal>, b: Option<Decimal>| b.map(|b| a.unwrap_or_default() + b);
        self.opening_qty += o.opening_qty;
        self.in_qty += o.in_qty;
        self.out_qty += o.out_qty;
        self.opening_value = sum(self.opening_value, o.opening_value);
        self.in_value = sum(self.in_value, o.in_value);
        self.out_value = sum(self.out_value, o.out_value);
        self.close();
    }

    fn cells(&self, show_value: bool) -> Vec<Cell> {
        [
            (self.opening_qty, self.opening_value),
            (self.in_qty, self.in_value),
            (self.out_qty, self.out_value),
            (self.closing_qty, self.closing_value),
        ]
        .into_iter()
        .flat_map(|(qty, value)| [Some(Cell::Num(qty)), show_value.then(|| value.into())])
        .flatten()
        .collect()
    }
}

/// Phát sinh kho tới hết kỳ của từng SKU × kho. Chi phí mua hàng vào tồn ghi ở ngày phiếu chi phí, gỡ ra ở ngày huỷ.
async fn inventory_data(
    db: &MySqlPool,
    user: &AuthUser,
    q: &InventoryQuery,
) -> ApiResult<(Vec<InventoryRow>, StockAmounts)> {
    check_range(q.from, q.to)?;
    let (start, end): (DateTime<Utc>, DateTime<Utc>) = (vn_day_start(q.from), vn_day_start(q.to + Duration::days(1)));
    let show_value = user.can("inventory.stock.view_value");

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT t.variant_id, t.warehouse_id, v.sku, v.name AS variant_name, u.name AS unit_name, w.name AS warehouse_name,
                SUM(t.opening_qty) AS opening_qty, SUM(t.in_qty) AS in_qty, SUM(t.out_qty) AS out_qty,
                SUM(t.opening_value) AS opening_value, SUM(t.in_value) AS in_value, SUM(t.out_value) AS out_value
           FROM (SELECT m.variant_id, m.warehouse_id",
    );
    for (cond, expr, alias) in [
        ("<", "m.qty_in - m.qty_out", "opening_qty"),
        (">=", "m.qty_in", "in_qty"),
        (">=", "m.qty_out", "out_qty"),
        ("<", "m.value_in - m.value_out", "opening_value"),
        (">=", "m.value_in", "in_value"),
        (">=", "m.value_out", "out_value"),
    ] {
        qb.push(format!(", SUM(CASE WHEN m.move_date {cond} ")).push_bind(start);
        qb.push(format!(" THEN {expr} ELSE 0 END) AS {alias}"));
    }
    qb.push(
        " FROM stock_moves m JOIN stock_document_lines l ON l.id = m.document_line_id
            JOIN stock_documents d ON d.id = l.document_id
           WHERE d.doc_type NOT IN ('TRANSFER_IN', 'STATUS_CHANGE') AND m.move_date < ",
    )
    .push_bind(end);
    push_warehouse_scope(&mut qb, user, "m.warehouse_id");
    if let Some(w) = q.warehouse_id {
        qb.push(" AND m.warehouse_id = ").push_bind(w);
    }
    qb.push(" GROUP BY m.variant_id, m.warehouse_id");
    for (sign, date, status) in [
        ("", "lc.cost_date", "lc.status IN ('POSTED', 'CANCELLED')"),
        ("-", "DATE(lc.cancelled_at + INTERVAL 7 HOUR)", "lc.status = 'CANCELLED'"),
    ] {
        qb.push(format!(
            " UNION ALL SELECT l.variant_id, d.warehouse_id, 0, 0, 0,
                    CASE WHEN {date} < "
        ))
        .push_bind(q.from)
        .push(format!(" THEN {sign}a.amount_to_inventory ELSE 0 END, CASE WHEN {date} >= "))
        .push_bind(q.from)
        .push(format!(
            " THEN {sign}a.amount_to_inventory ELSE 0 END, 0
               FROM landed_costs lc JOIN landed_cost_allocations a ON a.landed_cost_id = lc.id
               JOIN stock_document_lines l ON l.id = a.receipt_line_id JOIN stock_documents d ON d.id = l.document_id
              WHERE {status} AND {date} <= "
        ))
        .push_bind(q.to);
        push_warehouse_scope(&mut qb, user, "d.warehouse_id");
        if let Some(w) = q.warehouse_id {
            qb.push(" AND d.warehouse_id = ").push_bind(w);
        }
    }
    qb.push(
        ") t JOIN product_variants v ON v.id = t.variant_id JOIN products p ON p.id = v.product_id
             JOIN units u ON u.id = p.base_unit_id JOIN warehouses w ON w.id = t.warehouse_id WHERE 1 = 1",
    );
    push_category(&mut qb, q.category_id);
    if let Some(s) = non_empty(q.q.as_deref()) {
        qb.push(" AND (v.search_text LIKE ")
            .push_bind(like_pattern(&normalize_search(s)))
            .push(" OR v.barcode = ")
            .push_bind(s.to_string())
            .push(")");
    }
    qb.push(" GROUP BY t.variant_id, t.warehouse_id, v.sku, v.name, u.name, w.name, w.code ORDER BY v.sku, w.code");
    let mut rows: Vec<InventoryRow> = qb.build_query_as().fetch_all(db).await?;
    let mut total = StockAmounts::default();
    for r in rows.iter_mut() {
        if !show_value {
            (r.amounts.opening_value, r.amounts.in_value, r.amounts.out_value) = (None, None, None);
        }
        r.amounts.close();
    }
    rows.retain(|r| !r.amounts.is_empty());
    rows.iter().for_each(|r| total.add(&r.amounts));
    Ok((rows, total))
}

async fn inventory(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<InventoryQuery>,
) -> ApiResult<Json<Value>> {
    user.require("report.inventory.view")?;
    let (rows, totals) = inventory_data(&state.db, &user, &q).await?;
    Ok(Json(json!({ "page": page_of(rows, q.page, q.page_size), "totals": totals })))
}

async fn inventory_export(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<InventoryQuery>,
) -> ApiResult<Response> {
    user.require("report.inventory.export")?;
    limit_export(&state, &user).await?;
    let (rows, totals) = inventory_data(&state.db, &user, &q).await?;
    let show_value = user.can("inventory.stock.view_value");
    let mut columns = titles(&["SKU", "Tên hàng", "ĐVT", "Kho"]);
    for name in ["Tồn đầu", "Nhập", "Xuất", "Tồn cuối"] {
        columns.push(format!("{name} (SL)"));
        if show_value {
            columns.push(format!("{name} (giá trị)"));
        }
    }
    let line = |head: [&str; 4], a: &StockAmounts| -> Vec<Cell> {
        head.into_iter().map(|s| Cell::Text(s.to_string())).chain(a.cells(show_value)).collect()
    };
    let cells: Vec<Vec<Cell>> =
        rows.iter().map(|r| line([&r.sku, &r.variant_name, &r.unit_name, &r.warehouse_name], &r.amounts)).collect();
    let title = format!("Báo cáo xuất nhập tồn {}", period_label(q.from, q.to));
    let bytes = build_xlsx(&title, &columns, &cells, &line(["", "Tổng cộng", "", ""], &totals));
    xlsx_response("xuat-nhap-ton", q.from, q.to, bytes)
}

// ---------------------------------------------------------------- công nợ

#[derive(Deserialize)]
struct DebtQuery {
    /// AR (phải thu) | AP (phải trả)
    side: String,
    from: NaiveDate,
    to: NaiveDate,
    q: Option<String>,
    owner_user_id: Option<u64>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow, Serialize, Default)]
struct DebtRow {
    partner_id: u64,
    code: String,
    name: String,
    owner_name: Option<String>,
    opening: Decimal,
    increase: Decimal,
    decrease: Decimal,
    #[sqlx(skip)]
    closing: Decimal,
    /// Khoản còn mở đã quá hạn tính tới hôm nay.
    #[sqlx(skip)]
    overdue: Decimal,
    /// Khoản còn mở hiện tại theo nhóm tuổi nợ (`aging_bounds`).
    #[sqlx(skip)]
    aging: Vec<Decimal>,
}

impl DebtRow {
    fn cells(&self) -> Vec<Cell> {
        [
            Cell::Text(self.code.clone()),
            Cell::Text(self.name.clone()),
            self.owner_name.clone().map_or(Cell::Empty, Cell::Text),
        ]
        .into_iter()
        .chain([self.opening, self.increase, self.decrease, self.closing, self.overdue].map(Cell::Num))
        .chain(self.aging.iter().map(|v| Cell::Num(*v)))
        .collect()
    }
}

/// Tên các nhóm tuổi nợ theo mốc cấu hình, cùng thứ tự với `aging_bucket`.
fn aging_titles(bounds: &[i64]) -> Vec<String> {
    let mut out = vec!["Chưa đến hạn".to_string()];
    out.extend(bounds.windows(2).map(|w| format!("Quá hạn {}-{} ngày", w[0] + 1, w[1])));
    out.push(format!("Quá hạn trên {} ngày", bounds.last().copied().unwrap_or(0)));
    out
}

async fn debt_data(
    db: &MySqlPool,
    user: &AuthUser,
    q: &DebtQuery,
    bounds: &[i64],
    today: NaiveDate,
) -> ApiResult<(Vec<DebtRow>, DebtRow)> {
    check_range(q.from, q.to)?;
    let side = parse_side(&q.side)?;
    let (up, down) = if side == "AR" { ("debit", "credit") } else { ("credit", "debit") };
    let push_where = |qb: &mut QueryBuilder<'_, MySql>| {
        qb.push(" WHERE e.side = ").push_bind(side);
        push_owner_scope(qb, user, side);
        if let Some(id) = q.owner_user_id {
            qb.push(" AND p.owner_user_id = ").push_bind(id);
        }
        if let Some(s) = non_empty(q.q.as_deref()) {
            qb.push(" AND p.search_text LIKE ").push_bind(like_pattern(&normalize_search(s)));
        }
    };

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT p.id AS partner_id, p.code, p.name, MAX(ow.full_name) AS owner_name,
                SUM(CASE WHEN e.doc_date < ",
    );
    qb.push_bind(q.from).push(format!(" THEN e.{up} - e.{down} ELSE 0 END) AS opening"));
    for (col, alias) in [(up, "increase"), (down, "decrease")] {
        qb.push(", SUM(CASE WHEN e.doc_date BETWEEN ").push_bind(q.from).push(" AND ").push_bind(q.to);
        qb.push(format!(" THEN e.{col} ELSE 0 END) AS `{alias}`"));
    }
    qb.push(
        " FROM debt_entries e JOIN partners p ON p.id = e.partner_id LEFT JOIN users ow ON ow.id = p.owner_user_id",
    );
    push_where(&mut qb);
    qb.push(" GROUP BY p.id, p.code, p.name");
    let mut rows: Vec<DebtRow> = qb.build_query_as().fetch_all(db).await?;
    for r in rows.iter_mut() {
        r.closing = r.opening + r.increase - r.decrease;
        r.aging = vec![Decimal::ZERO; bounds.len() + 1];
    }

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT e.partner_id, COALESCE(e.due_date, e.doc_date), e.open_amount
           FROM debt_entries e JOIN partners p ON p.id = e.partner_id",
    );
    push_where(&mut qb);
    qb.push(format!(" AND e.open_amount > 0 AND e.{up} > 0"));
    let open: Vec<(u64, NaiveDate, Decimal)> = qb.build_query_as().fetch_all(db).await?;
    let index: HashMap<u64, usize> = rows.iter().enumerate().map(|(i, r)| (r.partner_id, i)).collect();
    for (partner, due, amount) in open {
        // Chứng từ ghi xen giữa hai câu đọc có thể thuộc đối tác chưa có ở câu đầu: lần xem sau sẽ có.
        let Some(r) = index.get(&partner).map(|i| &mut rows[*i]) else { continue };
        let days = (today - due).num_days();
        r.aging[aging_bucket(days, bounds)] += amount;
        if days > 0 {
            r.overdue += amount;
        }
    }

    rows.retain(|r| [r.opening, r.increase, r.decrease].iter().chain(&r.aging).any(|v| !v.is_zero()));
    rows.sort_by(|a, b| b.closing.cmp(&a.closing).then_with(|| a.code.cmp(&b.code)));
    let mut total =
        DebtRow { name: "Tổng cộng".into(), aging: vec![Decimal::ZERO; bounds.len() + 1], ..Default::default() };
    for r in &rows {
        total.opening += r.opening;
        total.increase += r.increase;
        total.decrease += r.decrease;
        total.closing += r.closing;
        total.overdue += r.overdue;
        total.aging.iter_mut().zip(&r.aging).for_each(|(t, v)| *t += *v);
    }
    Ok((rows, total))
}

async fn debt(State(state): State<AppState>, user: AuthUser, Query(q): Query<DebtQuery>) -> ApiResult<Json<Value>> {
    user.require("report.debt.view")?;
    require_side(&user, parse_side(&q.side)?)?;
    let bounds = aging_bounds(&state).await?;
    let today = vn_date(Utc::now());
    let (rows, totals) = debt_data(&state.db, &user, &q, &bounds, today).await?;
    Ok(Json(json!({
        "page": page_of(rows, q.page, q.page_size),
        "totals": totals,
        "aging_titles": aging_titles(&bounds),
        "aging_as_of": today,
    })))
}

async fn debt_export(State(state): State<AppState>, user: AuthUser, Query(q): Query<DebtQuery>) -> ApiResult<Response> {
    user.require("report.debt.export")?;
    let side = parse_side(&q.side)?;
    require_side(&user, side)?;
    limit_export(&state, &user).await?;
    let bounds = aging_bounds(&state).await?;
    let today = vn_date(Utc::now());
    let (rows, totals) = debt_data(&state.db, &user, &q, &bounds, today).await?;
    let mut columns =
        titles(&["Mã", "Đối tác", "NV phụ trách", "Đầu kỳ", "Tăng trong kỳ", "Giảm trong kỳ", "Cuối kỳ", "Quá hạn"]);
    columns.extend(aging_titles(&bounds));
    let cells: Vec<Vec<Cell>> = rows.iter().map(DebtRow::cells).collect();
    let (label, file) =
        if side == "AR" { ("phải thu", "cong-no-phai-thu") } else { ("phải trả", "cong-no-phai-tra") };
    let title = format!(
        "Báo cáo công nợ {label} {} (tuổi nợ tính đến {})",
        period_label(q.from, q.to),
        today.format("%d/%m/%Y")
    );
    xlsx_response(file, q.from, q.to, build_xlsx(&title, &columns, &cells, &totals.cells()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use calamine::{Data, Reader, Xlsx};

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn sales_row_net_and_margin() {
        let r = SalesRow { revenue: d(1000), returned_revenue: d(200), ..Default::default() };
        let seen = r.clone().finish(Some(d(600)));
        assert_eq!((seen.net_revenue, seen.gross_profit, seen.gross_margin), (d(800), Some(d(200)), Some(d(25))));
        let hidden = r.finish(None);
        assert_eq!((hidden.cogs, hidden.gross_profit, hidden.gross_margin), (None, None, None));
    }

    #[test]
    fn merge_keeps_groups_only_sold_before() {
        let row = |key: u64, revenue: i64, cogs: i64| {
            SalesRow { key, name: format!("N{key}"), revenue: d(revenue), ..Default::default() }.finish(Some(d(cogs)))
        };
        let mut rows = vec![row(1, 150, 50), row(2, 40, 30)];
        merge_sales(&mut rows, vec![row(1, 100, 80), row(3, 70, 20)], true);
        let p: Vec<_> = rows.iter().map(|r| (r.key, r.net_revenue, r.previous.clone().unwrap())).collect();
        assert_eq!((p[0].2.net_revenue, p[0].2.net_revenue_change), (d(100), Some(d(50))));
        // Lãi gộp 100 so với 20.
        assert_eq!((p[0].2.gross_profit, p[0].2.gross_profit_change), (Some(d(20)), Some(d(400))));
        assert_eq!((p[1].2.net_revenue, p[1].2.net_revenue_change), (d(0), None));
        assert_eq!((p[2].0, p[2].1, p[2].2.net_revenue, p[2].2.net_revenue_change), (3, d(0), d(70), Some(d(-100))));
        assert_eq!(p.iter().map(|x| x.2.net_revenue).sum::<Decimal>(), d(170));
    }

    #[test]
    fn time_group_names() {
        assert_eq!(SalesGroup::Day.fallback_name(20261209), "09/12/2026");
        assert_eq!(SalesGroup::Month.fallback_name(202612), "12/2026");
    }

    #[test]
    fn aging_titles_match_buckets() {
        let bounds = [0, 30, 60, 90];
        let t = aging_titles(&bounds);
        assert_eq!(t.len(), bounds.len() + 1);
        assert_eq!(t[aging_bucket(0, &bounds)], "Chưa đến hạn");
        assert_eq!(t[aging_bucket(30, &bounds)], "Quá hạn 1-30 ngày");
        assert_eq!(t[aging_bucket(31, &bounds)], "Quá hạn 31-60 ngày");
        assert_eq!(t[aging_bucket(91, &bounds)], "Quá hạn trên 90 ngày");
    }

    #[test]
    fn stock_amounts_close_and_hide_value() {
        let row = StockAmounts {
            opening_qty: d(5),
            in_qty: d(10),
            out_qty: d(3),
            opening_value: Some(d(50)),
            in_value: Some(d(100)),
            out_value: Some(d(30)),
            ..Default::default()
        };
        let mut total = StockAmounts::default();
        total.add(&row);
        total.add(&row);
        assert_eq!((total.closing_qty, total.closing_value), (d(24), Some(d(240))));
        assert_eq!((row.cells(true).len(), row.cells(false).len()), (8, 4));
    }

    #[test]
    fn xlsx_layout() {
        let rows = vec![vec![Cell::Text("SP1".into()), Cell::Num(d(12))], vec![Cell::Text("SP2".into()), Cell::Empty]];
        let bytes =
            build_xlsx("Báo cáo", &titles(&["Mã", "SL"]), &rows, &[Cell::Text("Tổng".into()), Cell::Num(d(12))])
                .unwrap();
        let mut wb: Xlsx<_> = Xlsx::new(std::io::Cursor::new(bytes)).unwrap();
        let range = wb.worksheet_range_at(0).unwrap().unwrap();
        assert_eq!(range.get_value((2, 1)), Some(&Data::String("SL".into())));
        assert_eq!(range.get_value((3, 1)), Some(&Data::Float(12.0)));
        assert_eq!(range.get_value((5, 0)), Some(&Data::String("Tổng".into())));
    }
}
