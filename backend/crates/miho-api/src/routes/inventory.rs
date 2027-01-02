//! Tồn kho: số dư theo SKU × kho × lô × tình trạng (kèm vị trí, cảnh báo dưới tồn tối thiểu / cận date /
//! hết hạn), thẻ kho, lô còn hàng theo FEFO và serial còn trong kho (cho ô chọn trên phiếu xuất).

use axum::extract::{Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use miho_core::inventory::CostMethod;
use miho_core::stock::{cost_method_at, vn_date};
use miho_core::text::normalize_search;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::AuthUser;
use crate::common::{like_pattern, non_empty, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::files::{thumb_url, VARIANT_IMAGE_FILE_ID_SQL};
use crate::routes::list_export::{self, date, num, opt, stock_status, text, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::stock_documents::{push_warehouse_scope, vn_day_start, warehouse_allowed};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/balances", get(balances))
        .route("/balances/export", get(export))
        .route("/stock-card", get(stock_card))
        .route("/lots", get(lots))
        .route("/serials", get(serials))
}

// ---------------------------------------------------------------- tồn kho

#[derive(Deserialize)]
struct BalanceQuery {
    q: Option<String>,
    warehouse_id: Option<u64>,
    stock_status: Option<String>,
    /// low (dưới tồn tối thiểu) | expiring (cận date) | expired (hết hạn)
    alert: Option<String>,
    #[serde(default)]
    include_zero: bool,
    /// Bộ lọc nâng cao (JSON), xem `list_filter`.
    conditions: Option<String>,
    /// Cột sắp xếp: `cột` tăng dần, `-cột` giảm dần, xem `list_filter::order_by`.
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow)]
struct BalanceRow {
    id: u64,
    variant_id: u64,
    sku: String,
    variant_name: String,
    image_file_id: Option<u64>,
    unit_name: String,
    warehouse_id: u64,
    warehouse_name: String,
    location_code: Option<String>,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    stock_status: String,
    qty_on_hand: Decimal,
    qty_reserved: Decimal,
    min_qty: Option<Decimal>,
    wh_good_qty: Option<Decimal>,
    expiry_warning_days: Option<i32>,
    unit_cost: Option<Decimal>,
}

#[derive(Serialize)]
struct BalanceItem {
    id: u64,
    variant_id: u64,
    sku: String,
    variant_name: String,
    image_thumb_url: Option<String>,
    unit_name: String,
    warehouse_id: u64,
    warehouse_name: String,
    location_code: Option<String>,
    lot_id: Option<u64>,
    lot_no: Option<String>,
    exp_date: Option<NaiveDate>,
    stock_status: String,
    qty_on_hand: Decimal,
    qty_reserved: Decimal,
    qty_available: Decimal,
    min_qty: Option<Decimal>,
    unit_cost: Option<Decimal>,
    value: Option<Decimal>,
    /// LOW | EXPIRING | EXPIRED
    alerts: Vec<&'static str>,
}

/// Tồn hàng Tốt của SKU trong kho (cộng mọi lô) — so với tồn tối thiểu.
pub const WH_GOOD: &str = "(SELECT SUM(b2.qty_on_hand) FROM stock_balances b2
     WHERE b2.variant_id = b.variant_id AND b2.warehouse_id = b.warehouse_id AND b2.stock_status = 'GOOD')";

fn push_balance_filters(
    qb: &mut QueryBuilder<'_, MySql>,
    q: &BalanceQuery,
    user: &AuthUser,
    today: NaiveDate,
) -> Result<(), AppError> {
    qb.push(" WHERE 1 = 1");
    push_warehouse_scope(qb, user, "b.warehouse_id");
    if let Some(s) = non_empty(q.q.as_deref()) {
        qb.push(" AND (v.search_text LIKE ")
            .push_bind(like_pattern(&normalize_search(s)))
            .push(" OR v.barcode = ")
            .push_bind(s.trim().to_string())
            .push(" OR lo.lot_no = ")
            .push_bind(s.trim().to_string())
            .push(")");
    }
    if let Some(w) = q.warehouse_id {
        qb.push(" AND b.warehouse_id = ").push_bind(w);
    }
    if let Some(s) = non_empty(q.stock_status.as_deref()) {
        qb.push(" AND b.stock_status = ").push_bind(s.to_string());
    }
    match q.alert.as_deref() {
        Some("low") => {
            qb.push(format!(
                " AND b.stock_status = 'GOOD' AND ms.min_qty IS NOT NULL AND COALESCE({WH_GOOD}, 0) < ms.min_qty"
            ));
        }
        Some("expiring") => {
            qb.push(" AND b.qty_on_hand > 0 AND lo.exp_date >= ")
                .push_bind(today)
                .push(" AND lo.exp_date <= DATE_ADD(")
                .push_bind(today)
                .push(", INTERVAL COALESCE(p.expiry_warning_days, 0) DAY)");
        }
        Some("expired") => {
            qb.push(" AND b.qty_on_hand > 0 AND lo.exp_date < ").push_bind(today);
        }
        _ => {}
    }
    if !q.include_zero && q.alert.as_deref() != Some("low") {
        qb.push(" AND b.qty_on_hand > 0");
    }
    list_filter::push(qb, "stock-balances", q.conditions.as_deref(), user)
}

/// Đơn giá tồn của dòng số dư `b`: FIFO theo các lớp còn lại (của chính lô nếu có lô); bình quân theo số dư giá trị SKU.
pub fn unit_cost_sql(method: CostMethod) -> &'static str {
    if method == CostMethod::Fifo {
        "(SELECT SUM(cl.qty_remaining * cl.unit_cost) / NULLIF(SUM(cl.qty_remaining), 0) FROM cost_layers cl
           WHERE cl.variant_id = b.variant_id AND cl.qty_remaining > 0 AND (b.lot_id IS NULL OR cl.lot_id = b.lot_id))"
    } else {
        "(SELECT ac.unit_cost FROM avg_costs ac WHERE ac.variant_id = b.variant_id)"
    }
}

const BALANCE_FROM: &str = " FROM stock_balances b
    JOIN product_variants v ON v.id = b.variant_id
    JOIN products p ON p.id = v.product_id
    JOIN units u ON u.id = p.base_unit_id
    JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN lots lo ON lo.id = b.lot_id
    LEFT JOIN variant_locations vl ON vl.variant_id = b.variant_id AND vl.warehouse_id = b.warehouse_id
    LEFT JOIN warehouse_locations loc ON loc.id = vl.location_id
    LEFT JOIN variant_min_stocks ms ON ms.variant_id = b.variant_id AND ms.warehouse_id = b.warehouse_id";

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &BalanceQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<BalanceRow>> {
    let today = vn_date(Utc::now());
    let cost_expr = if !user.can("inventory.stock.view_value") {
        "NULL"
    } else {
        unit_cost_sql(cost_method_at(&state.db, today).await?)
    };
    let mut qb = QueryBuilder::<MySql>::new(format!(
        "SELECT b.id, b.variant_id, v.sku, v.name AS variant_name, {VARIANT_IMAGE_FILE_ID_SQL}, u.name AS unit_name, b.warehouse_id,
                w.name AS warehouse_name, loc.code AS location_code, b.lot_id, lo.lot_no, lo.exp_date, b.stock_status,
                b.qty_on_hand, b.qty_reserved, ms.min_qty, {WH_GOOD} AS wh_good_qty, p.expiry_warning_days,
                CAST({cost_expr} AS DECIMAL(19,4)) AS unit_cost{BALANCE_FROM}"
    ));
    push_balance_filters(&mut qb, q, user, today)?;
    qb.push(list_filter::order_by(
        "stock-balances",
        q.sort.as_deref(),
        user,
        "b.id",
        "v.sku, w.code, lo.exp_date, b.id",
    )?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<BalanceRow>().fetch_all(&state.db).await?)
}

async fn balances(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<BalanceQuery>,
) -> ApiResult<Json<Page<BalanceItem>>> {
    user.require("inventory.stock.view")?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let today = vn_date(Utc::now());

    let mut c = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*){BALANCE_FROM}"));
    push_balance_filters(&mut c, &q, &user, today)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;

    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    let items = rows
        .into_iter()
        .map(|r| {
            let mut alerts = Vec::new();
            if r.stock_status == "GOOD" && r.min_qty.is_some_and(|m| r.wh_good_qty.unwrap_or_default() < m) {
                alerts.push("LOW");
            }
            if let Some(exp) = r.exp_date.filter(|_| r.qty_on_hand > Decimal::ZERO) {
                if exp < today {
                    alerts.push("EXPIRED");
                } else if exp <= today + Duration::days(r.expiry_warning_days.unwrap_or(0).into()) {
                    alerts.push("EXPIRING");
                }
            }
            BalanceItem {
                value: r.unit_cost.map(|c| (c * r.qty_on_hand).round_dp(0)),
                qty_available: r.qty_on_hand - r.qty_reserved,
                id: r.id,
                variant_id: r.variant_id,
                sku: r.sku,
                variant_name: r.variant_name,
                image_thumb_url: r.image_file_id.map(|f| thumb_url(&state, f)),
                unit_name: r.unit_name,
                warehouse_id: r.warehouse_id,
                warehouse_name: r.warehouse_name,
                location_code: r.location_code,
                lot_id: r.lot_id,
                lot_no: r.lot_no,
                exp_date: r.exp_date,
                stock_status: r.stock_status,
                qty_on_hand: r.qty_on_hand,
                qty_reserved: r.qty_reserved,
                min_qty: r.min_qty,
                unit_cost: r.unit_cost,
                alerts,
            }
        })
        .collect();
    Ok(Json(Page::new(items, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<BalanceQuery>) -> ApiResult<Response> {
    let _ = list_export::begin(&state, &user, "inventory.stock").await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                text(r.sku),
                text(r.variant_name),
                text(r.unit_name),
                text(r.warehouse_name),
                opt(r.location_code),
                opt(r.lot_no),
                date(r.exp_date),
                stock_status(&r.stock_status),
                num(Some(r.qty_on_hand)),
                num(Some(r.qty_reserved)),
                num(Some(r.qty_on_hand - r.qty_reserved)),
                num(r.min_qty),
                num(r.unit_cost),
                num(r.unit_cost.map(|c| (c * r.qty_on_hand).round_dp(0))),
            ];
            Line::new(cells)
        })
        .collect();
    let columns = [
        "SKU",
        "Tên hàng",
        "ĐVT",
        "Kho",
        "Vị trí",
        "Số lô",
        "Hạn dùng",
        "Tình trạng",
        "Tồn thực",
        "Đang giữ",
        "Khả dụng",
        "Tồn tối thiểu",
        "Đơn giá tồn",
        "Giá trị tồn",
    ];
    list_export::finish("ton-kho", "Tồn kho", (None, None), &columns, &[8, 9, 10, 13], lines)
}

// ---------------------------------------------------------------- thẻ kho

#[derive(Deserialize)]
struct CardQuery {
    variant_id: u64,
    warehouse_id: Option<u64>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Con trỏ keyset: id dòng cuối trang trước (thẻ kho sắp theo `(move_date, id)` tăng dần).
    after: Option<u64>,
    page_size: Option<u32>,
}

#[derive(sqlx::FromRow)]
struct MoveRow {
    id: u64,
    move_date: DateTime<Utc>,
    document_id: u64,
    code: String,
    doc_type: String,
    source_type: Option<String>,
    reversal_of_code: Option<String>,
    warehouse_name: String,
    lot_no: Option<String>,
    stock_status: String,
    qty_in: Decimal,
    qty_out: Decimal,
    unit_cost: Decimal,
    value_in: Decimal,
    value_out: Decimal,
    note: Option<String>,
}

fn push_card_filters(qb: &mut QueryBuilder<'_, MySql>, q: &CardQuery, user: &AuthUser) {
    qb.push(" WHERE m.variant_id = ").push_bind(q.variant_id);
    if let Some(w) = q.warehouse_id {
        qb.push(" AND m.warehouse_id = ").push_bind(w);
    }
    push_warehouse_scope(qb, user, "m.warehouse_id");
    if let Some(to) = q.to {
        qb.push(" AND m.move_date < ").push_bind(vn_day_start(to) + Duration::days(1));
    }
}

/// Thẻ kho phân trang keyset (§3.5 đặc tả): `after` là id dòng cuối trang trước, `LIMIT n + 1`, không đếm tổng.
/// Tồn luỹ kế đầu trang = tổng phát sinh tới hết dòng con trỏ (tồn đầu kỳ + phát sinh trong kỳ trước con trỏ).
async fn stock_card(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<CardQuery>,
) -> ApiResult<Json<Value>> {
    user.require("inventory.stock.view")?;
    if q.warehouse_id.is_some_and(|w| !warehouse_allowed(&user, w)) {
        return Err(AppError::Forbidden.into());
    }
    let show_value = user.can("inventory.stock.view_value");
    let size = q.page_size.unwrap_or(100).clamp(1, 500);
    let variant: Option<(String, String, String, Option<u64>)> = sqlx::query_as(&format!(
        "SELECT v.sku, v.name, u.name, {VARIANT_IMAGE_FILE_ID_SQL} FROM product_variants v JOIN products p ON p.id = v.product_id
           JOIN units u ON u.id = p.base_unit_id WHERE v.id = ?",
    ))
    .bind(q.variant_id)
    .fetch_optional(&state.db)
    .await?;
    let (sku, name, unit_name, image_file_id) =
        variant.ok_or_else(|| AppError::NotFound("Không tìm thấy SKU".into()))?;
    let image_thumb_url = image_file_id.map(|f| thumb_url(&state, f));

    let cursor: Option<(DateTime<Utc>, u64)> = match q.after {
        Some(id) => {
            let date: Option<DateTime<Utc>> =
                sqlx::query_scalar("SELECT move_date FROM stock_moves WHERE id = ? AND variant_id = ?")
                    .bind(id)
                    .bind(q.variant_id)
                    .fetch_optional(&state.db)
                    .await?;
            let date = date.ok_or_else(|| {
                AppError::business("CURSOR_INVALID", "Con trỏ trang không hợp lệ, hãy tải lại thẻ kho")
            })?;
            Some((date, id))
        }
        None => None,
    };

    // Một lượt quét phát sinh của SKU tới cuối kỳ, mỗi chỉ tiêu (SL, giá trị) lấy 3 số: tồn đầu kỳ, tồn cuối kỳ,
    // tồn tới hết dòng con trỏ. Tham số NULL (không có ngày bắt đầu / con trỏ) làm điều kiện CASE sai, tổng = 0.
    let opening_at = q.from.map(vn_day_start);
    let (cur_date, cur_id) = (cursor.map(|c| c.0), cursor.map(|c| c.1));
    let mut qb = QueryBuilder::<MySql>::new("SELECT ");
    for (i, (expr, ty)) in [("m.qty_in - m.qty_out", "DECIMAL(18,4)"), ("m.value_in - m.value_out", "DECIMAL(19,2)")]
        .into_iter()
        .enumerate()
    {
        if i > 0 {
            qb.push(", ");
        }
        qb.push("CAST(COALESCE(SUM(CASE WHEN m.move_date < ").push_bind(opening_at);
        qb.push(format!(" THEN {expr} END), 0) AS {ty}), CAST(COALESCE(SUM({expr}), 0) AS {ty}),"));
        qb.push(" CAST(COALESCE(SUM(CASE WHEN m.move_date < ").push_bind(cur_date);
        qb.push(" OR (m.move_date = ").push_bind(cur_date).push(" AND m.id <= ").push_bind(cur_id);
        qb.push(format!(") THEN {expr} END), 0) AS {ty})"));
    }
    qb.push(" FROM stock_moves m");
    push_card_filters(&mut qb, &q, &user);
    let (opening_qty, closing_qty, start_qty, opening_value, closing_value, start_value) =
        qb.build_query_as::<(Decimal, Decimal, Decimal, Decimal, Decimal, Decimal)>().fetch_one(&state.db).await?;
    let (mut qty, mut value) = if cursor.is_some() { (start_qty, start_value) } else { (opening_qty, opening_value) };

    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT m.id, m.move_date, d.id AS document_id, d.code, d.doc_type, d.source_type, r.code AS reversal_of_code,
                w.name AS warehouse_name, lo.lot_no, m.stock_status, m.qty_in, m.qty_out, m.unit_cost, m.value_in,
                m.value_out, d.note
           FROM stock_moves m
           JOIN stock_document_lines l ON l.id = m.document_line_id
           JOIN stock_documents d ON d.id = l.document_id
           JOIN warehouses w ON w.id = m.warehouse_id
           LEFT JOIN stock_documents r ON r.id = d.reversal_of_id
           LEFT JOIN lots lo ON lo.id = m.lot_id",
    );
    push_card_filters(&mut qb, &q, &user);
    if let Some(at) = opening_at {
        qb.push(" AND m.move_date >= ").push_bind(at);
    }
    if let Some((date, id)) = cursor {
        qb.push(" AND (m.move_date > ").push_bind(date);
        qb.push(" OR (m.move_date = ").push_bind(date).push(" AND m.id > ").push_bind(id).push("))");
    }
    qb.push(" ORDER BY m.move_date, m.id LIMIT ").push_bind(size as i64 + 1);
    let mut rows = qb.build_query_as::<MoveRow>().fetch_all(&state.db).await?;
    let more = rows.len() > size as usize;
    rows.truncate(size as usize);
    let next_cursor = if more { rows.last().map(|r| r.id) } else { None };

    let lines: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            qty += r.qty_in - r.qty_out;
            value += r.value_in - r.value_out;
            json!({
                "id": r.id, "move_date": r.move_date, "document_id": r.document_id, "code": r.code,
                "doc_type": r.doc_type, "source_type": r.source_type, "reversal_of_code": r.reversal_of_code,
                "warehouse_name": r.warehouse_name, "lot_no": r.lot_no, "stock_status": r.stock_status,
                "qty_in": r.qty_in, "qty_out": r.qty_out, "balance_qty": qty, "note": r.note,
                "unit_cost": show_value.then_some(r.unit_cost),
                "value_in": show_value.then_some(r.value_in),
                "value_out": show_value.then_some(r.value_out),
                "balance_value": show_value.then_some(value),
            })
        })
        .collect();
    Ok(Json(json!({
        "variant": { "id": q.variant_id, "sku": sku, "name": name, "unit_name": unit_name, "image_thumb_url": image_thumb_url },
        "opening_qty": opening_qty,
        "opening_value": show_value.then_some(opening_value),
        "closing_qty": closing_qty,
        "closing_value": show_value.then_some(closing_value),
        "items": lines,
        "next_cursor": next_cursor,
    })))
}

// ---------------------------------------------------------------- lô / serial cho phiếu xuất

fn require_pick(user: &AuthUser) -> ApiResult<()> {
    let perms = [
        "inventory.stock.view",
        "inventory.issue.create",
        "inventory.issue.update",
        "inventory.damage.create",
        "inventory.damage.update",
    ];
    if perms.iter().any(|p| user.can(p)) {
        Ok(())
    } else {
        Err(AppError::Forbidden.into())
    }
}

#[derive(Deserialize)]
struct PickQuery {
    variant_id: u64,
    warehouse_id: u64,
    stock_status: Option<String>,
    lot_id: Option<u64>,
}

#[derive(sqlx::FromRow)]
struct LotRow {
    id: u64,
    lot_no: String,
    mfg_date: Option<NaiveDate>,
    exp_date: Option<NaiveDate>,
    qty_available: Decimal,
}

/// Lô còn hàng khả dụng trong kho, sắp theo hạn dùng gần nhất trước (FEFO).
async fn lots(State(state): State<AppState>, user: AuthUser, Query(q): Query<PickQuery>) -> ApiResult<Json<Value>> {
    require_pick(&user)?;
    if !warehouse_allowed(&user, q.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let rows: Vec<LotRow> = sqlx::query_as(
        "SELECT lo.id, lo.lot_no, lo.mfg_date, lo.exp_date, b.qty_on_hand - b.qty_reserved AS qty_available
           FROM stock_balances b JOIN lots lo ON lo.id = b.lot_id
          WHERE b.variant_id = ? AND b.warehouse_id = ? AND b.stock_status = ? AND b.qty_on_hand - b.qty_reserved > 0
          ORDER BY lo.exp_date IS NULL, lo.exp_date, lo.id",
    )
    .bind(q.variant_id)
    .bind(q.warehouse_id)
    .bind(q.stock_status.as_deref().unwrap_or("GOOD"))
    .fetch_all(&state.db)
    .await?;
    let today = vn_date(Utc::now());
    let items: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id, "lot_no": r.lot_no, "mfg_date": r.mfg_date, "exp_date": r.exp_date,
                "qty_available": r.qty_available, "expired": r.exp_date.is_some_and(|e| e < today),
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// Serial đang trong kho (để chọn khi xuất); `stock_status` = DEFECTIVE lấy serial hàng lỗi.
async fn serials(State(state): State<AppState>, user: AuthUser, Query(q): Query<PickQuery>) -> ApiResult<Json<Value>> {
    require_pick(&user)?;
    if !warehouse_allowed(&user, q.warehouse_id) {
        return Err(AppError::Forbidden.into());
    }
    let status = if q.stock_status.as_deref() == Some("DEFECTIVE") { "DEFECTIVE" } else { "IN_STOCK" };
    let mut qb = QueryBuilder::<MySql>::new("SELECT id, serial_no FROM serials WHERE status = ");
    qb.push_bind(status)
        .push(" AND variant_id = ")
        .push_bind(q.variant_id)
        .push(" AND warehouse_id = ")
        .push_bind(q.warehouse_id);
    if let Some(l) = q.lot_id {
        qb.push(" AND lot_id = ").push_bind(l);
    }
    qb.push(" ORDER BY serial_no LIMIT 1000");
    let rows: Vec<(u64, String)> = qb.build_query_as().fetch_all(&state.db).await?;
    let items: Vec<Value> = rows.into_iter().map(|(id, s)| json!({ "id": id, "serial_no": s })).collect();
    Ok(Json(json!({ "items": items })))
}
