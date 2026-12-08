//! Engine ghi sổ kho: chứng từ kho → `stock_moves` (bất biến), `stock_balances`, lớp giá FIFO
//! (`cost_layers` / `cost_consumptions`), số dư giá trị `avg_costs`. Chạy TRONG giao dịch của chứng từ.
//!
//! - Khoá: dòng `avg_costs` của từng SKU (theo thứ tự id tăng dần) là khoá tuần tự cho mọi biến động
//!   của SKU đó; sau đó khoá dòng `stock_balances` khi xuất. Không bao giờ để tồn âm.
//! - Giá vốn chung toàn công ty (không theo kho). Mọi phương pháp đều trừ lớp FIFO theo số lượng
//!   (để truy vết lô/serial và đổi phương pháp ở kỳ sau); giá vốn dòng xuất lấy theo phương pháp của kỳ.
//! - `avg_costs` giữ số lượng và giá trị sổ sách tồn (cộng giá trị nhập, trừ giá vốn đã chốt khi xuất).
//! - Huỷ chứng từ đã ghi sổ bằng chứng từ đảo (sửa = đảo + ghi mới), không sửa dữ liệu cũ.
//! - Chưa hỗ trợ ghi lùi ngày khi SKU đã có phát sinh sau ngày chứng từ (cần job tính lại giá vốn).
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

use crate::journal;
use crate::inventory::{fifo_allocate, money, split_value, unit_cost, AvgState, CostMethod, Direction};
use crate::purchase::split_by_remaining;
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

/// Kỳ kế toán (tháng) chứa ngày ghi sổ; chưa có thì tạo kỳ mở, chụp phương pháp giá vốn đang cấu hình.
/// Kỳ đã khoá thì không cho ghi.
pub async fn open_period(tx: &mut Tx<'_>, date: NaiveDate) -> AppResult<(u64, CostMethod)> {
    let find = "SELECT id, status, cost_method FROM fiscal_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1";
    let mut row: Option<(u64, String, String)> = sqlx::query_as(find).bind(date).fetch_optional(&mut **tx).await?;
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
        let method = cost_method_at(&mut **tx, date).await?;
        let start = date.with_day(1).expect("ngày 1 hợp lệ");
        let next = if start.month() == 12 {
            NaiveDate::from_ymd_opt(start.year() + 1, 1, 1)
        } else {
            NaiveDate::from_ymd_opt(start.year(), start.month() + 1, 1)
        }
        .expect("tháng hợp lệ");
        // Năm tài chính mặc định bắt đầu tháng 1 (system_settings.fiscal.year_start_month).
        sqlx::query(
            "INSERT IGNORE INTO fiscal_periods (code, fiscal_year, start_date, end_date, status, cost_method)
             VALUES (?, ?, ?, ?, 'OPEN', ?)",
        )
        .bind(format!("{:04}-{:02}", start.year(), start.month()))
        .bind(start.year())
        .bind(start)
        .bind(next - Duration::days(1))
        .bind(method.code())
        .execute(&mut **tx)
        .await?;
        row = sqlx::query_as(find).bind(date).fetch_optional(&mut **tx).await?;
    }
    let (id, status, method) = row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("không tạo được kỳ kế toán")))?;
    if status != "OPEN" {
        return Err(AppError::business("PERIOD_CLOSED", format!("Kỳ kế toán chứa ngày {} đã khoá", date.format("%d/%m/%Y"))));
    }
    Ok((id, CostMethod::parse(&method).unwrap_or(CostMethod::Fifo)))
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

/// Một dòng cần giữ hàng: (id dòng chứng từ nguồn, SKU, số lượng theo ĐVT cơ sở).
pub struct ReserveLine {
    pub line_id: u64,
    pub variant_id: u64,
    pub base_qty: Decimal,
}

/// Giữ hàng tình trạng Tốt tại kho cho các dòng của chứng từ nguồn (đơn bán…): lấy lần lượt các dòng tồn
/// còn khả dụng theo hạn dùng gần nhất (FEFO), bỏ lô hết hạn. Thiếu hàng thì báo đủ danh sách SKU thiếu.
pub async fn reserve(tx: &mut Tx<'_>, source_type: &str, source_id: u64, wh: u64, lines: &[ReserveLine]) -> AppResult<()> {
    let variants: BTreeSet<u64> = lines.iter().map(|l| l.variant_id).collect();
    lock_variants(tx, &variants).await?;
    let today = vn_date(Utc::now());
    let mut short = Vec::new();
    for v in &variants {
        // (id dòng tồn, lô, khả dụng)
        let rows: Vec<(u64, Option<u64>, Decimal)> = sqlx::query_as(
            "SELECT b.id, b.lot_id, b.qty_on_hand - b.qty_reserved FROM stock_balances b LEFT JOIN lots lo ON lo.id = b.lot_id
              WHERE b.variant_id = ? AND b.warehouse_id = ? AND b.stock_status = 'GOOD' AND b.qty_on_hand > b.qty_reserved
                AND (lo.exp_date IS NULL OR lo.exp_date >= ?)
              ORDER BY lo.exp_date IS NULL, lo.exp_date, b.lot_key FOR UPDATE",
        )
        .bind(v)
        .bind(wh)
        .bind(today)
        .fetch_all(&mut **tx)
        .await?;
        let mut avail: Vec<(u64, Decimal)> = rows.iter().map(|(id, _, q)| (*id, *q)).collect();
        let lot_of: HashMap<u64, Option<u64>> = rows.iter().map(|(id, lot, _)| (*id, *lot)).collect();
        let need: Decimal = lines.iter().filter(|l| l.variant_id == *v).map(|l| l.base_qty).sum();
        let have: Decimal = avail.iter().map(|(_, q)| *q).sum();
        if have < need {
            let (sku,): (String,) = sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?").bind(v).fetch_one(&mut **tx).await?;
            short.push(format!("{sku} (cần {}, khả dụng {})", need.normalize(), have.normalize()));
            continue;
        }
        for l in lines.iter().filter(|l| l.variant_id == *v) {
            let taken = fifo_allocate(&avail, l.base_qty).expect("đã kiểm đủ hàng");
            for (bal, q) in taken {
                sqlx::query("UPDATE stock_balances SET qty_reserved = qty_reserved + ? WHERE id = ?")
                    .bind(q)
                    .bind(bal)
                    .execute(&mut **tx)
                    .await?;
                sqlx::query(
                    "INSERT INTO stock_reservations (variant_id, warehouse_id, lot_id, source_type, source_id, source_line_id, qty)
                     VALUES (?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(v)
                .bind(wh)
                .bind(lot_of[&bal])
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
        return Err(AppError::business("STOCK_NOT_ENOUGH", format!("Không đủ hàng khả dụng để giữ: {}", short.join("; "))));
    }
    Ok(())
}

/// Nhả mọi giữ hàng còn hiệu lực của chứng từ nguồn; `status` là RELEASED (huỷ / mở lại) hoặc CONSUMED (đã xuất).
pub async fn release(tx: &mut Tx<'_>, source_type: &str, source_id: u64, status: &str) -> AppResult<()> {
    let rows: Vec<(u64, u64, u64, Option<u64>, Decimal)> = sqlx::query_as(
        "SELECT id, variant_id, warehouse_id, lot_id, qty FROM stock_reservations
          WHERE source_type = ? AND source_id = ? AND status = 'ACTIVE' ORDER BY variant_id, id FOR UPDATE",
    )
    .bind(source_type)
    .bind(source_id)
    .fetch_all(&mut **tx)
    .await?;
    let variants: BTreeSet<u64> = rows.iter().map(|r| r.1).collect();
    lock_variants(tx, &variants).await?;
    for (id, variant, wh, lot, qty) in rows {
        sqlx::query(
            "UPDATE stock_balances SET qty_reserved = qty_reserved - ?
              WHERE variant_id = ? AND warehouse_id = ? AND lot_key = ? AND stock_status = 'GOOD'",
        )
        .bind(qty)
        .bind(variant)
        .bind(wh)
        .bind(lot.unwrap_or(0))
        .execute(&mut **tx)
        .await?;
        sqlx::query("UPDATE stock_reservations SET status = ? WHERE id = ?").bind(status).bind(id).execute(&mut **tx).await?;
    }
    Ok(())
}

async fn save_avg(tx: &mut Tx<'_>, avg: &HashMap<u64, AvgState>) -> AppResult<()> {
    for (v, s) in avg {
        sqlx::query("UPDATE avg_costs SET qty = ?, purchase_value = ?, landed_value = ?, unit_cost = ? WHERE variant_id = ?")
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
            format!("SKU {} chỉ còn {} khả dụng trong kho, cần xuất {}", l.sku, available.normalize(), l.base_qty.normalize()),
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
        "SERIAL" => {
            l.base_qty.fract().is_zero() && Decimal::from(l.serials().len()) == l.base_qty
        }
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
                return Err(AppError::business("SERIAL_DUPLICATE", format!("Serial {sn} của SKU {} đang có trong kho", l.sku)));
            }
            Some((id, _)) => {
                sqlx::query("UPDATE serials SET status = ?, warehouse_id = ?, lot_id = ?, cost_layer_id = ? WHERE id = ?")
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
        sqlx::query("UPDATE serials SET status = 'ISSUED', warehouse_id = NULL WHERE id = ?").bind(id).execute(&mut **tx).await?;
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
                .ok_or_else(|| AppError::business("RETURN_LAYER_MISSING", format!("Không tìm thấy lớp giá của dòng nhập gốc SKU {}", l.sku)))?,
        ),
        None => None,
    };
    let alloc: Vec<(u64, Decimal)> = if l.tracking_type == "SERIAL" {
        let per_layer: Vec<(u64, Decimal)> = issue_serials(tx, l, wh).await?.into_iter().collect();
        if let Some((layer, _)) = origin_layer {
            if per_layer.iter().any(|(id, _)| *id != layer) {
                return Err(AppError::business("RETURN_LAYER_MISMATCH", format!("Serial của SKU {} không thuộc phiếu nhập gốc", l.sku)));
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
        let mut qb = QueryBuilder::<MySql>::new("SELECT id, qty_remaining FROM cost_layers WHERE qty_remaining > 0 AND variant_id = ");
        qb.push_bind(l.variant_id);
        if let Some(lot) = l.lot_id {
            qb.push(" AND lot_id = ").push_bind(lot);
        }
        qb.push(" ORDER BY layer_date, id FOR UPDATE");
        let layers: Vec<(u64, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
        fifo_allocate(&layers, l.base_qty).ok_or_else(|| {
            AppError::Internal(anyhow::anyhow!("lớp giá vốn của SKU {} không khớp tồn kho", l.sku))
        })?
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

async fn set_line_cost(tx: &mut Tx<'_>, line_id: u64, base_qty: Decimal, purchase: Decimal, landed: Decimal) -> AppResult<Decimal> {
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

/// Thông báo khi chặn ghi lùi ngày: nêu phát sinh muộn nhất của SKU và ngày sớm nhất được phép ghi.
fn backdated_message(sku: &str, code: &str, at: DateTime<Utc>) -> String {
    let day = vn_date(at).format("%d/%m/%Y");
    format!(
        "SKU {sku} đã có phát sinh kho đến ngày {day} (phiếu {code}). Chưa hỗ trợ ghi lùi ngày trước phát sinh này: \
         hãy đặt ngày chứng từ từ {day} trở đi (thường là ngày hôm nay) và ghi số / ngày chứng từ gốc vào diễn giải"
    )
}

/// Ghi sổ chứng từ kho nháp: sinh sổ kho, cập nhật tồn, lớp giá và giá vốn từng dòng.
pub async fn post_document(tx: &mut Tx<'_>, doc_id: u64, user_id: Option<u64>) -> AppResult<()> {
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
    let (period_id, method) = open_period(tx, date).await?;
    let variants = variants_of(&lines);

    let mut avg = lock_avg(tx, &variants).await?;
    // Ghi lùi ngày sau khi SKU đã có phát sinh muộn hơn sẽ làm sai giá vốn đã chốt.
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT v.sku, d.code, m.move_date FROM stock_moves m JOIN product_variants v ON v.id = m.variant_id
           JOIN stock_document_lines dl ON dl.id = m.document_line_id JOIN stock_documents d ON d.id = dl.document_id
          WHERE m.move_date > ",
    );
    qb.push_bind(doc.doc_date).push(" AND m.variant_id IN (");
    let mut sep = qb.separated(", ");
    for v in &variants {
        sep.push_bind(*v);
    }
    qb.push(") ORDER BY m.move_date DESC LIMIT 1");
    if let Some((sku, code, at)) = qb.build_query_as::<(String, String, DateTime<Utc>)>().fetch_optional(&mut **tx).await? {
        return Err(AppError::business("STOCK_BACKDATED", backdated_message(&sku, &code, at)));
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
                    return Err(AppError::business("LOT_EXPIRED", format!("Lô của SKU {} đã hết hạn, không được xuất", l.sku)));
                }
                take_balance(tx, l, doc.warehouse_id).await?;
                // Trả hàng NCC: lấy đúng lớp giá của dòng nhập gốc, giá trị theo giá nhập gốc ở mọi phương pháp.
                let origin = (doc.doc_type == "RETURN_OUT" && doc.source_type.as_deref() == Some("RETURN"))
                    .then_some(l.source_line_id)
                    .flatten();
                let fifo = consume_layers(tx, l, doc.warehouse_id, origin).await?;
                let (purchase, landed) = match method {
                    _ if origin.is_some() => fifo,
                    CostMethod::Fifo => fifo,
                    CostMethod::AvgMoving => state.avg_value(l.base_qty),
                    CostMethod::AvgPeriod => {
                        let unit = provisional_unit_cost(tx, l.variant_id, date).await?.unwrap_or_else(|| state.unit_cost());
                        split_value(money(unit * l.base_qty), state.purchase_value, state.landed_value)
                    }
                };
                state.issue(l.base_qty, purchase, landed);
                let value = purchase + landed;
                insert_move(tx, l, l.id, doc.warehouse_id, doc.doc_date, dir, unit_cost(value, l.base_qty), value).await?;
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
    journal::post_stock_document(tx, doc_id, user_id).await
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
                        sqlx::query("UPDATE cost_layers SET qty_remaining = 0 WHERE id = ?").bind(layer_id).execute(&mut **tx).await?;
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
                        return Err(AppError::business("SERIAL_NOT_AVAILABLE", format!("Serial của SKU {} không còn trong kho", l.sku)));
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

async fn finish_doc(tx: &mut Tx<'_>, doc_id: u64, period_id: u64, date: NaiveDate, total: Decimal, user_id: Option<u64>) -> AppResult<()> {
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
            return Err(AppError::business("LOT_EXPIRED", format!("Lô của SKU {} đã hết hạn, không được chuyển kho", l.sku)));
        }
        let unit = avg[&l.variant_id].unit_cost();
        let value = relocate(tx, l, l.id, (doc.warehouse_id, "GOOD"), (to_wh, "IN_TRANSIT"), doc.doc_date, unit).await?;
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
pub async fn post_status_change(tx: &mut Tx<'_>, doc_id: u64, from: &str, to: &str, user_id: Option<u64>) -> AppResult<()> {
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
        let issue_line = l.source_line_id.ok_or_else(|| AppError::Internal(anyhow::anyhow!("dòng nhập hoàn thiếu dòng xuất gốc")))?;
        let (up, ul): (Decimal, Decimal) =
            sqlx::query_as("SELECT unit_purchase_cost, unit_landed_cost FROM stock_document_lines WHERE id = ?")
                .bind(issue_line)
                .fetch_one(&mut **tx)
                .await?;
        // Lớp giá cần hoàn: serial → lớp của từng serial; hàng khác → phần tiêu thụ còn lại của dòng xuất.
        let restore: Vec<(u64, Decimal)> = if l.tracking_type == "SERIAL" {
            let mut per_layer: BTreeMap<u64, Decimal> = BTreeMap::new();
            for sn in l.serials() {
                let row: Option<(u64, String, Option<u64>)> =
                    sqlx::query_as("SELECT id, status, cost_layer_id FROM serials WHERE variant_id = ? AND serial_no = ? FOR UPDATE")
                        .bind(l.variant_id)
                        .bind(sn)
                        .fetch_optional(&mut **tx)
                        .await?;
                match row {
                    Some((_, status, Some(layer))) if status == "ISSUED" => *per_layer.entry(layer).or_default() += Decimal::ONE,
                    _ => return Err(AppError::business("SERIAL_NOT_AVAILABLE", format!("Serial {sn} của SKU {} không ở trạng thái đã xuất", l.sku))),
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
                AppError::business("RETURN_OVER_ISSUED", format!("SKU {}: số lượng nhập hoàn vượt số đã xuất của dòng gốc", l.sku))
            })?
        };
        for (layer, q) in &restore {
            sqlx::query("UPDATE cost_layers SET qty_remaining = qty_remaining + ? WHERE id = ?").bind(q).bind(layer).execute(&mut **tx).await?;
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
        insert_move(tx, l, l.id, wh, doc.doc_date, Direction::In, unit_cost(purchase + landed, l.base_qty), purchase + landed).await?;
        total += set_line_cost(tx, l.id, l.base_qty, purchase, landed).await?;
    }
    save_avg(tx, &avg).await?;
    finish_doc(tx, doc_id, period_id, date, total, user_id).await?;
    journal::post_stock_document(tx, doc_id, user_id).await
}

/// Huỷ chuyển kho khi hàng còn đang chuyển: phiếu đảo của phiếu xuất chuyển, hàng "Đang chuyển" ở kho đích về lại
/// tình trạng Tốt ở kho nguồn. Trả về (id, số) phiếu đảo.
pub async fn reverse_transfer_out(tx: &mut Tx<'_>, doc_id: u64, to_wh: u64, user_id: Option<u64>) -> AppResult<(u64, String)> {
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
    let row: Option<(u64, u64)> = sqlx::query_as("SELECT id, variant_id FROM cost_layers WHERE receipt_line_id = ? ORDER BY id LIMIT 1")
        .bind(receipt_line_id)
        .fetch_optional(&mut **tx)
        .await?;
    let (layer, variant) = row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("dòng nhập {receipt_line_id} không có lớp giá")))?;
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
async fn shift_landed(tx: &mut Tx<'_>, layer: u64, variant: u64, remaining: Decimal, ul: Decimal, amount: Decimal) -> AppResult<()> {
    if remaining > Decimal::ZERO && !amount.is_zero() {
        // Làm tròn phần chênh đơn giá trước để gỡ (số âm) đúng bằng phần đã cộng.
        let new_ul = (ul + (amount / remaining).round_dp(4)).max(Decimal::ZERO);
        sqlx::query("UPDATE cost_layers SET unit_landed_cost = ?, unit_cost = unit_purchase_cost + ? WHERE id = ?")
            .bind(new_ul)
            .bind(new_ul)
            .bind(layer)
            .execute(&mut **tx)
            .await?;
    }
    let mut avg = lock_avg(tx, &BTreeSet::from([variant])).await?;
    if let Some(s) = avg.get_mut(&variant) {
        s.landed_value = (s.landed_value + amount).max(Decimal::ZERO);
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
        let (sku,): (String,) = sqlx::query_as("SELECT sku FROM product_variants WHERE id = ?").bind(variant).fetch_one(&mut **tx).await?;
        return Err(AppError::business(
            "LANDED_LAYER_CHANGED",
            format!("Hàng SKU {sku} của phiếu nhập đã phát sinh xuất / nhập lại sau khi ghi chi phí mua, không huỷ được"),
        ));
    }
    shift_landed(tx, layer, variant, remaining, ul, -applied.to_inventory).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn backdated_message_uses_vn_day_of_latest_move() {
        // 18:30 UTC ngày 10/12 là 01:30 ngày 11/12 giờ VN.
        let at = Utc.with_ymd_and_hms(2026, 12, 10, 18, 30, 0).unwrap();
        let msg = backdated_message("SP001", "XK00012", at);
        assert!(msg.contains("SKU SP001"));
        assert!(msg.contains("đến ngày 11/12/2026 (phiếu XK00012)"));
        assert!(msg.contains("từ 11/12/2026 trở đi"));
    }
}
