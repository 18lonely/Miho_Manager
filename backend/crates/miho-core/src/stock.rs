//! Engine ghi sổ kho: chứng từ kho → `stock_moves` (bất biến), `stock_balances`, lớp giá FIFO
//! (`cost_layers` / `cost_consumptions`), số dư giá trị `avg_costs`. Chạy TRONG giao dịch của chứng từ.
//!
//! - Khoá: dòng `avg_costs` của từng SKU (theo thứ tự id tăng dần) là khoá tuần tự cho mọi biến động
//!   của SKU đó; sau đó khoá dòng `stock_balances` khi xuất. Không bao giờ để tồn âm.
//! - Giá vốn chung toàn công ty (không theo kho). Mọi phương pháp đều trừ lớp FIFO theo số lượng
//!   (để truy vết lô/serial và đổi phương pháp ở kỳ sau); giá vốn dòng xuất lấy theo phương pháp của kỳ.
//! - `avg_costs` giữ số lượng và giá trị sổ sách tồn (cộng giá trị nhập, trừ giá vốn đã chốt khi xuất).
//! - Huỷ chứng từ đã ghi sổ bằng chứng từ đảo (sửa = đảo + ghi mới), không sửa dữ liệu cũ.
//! - Ghi lùi ngày (`post_document` khi SKU đã có phát sinh sau ngày chứng từ, kỳ còn mở): kiểm tồn luỹ kế không âm,
//!   rồi tính lại giá vốn các phát sinh từ ngày đó (`recost_variant`, quy tắc ở `recost.rs`) và dựng lại sổ các kỳ mở.
//! - Giữ hàng (`reserve` / `release`): tăng / giảm `stock_balances.qty_reserved` theo lô (FEFO), ghi `stock_reservations`.
//! - Ghi sổ / huỷ chứng từ sinh bút toán qua `journal::post_stock_document` trong cùng giao dịch.
//! - Chuyển kho (`post_transfer_out` / `post_transfer_in` / `reverse_transfer_out`) chỉ dời tồn giữa kho và tình trạng
//!   (Tốt → Đang chuyển ở kho đích → Tốt), không đụng lớp giá / giá vốn; hàng thiếu khi nhận là phiếu xuất riêng.
//! - Đổi tình trạng Tốt ↔ Lỗi trong cùng kho (`post_status_change`) cũng chỉ dời tồn; xuất huỷ hàng lỗi là phiếu DAMAGE.
//! - Khách trả hàng (`post_return_in`) trả hàng về đúng lớp giá đã xuất; trả hàng NCC (RETURN_OUT gốc RETURN) lấy đúng lớp
//!   giá của dòng nhập gốc.
//! - Chi phí mua hàng (`apply_landed` / `remove_landed`): phần của hàng còn tồn cộng vào đơn giá chi phí mua của lớp giá dòng
//!   nhập và `avg_costs.landed_value`; phần của hàng đã xuất đi thẳng vào giá vốn (bút toán ở `journal`).

use std::collections::{BTreeMap, BTreeSet, HashMap};

use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use rust_decimal::Decimal;
use sqlx::types::Json;
use sqlx::{MySql, MySqlExecutor, QueryBuilder, Transaction};

use crate::inventory::{fifo_allocate, money, split_value, unit_cost, AvgState, CostMethod, Direction};
use crate::journal;
use crate::purchase::split_by_remaining;
use crate::recost::{self, Pick, ReplayError};
use crate::sequence::{next_number_at, vn_offset};
use crate::{AppError, AppResult};

type Tx<'a> = Transaction<'a, MySql>;

/// Loại đánh số chứng từ theo chiều nhập / xuất.
pub fn sequence_for(dir: Direction) -> &'static str {
    match dir {
        Direction::In => "STOCK_RECEIPT",
        Direction::Out => "STOCK_ISSUE",
    }
}

/// Ngày nghiệp vụ (giờ Việt Nam) của một thời điểm UTC.
pub fn vn_date(at: DateTime<Utc>) -> NaiveDate {
    at.with_timezone(&vn_offset()).date_naive()
}

/// Phương pháp giá vốn áp dụng cho một ngày: theo kỳ kế toán chứa ngày đó, chưa có kỳ thì theo cấu hình.
pub async fn cost_method_at<'e, E: MySqlExecutor<'e>>(exec: E, date: NaiveDate) -> AppResult<CostMethod> {
    let (m,): (Option<String>,) = sqlx::query_as(
        "SELECT COALESCE(
                  (SELECT cost_method FROM fiscal_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1),
                  (SELECT JSON_UNQUOTE(JSON_EXTRACT(setting_value, '$.method')) FROM system_settings
                    WHERE setting_key = 'costing'))",
    )
    .bind(date)
    .fetch_one(exec)
    .await?;
    Ok(m.as_deref().and_then(CostMethod::parse).unwrap_or(CostMethod::Fifo))
}

/// Năm tài chính của kỳ (tháng) bắt đầu ngày `start`, khi năm tài chính bắt đầu từ tháng `start_month`: mang số năm
/// của tháng bắt đầu năm tài chính (bắt đầu tháng 4 thì kỳ 2027-02 thuộc năm tài chính 2026).
pub fn fiscal_year_of(start: NaiveDate, start_month: u32) -> i32 {
    if start.month() >= start_month {
        start.year()
    } else {
        start.year() - 1
    }
}

/// Kỳ kế toán (tháng) chứa ngày ghi sổ; chưa có thì tạo kỳ mở, chụp phương pháp giá vốn đang cấu hình.
/// Kỳ đã khoá thì không cho ghi. Dòng kỳ được khoá chung (FOR SHARE) tới hết giao dịch: đóng kỳ (FOR UPDATE) phải chờ
/// mọi giao dịch đang ghi sổ vào kỳ, còn giao dịch ghi sổ đến sau chờ đóng kỳ xong rồi đọc trạng thái mới nhất.
/// Chứng từ được ghi trước hôm nay tối đa ngần này ngày.
const MAX_DAYS_AHEAD: i64 = 31;
/// Kỳ mới không được sớm hơn kỳ đầu tiên đã có quá ngần này tháng.
const MAX_MONTHS_BEFORE_FIRST: u32 = 12;

/// Ngày của chứng từ làm phát sinh kỳ kế toán mới phải hợp lý: không quá `MAX_DAYS_AHEAD` ngày sau hôm nay,
/// không sớm hơn kỳ đầu tiên (`earliest`) quá `MAX_MONTHS_BEFORE_FIRST` tháng.
fn check_new_period_date(date: NaiveDate, today: NaiveDate, earliest: Option<NaiveDate>) -> Result<(), String> {
    if date > today + Duration::days(MAX_DAYS_AHEAD) {
        return Err(format!(
            "Ngày {} quá xa so với hôm nay (tối đa {MAX_DAYS_AHEAD} ngày sau), vui lòng kiểm tra lại",
            date.format("%d/%m/%Y")
        ));
    }
    if let Some(min) = earliest.and_then(|e| e.checked_sub_months(chrono::Months::new(MAX_MONTHS_BEFORE_FIRST))) {
        if date < min {
            return Err(format!(
                "Ngày {} sớm hơn kỳ kế toán đầu tiên quá {MAX_MONTHS_BEFORE_FIRST} tháng, vui lòng kiểm tra lại",
                date.format("%d/%m/%Y")
            ));
        }
    }
    Ok(())
}

pub async fn open_period(tx: &mut Tx<'_>, date: NaiveDate) -> AppResult<(u64, CostMethod)> {
    let find = "SELECT id FROM fiscal_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1";
    let mut row: Option<(u64,)> = sqlx::query_as(find).bind(date).fetch_optional(&mut **tx).await?;
    if row.is_none() {
        // Không mở kỳ mới nằm trước một kỳ đã đóng (các kỳ phải đóng theo thứ tự).
        let (later_closed,): (bool,) =
            sqlx::query_as("SELECT EXISTS(SELECT 1 FROM fiscal_periods WHERE status <> 'OPEN' AND start_date > ?)")
                .bind(date)
                .fetch_one(&mut **tx)
                .await?;
        if later_closed {
            return Err(AppError::business(
                "PERIOD_CLOSED",
                format!("Ngày {} nằm trước kỳ kế toán đã khoá", date.format("%d/%m/%Y")),
            ));
        }
        // Chặn gõ nhầm năm tạo kỳ "rác" (kỳ mở lẻ loi chặn việc đóng kỳ theo thứ tự).
        let (earliest,): (Option<NaiveDate>,) =
            sqlx::query_as("SELECT MIN(start_date) FROM fiscal_periods").fetch_one(&mut **tx).await?;
        if let Err(msg) = check_new_period_date(date, vn_date(Utc::now()), earliest) {
            return Err(AppError::business("DATE_OUT_OF_RANGE", msg));
        }
        let method = cost_method_at(&mut **tx, date).await?;
        let start = date.with_day(1).expect("ngày 1 hợp lệ");
        let next = if start.month() == 12 {
            NaiveDate::from_ymd_opt(start.year() + 1, 1, 1)
        } else {
            NaiveDate::from_ymd_opt(start.year(), start.month() + 1, 1)
        }
        .expect("tháng hợp lệ");
        // Tháng bắt đầu năm tài chính theo system_settings.fiscal.year_start_month (mặc định tháng 1).
        let (start_month,): (Option<i64>,) = sqlx::query_as(
            "SELECT (SELECT CAST(JSON_EXTRACT(setting_value, '$.year_start_month') AS SIGNED) FROM system_settings
                      WHERE setting_key = 'fiscal')",
        )
        .fetch_one(&mut **tx)
        .await?;
        let start_month = start_month.filter(|m| (1..=12).contains(m)).unwrap_or(1) as u32;
        sqlx::query(
            "INSERT IGNORE INTO fiscal_periods (code, fiscal_year, start_date, end_date, status, cost_method)
             VALUES (?, ?, ?, ?, 'OPEN', ?)",
        )
        .bind(format!("{:04}-{:02}", start.year(), start.month()))
        .bind(fiscal_year_of(start, start_month))
        .bind(start)
        .bind(next - Duration::days(1))
        .bind(method.code())
        .execute(&mut **tx)
        .await?;
        // Đọc khoá để thấy cả kỳ do giao dịch khác vừa tạo (đọc thường chỉ thấy ảnh chụp đầu giao dịch).
        row = sqlx::query_as(&format!("{find} FOR SHARE")).bind(date).fetch_optional(&mut **tx).await?;
    }
    let (id,) = row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("không tạo được kỳ kế toán")))?;
    // Khoá theo khoá chính (không khoá khoảng) để không chặn việc tạo kỳ mới.
    let (status, method): (String, String) =
        sqlx::query_as("SELECT status, cost_method FROM fiscal_periods WHERE id = ? FOR SHARE")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    if status != "OPEN" {
        return Err(AppError::business(
            "PERIOD_CLOSED",
            format!("Kỳ kế toán chứa ngày {} đã khoá", date.format("%d/%m/%Y")),
        ));
    }
    Ok((id, CostMethod::parse(&method).unwrap_or(CostMethod::Fifo)))
}

/// Số dư đầu kỳ (công nợ, quỹ) không gắn kỳ kế toán nhưng có mặt trong số liệu mọi kỳ từ ngày `date`: thêm / sửa / xoá khi
/// đã có kỳ khoá chứa hoặc sau ngày đó sẽ làm lệch số liệu đã khoá. Đọc khoá chung để không chạy song song với đóng kỳ
/// (đóng kỳ khoá riêng mọi dòng kỳ).
pub async fn ensure_not_closed_from(tx: &mut Tx<'_>, date: NaiveDate) -> AppResult<()> {
    let closed: Option<(String,)> =
        sqlx::query_as("SELECT code FROM fiscal_periods WHERE status <> 'OPEN' AND end_date >= ? ORDER BY start_date LIMIT 1 FOR SHARE")
            .bind(date)
            .fetch_optional(&mut **tx)
            .await?;
    if let Some((code,)) = closed {
        return Err(AppError::business(
            "PERIOD_CLOSED",
            format!("Kỳ {code} đã khoá nằm sau ngày {}: mở lại kỳ trước khi đổi số dư đầu kỳ", date.format("%d/%m/%Y")),
        ));
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct DocRow {
    code: String,
    doc_type: String,
    source_type: Option<String>,
    warehouse_id: u64,
    doc_date: DateTime<Utc>,
    status: String,
    reversal_of_id: Option<u64>,
}

#[derive(sqlx::FromRow, Clone)]
struct LineRow {
    id: u64,
    variant_id: u64,
    qty: Decimal,
    base_qty: Decimal,
    lot_id: Option<u64>,
    serial_nos: Option<Json<Vec<String>>>,
    stock_status: String,
    unit_price: Option<Decimal>,
    unit_cost: Decimal,
    unit_purchase_cost: Decimal,
    unit_landed_cost: Decimal,
    total_cost: Decimal,
    source_line_id: Option<u64>,
    sku: String,
    tracking_type: String,
    exp_date: Option<NaiveDate>,
}

impl LineRow {
    fn serials(&self) -> &[String] {
        self.serial_nos.as_ref().map(|j| j.0.as_slice()).unwrap_or(&[])
    }
}

async fn load_doc(tx: &mut Tx<'_>, id: u64) -> AppResult<DocRow> {
    sqlx::query_as(
        "SELECT code, doc_type, source_type, warehouse_id, doc_date, status, reversal_of_id
           FROM stock_documents WHERE id = ? FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy chứng từ kho".into()))
}

async fn load_lines(tx: &mut Tx<'_>, doc_id: u64) -> AppResult<Vec<LineRow>> {
    Ok(sqlx::query_as(
        "SELECT l.id, l.variant_id, l.qty, l.base_qty, l.lot_id, l.serial_nos, l.stock_status, l.unit_price,
                l.unit_cost, l.unit_purchase_cost, l.unit_landed_cost, l.total_cost, l.source_line_id, v.sku, p.tracking_type,
                lo.exp_date
           FROM stock_document_lines l
           JOIN product_variants v ON v.id = l.variant_id
           JOIN products p ON p.id = v.product_id
           LEFT JOIN lots lo ON lo.id = l.lot_id
          WHERE l.document_id = ?
          ORDER BY l.line_no, l.id",
    )
    .bind(doc_id)
    .fetch_all(&mut **tx)
    .await?)
}

/// Khoá số dư giá trị của các SKU (tăng dần theo id để không deadlock) và đọc ra.
async fn lock_avg(tx: &mut Tx<'_>, variants: &BTreeSet<u64>) -> AppResult<HashMap<u64, AvgState>> {
    let mut out = HashMap::new();
    for v in variants {
        // Lấy khoá X ngay (INSERT IGNORE chỉ giữ khoá S khi dòng đã có → deadlock khi nâng lên FOR UPDATE).
        sqlx::query("INSERT INTO avg_costs (variant_id) VALUES (?) ON DUPLICATE KEY UPDATE variant_id = variant_id")
            .bind(v)
            .execute(&mut **tx)
            .await?;
        let (qty, purchase_value, landed_value): (Decimal, Decimal, Decimal) =
            sqlx::query_as("SELECT qty, purchase_value, landed_value FROM avg_costs WHERE variant_id = ? FOR UPDATE")
                .bind(v)
                .fetch_one(&mut **tx)
                .await?;
        out.insert(*v, AvgState { qty, purchase_value, landed_value });
    }
    Ok(out)
}

/// Khoá trước các SKU theo đúng thứ tự engine dùng (dòng `avg_costs`, id tăng dần), để giữ / nhả hàng
/// và ghi sổ trong cùng giao dịch không khoá chéo với phiên khác.
pub async fn lock_variants(tx: &mut Tx<'_>, variants: &BTreeSet<u64>) -> AppResult<()> {
    lock_avg(tx, variants).await.map(|_| ())
}

/// Một dòng cần giữ hàng: (id dòng chứng từ nguồn, SKU, số lượng theo ĐVT cơ sở, tình trạng GOOD / DEFECTIVE).
pub struct ReserveLine {
    pub line_id: u64,
    pub variant_id: u64,
    pub base_qty: Decimal,
    pub stock_status: String,
}

/// Giữ hàng đúng tình trạng của từng dòng tại kho cho chứng từ nguồn (đơn bán…): lấy lần lượt các dòng tồn
/// còn khả dụng theo hạn dùng gần nhất (FEFO), bỏ lô hết hạn. Thiếu hàng thì báo đủ danh sách SKU thiếu.
pub async fn reserve(
    tx: &mut Tx<'_>,
    source_type: &str,
    source_id: u64,
    wh: u64,
    lines: &[ReserveLine],
) -> AppResult<()> {
    let variants: BTreeSet<u64> = lines.iter().map(|l| l.variant_id).collect();
    lock_variants(tx, &variants).await?;
    let today = vn_date(Utc::now());
    let mut short = Vec::new();
    let groups: BTreeSet<(u64, &str)> = lines.iter().map(|l| (l.variant_id, l.stock_status.as_str())).collect();
    for (v, status) in &groups {
        let of_group = || lines.iter().filter(|l| l.variant_id == *v && l.stock_status == *status);
        // (id dòng tồn, lô, khả dụng)
        let rows: Vec<(u64, Option<u64>, Decimal)> = sqlx::query_as(
            "SELECT b.id, b.lot_id, b.qty_on_hand - b.qty_reserved FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
              WHERE b.variant_id = ? AND b.warehouse_id = ? AND b.stock_status = ? AND b.qty_on_hand > b.qty_reserved
                AND (lo.exp_date IS NULL OR lo.exp_date >= ?)
              ORDER BY lo.exp_date IS NULL, lo.exp_date, b.lot_key FOR UPDATE OF b",
        )
        .bind(v)
        .bind(wh)
        .bind(status)
        .bind(today)
        .fetch_all(&mut **tx)
        .await?;
        let mut avail: Vec<(u64, Decimal)> = rows.iter().map(|(id, _, q)| (*id, *q)).collect();
        let lot_of: HashMap<u64, Option<u64>> = rows.iter().map(|(id, lot, _)| (*id, *lot)).collect();
        let need: Decimal = of_group().map(|l| l.base_qty).sum();
        let have: Decimal = avail.iter().map(|(_, q)| *q).sum();
        if have < need {
            let (sku,): (String,) =
                sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?").bind(v).fetch_one(&mut **tx).await?;
            let kind = if *status == "DEFECTIVE" { " hàng lỗi" } else { "" };
            short.push(format!("{sku}{kind} (cần {}, khả dụng {})", need.normalize(), have.normalize()));
            continue;
        }
        for l in of_group() {
            let taken = fifo_allocate(&avail, l.base_qty).expect("đã kiểm đủ hàng");
            for (bal, q) in taken {
                sqlx::query("UPDATE stock_balances SET qty_reserved = qty_reserved + ? WHERE id = ?")
                    .bind(q)
                    .bind(bal)
                    .execute(&mut **tx)
                    .await?;
                sqlx::query(
                    "INSERT INTO stock_reservations (variant_id, warehouse_id, lot_id, stock_status, source_type, source_id, source_line_id, qty)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(v)
                .bind(wh)
                .bind(lot_of[&bal])
                .bind(status)
                .bind(source_type)
                .bind(source_id)
                .bind(l.line_id)
                .bind(q)
                .execute(&mut **tx)
                .await?;
                if let Some(a) = avail.iter_mut().find(|(id, _)| *id == bal) {
                    a.1 -= q;
                }
            }
        }
    }
    if !short.is_empty() {
        return Err(AppError::business(
            "STOCK_NOT_ENOUGH",
            format!("Không đủ hàng khả dụng để giữ: {}", short.join("; ")),
        ));
    }
    Ok(())
}

/// Nhả mọi giữ hàng còn hiệu lực của chứng từ nguồn; `status` là RELEASED (huỷ / mở lại) hoặc CONSUMED (đã xuất).
pub async fn release(tx: &mut Tx<'_>, source_type: &str, source_id: u64, status: &str) -> AppResult<()> {
    let find = "SELECT id, variant_id, warehouse_id, lot_id, stock_status, qty FROM stock_reservations
                 WHERE source_type = ? AND source_id = ? AND status = 'ACTIVE' ORDER BY variant_id, id";
    // Khoá SKU (avg_costs) trước rồi mới khoá dòng giữ hàng, cùng thứ tự với `reserve` / `post_document`: khoá dòng giữ
    // hàng trước thì giữ cả khoảng index nguồn, chặn `reserve` của chứng từ kề bên đang giữ SKU mà mình chờ → deadlock.
    // Đọc thường để biết SKU; dòng giữ hàng ghi sau ảnh chụp thì đọc khoá lấy được, khoá thêm SKU của nó.
    let seen: Vec<(u64, u64, u64, Option<u64>, String, Decimal)> =
        sqlx::query_as(find).bind(source_type).bind(source_id).fetch_all(&mut **tx).await?;
    let variants: BTreeSet<u64> = seen.iter().map(|r| r.1).collect();
    lock_variants(tx, &variants).await?;
    let rows: Vec<(u64, u64, u64, Option<u64>, String, Decimal)> =
        sqlx::query_as(&format!("{find} FOR UPDATE")).bind(source_type).bind(source_id).fetch_all(&mut **tx).await?;
    let extra: BTreeSet<u64> = rows.iter().map(|r| r.1).filter(|v| !variants.contains(v)).collect();
    lock_variants(tx, &extra).await?;
    for (id, variant, wh, lot, stock_status, qty) in rows {
        sqlx::query(
            "UPDATE stock_balances SET qty_reserved = qty_reserved - ?
              WHERE variant_id = ? AND warehouse_id = ? AND lot_key = ? AND stock_status = ?",
        )
        .bind(qty)
        .bind(variant)
        .bind(wh)
        .bind(lot.unwrap_or(0))
        .bind(stock_status)
        .execute(&mut **tx)
        .await?;
        sqlx::query("UPDATE stock_reservations SET status = ? WHERE id = ?")
            .bind(status)
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn save_avg(tx: &mut Tx<'_>, avg: &HashMap<u64, AvgState>) -> AppResult<()> {
    for (v, s) in avg {
        sqlx::query(
            "UPDATE avg_costs SET qty = ?, purchase_value = ?, landed_value = ?, unit_cost = ? WHERE variant_id = ?",
        )
        .bind(s.qty)
        .bind(s.purchase_value)
        .bind(s.landed_value)
        .bind(s.unit_cost())
        .bind(v)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn add_balance(tx: &mut Tx<'_>, l: &LineRow, wh: u64) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO stock_balances (variant_id, warehouse_id, lot_id, stock_status, qty_on_hand) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand)",
    )
    .bind(l.variant_id)
    .bind(wh)
    .bind(l.lot_id)
    .bind(&l.stock_status)
    .bind(l.base_qty)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Trừ tồn có khoá dòng; chỉ được lấy phần khả dụng (tồn thực − đang giữ).
async fn take_balance(tx: &mut Tx<'_>, l: &LineRow, wh: u64) -> AppResult<()> {
    let row: Option<(u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT id, qty_on_hand, qty_reserved FROM stock_balances
          WHERE variant_id = ? AND warehouse_id = ? AND lot_key = ? AND stock_status = ? FOR UPDATE",
    )
    .bind(l.variant_id)
    .bind(wh)
    .bind(l.lot_id.unwrap_or(0))
    .bind(&l.stock_status)
    .fetch_optional(&mut **tx)
    .await?;
    let available = row.map(|(_, on_hand, reserved)| on_hand - reserved).unwrap_or_default();
    if available < l.base_qty {
        return Err(AppError::business(
            "STOCK_NOT_ENOUGH",
            format!(
                "SKU {} chỉ còn {} khả dụng trong kho, cần xuất {}",
                l.sku,
                available.normalize(),
                l.base_qty.normalize()
            ),
        ));
    }
    let (id, ..) = row.expect("đã kiểm tra");
    sqlx::query("UPDATE stock_balances SET qty_on_hand = qty_on_hand - ? WHERE id = ?")
        .bind(l.base_qty)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn insert_move(
    tx: &mut Tx<'_>,
    l: &LineRow,
    line_id: u64,
    wh: u64,
    at: DateTime<Utc>,
    dir: Direction,
    unit: Decimal,
    value: Decimal,
) -> AppResult<()> {
    let (qty_in, qty_out, value_in, value_out) = match dir {
        Direction::In => (l.base_qty, Decimal::ZERO, value, Decimal::ZERO),
        Direction::Out => (Decimal::ZERO, l.base_qty, Decimal::ZERO, value),
    };
    sqlx::query(
        "INSERT INTO stock_moves (variant_id, warehouse_id, lot_id, stock_status, move_date, document_line_id,
                                  qty_in, qty_out, unit_cost, value_in, value_out)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(l.variant_id)
    .bind(wh)
    .bind(l.lot_id)
    .bind(&l.stock_status)
    .bind(at)
    .bind(line_id)
    .bind(qty_in)
    .bind(qty_out)
    .bind(unit)
    .bind(value_in)
    .bind(value_out)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn check_tracking(l: &LineRow) -> AppResult<()> {
    let ok = match l.tracking_type.as_str() {
        "LOT" => l.lot_id.is_some(),
        "SERIAL" => l.base_qty.fract().is_zero() && Decimal::from(l.serials().len()) == l.base_qty,
        _ => l.lot_id.is_none(),
    };
    if ok {
        Ok(())
    } else {
        let msg = match l.tracking_type.as_str() {
            "LOT" => format!("SKU {} theo dõi theo lô: chọn lô cho dòng", l.sku),
            "SERIAL" => format!("SKU {} theo dõi serial: số serial phải bằng số lượng (theo ĐVT cơ sở)", l.sku),
            _ => format!("SKU {} không theo dõi lô", l.sku),
        };
        Err(AppError::business("TRACKING_MISMATCH", msg))
    }
}

/// Nhập serial: serial mới thì tạo, serial cũ đã ra khỏi kho thì nhập lại; đang trong kho thì báo trùng.
/// Dòng nhập tình trạng Lỗi thì serial mang trạng thái DEFECTIVE.
async fn receive_serials(tx: &mut Tx<'_>, l: &LineRow, wh: u64, layer_id: u64) -> AppResult<()> {
    let status = if l.stock_status == "DEFECTIVE" { "DEFECTIVE" } else { "IN_STOCK" };
    for sn in l.serials() {
        let row: Option<(u64, String)> =
            sqlx::query_as("SELECT id, status FROM serials WHERE variant_id = ? AND serial_no = ? FOR UPDATE")
                .bind(l.variant_id)
                .bind(sn)
                .fetch_optional(&mut **tx)
                .await?;
        let serial_id = match row {
            Some((_, status)) if matches!(status.as_str(), "IN_STOCK" | "RESERVED" | "IN_TRANSIT" | "DEFECTIVE") => {
                return Err(AppError::business(
                    "SERIAL_DUPLICATE",
                    format!("Serial {sn} của SKU {} đang có trong kho", l.sku),
                ));
            }
            Some((id, _)) => {
                sqlx::query(
                    "UPDATE serials SET status = ?, warehouse_id = ?, lot_id = ?, cost_layer_id = ? WHERE id = ?",
                )
                .bind(status)
                .bind(wh)
                .bind(l.lot_id)
                .bind(layer_id)
                .bind(id)
                .execute(&mut **tx)
                .await?;
                id
            }
            None => sqlx::query(
                "INSERT INTO serials (variant_id, serial_no, lot_id, status, warehouse_id, cost_layer_id)
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(l.variant_id)
            .bind(sn)
            .bind(l.lot_id)
            .bind(status)
            .bind(wh)
            .bind(layer_id)
            .execute(&mut **tx)
            .await?
            .last_insert_id(),
        };
        link_serial(tx, l.id, serial_id).await?;
    }
    Ok(())
}

async fn link_serial(tx: &mut Tx<'_>, line_id: u64, serial_id: u64) -> AppResult<()> {
    sqlx::query("INSERT INTO stock_line_serials (line_id, serial_id) VALUES (?, ?)")
        .bind(line_id)
        .bind(serial_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Xuất serial: serial phải đang trong kho xuất (và đúng lô). Trả về số lượng lấy theo từng lớp giá.
async fn issue_serials(tx: &mut Tx<'_>, l: &LineRow, wh: u64) -> AppResult<BTreeMap<u64, Decimal>> {
    let mut per_layer: BTreeMap<u64, Decimal> = BTreeMap::new();
    // Xuất huỷ hàng lỗi lấy serial đang ở tình trạng Lỗi.
    let expected = if l.stock_status == "DEFECTIVE" { "DEFECTIVE" } else { "IN_STOCK" };
    for sn in l.serials() {
        // (id, trạng thái, kho, lô, lớp giá)
        type SerialRow = (u64, String, Option<u64>, Option<u64>, Option<u64>);
        let row: Option<SerialRow> = sqlx::query_as(
            "SELECT id, status, warehouse_id, lot_id, cost_layer_id FROM serials
              WHERE variant_id = ? AND serial_no = ? FOR UPDATE",
        )
        .bind(l.variant_id)
        .bind(sn)
        .fetch_optional(&mut **tx)
        .await?;
        let (id, layer) = match row {
            Some((id, status, Some(w), lot, Some(layer)))
                if status == expected && w == wh && (l.lot_id.is_none() || lot == l.lot_id) =>
            {
                (id, layer)
            }
            _ => {
                return Err(AppError::business(
                    "SERIAL_NOT_AVAILABLE",
                    format!("Serial {sn} của SKU {} không có sẵn trong kho xuất", l.sku),
                ))
            }
        };
        sqlx::query("UPDATE serials SET status = 'ISSUED', warehouse_id = NULL WHERE id = ?")
            .bind(id)
            .execute(&mut **tx)
            .await?;
        link_serial(tx, l.id, id).await?;
        *per_layer.entry(layer).or_default() += Decimal::ONE;
    }
    Ok(per_layer)
}

/// Trừ lớp FIFO cho dòng xuất, ghi chi tiết tiêu thụ. Trả về giá trị FIFO (giá mua, chi phí mua).
/// `origin` = dòng phiếu nhập gốc (trả hàng NCC): chỉ lấy lớp giá của chính dòng nhập đó.
async fn consume_layers(tx: &mut Tx<'_>, l: &LineRow, wh: u64, origin: Option<u64>) -> AppResult<(Decimal, Decimal)> {
    let origin_layer: Option<(u64, Decimal)> = match origin {
        Some(o) => Some(
            sqlx::query_as("SELECT id, qty_remaining FROM cost_layers WHERE receipt_line_id = ? FOR UPDATE")
                .bind(o)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| {
                    AppError::business(
                        "RETURN_LAYER_MISSING",
                        format!("Không tìm thấy lớp giá của dòng nhập gốc SKU {}", l.sku),
                    )
                })?,
        ),
        None => None,
    };
    let alloc: Vec<(u64, Decimal)> = if l.tracking_type == "SERIAL" {
        let per_layer: Vec<(u64, Decimal)> = issue_serials(tx, l, wh).await?.into_iter().collect();
        if let Some((layer, _)) = origin_layer {
            if per_layer.iter().any(|(id, _)| *id != layer) {
                return Err(AppError::business(
                    "RETURN_LAYER_MISMATCH",
                    format!("Serial của SKU {} không thuộc phiếu nhập gốc", l.sku),
                ));
            }
        }
        per_layer
    } else if let Some((layer, remaining)) = origin_layer {
        if remaining < l.base_qty {
            return Err(AppError::business(
                "RETURN_LAYER_SHORT",
                format!(
                    "Lớp giá của phiếu nhập gốc SKU {} chỉ còn {} (phần còn lại đã xuất theo giá vốn), không đủ để trả {}",
                    l.sku, remaining.normalize(), l.base_qty.normalize()
                ),
            ));
        }
        vec![(layer, l.base_qty)]
    } else {
        // Hàng theo lô lấy lớp của chính lô đó; hàng thường lấy lớp cũ nhất toàn công ty.
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT id, qty_remaining FROM cost_layers WHERE qty_remaining > 0 AND variant_id = ",
        );
        qb.push_bind(l.variant_id);
        if let Some(lot) = l.lot_id {
            qb.push(" AND lot_id = ").push_bind(lot);
        }
        qb.push(" ORDER BY layer_date, id FOR UPDATE");
        let layers: Vec<(u64, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
        fifo_allocate(&layers, l.base_qty)
            .ok_or_else(|| AppError::Internal(anyhow::anyhow!("lớp giá vốn của SKU {} không khớp tồn kho", l.sku)))?
    };
    let (mut purchase, mut landed) = (Decimal::ZERO, Decimal::ZERO);
    for (layer, q) in alloc {
        let (remaining, up, ul): (Decimal, Decimal, Decimal) = sqlx::query_as(
            "SELECT qty_remaining, unit_purchase_cost, unit_landed_cost FROM cost_layers WHERE id = ? FOR UPDATE",
        )
        .bind(layer)
        .fetch_one(&mut **tx)
        .await?;
        if remaining < q {
            return Err(AppError::Internal(anyhow::anyhow!("lớp giá vốn {layer} không đủ số lượng")));
        }
        sqlx::query("UPDATE cost_layers SET qty_remaining = qty_remaining - ? WHERE id = ?")
            .bind(q)
            .bind(layer)
            .execute(&mut **tx)
            .await?;
        sqlx::query(
            "INSERT INTO cost_consumptions (layer_id, issue_line_id, qty, unit_purchase_cost, unit_landed_cost)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(layer)
        .bind(l.id)
        .bind(q)
        .bind(up)
        .bind(ul)
        .execute(&mut **tx)
        .await?;
        purchase += q * up;
        landed += q * ul;
    }
    Ok((money(purchase), money(landed)))
}

/// Giá tạm tính khi dùng bình quân cuối kỳ: đơn giá bình quân của kỳ gần nhất trước ngày ghi sổ,
/// chưa có thì lấy đơn giá sổ sách hiện tại.
async fn provisional_unit_cost(tx: &mut Tx<'_>, variant: u64, date: NaiveDate) -> AppResult<Option<Decimal>> {
    let row: Option<(Decimal,)> = sqlx::query_as(
        "SELECT pac.unit_cost FROM period_avg_costs pac JOIN fiscal_periods p ON p.id = pac.period_id
          WHERE pac.variant_id = ? AND p.end_date < ? ORDER BY p.end_date DESC LIMIT 1",
    )
    .bind(variant)
    .bind(date)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(row.map(|(c,)| c))
}

async fn set_line_cost(
    tx: &mut Tx<'_>,
    line_id: u64,
    base_qty: Decimal,
    purchase: Decimal,
    landed: Decimal,
) -> AppResult<Decimal> {
    let total = purchase + landed;
    sqlx::query(
        "UPDATE stock_document_lines SET unit_cost = ?, unit_purchase_cost = ?, unit_landed_cost = ?, total_cost = ? WHERE id = ?",
    )
    .bind(unit_cost(total, base_qty))
    .bind(unit_cost(purchase, base_qty))
    .bind(unit_cost(landed, base_qty))
    .bind(total)
    .bind(line_id)
    .execute(&mut **tx)
    .await?;
    Ok(total)
}

fn variants_of(lines: &[LineRow]) -> BTreeSet<u64> {
    lines.iter().map(|l| l.variant_id).collect()
}

/// Một dòng của chứng từ khác có giá vốn đổi do ghi lùi ngày.
#[derive(Debug, Clone, serde::Serialize)]
pub struct CostChange {
    pub document_id: u64,
    pub code: String,
    pub doc_date: DateTime<Utc>,
    pub sku: String,
    pub old_value: Decimal,
    pub new_value: Decimal,
}

/// Kết quả tính lại giá vốn khi ghi lùi ngày.
#[derive(Debug, Default, serde::Serialize)]
pub struct Recost {
    /// Số SKU đã tính lại (SKU có phát sinh sau ngày chứng từ).
    pub variants: usize,
    pub changes: Vec<CostChange>,
}

/// Các SKU đã có phát sinh kho sau thời điểm `at`.
async fn variants_after(tx: &mut Tx<'_>, variants: &BTreeSet<u64>, at: DateTime<Utc>) -> AppResult<BTreeSet<u64>> {
    let mut qb = QueryBuilder::<MySql>::new("SELECT DISTINCT variant_id FROM stock_moves WHERE move_date > ");
    qb.push_bind(at).push(" AND variant_id IN (");
    let mut sep = qb.separated(", ");
    for v in variants {
        sep.push_bind(*v);
    }
    qb.push(")");
    let rows: Vec<(u64,)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().map(|r| r.0).collect())
}

/// Theo SKU: (số dòng sổ kho, số dòng sau thời điểm `at`). `lock` = đọc khoá (thấy bản mới nhất), không thì đọc theo
/// ảnh chụp của giao dịch. Sổ kho không bao giờ bị xoá dòng, nên hai cách đọc lệch nhau nghĩa là ảnh chụp đã cũ.
async fn move_counts(
    tx: &mut Tx<'_>,
    variants: &BTreeSet<u64>,
    at: DateTime<Utc>,
    lock: bool,
) -> AppResult<BTreeMap<u64, (i64, i64)>> {
    let mut qb = QueryBuilder::<MySql>::new("SELECT variant_id, COUNT(*), CAST(SUM(move_date > ");
    qb.push_bind(at).push(") AS SIGNED) FROM stock_moves WHERE variant_id IN (");
    let mut sep = qb.separated(", ");
    for v in variants {
        sep.push_bind(*v);
    }
    qb.push(") GROUP BY variant_id");
    if lock {
        qb.push(" FOR SHARE");
    }
    let rows: Vec<(u64, i64, i64)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().map(|(v, n, after)| (v, (n, after))).collect())
}

/// Ghi lùi ngày tính lại giá vốn bằng các đọc thường (ảnh chụp REPEATABLE READ). Ảnh chụp có thể đã chụp trước lúc chờ
/// khoá SKU: phiên khác ghi sổ cùng SKU và commit trong lúc chờ thì ảnh chụp không thấy, giá vốn tính lại sẽ sai mà không
/// báo lỗi. Trả về các SKU có phát sinh sau `at` theo dữ liệu mới nhất; còn SKU như vậy mà ảnh chụp đã cũ (sổ kho hoặc số
/// dư giá trị lệch bản mới nhất) thì báo thử lại: giao dịch mới chụp ảnh sau khi phiên kia xong.
async fn fresh_variants_after(
    tx: &mut Tx<'_>,
    variants: &BTreeSet<u64>,
    at: DateTime<Utc>,
    avg: &HashMap<u64, AvgState>,
) -> AppResult<BTreeSet<u64>> {
    let latest = move_counts(tx, variants, at, true).await?;
    let later: BTreeSet<u64> = latest.iter().filter(|(_, (_, after))| *after > 0).map(|(v, _)| *v).collect();
    if later.is_empty() {
        return Ok(later);
    }
    let seen = move_counts(tx, variants, at, false).await?;
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT variant_id, qty, purchase_value, landed_value FROM avg_costs WHERE variant_id IN (",
    );
    let mut sep = qb.separated(", ");
    for v in variants {
        sep.push_bind(*v);
    }
    qb.push(")");
    let seen_avg: Vec<(u64, Decimal, Decimal, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    let avg_stale = seen_avg.len() != avg.len()
        || seen_avg
            .iter()
            .any(|(v, q, p, l)| avg.get(v).is_none_or(|s| (s.qty, s.purchase_value, s.landed_value) != (*q, *p, *l)));
    if seen != latest || avg_stale {
        return Err(AppError::Retry("Có chứng từ kho cùng SKU vừa ghi sổ, vui lòng thử lại".into()));
    }
    Ok(later)
}

/// Chi phí mua hàng ghi sổ (hoặc huỷ) sau ngày chứng từ đã đổi đơn giá lớp giá giữa chừng: chưa tính lại được.
async fn check_landed_after(tx: &mut Tx<'_>, variants: &BTreeSet<u64>, at: DateTime<Utc>) -> AppResult<()> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT c.code, v.sku, c.posted_at FROM landed_cost_allocations a JOIN landed_costs c ON c.id = a.landed_cost_id
           JOIN stock_document_lines l ON l.id = a.receipt_line_id JOIN product_variants v ON v.id = l.variant_id
          WHERE c.status IN ('POSTED', 'CANCELLED') AND c.posted_at > ",
    );
    qb.push_bind(at).push(" AND l.variant_id IN (");
    let mut sep = qb.separated(", ");
    for v in variants {
        sep.push_bind(*v);
    }
    qb.push(") ORDER BY c.posted_at DESC LIMIT 1");
    if let Some((code, sku, posted)) =
        qb.build_query_as::<(String, String, DateTime<Utc>)>().fetch_optional(&mut **tx).await?
    {
        return Err(AppError::business(
            "STOCK_BACKDATED_LANDED",
            format!(
                "SKU {sku} có chi phí mua hàng {code} ghi sổ ngày {} nên chưa tính lại được giá vốn khi ghi lùi ngày trước đó: \
                 đặt ngày chứng từ từ ngày {} trở đi, hoặc huỷ phiếu chi phí mua, ghi phiếu này rồi lập lại chi phí mua",
                vn_date(posted).format("%d/%m/%Y"),
                vn_date(posted).format("%d/%m/%Y")
            ),
        ));
    }
    Ok(())
}

/// Serial của chứng từ lùi ngày không được có phát sinh nào sau ngày chứng từ (nhập / xuất / chuyển sau đó).
async fn check_backdated_serials(tx: &mut Tx<'_>, doc_id: u64, at: DateTime<Utc>) -> AppResult<()> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT s.serial_no, v.sku FROM stock_line_serials ls JOIN stock_document_lines dl ON dl.id = ls.line_id
           JOIN serials s ON s.id = ls.serial_id JOIN product_variants v ON v.id = s.variant_id
           JOIN stock_line_serials o ON o.serial_id = ls.serial_id AND o.line_id <> ls.line_id
           JOIN stock_moves m ON m.document_line_id = o.line_id
          WHERE dl.document_id = ? AND m.move_date > ? LIMIT 1",
    )
    .bind(doc_id)
    .bind(at)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some((sn, sku)) = row {
        return Err(AppError::business(
            "STOCK_BACKDATED_SERIAL",
            format!("Serial {sn} của SKU {sku} đã có phát sinh kho sau ngày chứng từ, không ghi lùi ngày được: đặt ngày chứng từ sau phát sinh đó"),
        ));
    }
    Ok(())
}

/// Tồn luỹ kế theo (kho, lô, tình trạng) của dòng xuất không được âm ở bất kỳ thời điểm nào (theo ngày sổ kho).
async fn check_running_balance(tx: &mut Tx<'_>, l: &LineRow, wh: u64) -> AppResult<()> {
    let row: Option<(DateTime<Utc>, Decimal)> = sqlx::query_as(
        "SELECT move_date, run FROM (
                SELECT id, move_date, SUM(qty_in - qty_out) OVER (ORDER BY move_date, id) AS run
                  FROM stock_moves WHERE variant_id = ? AND warehouse_id = ? AND lot_id <=> ? AND stock_status = ?) t
          WHERE run < 0 ORDER BY move_date, id LIMIT 1",
    )
    .bind(l.variant_id)
    .bind(wh)
    .bind(l.lot_id)
    .bind(&l.stock_status)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some((at, run)) = row {
        return Err(AppError::business(
            "STOCK_NOT_ENOUGH",
            format!(
                "SKU {}: ghi lùi ngày làm tồn kho âm {} vào ngày {} (hàng đã được xuất ở các phiếu sau ngày chứng từ)",
                l.sku,
                run.normalize(),
                vn_date(at).format("%d/%m/%Y")
            ),
        ));
    }
    Ok(())
}

/// Một phát sinh kho (không tính chuyển kho / đổi tình trạng) của SKU từ mốc tính lại.
#[derive(sqlx::FromRow)]
struct ReplayRow {
    move_id: u64,
    move_date: DateTime<Utc>,
    qty_in: Decimal,
    line_id: u64,
    document_id: u64,
    code: String,
    doc_type: String,
    source_type: Option<String>,
    source_id: Option<u64>,
    reversal_of_id: Option<u64>,
    posting_date: NaiveDate,
    doc_status: String,
    base_qty: Decimal,
    lot_id: Option<u64>,
    source_line_id: Option<u64>,
    unit_purchase_cost: Decimal,
    unit_landed_cost: Decimal,
    total_cost: Decimal,
}

/// Tính lại giá vốn của SKU từ các dòng sổ kho của chứng từ `doc_id` vừa ghi lùi ngày (ngày `at`): tua lớp giá / số dư
/// giá trị về trước mốc, phát lại các phát sinh từ mốc, ghi lại giá vốn dòng, sổ kho, dòng tiêu thụ lớp, lớp giá,
/// số dư giá trị, tổng phiếu và giá vốn dòng đơn bán. Trả về `true` khi có giá trị dòng nào đổi (cần dựng lại sổ).
async fn recost_variant(
    tx: &mut Tx<'_>,
    variant: u64,
    at: DateTime<Utc>,
    doc_id: u64,
    changes: &mut Vec<CostChange>,
) -> AppResult<bool> {
    let (first,): (Option<u64>,) = sqlx::query_as(
        "SELECT MIN(m.id) FROM stock_moves m JOIN stock_document_lines l ON l.id = m.document_line_id
          WHERE l.document_id = ? AND m.variant_id = ?",
    )
    .bind(doc_id)
    .bind(variant)
    .fetch_one(&mut **tx)
    .await?;
    let Some(first) = first else { return Ok(false) };
    let rows: Vec<ReplayRow> = sqlx::query_as(
        "SELECT m.id AS move_id, m.move_date, m.qty_in, l.id AS line_id, d.id AS document_id, d.code, d.doc_type, d.source_type,
                d.source_id, d.reversal_of_id, d.posting_date, d.status AS doc_status, l.base_qty, l.lot_id, l.source_line_id,
                l.unit_purchase_cost, l.unit_landed_cost, l.total_cost
           FROM stock_moves m JOIN stock_document_lines l ON l.id = m.document_line_id
           JOIN stock_documents d ON d.id = l.document_id
          WHERE m.variant_id = ? AND (m.move_date > ? OR (m.move_date = ? AND m.id >= ?))
            AND d.doc_type NOT IN ('TRANSFER_OUT', 'TRANSFER_IN', 'STATUS_CHANGE')
          ORDER BY m.move_date, m.id",
    )
    .bind(variant)
    .bind(at)
    .bind(at)
    .bind(first)
    .fetch_all(&mut **tx)
    .await?;
    let (sku, tracking): (String, String) = sqlx::query_as(
        "SELECT v.sku, p.tracking_type FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?",
    )
    .bind(variant)
    .fetch_one(&mut **tx)
    .await?;
    let serial = tracking == "SERIAL";

    type LayerRow = (u64, Option<u64>, u64, DateTime<Utc>, Decimal, Decimal, Decimal, Decimal);
    let layer_rows: Vec<LayerRow> = sqlx::query_as(
        "SELECT id, lot_id, receipt_line_id, layer_date, qty_in, qty_remaining, unit_purchase_cost, unit_landed_cost
           FROM cost_layers WHERE variant_id = ? ORDER BY id FOR UPDATE",
    )
    .bind(variant)
    .fetch_all(&mut **tx)
    .await?;
    let layer_of: HashMap<u64, u64> = layer_rows.iter().map(|r| (r.2, r.0)).collect();
    let layers: Vec<recost::Layer> = layer_rows
        .iter()
        .map(|r| recost::Layer {
            id: r.0,
            lot_id: r.1,
            date: r.3,
            qty_in: r.4,
            remaining: r.5,
            unit_purchase: r.6,
            unit_landed: r.7,
        })
        .collect();

    // Dòng tiêu thụ lớp của các dòng xuất trong khoảng tính lại và của dòng xuất gốc mà khách trả / phiếu đảo nhắc tới.
    let is_return = |r: &ReplayRow| r.reversal_of_id.is_none() && r.doc_type == "RETURN_IN";
    let mut ids: BTreeSet<u64> = rows.iter().map(|r| r.line_id).collect();
    ids.extend(rows.iter().filter(|r| r.reversal_of_id.is_some() || is_return(r)).filter_map(|r| r.source_line_id));
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT layer_id, issue_line_id, qty FROM cost_consumptions WHERE issue_line_id IN (",
    );
    let mut sep = qb.separated(", ");
    for id in &ids {
        sep.push_bind(*id);
    }
    qb.push(") ORDER BY id");
    let used: Vec<(u64, u64, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    let taken = |line: u64| -> Vec<(u64, Decimal)> {
        used.iter().filter(|u| u.1 == line && u.2 > Decimal::ZERO).map(|u| (u.0, -u.2)).collect()
    };
    let held = |line: u64| -> Vec<(u64, Decimal)> {
        let mut net: BTreeMap<u64, Decimal> = BTreeMap::new();
        for u in used.iter().filter(|u| u.1 == line) {
            *net.entry(u.0).or_default() += u.2;
        }
        net.into_iter().filter(|(_, q)| *q > Decimal::ZERO).collect()
    };
    // Chia dòng tiêu thụ âm của từng dòng xuất cho các lần khách trả theo thứ tự ghi sổ.
    let returned: BTreeSet<u64> = rows.iter().filter(|r| is_return(r)).filter_map(|r| r.source_line_id).collect();
    let mut restored: HashMap<u64, Vec<(u64, Decimal)>> = HashMap::new();
    if !returned.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT l.id, l.source_line_id, l.base_qty FROM stock_document_lines l
               JOIN stock_documents d ON d.id = l.document_id JOIN stock_moves m ON m.document_line_id = l.id
              WHERE d.doc_type = 'RETURN_IN' AND d.reversal_of_id IS NULL AND l.source_line_id IN (",
        );
        let mut sep = qb.separated(", ");
        for id in &returned {
            sep.push_bind(*id);
        }
        qb.push(") ORDER BY m.id");
        let all: Vec<(u64, u64, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
        for src in &returned {
            let neg: Vec<(u64, Decimal)> =
                used.iter().filter(|u| u.1 == *src && u.2 < Decimal::ZERO).map(|u| (u.0, -u.2)).collect();
            let rets: Vec<(u64, Decimal)> = all.iter().filter(|r| r.1 == *src).map(|r| (r.0, r.2)).collect();
            restored.extend(recost::attribute_returns(&neg, &rets));
        }
    }

    let periods: Vec<(NaiveDate, NaiveDate, String)> =
        sqlx::query_as("SELECT start_date, end_date, cost_method FROM fiscal_periods").fetch_all(&mut **tx).await?;
    let period_units: Vec<(NaiveDate, Decimal)> = sqlx::query_as(
        "SELECT p.end_date, pac.unit_cost FROM period_avg_costs pac JOIN fiscal_periods p ON p.id = pac.period_id
          WHERE pac.variant_id = ? ORDER BY p.end_date",
    )
    .bind(variant)
    .fetch_all(&mut **tx)
    .await?;
    let (qty, purchase_value, landed_value): (Decimal, Decimal, Decimal) =
        sqlx::query_as("SELECT qty, purchase_value, landed_value FROM avg_costs WHERE variant_id = ?")
            .bind(variant)
            .fetch_one(&mut **tx)
            .await?;

    let missing =
        |r: &ReplayRow| AppError::Internal(anyhow::anyhow!("không dựng được phát sinh của dòng kho {}", r.line_id));
    let mut events = Vec::with_capacity(rows.len());
    for r in &rows {
        let inbound = r.qty_in > Decimal::ZERO;
        let (kind, effect) = match (r.reversal_of_id.is_some(), inbound) {
            (false, true) if r.doc_type == "RECEIPT" => {
                (recost::Kind::In { layer: *layer_of.get(&r.line_id).ok_or_else(|| missing(r))? }, vec![])
            }
            (false, true) if r.doc_type == "RETURN_IN" => {
                let issue_line = r.source_line_id.ok_or_else(|| missing(r))?;
                let effect = restored.get(&r.line_id).cloned().unwrap_or_default();
                (recost::Kind::ReturnIn { issue_line, serial }, effect)
            }
            (false, false) => {
                let origin = r.doc_type == "RETURN_OUT" && r.source_type.as_deref() == Some("RETURN");
                let pick = if serial || origin { Pick::Kept } else { Pick::Free(r.lot_id) };
                (recost::Kind::Out { pick, layer_cost: origin }, taken(r.line_id))
            }
            (true, true) => {
                let orig_line = r.source_line_id.ok_or_else(|| missing(r))?;
                (recost::Kind::ReverseOut { orig_line }, held(orig_line))
            }
            (true, false) => {
                let orig = r.source_line_id.ok_or_else(|| missing(r))?;
                (recost::Kind::ReverseIn { layer: *layer_of.get(&orig).ok_or_else(|| missing(r))? }, taken(r.line_id))
            }
            _ => return Err(missing(r)),
        };
        let method = periods
            .iter()
            .find(|(s, e, _)| *s <= r.posting_date && r.posting_date <= *e)
            .and_then(|p| CostMethod::parse(&p.2))
            .unwrap_or(CostMethod::Fifo);
        events.push(recost::Event {
            line_id: r.line_id,
            qty: r.base_qty,
            method,
            provisional: period_units.iter().rev().find(|(end, _)| *end < r.posting_date).map(|p| p.1),
            stored: split_value(r.total_cost, r.unit_purchase_cost, r.unit_landed_cost),
            effect,
            kind,
        });
    }

    let outcome = recost::replay(&layers, AvgState { qty, purchase_value, landed_value }, &events).map_err(|e| match e {
        ReplayError::Short(line) => {
            let r = rows.iter().find(|r| r.line_id == line).expect("dòng thuộc khoảng tính lại");
            AppError::business(
                "STOCK_BACKDATED_CONFLICT",
                format!(
                    "SKU {sku}: ghi lùi ngày làm phiếu {} (ngày {}) không còn lấy được đúng lô / lớp giá đang dùng \
                     (lô, serial, phiếu nhập gốc của hàng trả NCC hoặc phiếu nhập đã huỷ). Hãy đặt ngày chứng từ từ ngày đó trở đi",
                    r.code,
                    vn_date(r.move_date).format("%d/%m/%Y")
                ),
            )
        }
        ReplayError::Inconsistent(line) => AppError::Internal(anyhow::anyhow!("lớp giá của SKU {sku} không khớp sổ kho (dòng {line})")),
    })?;

    // Ghi lại dòng tiêu thụ lớp của các dòng xuất phát lại (kèm dòng âm của các lần khách trả của chúng).
    for (e, r) in events.iter().zip(&rows) {
        if let Some(consumed) = &outcome.lines[&e.line_id].consumed {
            sqlx::query("DELETE FROM cost_consumptions WHERE issue_line_id = ?")
                .bind(r.line_id)
                .execute(&mut **tx)
                .await?;
            for (layer, q, up, ul) in consumed {
                sqlx::query(
                    "INSERT INTO cost_consumptions (layer_id, issue_line_id, qty, unit_purchase_cost, unit_landed_cost) VALUES (?, ?, ?, ?, ?)",
                )
                .bind(layer)
                .bind(r.line_id)
                .bind(q)
                .bind(up)
                .bind(ul)
                .execute(&mut **tx)
                .await?;
            }
        }
    }
    for e in &events {
        let (recost::Kind::ReturnIn { issue_line, .. }, Some(back)) = (&e.kind, &outcome.lines[&e.line_id].restored)
        else {
            continue;
        };
        let src = &outcome.lines[issue_line];
        let n = events.iter().find(|x| x.line_id == *issue_line).map(|x| x.qty).unwrap_or_default();
        for (layer, q) in back {
            sqlx::query(
                "INSERT INTO cost_consumptions (layer_id, issue_line_id, qty, unit_purchase_cost, unit_landed_cost) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(layer)
            .bind(issue_line)
            .bind(-*q)
            .bind(unit_cost(src.purchase, n))
            .bind(unit_cost(src.landed, n))
            .execute(&mut **tx)
            .await?;
        }
    }

    // Giá vốn dòng và sổ kho.
    let mut changed = false;
    let mut docs: BTreeSet<u64> = BTreeSet::new();
    for r in &rows {
        let c = &outcome.lines[&r.line_id];
        let total = c.total();
        let (up, ul) = (unit_cost(c.purchase, r.base_qty), unit_cost(c.landed, r.base_qty));
        if total == r.total_cost && up == r.unit_purchase_cost && ul == r.unit_landed_cost {
            continue;
        }
        let unit = unit_cost(total, r.base_qty);
        sqlx::query(
            "UPDATE stock_document_lines SET unit_cost = ?, unit_purchase_cost = ?, unit_landed_cost = ?, total_cost = ? WHERE id = ?",
        )
        .bind(unit)
        .bind(up)
        .bind(ul)
        .bind(total)
        .bind(r.line_id)
        .execute(&mut **tx)
        .await?;
        sqlx::query(
            "UPDATE stock_moves SET unit_cost = ?, value_in = IF(qty_in > 0, ?, 0), value_out = IF(qty_out > 0, ?, 0) WHERE id = ?",
        )
        .bind(unit)
        .bind(total)
        .bind(total)
        .bind(r.move_id)
        .execute(&mut **tx)
        .await?;
        changed = true;
        docs.insert(r.document_id);
        if r.document_id != doc_id && money(total) != money(r.total_cost) {
            changes.push(CostChange {
                document_id: r.document_id,
                code: r.code.clone(),
                doc_date: r.move_date,
                sku: sku.clone(),
                old_value: r.total_cost,
                new_value: total,
            });
        }
    }

    // Lớp giá, số dư giá trị.
    for l in &layers {
        let rem = outcome.remaining.get(&l.id).copied().unwrap_or(l.remaining);
        if rem != l.remaining {
            sqlx::query("UPDATE cost_layers SET qty_remaining = ? WHERE id = ?")
                .bind(rem)
                .bind(l.id)
                .execute(&mut **tx)
                .await?;
        }
    }
    save_avg(tx, &HashMap::from([(variant, outcome.avg)])).await?;

    // Tổng phiếu; giá vốn dòng đơn bán của phiếu xuất bán còn hiệu lực.
    for d in &docs {
        sqlx::query(
            "UPDATE stock_documents SET total_value = (SELECT COALESCE(SUM(total_cost), 0) FROM stock_document_lines WHERE document_id = ?)
              WHERE id = ?",
        )
        .bind(d)
        .bind(d)
        .execute(&mut **tx)
        .await?;
        let r = rows.iter().find(|r| r.document_id == *d).expect("phiếu thuộc khoảng tính lại");
        if let (true, Some(so)) =
            (r.doc_type == "ISSUE" && r.source_type.as_deref() == Some("SO") && r.doc_status == "POSTED", r.source_id)
        {
            sqlx::query(
                "UPDATE sales_order_lines sol SET cogs_amount = (SELECT COALESCE(SUM(total_cost), 0) FROM stock_document_lines
                                                                  WHERE document_id = ? AND source_line_id = sol.id)
                  WHERE sol.order_id = ?",
            )
            .bind(d)
            .bind(so)
            .execute(&mut **tx)
            .await?;
            sqlx::query(
                "UPDATE sales_orders SET cogs_amount = (SELECT COALESCE(SUM(cogs_amount), 0) FROM sales_order_lines WHERE order_id = ?)
                  WHERE id = ?",
            )
            .bind(so)
            .bind(so)
            .execute(&mut **tx)
            .await?;
        }
    }
    Ok(changed)
}

/// Ghi sổ chứng từ kho nháp: sinh sổ kho, cập nhật tồn, lớp giá và giá vốn từng dòng.
pub async fn post_document(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<()> {
    post_document_recost(tx, doc_id, user_id).await.map(|_| ())
}

/// Như `post_document`, trả thêm các dòng chứng từ khác có giá vốn đổi khi ghi lùi ngày (dùng để xem trước).
pub async fn post_document_recost(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<Recost> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "DRAFT" {
        return Err(AppError::Conflict(format!("Phiếu {} không còn ở trạng thái nháp", doc.code)));
    }
    let dir = Direction::of(&doc.doc_type)
        .ok_or_else(|| AppError::business("DOC_TYPE_UNSUPPORTED", "Loại chứng từ kho này chưa ghi sổ được"))?;
    let lines = load_lines(tx, doc_id).await?;
    if lines.is_empty() {
        return Err(AppError::business("DOC_EMPTY", "Phiếu chưa có dòng hàng"));
    }
    let date = vn_date(doc.doc_date);
    let variants = variants_of(&lines);
    // Ghi lùi ngày có thể phải dựng lại sổ (khoá riêng mọi kỳ mở): khoá trước khi khoá chung kỳ của chứng từ và khoá
    // giá vốn, để không nâng khoá giữa chừng rồi deadlock với giao dịch ghi sổ khác cùng kỳ / cùng SKU.
    if !variants_after(tx, &variants, doc.doc_date).await?.is_empty() {
        journal::lock_open_periods(tx).await?;
    }
    let (period_id, method) = open_period(tx, date).await?;

    let mut avg = lock_avg(tx, &variants).await?;
    // Ghi lùi ngày: SKU đã có phát sinh muộn hơn thì ghi xong phải tính lại giá vốn các phát sinh đó (đọc bản mới nhất
    // sau khi khoá SKU, không theo ảnh chụp có thể đã cũ).
    let later = fresh_variants_after(tx, &variants, doc.doc_date, &avg).await?;
    if !later.is_empty() {
        check_landed_after(tx, &later, doc.doc_date).await?;
    }

    let today = vn_date(Utc::now());
    let mut total = Decimal::ZERO;
    for l in &lines {
        check_tracking(l)?;
        let state = avg.get_mut(&l.variant_id).expect("đã khoá");
        match dir {
            Direction::In => {
                let value = money(l.qty * l.unit_price.unwrap_or_default());
                let unit = unit_cost(value, l.base_qty);
                let layer_id = sqlx::query(
                    "INSERT INTO cost_layers (variant_id, lot_id, receipt_line_id, layer_date, qty_in, qty_remaining,
                                              unit_purchase_cost, unit_landed_cost, unit_cost)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
                )
                .bind(l.variant_id)
                .bind(l.lot_id)
                .bind(l.id)
                .bind(doc.doc_date)
                .bind(l.base_qty)
                .bind(l.base_qty)
                .bind(unit)
                .bind(unit)
                .execute(&mut **tx)
                .await?
                .last_insert_id();
                if let Some(lot) = l.lot_id {
                    sqlx::query("UPDATE lots SET receipt_line_id = COALESCE(receipt_line_id, ?) WHERE id = ?")
                        .bind(l.id)
                        .bind(lot)
                        .execute(&mut **tx)
                        .await?;
                }
                receive_serials(tx, l, doc.warehouse_id, layer_id).await?;
                state.receive(l.base_qty, value, Decimal::ZERO);
                add_balance(tx, l, doc.warehouse_id).await?;
                insert_move(tx, l, l.id, doc.warehouse_id, doc.doc_date, dir, unit, value).await?;
                total += set_line_cost(tx, l.id, l.base_qty, value, Decimal::ZERO).await?;
            }
            Direction::Out => {
                // Hàng thiếu khi nhận chuyển kho / kiểm kê đã không còn trong kho, không chặn theo hạn dùng.
                let exempt = matches!(doc.doc_type.as_str(), "DAMAGE" | "RETURN_OUT")
                    || matches!(doc.source_type.as_deref(), Some("TRANSFER" | "COUNT"));
                if l.exp_date.is_some_and(|e| e < today) && !exempt {
                    return Err(AppError::business(
                        "LOT_EXPIRED",
                        format!("Lô của SKU {} đã hết hạn, không được xuất", l.sku),
                    ));
                }
                take_balance(tx, l, doc.warehouse_id).await?;
                // Trả hàng NCC: lấy đúng lớp giá của dòng nhập gốc, giá trị theo giá nhập gốc ở mọi phương pháp.
                let origin = (doc.doc_type == "RETURN_OUT" && doc.source_type.as_deref() == Some("RETURN"))
                    .then_some(l.source_line_id)
                    .flatten();
                let fifo = consume_layers(tx, l, doc.warehouse_id, origin).await?;
                let (purchase, landed) = match method {
                    _ if origin.is_some() => fifo,
                    // Xuất hết tồn SKU: lấy toàn bộ giá trị còn lại (khớp sổ cái) như bình quân, không để sót phần lẻ
                    // do đơn giá lớp giá chỉ giữ 4 chữ số (giá nhập / chi phí mua chia theo số lượng). Phát lại ở recost.rs.
                    CostMethod::Fifo if l.base_qty >= state.qty => (state.purchase_value, state.landed_value),
                    CostMethod::Fifo => fifo,
                    CostMethod::AvgMoving => state.avg_value(l.base_qty),
                    CostMethod::AvgPeriod => {
                        let unit =
                            provisional_unit_cost(tx, l.variant_id, date).await?.unwrap_or_else(|| state.unit_cost());
                        split_value(money(unit * l.base_qty), state.purchase_value, state.landed_value)
                    }
                };
                state.issue(l.base_qty, purchase, landed);
                let value = purchase + landed;
                insert_move(tx, l, l.id, doc.warehouse_id, doc.doc_date, dir, unit_cost(value, l.base_qty), value)
                    .await?;
                total += set_line_cost(tx, l.id, l.base_qty, purchase, landed).await?;
            }
        }
    }
    save_avg(tx, &avg).await?;
    sqlx::query(
        "UPDATE stock_documents SET status = 'POSTED', period_id = ?, posting_date = ?, total_value = ?, posted_at = NOW(3),
                posted_by = ?, version = version + 1
          WHERE id = ?",
    )
    .bind(period_id)
    .bind(date)
    .bind(total)
    .bind(user_id)
    .bind(doc_id)
    .execute(&mut **tx)
    .await?;

    let mut out = Recost { variants: later.len(), changes: Vec::new() };
    if !later.is_empty() {
        check_backdated_serials(tx, doc_id, doc.doc_date).await?;
        if dir == Direction::Out {
            for l in lines.iter().filter(|l| later.contains(&l.variant_id)) {
                check_running_balance(tx, l, doc.warehouse_id).await?;
            }
        }
        let mut changed = false;
        for v in &later {
            changed |= recost_variant(tx, *v, doc.doc_date, doc_id, &mut out.changes).await?;
        }
        if changed {
            // Giá vốn của các chứng từ sau đã đổi: sinh lại bút toán các kỳ đang mở (gồm cả chứng từ này).
            journal::rebuild_open_periods(tx, user_id).await?;
            return Ok(out);
        }
    }
    journal::post_stock_document(tx, doc_id, user_id).await?;
    Ok(out)
}

/// Huỷ chứng từ đã ghi sổ bằng chứng từ đảo (ngày hiện tại, cùng giá vốn đã chốt).
/// Phiếu nhập chỉ huỷ được khi hàng của nó chưa bị xuất sau đó. Trả về (id, số) chứng từ đảo.
pub async fn reverse_document(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<(u64, String)> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "POSTED" {
        return Err(AppError::Conflict(format!("Phiếu {} chưa ghi sổ hoặc đã huỷ", doc.code)));
    }
    if doc.reversal_of_id.is_some() {
        return Err(AppError::Conflict(format!("Phiếu {} là phiếu huỷ, không huỷ lại được", doc.code)));
    }
    let dir = Direction::of(&doc.doc_type)
        .ok_or_else(|| AppError::business("DOC_TYPE_UNSUPPORTED", "Loại chứng từ kho này chưa huỷ được"))?;
    let lines = load_lines(tx, doc_id).await?;
    let now = Utc::now();
    let date = vn_date(now);
    let (period_id, _) = open_period(tx, date).await?;
    let variants = variants_of(&lines);
    let mut avg = lock_avg(tx, &variants).await?;

    if dir == Direction::In && !lines.is_empty() {
        let (landed,): (Option<String>,) = sqlx::query_as(
            "SELECT MIN(c.code) FROM landed_cost_allocations a JOIN landed_costs c ON c.id = a.landed_cost_id
               JOIN stock_document_lines l ON l.id = a.receipt_line_id
              WHERE l.document_id = ? AND c.status = 'POSTED'",
        )
        .bind(doc_id)
        .fetch_one(&mut **tx)
        .await?;
        if let Some(code) = landed {
            return Err(AppError::business(
                "DOC_HAS_LANDED_COST",
                format!("Phiếu nhập đã được phân bổ chi phí mua hàng {code}, hãy huỷ phiếu chi phí mua trước"),
            ));
        }
        // Có phiếu xuất còn hiệu lực ghi sau phiếu nhập này → hàng (và giá vốn) đã bị dùng.
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT v.sku FROM stock_moves m
               JOIN stock_document_lines dl ON dl.id = m.document_line_id
               JOIN stock_documents d ON d.id = dl.document_id
               JOIN product_variants v ON v.id = m.variant_id
              WHERE m.qty_out > 0 AND d.status = 'POSTED' AND d.reversal_of_id IS NULL
                AND m.id > (SELECT MAX(m2.id) FROM stock_moves m2 JOIN stock_document_lines l2 ON l2.id = m2.document_line_id
                             WHERE l2.document_id = ",
        );
        qb.push_bind(doc_id).push(") AND m.variant_id IN (");
        let mut sep = qb.separated(", ");
        for v in &variants {
            sep.push_bind(*v);
        }
        qb.push(") LIMIT 1");
        if let Some((sku,)) = qb.build_query_as::<(String,)>().fetch_optional(&mut **tx).await? {
            return Err(AppError::business(
                "DOC_ALREADY_ISSUED",
                format!("SKU {sku} đã phát sinh xuất kho sau phiếu nhập này nên không huỷ được phiếu"),
            ));
        }
    }

    let code = next_number_at(tx, sequence_for(dir), now).await?;
    let new_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, reason_id, warehouse_id, partner_id, source_type, source_id, doc_date,
                                      posting_date, period_id, supplier_invoice_no, supplier_invoice_date, status, total_value,
                                      note, reversal_of_id, created_by, posted_at, posted_by)
         SELECT ?, doc_type, reason_id, warehouse_id, partner_id, source_type, source_id, ?, ?, ?, supplier_invoice_no,
                supplier_invoice_date, 'POSTED', total_value, ?, id, ?, NOW(3), ?
           FROM stock_documents WHERE id = ?",
    )
    .bind(&code)
    .bind(now)
    .bind(date)
    .bind(period_id)
    .bind(format!("Huỷ phiếu {}", doc.code))
    .bind(user_id)
    .bind(user_id)
    .bind(doc_id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();

    let wh = doc.warehouse_id;
    for l in &lines {
        let new_line = sqlx::query(
            "INSERT INTO stock_document_lines (document_id, line_no, variant_id, unit_id, factor, qty, base_qty, lot_id,
                                               serial_nos, stock_status, unit_price, unit_cost, unit_purchase_cost,
                                               unit_landed_cost, total_cost, source_line_id, note)
             SELECT ?, line_no, variant_id, unit_id, factor, qty, base_qty, lot_id, serial_nos, stock_status, unit_price,
                    unit_cost, unit_purchase_cost, unit_landed_cost, total_cost, id, note
               FROM stock_document_lines WHERE id = ?",
        )
        .bind(new_id)
        .bind(l.id)
        .execute(&mut **tx)
        .await?
        .last_insert_id();
        let (purchase, landed) = split_value(l.total_cost, l.unit_purchase_cost, l.unit_landed_cost);
        let serial_ids: Vec<(u64,)> = sqlx::query_as("SELECT serial_id FROM stock_line_serials WHERE line_id = ?")
            .bind(l.id)
            .fetch_all(&mut **tx)
            .await?;
        let state = avg.get_mut(&l.variant_id).expect("đã khoá");
        match dir.flip() {
            // Đảo phiếu nhập: lấy lại hàng ra, đóng lớp giá của dòng nhập.
            Direction::Out => {
                take_balance(tx, l, wh).await?;
                let layer: Option<(u64, Decimal, Decimal)> = sqlx::query_as(
                    "SELECT id, qty_in, qty_remaining FROM cost_layers WHERE receipt_line_id = ? FOR UPDATE",
                )
                .bind(l.id)
                .fetch_optional(&mut **tx)
                .await?;
                match layer {
                    Some((layer_id, qty_in, remaining)) if remaining == qty_in => {
                        sqlx::query("UPDATE cost_layers SET qty_remaining = 0 WHERE id = ?")
                            .bind(layer_id)
                            .execute(&mut **tx)
                            .await?;
                        sqlx::query(
                            "INSERT INTO cost_consumptions (layer_id, issue_line_id, qty, unit_purchase_cost, unit_landed_cost)
                             VALUES (?, ?, ?, ?, ?)",
                        )
                        .bind(layer_id)
                        .bind(new_line)
                        .bind(qty_in)
                        .bind(l.unit_purchase_cost)
                        .bind(l.unit_landed_cost)
                        .execute(&mut **tx)
                        .await?;
                    }
                    _ => {
                        return Err(AppError::business(
                            "DOC_ALREADY_ISSUED",
                            format!("Hàng SKU {} của phiếu nhập đã được xuất nên không huỷ được phiếu", l.sku),
                        ))
                    }
                }
                for (sid,) in &serial_ids {
                    let n = sqlx::query(
                        "UPDATE serials SET status = 'CANCELLED', warehouse_id = NULL
                          WHERE id = ? AND status IN ('IN_STOCK', 'DEFECTIVE') AND warehouse_id = ?",
                    )
                    .bind(sid)
                    .bind(wh)
                    .execute(&mut **tx)
                    .await?
                    .rows_affected();
                    if n == 0 {
                        return Err(AppError::business(
                            "SERIAL_NOT_AVAILABLE",
                            format!("Serial của SKU {} không còn trong kho", l.sku),
                        ));
                    }
                    link_serial(tx, new_line, *sid).await?;
                }
                state.issue(l.base_qty, purchase, landed);
                insert_move(tx, l, new_line, wh, now, Direction::Out, l.unit_cost, l.total_cost).await?;
            }
            // Đảo phiếu xuất: trả hàng về đúng các lớp giá đã tiêu thụ.
            Direction::In => {
                let used: Vec<(u64, Decimal)> =
                    sqlx::query_as("SELECT layer_id, qty FROM cost_consumptions WHERE issue_line_id = ?")
                        .bind(l.id)
                        .fetch_all(&mut **tx)
                        .await?;
                for (layer, q) in used {
                    sqlx::query("UPDATE cost_layers SET qty_remaining = qty_remaining + ? WHERE id = ?")
                        .bind(q)
                        .bind(layer)
                        .execute(&mut **tx)
                        .await?;
                }
                let back = if l.stock_status == "DEFECTIVE" { "DEFECTIVE" } else { "IN_STOCK" };
                for (sid,) in &serial_ids {
                    sqlx::query("UPDATE serials SET status = ?, warehouse_id = ? WHERE id = ?")
                        .bind(back)
                        .bind(wh)
                        .bind(sid)
                        .execute(&mut **tx)
                        .await?;
                    link_serial(tx, new_line, *sid).await?;
                }
                state.receive(l.base_qty, purchase, landed);
                add_balance(tx, l, wh).await?;
                insert_move(tx, l, new_line, wh, now, Direction::In, l.unit_cost, l.total_cost).await?;
            }
        }
    }
    save_avg(tx, &avg).await?;
    sqlx::query("UPDATE stock_documents SET status = 'CANCELLED', version = version + 1 WHERE id = ?")
        .bind(doc_id)
        .execute(&mut **tx)
        .await?;
    journal::post_stock_document(tx, new_id, user_id).await?;
    Ok((new_id, code))
}

// ---------------------------------------------------------------- chuyển kho

/// Dòng ở tình trạng / kho khác (chân thứ hai của một bước chuyển kho).
fn with_status(l: &LineRow, status: &str) -> LineRow {
    LineRow { stock_status: status.to_string(), ..l.clone() }
}

/// Chuyển serial giữa hai trạng thái / kho; serial phải đang ở `from_status` tại `from_wh` (và đúng lô nếu có).
#[allow(clippy::too_many_arguments)]
async fn move_serials(
    tx: &mut Tx<'_>,
    l: &LineRow,
    line_id: u64,
    from_status: &str,
    from_wh: u64,
    to_status: &str,
    to_wh: u64,
) -> AppResult<()> {
    for sn in l.serials() {
        let row: Option<(u64,)> = sqlx::query_as(
            "SELECT id FROM serials WHERE variant_id = ? AND serial_no = ? AND status = ? AND warehouse_id = ?
                AND (? IS NULL OR lot_id = ?) FOR UPDATE",
        )
        .bind(l.variant_id)
        .bind(sn)
        .bind(from_status)
        .bind(from_wh)
        .bind(l.lot_id)
        .bind(l.lot_id)
        .fetch_optional(&mut **tx)
        .await?;
        let (id,) = row.ok_or_else(|| {
            AppError::business("SERIAL_NOT_AVAILABLE", format!("Serial {sn} của SKU {} không có sẵn trong kho", l.sku))
        })?;
        sqlx::query("UPDATE serials SET status = ?, warehouse_id = ? WHERE id = ?")
            .bind(to_status)
            .bind(to_wh)
            .bind(id)
            .execute(&mut **tx)
            .await?;
        link_serial(tx, line_id, id).await?;
    }
    Ok(())
}

/// Dời số lượng của dòng từ (kho, tình trạng) này sang (kho, tình trạng) khác: 2 dòng sổ kho cùng giá trị
/// (đơn giá bình quân hiện tại của SKU, chỉ để theo dõi giá trị theo kho), lớp giá / giá vốn không đổi.
#[allow(clippy::too_many_arguments)]
async fn relocate(
    tx: &mut Tx<'_>,
    l: &LineRow,
    line_id: u64,
    from: (u64, &str),
    to: (u64, &str),
    at: DateTime<Utc>,
    unit: Decimal,
) -> AppResult<Decimal> {
    let src = with_status(l, from.1);
    let dst = with_status(l, to.1);
    take_balance(tx, &src, from.0).await?;
    add_balance(tx, &dst, to.0).await?;
    let serial_status = |s: &str| if s == "GOOD" { "IN_STOCK" } else { s }.to_string();
    move_serials(tx, l, line_id, &serial_status(from.1), from.0, &serial_status(to.1), to.0).await?;
    let value = money(unit * l.base_qty);
    insert_move(tx, &src, line_id, from.0, at, Direction::Out, unit, value).await?;
    insert_move(tx, &dst, line_id, to.0, at, Direction::In, unit, value).await?;
    Ok(value)
}

async fn finish_doc(
    tx: &mut Tx<'_>,
    doc_id: u64,
    period_id: u64,
    date: NaiveDate,
    total: Decimal,
    user_id: Option<u64>,
) -> AppResult<()> {
    sqlx::query(
        "UPDATE stock_documents SET status = 'POSTED', period_id = ?, posting_date = ?, total_value = ?, posted_at = NOW(3),
                posted_by = ?, version = version + 1 WHERE id = ?",
    )
    .bind(period_id)
    .bind(date)
    .bind(total)
    .bind(user_id)
    .bind(doc_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Chuyển kho bước 1 — ghi sổ phiếu xuất chuyển nháp (TRANSFER_OUT, đã có dòng, tình trạng Tốt) ở kho nguồn:
/// trừ tồn khả dụng kho nguồn, tăng tồn "Đang chuyển" ở kho đích. Chặn lô hết hạn.
pub async fn post_transfer_out(tx: &mut Tx<'_>, doc_id: u64, to_wh: u64, user_id: Option<u64>) -> AppResult<()> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "DRAFT" || doc.doc_type != "TRANSFER_OUT" {
        return Err(AppError::Conflict(format!("Phiếu {} không phải phiếu xuất chuyển nháp", doc.code)));
    }
    let lines = load_lines(tx, doc_id).await?;
    if lines.is_empty() {
        return Err(AppError::business("DOC_EMPTY", "Phiếu chưa có dòng hàng"));
    }
    let date = vn_date(doc.doc_date);
    let (period_id, _) = open_period(tx, date).await?;
    let avg = lock_avg(tx, &variants_of(&lines)).await?;
    let today = vn_date(Utc::now());
    let mut total = Decimal::ZERO;
    for l in &lines {
        check_tracking(l)?;
        if l.exp_date.is_some_and(|e| e < today) {
            return Err(AppError::business(
                "LOT_EXPIRED",
                format!("Lô của SKU {} đã hết hạn, không được chuyển kho", l.sku),
            ));
        }
        let unit = avg[&l.variant_id].unit_cost();
        let value =
            relocate(tx, l, l.id, (doc.warehouse_id, "GOOD"), (to_wh, "IN_TRANSIT"), doc.doc_date, unit).await?;
        total += set_line_cost(tx, l.id, l.base_qty, value, Decimal::ZERO).await?;
    }
    finish_doc(tx, doc_id, period_id, date, total, user_id).await
}

/// Chuyển kho bước 2 — ghi sổ phiếu nhận chuyển nháp (TRANSFER_IN, dòng = SL thực nhận) ở kho đích:
/// "Đang chuyển" → Tốt. Phần thiếu do nơi gọi xử lý bằng phiếu xuất riêng.
pub async fn post_transfer_in(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<()> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "DRAFT" || doc.doc_type != "TRANSFER_IN" {
        return Err(AppError::Conflict(format!("Phiếu {} không phải phiếu nhận chuyển nháp", doc.code)));
    }
    let lines = load_lines(tx, doc_id).await?;
    let date = vn_date(doc.doc_date);
    let (period_id, _) = open_period(tx, date).await?;
    let avg = lock_avg(tx, &variants_of(&lines)).await?;
    let mut total = Decimal::ZERO;
    let wh = doc.warehouse_id;
    for l in &lines {
        check_tracking(l)?;
        let unit = avg[&l.variant_id].unit_cost();
        let value = relocate(tx, l, l.id, (wh, "IN_TRANSIT"), (wh, "GOOD"), doc.doc_date, unit).await?;
        total += set_line_cost(tx, l.id, l.base_qty, value, Decimal::ZERO).await?;
    }
    finish_doc(tx, doc_id, period_id, date, total, user_id).await
}

/// Đổi tình trạng trong cùng kho (hàng lỗi: Tốt → Lỗi, sửa xong Lỗi → Tốt): ghi sổ phiếu STATUS_CHANGE nháp,
/// lấy phần khả dụng ở `from` sang `to`. Giá vốn / lớp giá không đổi, không sinh bút toán.
pub async fn post_status_change(
    tx: &mut Tx<'_>,
    doc_id: u64,
    from: &str,
    to: &str,
    user_id: Option<u64>,
) -> AppResult<()> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "DRAFT" || doc.doc_type != "STATUS_CHANGE" {
        return Err(AppError::Conflict(format!("Phiếu {} không phải phiếu đổi tình trạng nháp", doc.code)));
    }
    let lines = load_lines(tx, doc_id).await?;
    if lines.is_empty() {
        return Err(AppError::business("DOC_EMPTY", "Phiếu chưa có dòng hàng"));
    }
    let date = vn_date(doc.doc_date);
    let (period_id, _) = open_period(tx, date).await?;
    let avg = lock_avg(tx, &variants_of(&lines)).await?;
    let mut total = Decimal::ZERO;
    let wh = doc.warehouse_id;
    for l in &lines {
        check_tracking(l)?;
        let unit = avg[&l.variant_id].unit_cost();
        let value = relocate(tx, l, l.id, (wh, from), (wh, to), doc.doc_date, unit).await?;
        total += set_line_cost(tx, l.id, l.base_qty, value, Decimal::ZERO).await?;
    }
    finish_doc(tx, doc_id, period_id, date, total, user_id).await
}

/// Khách trả hàng — ghi sổ phiếu nhập hoàn nháp (RETURN_IN, mỗi dòng có `source_line_id` = dòng phiếu xuất bán gốc):
/// trả hàng về đúng các lớp giá đã tiêu thụ khi xuất (serial về đúng lớp của serial), giá trị = giá vốn đơn vị lúc xuất.
/// Phần đã hoàn ghi thành dòng tiêu thụ âm của dòng xuất, nên trả nhiều lần không vượt số đã xuất.
pub async fn post_return_in(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<()> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "DRAFT" || doc.doc_type != "RETURN_IN" {
        return Err(AppError::Conflict(format!("Phiếu {} không phải phiếu nhập hoàn nháp", doc.code)));
    }
    let lines = load_lines(tx, doc_id).await?;
    if lines.is_empty() {
        return Err(AppError::business("DOC_EMPTY", "Phiếu chưa có dòng hàng"));
    }
    let date = vn_date(doc.doc_date);
    let (period_id, _) = open_period(tx, date).await?;
    let mut avg = lock_avg(tx, &variants_of(&lines)).await?;
    let wh = doc.warehouse_id;
    let mut total = Decimal::ZERO;
    for l in &lines {
        check_tracking(l)?;
        let issue_line = l
            .source_line_id
            .ok_or_else(|| AppError::Internal(anyhow::anyhow!("dòng nhập hoàn thiếu dòng xuất gốc")))?;
        let (up, ul): (Decimal, Decimal) =
            sqlx::query_as("SELECT unit_purchase_cost, unit_landed_cost FROM stock_document_lines WHERE id = ?")
                .bind(issue_line)
                .fetch_one(&mut **tx)
                .await?;
        // Lớp giá cần hoàn: serial → lớp của từng serial; hàng khác → phần tiêu thụ còn lại của dòng xuất.
        let restore: Vec<(u64, Decimal)> = if l.tracking_type == "SERIAL" {
            let mut per_layer: BTreeMap<u64, Decimal> = BTreeMap::new();
            for sn in l.serials() {
                // Serial phải thuộc chính dòng xuất gốc: giá vốn hoàn lấy theo dòng xuất, lớp giá theo serial, lệch dòng thì
                // nhập theo giá dòng này nhưng trả về lớp giá của dòng khác.
                let row: Option<(u64, String, Option<u64>, bool)> = sqlx::query_as(
                    "SELECT s.id, s.status, s.cost_layer_id,
                            EXISTS(SELECT 1 FROM stock_line_serials ls WHERE ls.line_id = ? AND ls.serial_id = s.id)
                       FROM serials s WHERE s.variant_id = ? AND s.serial_no = ? FOR UPDATE",
                )
                .bind(issue_line)
                .bind(l.variant_id)
                .bind(sn)
                .fetch_optional(&mut **tx)
                .await?;
                match row {
                    Some((_, status, Some(layer), true)) if status == "ISSUED" => {
                        *per_layer.entry(layer).or_default() += Decimal::ONE
                    }
                    Some((_, status, Some(_), false)) if status == "ISSUED" => {
                        return Err(AppError::business(
                            "SERIAL_NOT_IN_ORIGIN",
                            format!("Serial {sn} của SKU {} không thuộc dòng xuất của chứng từ gốc", l.sku),
                        ))
                    }
                    _ => {
                        return Err(AppError::business(
                            "SERIAL_NOT_AVAILABLE",
                            format!("Serial {sn} của SKU {} không ở trạng thái đã xuất", l.sku),
                        ))
                    }
                }
            }
            per_layer.into_iter().collect()
        } else {
            let open: Vec<(u64, Decimal)> = sqlx::query_as(
                "SELECT layer_id, SUM(qty) FROM cost_consumptions WHERE issue_line_id = ? GROUP BY layer_id HAVING SUM(qty) > 0
                  ORDER BY layer_id DESC",
            )
            .bind(issue_line)
            .fetch_all(&mut **tx)
            .await?;
            fifo_allocate(&open, l.base_qty).ok_or_else(|| {
                AppError::business(
                    "RETURN_OVER_ISSUED",
                    format!("SKU {}: số lượng nhập hoàn vượt số đã xuất của dòng gốc", l.sku),
                )
            })?
        };
        for (layer, q) in &restore {
            sqlx::query("UPDATE cost_layers SET qty_remaining = qty_remaining + ? WHERE id = ?")
                .bind(q)
                .bind(layer)
                .execute(&mut **tx)
                .await?;
            sqlx::query(
                "INSERT INTO cost_consumptions (layer_id, issue_line_id, qty, unit_purchase_cost, unit_landed_cost) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(layer)
            .bind(issue_line)
            .bind(-*q)
            .bind(up)
            .bind(ul)
            .execute(&mut **tx)
            .await?;
        }
        let serial_status = if l.stock_status == "DEFECTIVE" { "DEFECTIVE" } else { "IN_STOCK" };
        for sn in l.serials() {
            let (sid,): (u64,) = sqlx::query_as("SELECT id FROM serials WHERE variant_id = ? AND serial_no = ?")
                .bind(l.variant_id)
                .bind(sn)
                .fetch_one(&mut **tx)
                .await?;
            sqlx::query("UPDATE serials SET status = ?, warehouse_id = ? WHERE id = ?")
                .bind(serial_status)
                .bind(wh)
                .bind(sid)
                .execute(&mut **tx)
                .await?;
            link_serial(tx, l.id, sid).await?;
        }
        let (purchase, landed) = (money(up * l.base_qty), money(ul * l.base_qty));
        avg.get_mut(&l.variant_id).expect("đã khoá").receive(l.base_qty, purchase, landed);
        add_balance(tx, l, wh).await?;
        insert_move(
            tx,
            l,
            l.id,
            wh,
            doc.doc_date,
            Direction::In,
            unit_cost(purchase + landed, l.base_qty),
            purchase + landed,
        )
        .await?;
        total += set_line_cost(tx, l.id, l.base_qty, purchase, landed).await?;
    }
    save_avg(tx, &avg).await?;
    finish_doc(tx, doc_id, period_id, date, total, user_id).await?;
    journal::post_stock_document(tx, doc_id, user_id).await
}

/// Huỷ chuyển kho khi hàng còn đang chuyển: phiếu đảo của phiếu xuất chuyển, hàng "Đang chuyển" ở kho đích về lại
/// tình trạng Tốt ở kho nguồn. Trả về (id, số) phiếu đảo.
pub async fn reverse_transfer_out(
    tx: &mut Tx<'_>,
    doc_id: u64,
    to_wh: u64,
    user_id: Option<u64>,
) -> AppResult<(u64, String)> {
    let doc = load_doc(tx, doc_id).await?;
    if doc.status != "POSTED" || doc.doc_type != "TRANSFER_OUT" || doc.reversal_of_id.is_some() {
        return Err(AppError::Conflict(format!("Phiếu {} không huỷ được", doc.code)));
    }
    let lines = load_lines(tx, doc_id).await?;
    let now = Utc::now();
    let date = vn_date(now);
    let (period_id, _) = open_period(tx, date).await?;
    lock_avg(tx, &variants_of(&lines)).await?;
    let code = next_number_at(tx, sequence_for(Direction::Out), now).await?;
    let new_id = sqlx::query(
        "INSERT INTO stock_documents (code, doc_type, warehouse_id, source_type, source_id, doc_date, posting_date, status,
                                      note, reversal_of_id, created_by)
         SELECT ?, doc_type, warehouse_id, source_type, source_id, ?, ?, 'DRAFT', ?, id, ? FROM stock_documents WHERE id = ?",
    )
    .bind(&code)
    .bind(now)
    .bind(date)
    .bind(format!("Huỷ phiếu {}", doc.code))
    .bind(user_id)
    .bind(doc_id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    let mut total = Decimal::ZERO;
    for l in &lines {
        let new_line = sqlx::query(
            "INSERT INTO stock_document_lines (document_id, line_no, variant_id, unit_id, factor, qty, base_qty, lot_id,
                                               serial_nos, stock_status, unit_cost, unit_purchase_cost, total_cost, source_line_id)
             SELECT ?, line_no, variant_id, unit_id, factor, qty, base_qty, lot_id, serial_nos, stock_status, unit_cost,
                    unit_purchase_cost, total_cost, id
               FROM stock_document_lines WHERE id = ?",
        )
        .bind(new_id)
        .bind(l.id)
        .execute(&mut **tx)
        .await?
        .last_insert_id();
        total += relocate(tx, l, new_line, (to_wh, "IN_TRANSIT"), (doc.warehouse_id, "GOOD"), now, l.unit_cost).await?;
    }
    finish_doc(tx, new_id, period_id, date, total, user_id).await?;
    sqlx::query("UPDATE stock_documents SET status = 'CANCELLED', version = version + 1 WHERE id = ?")
        .bind(doc_id)
        .execute(&mut **tx)
        .await?;
    Ok((new_id, code))
}

/// Kết quả phân bổ chi phí mua cho một dòng nhập.
#[derive(Debug, Clone, Copy)]
pub struct LandedApplied {
    pub layer_id: u64,
    pub layer_qty_remaining: Decimal,
    pub to_inventory: Decimal,
    pub to_cogs: Decimal,
}

/// Lớp giá của dòng nhập (khoá): (id, SKU, SL nhập, SL còn lại, đơn giá chi phí mua).
async fn receipt_layer(tx: &mut Tx<'_>, receipt_line_id: u64) -> AppResult<(u64, u64, Decimal, Decimal, Decimal)> {
    let row: Option<(u64, u64)> =
        sqlx::query_as("SELECT id, variant_id FROM cost_layers WHERE receipt_line_id = ? ORDER BY id LIMIT 1")
            .bind(receipt_line_id)
            .fetch_optional(&mut **tx)
            .await?;
    let (layer, variant) =
        row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("dòng nhập {receipt_line_id} không có lớp giá")))?;
    // Khoá theo thứ tự của engine: số dư giá trị SKU rồi lớp giá.
    lock_variants(tx, &BTreeSet::from([variant])).await?;
    let (qty_in, remaining, ul): (Decimal, Decimal, Decimal) =
        sqlx::query_as("SELECT qty_in, qty_remaining, unit_landed_cost FROM cost_layers WHERE id = ? FOR UPDATE")
            .bind(layer)
            .fetch_one(&mut **tx)
            .await?;
    Ok((layer, variant, qty_in, remaining, ul))
}

/// Cộng (`sign` = 1) hoặc gỡ (−1) phần chi phí mua vào tồn: đơn giá chi phí mua của lớp và số dư giá trị SKU.
async fn shift_landed(
    tx: &mut Tx<'_>,
    layer: u64,
    variant: u64,
    remaining: Decimal,
    ul: Decimal,
    amount: Decimal,
) -> AppResult<()> {
    if remaining > Decimal::ZERO && !amount.is_zero() {
        // Làm tròn phần chênh đơn giá trước để gỡ (số âm) đúng bằng phần đã cộng.
        let new_ul = ul + (amount / remaining).round_dp(4);
        if new_ul < Decimal::ZERO {
            return Err(AppError::Internal(anyhow::anyhow!(
                "lớp giá {layer}: đơn giá chi phí mua âm ({new_ul}) sau khi gỡ {amount}"
            )));
        }
        sqlx::query("UPDATE cost_layers SET unit_landed_cost = ?, unit_cost = unit_purchase_cost + ? WHERE id = ?")
            .bind(new_ul)
            .bind(new_ul)
            .bind(layer)
            .execute(&mut **tx)
            .await?;
    }
    let mut avg = lock_avg(tx, &BTreeSet::from([variant])).await?;
    if let Some(s) = avg.get_mut(&variant) {
        // Giá vốn bình quân: hàng xuất sau khi ghi chi phí đã mang theo một phần chi phí ra khỏi tồn, gỡ đủ số đã cộng
        // sẽ âm. Trước đây chặn về 0 trong im lặng làm lệch sổ chi tiết với TK 156; nay báo để không huỷ được.
        let next = s.landed_value + amount;
        if next < Decimal::ZERO {
            let (sku,): (String,) = sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?")
                .bind(variant)
                .fetch_one(&mut **tx)
                .await?;
            return Err(AppError::business(
                "LANDED_LAYER_CHANGED",
                format!("Chi phí mua của SKU {sku} đã theo hàng xuất kho ra khỏi tồn, không gỡ đủ được để huỷ"),
            ));
        }
        s.landed_value = next;
    }
    save_avg(tx, &avg).await
}

/// Phân bổ `allocated` (chi phí mua của dòng nhập) theo SL còn lại của lớp giá: phần còn tồn vào giá trị tồn kho,
/// phần hàng đã xuất trả về `to_cogs` để ghi giá vốn kỳ hiện tại.
pub async fn apply_landed(tx: &mut Tx<'_>, receipt_line_id: u64, allocated: Decimal) -> AppResult<LandedApplied> {
    let (layer, variant, qty_in, remaining, ul) = receipt_layer(tx, receipt_line_id).await?;
    let (to_inventory, to_cogs) = split_by_remaining(allocated, qty_in, remaining);
    shift_landed(tx, layer, variant, remaining, ul, to_inventory).await?;
    Ok(LandedApplied { layer_id: layer, layer_qty_remaining: remaining, to_inventory, to_cogs })
}

/// Gỡ phần chi phí mua đã cộng vào tồn khi huỷ phiếu chi phí mua. Chỉ được khi lớp giá chưa biến động từ lúc ghi sổ
/// (SL còn lại không đổi), để không làm lệch giá vốn đã chốt của các phiếu xuất sau đó.
pub async fn remove_landed(tx: &mut Tx<'_>, receipt_line_id: u64, applied: LandedApplied) -> AppResult<()> {
    let (layer, variant, _, remaining, ul) = receipt_layer(tx, receipt_line_id).await?;
    if layer != applied.layer_id || remaining != applied.layer_qty_remaining {
        let (sku,): (String,) =
            sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?").bind(variant).fetch_one(&mut **tx).await?;
        return Err(AppError::business(
            "LANDED_LAYER_CHANGED",
            format!(
                "Hàng SKU {sku} của phiếu nhập đã phát sinh xuất / nhập lại sau khi ghi chi phí mua, không huỷ được"
            ),
        ));
    }
    shift_landed(tx, layer, variant, remaining, ul, -applied.to_inventory).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ymd(y: i32, m: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, 1).unwrap()
    }

    #[test]
    fn new_period_date_range() {
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap();
        let today = d(2026, 12, 11);
        assert!(check_new_period_date(d(2027, 1, 11), today, None).is_ok());
        assert!(check_new_period_date(d(2027, 1, 12), today, None).is_err());
        assert!(check_new_period_date(d(2062, 12, 11), today, Some(d(2026, 1, 1))).is_err());
        // Chưa có kỳ nào: ngày cũ vẫn được (nhập tồn / số dư đầu kỳ).
        assert!(check_new_period_date(d(2006, 5, 1), today, None).is_ok());
        assert!(check_new_period_date(d(2025, 1, 1), today, Some(d(2026, 1, 1))).is_ok());
        assert!(check_new_period_date(d(2024, 12, 31), today, Some(d(2026, 1, 1))).is_err());
    }

    #[test]
    fn fiscal_year_follows_start_month() {
        // Bắt đầu tháng 1 (cấu hình hiện tại): trùng năm dương lịch.
        assert_eq!(fiscal_year_of(ymd(2026, 1), 1), 2026);
        assert_eq!(fiscal_year_of(ymd(2026, 12), 1), 2026);
        // Bắt đầu tháng 4: tháng 1-3 thuộc năm tài chính trước.
        assert_eq!(fiscal_year_of(ymd(2027, 3), 4), 2026);
        assert_eq!(fiscal_year_of(ymd(2027, 4), 4), 2027);
    }
}
