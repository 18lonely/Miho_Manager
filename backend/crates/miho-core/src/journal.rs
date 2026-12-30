//! Engine hạch toán tự động (§11): chứng từ nghiệp vụ → bút toán `journal_entries` / `journal_lines`.
//! Chạy TRONG giao dịch của chứng từ.
//!
//! - Mỗi chứng từ sinh các định khoản (sự kiện, số tiền, đối tượng). TK Nợ / Có lấy từ `account_mappings`:
//!   quy tắc của sự kiện có mọi điều kiện khớp ngữ cảnh chứng từ (kho, kênh bán, lý do nhập / xuất), chọn
//!   `priority` cao nhất rồi quy tắc nhiều điều kiện nhất (cụ thể nhất).
//! - Phiếu thu / chi / chuyển quỹ đã có sẵn TK Nợ / Có trên phiếu (theo quỹ và loại thu chi) nên ghi thẳng.
//! - Dòng cùng TK, cùng bên, cùng đối tượng được gộp; đối tượng chỉ giữ trên TK có theo dõi đối tượng.
//! - Bút toán bất biến: huỷ chứng từ → bút toán đảo (đổi bên Nợ / Có của bút toán gốc), bút toán gốc chuyển REVERSED.
//! - `rebuild_open_periods` xoá bút toán tự động của các kỳ đang mở rồi sinh lại từ chứng từ (sau khi sửa ánh xạ).

use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::types::Json;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::inventory::split_value;
use crate::pricing::round_dong;
use crate::sequence::{next_number, vn_offset};
use crate::stock::{open_period, vn_date};
use crate::{AppError, AppResult};

type Tx<'a> = Transaction<'a, MySql>;

/// Các sự kiện engine đang sinh bút toán (mã, diễn giải). Ánh xạ của sự kiện khác chờ module tương ứng.
pub const EVENTS: &[(&str, &str)] = &[
    ("PURCHASE_RECEIPT", "Nhập kho mua hàng (giá trị hàng)"),
    ("PURCHASE_VAT", "Nhập kho mua hàng (thuế GTGT đầu vào)"),
    ("STOCK_RECEIPT_OTHER", "Nhập kho khác"),
    ("STOCK_ISSUE_OTHER", "Xuất kho khác (giá mua)"),
    ("STOCK_ISSUE_OTHER_LANDED", "Xuất kho khác (chi phí mua)"),
    ("TRANSFER_SHORTAGE", "Chuyển kho thiếu khi nhận (giá mua)"),
    ("TRANSFER_SHORTAGE_LANDED", "Chuyển kho thiếu khi nhận (chi phí mua)"),
    ("STOCK_DAMAGE_DESTROY", "Huỷ hàng lỗi (giá mua)"),
    ("STOCK_DAMAGE_DESTROY_LANDED", "Huỷ hàng lỗi (chi phí mua)"),
    ("STOCK_COUNT_SURPLUS", "Kiểm kê thừa"),
    ("STOCK_COUNT_SHORTAGE", "Kiểm kê thiếu (giá mua)"),
    ("STOCK_COUNT_SHORTAGE_LANDED", "Kiểm kê thiếu (chi phí mua)"),
    ("CUSTOMER_RETURN", "Khách trả hàng — hàng bán bị trả lại"),
    ("CUSTOMER_RETURN_VAT", "Khách trả hàng — giảm thuế GTGT đầu ra"),
    ("CUSTOMER_RETURN_STOCK", "Khách trả hàng — nhập lại kho (giá mua)"),
    ("CUSTOMER_RETURN_STOCK_LANDED", "Khách trả hàng — nhập lại kho (chi phí mua)"),
    ("SUPPLIER_RETURN", "Trả hàng NCC (giá mua)"),
    ("SUPPLIER_RETURN_VAT", "Trả hàng NCC — giảm thuế GTGT đầu vào"),
    ("SUPPLIER_RETURN_LANDED", "Trả hàng NCC (chi phí mua)"),
    ("SALE_GOODS_OUT", "Xuất kho đơn bán — hàng gửi đi bán (giá mua)"),
    ("SALE_GOODS_OUT_LANDED", "Xuất kho đơn bán — hàng gửi đi bán (chi phí mua)"),
    ("SALE_REVENUE", "Đơn đã giao — doanh thu hàng hoá"),
    ("SALE_VAT", "Đơn đã giao — thuế GTGT đầu ra"),
    ("SALE_SHIPPING_FEE", "Đơn đã giao — phí vận chuyển thu khách"),
    ("SALE_COGS", "Đơn đã giao — giá vốn"),
    ("LANDED_COST", "Chi phí mua hàng"),
    ("LANDED_COST_VAT", "Chi phí mua hàng — thuế GTGT đầu vào"),
    ("LANDED_COST_SOLD", "Chi phí mua của hàng đã xuất"),
    ("ORDER_DIRECT_COST", "Chi phí đơn hàng"),
    ("ORDER_DIRECT_COST_VAT", "Chi phí đơn hàng — thuế GTGT đầu vào"),
    ("COD_SETTLEMENT_FEES", "Đối soát COD / sàn — phí ĐVVC / sàn trừ"),
    ("EXPENSE", "Chi phí vận hành (ghi nợ phải trả; TK Nợ mặc định khi danh mục chưa gắn TK)"),
    ("EXPENSE_VAT", "Chi phí vận hành — thuế GTGT đầu vào"),
    ("PAYROLL", "Ghi sổ bảng lương (TK Nợ mặc định khi danh mục lương chưa gắn TK)"),
];

/// Khoá điều kiện của quy tắc ánh xạ mà ngữ cảnh chứng từ cung cấp.
pub const CONDITION_KEYS: &[&str] = &["warehouse_id", "channel_id", "reason"];

/// Loại chứng từ nguồn lưu trên bút toán.
pub const SRC_STOCK: &str = "STOCK_DOC";
pub const SRC_SALES_ORDER: &str = "SALES_ORDER";
pub const SRC_CASH: &str = "CASH_VOUCHER";
pub const SRC_RETURN: &str = "RETURN_ORDER";
pub const SRC_LANDED: &str = "LANDED_COST";
pub const SRC_ORDER_COST: &str = "ORDER_COST";
pub const SRC_COD: &str = "COD_SETTLEMENT";
pub const SRC_EXPENSE: &str = "EXPENSE";
pub const SRC_PAYROLL: &str = "PAYROLL";

/// Một quy tắc ánh xạ (đang dùng).
#[derive(Debug, Clone)]
pub struct Mapping {
    pub id: u64,
    pub event_code: String,
    pub conditions: BTreeMap<String, String>,
    pub debit_account_id: u64,
    pub credit_account_id: u64,
    pub priority: i32,
}

/// Chuẩn hoá điều kiện JSON (`{"warehouse_id": 2, "reason": "INTERNAL"}`) thành chuỗi để so khớp.
pub fn conditions_of(v: Option<&Value>) -> BTreeMap<String, String> {
    v.and_then(Value::as_object)
        .map(|o| {
            o.iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, v)| (k.clone(), v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

/// Quy tắc áp dụng cho sự kiện trong ngữ cảnh: mọi điều kiện phải khớp; ưu tiên `priority` cao, rồi nhiều điều kiện hơn.
pub fn resolve<'a>(mappings: &'a [Mapping], event: &str, ctx: &BTreeMap<String, String>) -> Option<&'a Mapping> {
    mappings
        .iter()
        .filter(|m| m.event_code == event && m.conditions.iter().all(|(k, v)| ctx.get(k) == Some(v)))
        .max_by_key(|m| (m.priority, m.conditions.len(), std::cmp::Reverse(m.id)))
}

/// Một định khoản: sự kiện, số tiền, đối tượng bên Nợ / bên Có.
#[derive(Debug, Clone)]
pub struct Posting {
    pub event: &'static str,
    pub amount: Decimal,
    pub debit_partner: Option<u64>,
    pub credit_partner: Option<u64>,
}

impl Posting {
    pub fn new(event: &'static str, amount: Decimal) -> Self {
        Self { event, amount, debit_partner: None, credit_partner: None }
    }
}

/// Một dòng bút toán (một bên).
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub account_id: u64,
    pub debit: Decimal,
    pub credit: Decimal,
    pub partner_id: Option<u64>,
}

fn push_line(lines: &mut Vec<Line>, account_id: u64, debit: Decimal, credit: Decimal, partner_id: Option<u64>) {
    let is_debit = !debit.is_zero();
    match lines
        .iter_mut()
        .find(|l| l.account_id == account_id && l.partner_id == partner_id && !l.debit.is_zero() == is_debit)
    {
        Some(l) => {
            l.debit += debit;
            l.credit += credit;
        }
        None => lines.push(Line { account_id, debit, credit, partner_id }),
    }
}

/// Định khoản → dòng bút toán (các dòng Nợ trước, Có sau; gộp dòng trùng TK / đối tượng).
/// `tracks_partner(tk)` cho biết TK có theo dõi đối tượng. Lỗi = mã sự kiện chưa có ánh xạ.
pub fn build_lines(
    postings: &[Posting],
    mappings: &[Mapping],
    ctx: &BTreeMap<String, String>,
    tracks_partner: impl Fn(u64) -> bool,
) -> Result<Vec<Line>, &'static str> {
    let (mut debits, mut credits) = (Vec::new(), Vec::new());
    for p in postings.iter().filter(|p| !p.amount.is_zero()) {
        let m = resolve(mappings, p.event, ctx).ok_or(p.event)?;
        let dp = p.debit_partner.filter(|_| tracks_partner(m.debit_account_id));
        let cp = p.credit_partner.filter(|_| tracks_partner(m.credit_account_id));
        push_line(&mut debits, m.debit_account_id, p.amount, Decimal::ZERO, dp);
        push_line(&mut credits, m.credit_account_id, Decimal::ZERO, p.amount, cp);
    }
    debits.extend(credits);
    Ok(debits)
}

/// Chia các khoản (sự kiện, số tiền) cho các đối tượng theo phần của từng đối tượng (tổng hai bên bằng nhau):
/// lấp đầy lần lượt, không làm tròn, nên tổng theo từng đối tượng đúng bằng phần của đối tượng đó.
pub fn fill_shares(
    amounts: &[(&'static str, Decimal)],
    shares: &[(u64, Decimal)],
) -> Vec<(&'static str, u64, Decimal)> {
    let mut out = Vec::new();
    let mut caps: Vec<(u64, Decimal)> = shares.to_vec();
    let mut i = 0;
    for &(event, amount) in amounts {
        let mut left = amount;
        while left > Decimal::ZERO && i < caps.len() {
            let take = left.min(caps[i].1);
            if take > Decimal::ZERO {
                out.push((event, caps[i].0, take));
                caps[i].1 -= take;
                left -= take;
            }
            if caps[i].1 <= Decimal::ZERO {
                i += 1;
            }
        }
    }
    out
}

// ---------------------------------------------------------------- ghi bút toán

async fn load_mappings(tx: &mut Tx<'_>) -> AppResult<Vec<Mapping>> {
    type Row = (u64, String, Option<Json<Value>>, u64, u64, i32);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, event_code, conditions, debit_account_id, credit_account_id, priority FROM account_mappings WHERE is_active = 1",
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, event_code, cond, debit_account_id, credit_account_id, priority)| Mapping {
            id,
            event_code,
            conditions: conditions_of(cond.as_ref().map(|j| &j.0)),
            debit_account_id,
            credit_account_id,
            priority,
        })
        .collect())
}

async fn partner_accounts(tx: &mut Tx<'_>) -> AppResult<Vec<u64>> {
    let rows: Vec<(u64,)> =
        sqlx::query_as("SELECT id FROM gl_accounts WHERE track_partner = 1").fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().map(|r| r.0).collect())
}

/// Phần đầu bút toán.
struct Head<'a> {
    date: NaiveDate,
    source_type: &'static str,
    source_id: u64,
    source_code: &'a str,
    event_code: &'a str,
    description: String,
    channel_id: Option<u64>,
    reversal_of: Option<u64>,
    user: Option<u64>,
}

async fn insert_entry(tx: &mut Tx<'_>, h: Head<'_>, lines: &[Line]) -> AppResult<Option<u64>> {
    if lines.is_empty() {
        return Ok(None);
    }
    let debit: Decimal = lines.iter().map(|l| l.debit).sum();
    let credit: Decimal = lines.iter().map(|l| l.credit).sum();
    if debit != credit {
        return Err(AppError::Internal(anyhow::anyhow!("bút toán {} lệch Nợ {debit} / Có {credit}", h.source_code)));
    }
    let (period_id, _) = open_period(tx, h.date).await?;
    // Số bút toán theo thời điểm tạo (dựng lại sổ cho tháng trước không làm trùng số).
    let code = next_number(tx, "JOURNAL").await?;
    let id = sqlx::query(
        "INSERT INTO journal_entries (code, entry_date, period_id, source_type, source_id, source_code, event_code, description,
                                      is_manual, status, reversal_of_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'POSTED', ?, ?)",
    )
    .bind(&code)
    .bind(h.date)
    .bind(period_id)
    .bind(h.source_type)
    .bind(h.source_id)
    .bind(h.source_code)
    .bind(h.event_code)
    .bind(h.description.chars().take(512).collect::<String>())
    .bind(h.reversal_of)
    .bind(h.user)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    let mut qb = QueryBuilder::<MySql>::new(
        "INSERT INTO journal_lines (entry_id, gl_account_id, debit, credit, partner_id, channel_id) ",
    );
    qb.push_values(lines, |mut b, l| {
        b.push_bind(id)
            .push_bind(l.account_id)
            .push_bind(l.debit)
            .push_bind(l.credit)
            .push_bind(l.partner_id)
            .push_bind(h.channel_id);
    });
    qb.build().execute(&mut **tx).await?;
    Ok(Some(id))
}

/// Định khoản theo ánh xạ rồi ghi bút toán.
async fn post_mapped(
    tx: &mut Tx<'_>,
    h: Head<'_>,
    postings: &[Posting],
    ctx: &BTreeMap<String, String>,
) -> AppResult<Option<u64>> {
    let mappings = load_mappings(tx).await?;
    let tracked = partner_accounts(tx).await?;
    let lines = build_lines(postings, &mappings, ctx, |a| tracked.contains(&a)).map_err(|event| {
        let label = EVENTS.iter().find(|(c, _)| *c == event).map(|(_, l)| *l).unwrap_or(event);
        AppError::business(
            "MAPPING_MISSING",
            format!("Chưa có ánh xạ tài khoản đang dùng cho nghiệp vụ \"{label}\" ({event})"),
        )
    })?;
    insert_entry(tx, h, &lines).await
}

/// Bút toán đảo cho mọi bút toán còn hiệu lực của chứng từ gốc; bút toán gốc chuyển REVERSED.
#[allow(clippy::too_many_arguments)]
async fn reverse_source(
    tx: &mut Tx<'_>,
    orig_type: &'static str,
    orig_id: u64,
    source_type: &'static str,
    source_id: u64,
    source_code: &str,
    date: NaiveDate,
    description: String,
    user: Option<u64>,
) -> AppResult<()> {
    let entries: Vec<(u64, Option<String>)> = sqlx::query_as(
        "SELECT id, event_code FROM journal_entries
          WHERE source_type = ? AND source_id = ? AND status = 'POSTED' AND reversal_of_id IS NULL ORDER BY id FOR UPDATE",
    )
    .bind(orig_type)
    .bind(orig_id)
    .fetch_all(&mut **tx)
    .await?;
    for (entry, event) in entries {
        // (TK, Nợ, Có, đối tượng, kênh)
        type Row = (u64, Decimal, Decimal, Option<u64>, Option<u64>);
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT gl_account_id, debit, credit, partner_id, channel_id FROM journal_lines WHERE entry_id = ? ORDER BY id",
        )
        .bind(entry)
        .fetch_all(&mut **tx)
        .await?;
        let channel_id = rows.first().and_then(|r| r.4);
        let lines: Vec<Line> = rows
            .into_iter()
            .map(|(account_id, d, c, partner_id, _)| Line { account_id, debit: c, credit: d, partner_id })
            .collect();
        insert_entry(
            tx,
            Head {
                date,
                source_type,
                source_id,
                source_code,
                event_code: event.as_deref().unwrap_or(""),
                description: description.clone(),
                channel_id,
                reversal_of: Some(entry),
                user,
            },
            &lines,
        )
        .await?;
        sqlx::query("UPDATE journal_entries SET status = 'REVERSED' WHERE id = ?")
            .bind(entry)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

// ---------------------------------------------------------------- theo loại chứng từ

#[derive(sqlx::FromRow)]
struct StockDoc {
    code: String,
    doc_type: String,
    source_type: Option<String>,
    source_id: Option<u64>,
    posting_date: NaiveDate,
    warehouse_id: u64,
    partner_id: Option<u64>,
    reversal_of_id: Option<u64>,
    reason_code: Option<String>,
    note: Option<String>,
}

/// Bút toán của chứng từ kho đã ghi sổ (gọi từ engine kho). Chứng từ đảo → bút toán đảo của chứng từ gốc.
pub async fn post_stock_document(tx: &mut Tx<'_>, doc_id: u64, user: Option<u64>) -> AppResult<()> {
    let d: StockDoc = sqlx::query_as(
        "SELECT d.code, d.doc_type, d.source_type, d.source_id, d.posting_date, d.warehouse_id, d.partner_id, d.reversal_of_id,
                r.code AS reason_code, d.note
           FROM stock_documents d LEFT JOIN lookup_values r ON r.id = d.reason_id WHERE d.id = ?",
    )
    .bind(doc_id)
    .fetch_one(&mut **tx)
    .await?;
    // Xuất chuyển / nhận chuyển / đổi tình trạng chỉ dời hàng giữa các kho / tình trạng, giá trị TK 156 không đổi.
    if matches!(d.doc_type.as_str(), "TRANSFER_OUT" | "TRANSFER_IN" | "STATUS_CHANGE") {
        return Ok(());
    }
    let description = d.note.clone().filter(|n| !n.trim().is_empty());
    if let Some(orig) = d.reversal_of_id {
        let desc = description.unwrap_or_else(|| format!("Huỷ phiếu kho {}", d.code));
        return reverse_source(tx, SRC_STOCK, orig, SRC_STOCK, doc_id, &d.code, d.posting_date, desc, user).await;
    }
    // (giá trị dòng, phần giá mua, phần chi phí mua, thuế suất dòng PO)
    let lines: Vec<(Decimal, Decimal, Decimal, Option<Decimal>)> = sqlx::query_as(
        "SELECT l.total_cost, l.unit_purchase_cost, l.unit_landed_cost, pol.tax_rate
           FROM stock_document_lines l
           LEFT JOIN purchase_order_lines pol ON pol.id = l.source_line_id AND ? = 'PO'
          WHERE l.document_id = ?",
    )
    .bind(d.source_type.as_deref())
    .bind(doc_id)
    .fetch_all(&mut **tx)
    .await?;
    let (mut purchase, mut landed) = (Decimal::ZERO, Decimal::ZERO);
    for (total, up, ul, _) in &lines {
        let (p, l) = split_value(*total, *up, *ul);
        purchase += p;
        landed += l;
    }
    let mut ctx = BTreeMap::from([("warehouse_id".to_string(), d.warehouse_id.to_string())]);
    if let Some(r) = &d.reason_code {
        ctx.insert("reason".into(), r.clone());
    }
    let mut channel_id = None;
    let (event, postings, label) = match (d.doc_type.as_str(), d.source_type.as_deref()) {
        ("RECEIPT", Some("PO")) => {
            // Cùng cách tính với công nợ phải trả: giá trị và thuế làm tròn đến đồng từng dòng.
            let value: Decimal = lines.iter().map(|(t, ..)| round_dong(*t)).sum();
            let vat: Decimal = lines.iter().map(|(t, _, _, rate)| round_dong(*t * rate.unwrap_or_default())).sum();
            let supplier = Posting { credit_partner: d.partner_id, ..Posting::new("PURCHASE_RECEIPT", value) };
            let tax = Posting { credit_partner: d.partner_id, ..Posting::new("PURCHASE_VAT", vat) };
            ("PURCHASE_RECEIPT", vec![supplier, tax], "Nhập kho mua hàng")
        }
        ("RECEIPT", Some("MANUAL")) => {
            ("STOCK_RECEIPT_OTHER", vec![Posting::new("STOCK_RECEIPT_OTHER", purchase + landed)], "Nhập kho khác")
        }
        ("ISSUE", Some("SO")) => {
            let so: Option<(u64,)> = sqlx::query_as("SELECT channel_id FROM sales_orders WHERE id = ?")
                .bind(d.source_id)
                .fetch_optional(&mut **tx)
                .await?;
            channel_id = so.map(|r| r.0);
            if let Some(c) = channel_id {
                ctx.insert("channel_id".into(), c.to_string());
            }
            let postings =
                vec![Posting::new("SALE_GOODS_OUT", purchase), Posting::new("SALE_GOODS_OUT_LANDED", landed)];
            ("SALE_GOODS_OUT", postings, "Xuất kho hàng gửi đi bán")
        }
        ("ISSUE", Some("MANUAL")) => {
            let postings =
                vec![Posting::new("STOCK_ISSUE_OTHER", purchase), Posting::new("STOCK_ISSUE_OTHER_LANDED", landed)];
            ("STOCK_ISSUE_OTHER", postings, "Xuất kho khác")
        }
        ("ISSUE", Some("TRANSFER")) => {
            let postings =
                vec![Posting::new("TRANSFER_SHORTAGE", purchase), Posting::new("TRANSFER_SHORTAGE_LANDED", landed)];
            ("TRANSFER_SHORTAGE", postings, "Hàng thiếu khi nhận chuyển kho")
        }
        ("RECEIPT", Some("COUNT")) => {
            ("STOCK_COUNT_SURPLUS", vec![Posting::new("STOCK_COUNT_SURPLUS", purchase + landed)], "Kiểm kê thừa")
        }
        ("ISSUE", Some("COUNT")) => {
            let postings = vec![
                Posting::new("STOCK_COUNT_SHORTAGE", purchase),
                Posting::new("STOCK_COUNT_SHORTAGE_LANDED", landed),
            ];
            ("STOCK_COUNT_SHORTAGE", postings, "Kiểm kê thiếu")
        }
        ("RETURN_IN", Some("RETURN")) => {
            let postings = vec![
                Posting::new("CUSTOMER_RETURN_STOCK", purchase),
                Posting::new("CUSTOMER_RETURN_STOCK_LANDED", landed),
            ];
            ("CUSTOMER_RETURN_STOCK", postings, "Nhập lại kho hàng khách trả")
        }
        ("RETURN_OUT", Some("RETURN")) => {
            // Đúng bằng công nợ phải trả được giảm: giá trị (làm tròn đến đồng) và thuế lấy trên phiếu trả.
            let (value, vat): (Decimal, Decimal) = sqlx::query_as(
                "SELECT COALESCE(SUM(line_total - tax_amount), 0), COALESCE(SUM(tax_amount), 0) FROM return_order_lines WHERE return_id = ?",
            )
            .bind(d.source_id)
            .fetch_one(&mut **tx)
            .await?;
            let supplier = |event, amount| Posting { debit_partner: d.partner_id, ..Posting::new(event, amount) };
            let postings = vec![
                supplier("SUPPLIER_RETURN", value),
                supplier("SUPPLIER_RETURN_VAT", vat),
                Posting::new("SUPPLIER_RETURN_LANDED", landed),
            ];
            ("SUPPLIER_RETURN", postings, "Xuất trả hàng NCC")
        }
        ("DAMAGE", Some("DAMAGE")) => {
            let postings = vec![
                Posting::new("STOCK_DAMAGE_DESTROY", purchase),
                Posting::new("STOCK_DAMAGE_DESTROY_LANDED", landed),
            ];
            ("STOCK_DAMAGE_DESTROY", postings, "Xuất huỷ hàng lỗi")
        }
        _ => {
            return Err(AppError::business(
                "JOURNAL_UNSUPPORTED",
                format!("Chưa có định khoản tự động cho phiếu kho {} ({})", d.code, d.doc_type),
            ))
        }
    };
    let head = Head {
        date: d.posting_date,
        source_type: SRC_STOCK,
        source_id: doc_id,
        source_code: &d.code,
        event_code: event,
        description: description.unwrap_or_else(|| format!("{label} {}", d.code)),
        channel_id,
        reversal_of: None,
        user,
    };
    post_mapped(tx, head, &postings, &ctx).await.map(|_| ())
}

/// Bút toán hàng bán bị trả lại khi phiếu khách trả hàng / khách đổi hàng (phần hàng nhận về) hoàn tất: Nợ 5212 (giá trị chưa VAT), 33311 (VAT) / Có 131
/// của khách. Giá vốn nhập lại do phiếu nhập hoàn (Nợ 1561 / Có 632) ghi.
pub async fn post_customer_return(tx: &mut Tx<'_>, return_id: u64, user: Option<u64>) -> AppResult<()> {
    type Row = (String, u64, u64, u64, Option<DateTime<Utc>>, Decimal, Decimal);
    let (code, partner, warehouse_id, channel_id, completed_at, total, vat): Row = sqlx::query_as(
        "SELECT r.code, r.partner_id, r.warehouse_id, so.channel_id, r.completed_at, r.return_amount,
                (SELECT COALESCE(SUM(tax_amount), 0) FROM return_order_lines WHERE return_id = r.id AND direction = 'IN')
           FROM return_orders r JOIN sales_orders so ON so.id = r.origin_id WHERE r.id = ?",
    )
    .bind(return_id)
    .fetch_one(&mut **tx)
    .await?;
    let customer = |event, amount| Posting { credit_partner: Some(partner), ..Posting::new(event, amount) };
    let postings = vec![customer("CUSTOMER_RETURN", total - vat), customer("CUSTOMER_RETURN_VAT", vat)];
    let ctx = BTreeMap::from([
        ("warehouse_id".to_string(), warehouse_id.to_string()),
        ("channel_id".to_string(), channel_id.to_string()),
    ]);
    let head = Head {
        date: vn_date(completed_at.unwrap_or_else(Utc::now)),
        source_type: SRC_RETURN,
        source_id: return_id,
        source_code: &code,
        event_code: "CUSTOMER_RETURN",
        description: format!("Hàng bán bị trả lại {code}"),
        channel_id: Some(channel_id),
        reversal_of: None,
        user,
    };
    post_mapped(tx, head, &postings, &ctx).await.map(|_| ())
}

/// Bút toán khi đơn bán Đã giao: Nợ 131 theo bên thu tiền (đúng các khoản công nợ phải thu của đơn) / Có doanh thu,
/// thuế GTGT đầu ra, doanh thu phí ship; Nợ 632 / Có 157 theo giá vốn phiếu xuất. Gọi sau khi đã ghi công nợ.
pub async fn post_sales_delivery(tx: &mut Tx<'_>, so_id: u64, user: Option<u64>) -> AppResult<()> {
    type SoRow = (String, u64, u64, Option<DateTime<Utc>>, Decimal, Decimal, Decimal);
    let (code, channel_id, warehouse_id, delivered_at, total, vat, shipping): SoRow = sqlx::query_as(
        "SELECT code, channel_id, warehouse_id, delivered_at, total_amount, vat_amount, shipping_fee FROM sales_orders WHERE id = ?",
    )
    .bind(so_id)
    .fetch_one(&mut **tx)
    .await?;
    let date = vn_date(delivered_at.unwrap_or_else(Utc::now));
    let shares: Vec<(u64, Decimal)> = sqlx::query_as(
        "SELECT partner_id, debit FROM debt_entries WHERE side = 'AR' AND doc_type = 'SALES_ORDER' AND doc_id = ? AND debit > 0 ORDER BY id",
    )
    .bind(so_id)
    .fetch_all(&mut **tx)
    .await?;
    let (cogs,): (Decimal,) = sqlx::query_as(
        "SELECT COALESCE(SUM(total_value), 0) FROM stock_documents
          WHERE source_type = 'SO' AND source_id = ? AND doc_type = 'ISSUE' AND status = 'POSTED' AND reversal_of_id IS NULL",
    )
    .bind(so_id)
    .fetch_one(&mut **tx)
    .await?;
    // Giao đơn ghi phải thu đủ tổng đơn (COD + phần khách trả trực tiếp). Thiếu thì `fill_shares` bỏ phần dư, doanh thu /
    // VAT ghi thiếu mà bút toán vẫn cân: báo lỗi thay vì ghi sổ sai.
    let covered: Decimal = shares.iter().map(|s| s.1).sum();
    if covered < total {
        return Err(AppError::Internal(anyhow::anyhow!(
            "đơn bán {code}: công nợ phải thu {covered} nhỏ hơn tổng đơn {total}, không hạch toán đủ doanh thu"
        )));
    }
    let amounts = [("SALE_REVENUE", total - vat - shipping), ("SALE_VAT", vat), ("SALE_SHIPPING_FEE", shipping)];
    let mut postings: Vec<Posting> = fill_shares(&amounts, &shares)
        .into_iter()
        .map(|(event, partner, amount)| Posting { debit_partner: Some(partner), ..Posting::new(event, amount) })
        .collect();
    postings.push(Posting::new("SALE_COGS", cogs));
    let ctx = BTreeMap::from([
        ("warehouse_id".to_string(), warehouse_id.to_string()),
        ("channel_id".to_string(), channel_id.to_string()),
    ]);
    let head = Head {
        date,
        source_type: SRC_SALES_ORDER,
        source_id: so_id,
        source_code: &code,
        event_code: "SALE_REVENUE",
        description: format!("Doanh thu, giá vốn đơn bán {code}"),
        channel_id: Some(channel_id),
        reversal_of: None,
        user,
    };
    post_mapped(tx, head, &postings, &ctx).await.map(|_| ())
}

/// Bút toán của phiếu thu / chi / chuyển quỹ đã ghi sổ: Nợ / Có theo TK trên phiếu, đối tượng trên TK theo dõi đối tượng.
pub async fn post_cash_voucher(tx: &mut Tx<'_>, id: u64, user: Option<u64>) -> AppResult<()> {
    type VRow = (String, String, NaiveDate, Option<u64>, Decimal, Option<u64>, Option<u64>, String);
    let (code, vtype, date, partner, amount, debit, credit, reason): VRow = sqlx::query_as(
        "SELECT code, voucher_type, posting_date, partner_id, amount, debit_account_id, credit_account_id, reason
           FROM cash_vouchers WHERE id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let (Some(debit), Some(credit)) = (debit, credit) else {
        return Err(AppError::business("VOUCHER_NO_ACCOUNT", format!("Phiếu {code} chưa có TK Nợ / Có")));
    };
    let tracked = partner_accounts(tx).await?;
    let pick = |a: u64| partner.filter(|_| tracked.contains(&a));
    let mut lines = Vec::new();
    push_line(&mut lines, debit, amount, Decimal::ZERO, pick(debit));
    push_line(&mut lines, credit, Decimal::ZERO, amount, pick(credit));
    let event = match vtype.as_str() {
        "RECEIPT" => "CASH_RECEIPT",
        "PAYMENT" => "CASH_PAYMENT",
        _ => "CASH_TRANSFER",
    };
    let head = Head {
        date,
        source_type: SRC_CASH,
        source_id: id,
        source_code: &code,
        event_code: event,
        description: reason,
        channel_id: None,
        reversal_of: None,
        user,
    };
    insert_entry(tx, head, &lines).await.map(|_| ())
}

/// Huỷ phiếu thu / chi: bút toán đảo ghi ngày huỷ.
pub async fn cancel_cash_voucher(tx: &mut Tx<'_>, id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code, reason): (String, Option<String>) =
        sqlx::query_as("SELECT code, cancel_reason FROM cash_vouchers WHERE id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let desc = format!("Huỷ phiếu {code}{}", reason.map(|r| format!(": {r}")).unwrap_or_default());
    reverse_source(tx, SRC_CASH, id, SRC_CASH, id, &code, date, desc, user).await
}

/// Bút toán phiếu chi phí mua hàng đã ghi sổ: từng khoản Nợ 1562 (số tiền), 1331 (VAT) / Có 331 NCC dịch vụ;
/// phần chi phí của hàng đã xuất trước khi ghi sổ chuyển Nợ 632 / Có 1562.
pub async fn post_landed_cost(tx: &mut Tx<'_>, id: u64, user: Option<u64>) -> AppResult<()> {
    let (code, date): (String, NaiveDate) =
        sqlx::query_as("SELECT code, cost_date FROM landed_costs WHERE id = ?").bind(id).fetch_one(&mut **tx).await?;
    let items: Vec<(Option<u64>, Decimal, Decimal)> = sqlx::query_as(
        "SELECT partner_id, amount, vat_amount FROM landed_cost_items WHERE landed_cost_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    let (sold,): (Decimal,) =
        sqlx::query_as("SELECT COALESCE(SUM(amount_to_cogs), 0) FROM landed_cost_allocations WHERE landed_cost_id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let mut postings = Vec::new();
    for (partner, amount, vat) in items {
        postings.push(Posting { credit_partner: partner, ..Posting::new("LANDED_COST", amount) });
        postings.push(Posting { credit_partner: partner, ..Posting::new("LANDED_COST_VAT", vat) });
    }
    postings.push(Posting::new("LANDED_COST_SOLD", sold));
    let head = Head {
        date,
        source_type: SRC_LANDED,
        source_id: id,
        source_code: &code,
        event_code: "LANDED_COST",
        description: format!("Chi phí mua hàng {code}"),
        channel_id: None,
        reversal_of: None,
        user,
    };
    post_mapped(tx, head, &postings, &BTreeMap::new()).await.map(|_| ())
}

/// Huỷ phiếu chi phí mua hàng: bút toán đảo ghi ngày huỷ.
pub async fn cancel_landed_cost(tx: &mut Tx<'_>, id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code, reason): (String, Option<String>) =
        sqlx::query_as("SELECT code, cancel_reason FROM landed_costs WHERE id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let desc = format!("Huỷ chi phí mua hàng {code}{}", reason.map(|r| format!(": {r}")).unwrap_or_default());
    reverse_source(tx, SRC_LANDED, id, SRC_LANDED, id, &code, date, desc, user).await
}

/// Bút toán phiếu đối soát COD / sàn đã xác nhận: phí ĐVVC / sàn trừ Nợ 6417 / Có 131 của đối tác, ghi ngày đối soát.
pub async fn post_cod_settlement(tx: &mut Tx<'_>, id: u64, user: Option<u64>) -> AppResult<()> {
    let (code, partner, date, fees): (String, u64, NaiveDate, Decimal) =
        sqlx::query_as("SELECT code, partner_id, doc_date, total_fees FROM cod_settlements WHERE id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let postings = [Posting { credit_partner: Some(partner), ..Posting::new("COD_SETTLEMENT_FEES", fees) }];
    let head = Head {
        date,
        source_type: SRC_COD,
        source_id: id,
        source_code: &code,
        event_code: "COD_SETTLEMENT_FEES",
        description: format!("Phí ĐVVC / sàn trừ khi đối soát {code}"),
        channel_id: None,
        reversal_of: None,
        user,
    };
    post_mapped(tx, head, &postings, &BTreeMap::new()).await.map(|_| ())
}

/// Huỷ phiếu đối soát: bút toán đảo ghi ngày huỷ.
pub async fn cancel_cod_settlement(tx: &mut Tx<'_>, id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code, reason): (String, Option<String>) =
        sqlx::query_as("SELECT code, cancel_reason FROM cod_settlements WHERE id = ?")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let desc = format!("Huỷ đối soát {code}{}", reason.map(|r| format!(": {r}")).unwrap_or_default());
    reverse_source(tx, SRC_COD, id, SRC_COD, id, &code, date, desc, user).await
}

/// Bút toán chi phí đơn hàng nhập tay (không gồm chi phí do phiếu đối soát COD / sàn ghi):
/// - có đối tượng nhận: Nợ 6417 (số tiền), 1331 (VAT) / Có 331 của đối tượng;
/// - trả bằng phiếu chi tự lập (Nợ 6417 cả VAT / Có quỹ do phiếu chi ghi): tách VAT Nợ 1331 / Có TK Nợ của phiếu chi.
pub async fn post_order_cost(tx: &mut Tx<'_>, cost_id: u64, user: Option<u64>) -> AppResult<()> {
    type Row = (String, u64, u64, Option<u64>, Decimal, Decimal, Option<u64>, DateTime<Utc>, String);
    let (code, channel_id, warehouse_id, partner, amount, vat, voucher, created_at, type_name): Row = sqlx::query_as(
        "SELECT so.code, so.channel_id, so.warehouse_id, c.partner_id, c.amount, c.vat_amount, c.cash_voucher_id, c.created_at, t.name
           FROM sales_order_costs c JOIN sales_orders so ON so.id = c.order_id JOIN lookup_values t ON t.id = c.cost_type_id
          WHERE c.id = ?",
    )
    .bind(cost_id)
    .fetch_one(&mut **tx)
    .await?;
    let ctx = BTreeMap::from([
        ("warehouse_id".to_string(), warehouse_id.to_string()),
        ("channel_id".to_string(), channel_id.to_string()),
    ]);
    let head = Head {
        date: vn_date(created_at),
        source_type: SRC_ORDER_COST,
        source_id: cost_id,
        source_code: &code,
        event_code: "ORDER_DIRECT_COST",
        description: format!("Chi phí đơn hàng {code}: {type_name}"),
        channel_id: Some(channel_id),
        reversal_of: None,
        user,
    };
    match voucher {
        None => {
            let postings = [
                Posting { credit_partner: partner, ..Posting::new("ORDER_DIRECT_COST", amount) },
                Posting { credit_partner: partner, ..Posting::new("ORDER_DIRECT_COST_VAT", vat) },
            ];
            post_mapped(tx, head, &postings, &ctx).await.map(|_| ())
        }
        Some(_) if vat.is_zero() => Ok(()),
        Some(v) => {
            let mappings = load_mappings(tx).await?;
            let m = resolve(&mappings, "ORDER_DIRECT_COST_VAT", &ctx).ok_or_else(|| {
                AppError::business(
                    "MAPPING_MISSING",
                    "Chưa có ánh xạ tài khoản đang dùng cho nghiệp vụ \"Chi phí đơn hàng — thuế GTGT đầu vào\"",
                )
            })?;
            let (expense,): (Option<u64>,) = sqlx::query_as("SELECT debit_account_id FROM cash_vouchers WHERE id = ?")
                .bind(v)
                .fetch_one(&mut **tx)
                .await?;
            let expense = expense.ok_or_else(|| AppError::Internal(anyhow::anyhow!("phiếu chi {v} chưa có TK Nợ")))?;
            let mut lines = Vec::new();
            push_line(&mut lines, m.debit_account_id, vat, Decimal::ZERO, None);
            push_line(&mut lines, expense, Decimal::ZERO, vat, None);
            insert_entry(tx, head, &lines).await.map(|_| ())
        }
    }
}

/// Huỷ chi phí đơn hàng: bút toán đảo ghi ngày huỷ.
pub async fn cancel_order_cost(tx: &mut Tx<'_>, cost_id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code,): (String,) = sqlx::query_as(
        "SELECT so.code FROM sales_order_costs c JOIN sales_orders so ON so.id = c.order_id WHERE c.id = ?",
    )
    .bind(cost_id)
    .fetch_one(&mut **tx)
    .await?;
    reverse_source(
        tx,
        SRC_ORDER_COST,
        cost_id,
        SRC_ORDER_COST,
        cost_id,
        &code,
        date,
        format!("Huỷ chi phí đơn hàng {code}"),
        user,
    )
    .await
}

fn missing_mapping(event: &str) -> AppError {
    let label = EVENTS.iter().find(|(c, _)| *c == event).map(|(_, l)| *l).unwrap_or(event);
    AppError::business(
        "MAPPING_MISSING",
        format!("Chưa có ánh xạ tài khoản đang dùng cho nghiệp vụ \"{label}\" ({event})"),
    )
}

/// TK chi phí của danh mục chi phí vận hành; danh mục chưa gắn TK thì lấy TK Nợ của ánh xạ EXPENSE.
pub async fn expense_account(tx: &mut Tx<'_>, category_id: u64) -> AppResult<u64> {
    category_account(tx, category_id, "EXPENSE").await
}

async fn category_account(tx: &mut Tx<'_>, category_id: u64, event: &str) -> AppResult<u64> {
    let (gl, postable): (Option<u64>, Option<u64>) = sqlx::query_as(
        "SELECT c.gl_account_id, g.id FROM expense_categories c
           LEFT JOIN gl_accounts g ON g.id = c.gl_account_id AND g.is_postable = 1 AND g.is_active = 1
          WHERE c.id = ?",
    )
    .bind(category_id)
    .fetch_one(&mut **tx)
    .await?;
    match (gl, postable) {
        (Some(_), Some(a)) => Ok(a),
        (Some(_), None) => Err(AppError::business(
            "EXPENSE_ACCOUNT_INVALID",
            "TK hạch toán của danh mục chi phí phải là TK chi tiết đang dùng; sửa ở Danh mục chi phí",
        )),
        (None, _) => {
            let mappings = load_mappings(tx).await?;
            resolve(&mappings, event, &BTreeMap::new())
                .map(|m| m.debit_account_id)
                .ok_or_else(|| missing_mapping(event))
        }
    }
}

/// Bút toán chi phí vận hành đã ghi sổ (ngày phát sinh):
/// - ghi nợ phải trả: Nợ TK chi phí của danh mục (số tiền), 1331 (VAT) / Có 331 của NCC (theo ánh xạ EXPENSE / EXPENSE_VAT);
/// - chi ngay (phiếu chi tự lập Nợ TK chi phí cả VAT / Có quỹ do phiếu chi ghi): tách VAT Nợ 1331 / Có TK Nợ của phiếu chi.
pub async fn post_expense(tx: &mut Tx<'_>, id: u64, user: Option<u64>) -> AppResult<()> {
    type Row = (String, NaiveDate, u64, Option<u64>, Decimal, Decimal, Option<u64>, String);
    let (code, date, category, partner, amount, vat, voucher, description): Row = sqlx::query_as(
        "SELECT code, expense_date, category_id, partner_id, amount, vat_amount, cash_voucher_id, description FROM expenses WHERE id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let mappings = load_mappings(tx).await?;
    let ctx = BTreeMap::new();
    let vat_mapping = || resolve(&mappings, "EXPENSE_VAT", &ctx).ok_or_else(|| missing_mapping("EXPENSE_VAT"));
    let (mut debits, mut credits) = (Vec::new(), Vec::new());
    match voucher {
        None => {
            let m = resolve(&mappings, "EXPENSE", &ctx).ok_or_else(|| missing_mapping("EXPENSE"))?;
            let tracked = partner_accounts(tx).await?;
            let of = |account: u64| partner.filter(|_| tracked.contains(&account));
            let account = expense_account(tx, category).await?;
            push_line(&mut debits, account, amount, Decimal::ZERO, None);
            push_line(&mut credits, m.credit_account_id, Decimal::ZERO, amount, of(m.credit_account_id));
            if !vat.is_zero() {
                let v = vat_mapping()?;
                push_line(&mut debits, v.debit_account_id, vat, Decimal::ZERO, of(v.debit_account_id));
                push_line(&mut credits, v.credit_account_id, Decimal::ZERO, vat, of(v.credit_account_id));
            }
        }
        Some(_) if vat.is_zero() => return Ok(()),
        Some(v) => {
            let m = vat_mapping()?;
            let (expense,): (Option<u64>,) = sqlx::query_as("SELECT debit_account_id FROM cash_vouchers WHERE id = ?")
                .bind(v)
                .fetch_one(&mut **tx)
                .await?;
            let expense = expense.ok_or_else(|| AppError::Internal(anyhow::anyhow!("phiếu chi {v} chưa có TK Nợ")))?;
            push_line(&mut debits, m.debit_account_id, vat, Decimal::ZERO, None);
            push_line(&mut credits, expense, Decimal::ZERO, vat, None);
        }
    }
    debits.extend(credits);
    let head = Head {
        date,
        source_type: SRC_EXPENSE,
        source_id: id,
        source_code: &code,
        event_code: "EXPENSE",
        description: format!("Chi phí {code}: {description}"),
        channel_id: None,
        reversal_of: None,
        user,
    };
    insert_entry(tx, head, &debits).await.map(|_| ())
}

/// Huỷ chi phí vận hành: bút toán đảo ghi ngày huỷ.
pub async fn cancel_expense(tx: &mut Tx<'_>, id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code, reason): (String, Option<String>) =
        sqlx::query_as("SELECT code, cancel_reason FROM expenses WHERE id = ?").bind(id).fetch_one(&mut **tx).await?;
    let desc = format!("Huỷ chi phí {code}{}", reason.map(|r| format!(": {r}")).unwrap_or_default());
    reverse_source(tx, SRC_EXPENSE, id, SRC_EXPENSE, id, &code, date, desc, user).await
}

/// Bút toán bảng lương đã ghi sổ (ngày cuối tháng lương): Nợ TK chi phí của danh mục lương từng dòng / Có 334 (TK Có của
/// ánh xạ PAYROLL) theo thực lĩnh.
pub async fn post_payroll(tx: &mut Tx<'_>, id: u64, user: Option<u64>) -> AppResult<()> {
    let (code, date): (String, NaiveDate) =
        sqlx::query_as("SELECT code, posting_date FROM payrolls WHERE id = ?").bind(id).fetch_one(&mut **tx).await?;
    let amounts: Vec<(u64, Decimal)> = sqlx::query_as(
        "SELECT category_id, SUM(net_amount) FROM payroll_lines WHERE payroll_id = ? GROUP BY category_id ORDER BY category_id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    let mappings = load_mappings(tx).await?;
    let m = resolve(&mappings, "PAYROLL", &BTreeMap::new()).ok_or_else(|| missing_mapping("PAYROLL"))?;
    let (mut lines, mut credits) = (Vec::new(), Vec::new());
    for (category, amount) in amounts {
        let account = category_account(tx, category, "PAYROLL").await?;
        push_line(&mut lines, account, amount, Decimal::ZERO, None);
        push_line(&mut credits, m.credit_account_id, Decimal::ZERO, amount, None);
    }
    lines.extend(credits);
    let head = Head {
        date,
        source_type: SRC_PAYROLL,
        source_id: id,
        source_code: &code,
        event_code: "PAYROLL",
        description: format!("Lương tháng {} ({code})", date.format("%m/%Y")),
        channel_id: None,
        reversal_of: None,
        user,
    };
    insert_entry(tx, head, &lines).await.map(|_| ())
}

/// TK phải trả người lao động đã ghi Có trên bút toán của bảng lương (phiếu chi lương ghi Nợ TK này).
pub async fn payroll_payable_account(tx: &mut Tx<'_>, id: u64) -> AppResult<u64> {
    let row: Option<(u64,)> = sqlx::query_as(
        "SELECT l.gl_account_id FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE e.source_type = ? AND e.source_id = ? AND e.status = 'POSTED' AND e.reversal_of_id IS NULL AND l.credit > 0
          LIMIT 1",
    )
    .bind(SRC_PAYROLL)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    row.map(|r| r.0).ok_or_else(|| AppError::Internal(anyhow::anyhow!("bảng lương {id} chưa có bút toán")))
}

/// Huỷ bảng lương: bút toán đảo.
pub async fn cancel_payroll(tx: &mut Tx<'_>, id: u64, date: NaiveDate, user: Option<u64>) -> AppResult<()> {
    let (code, reason): (String, Option<String>) =
        sqlx::query_as("SELECT code, cancel_reason FROM payrolls WHERE id = ?").bind(id).fetch_one(&mut **tx).await?;
    let desc = format!("Huỷ bảng lương {code}{}", reason.map(|r| format!(": {r}")).unwrap_or_default());
    reverse_source(tx, SRC_PAYROLL, id, SRC_PAYROLL, id, &code, date, desc, user).await
}

// ---------------------------------------------------------------- dựng lại sổ

enum Source {
    Stock(u64),
    Delivery(u64),
    CashPost(u64),
    CashCancel(u64, NaiveDate),
    CustomerReturn(u64),
    LandedPost(u64),
    LandedCancel(u64, NaiveDate),
    CodPost(u64),
    CodCancel(u64, NaiveDate),
    OrderCostPost(u64),
    OrderCostCancel(u64, NaiveDate),
    ExpensePost(u64),
    ExpenseCancel(u64, NaiveDate),
    PayrollPost(u64),
    PayrollCancel(u64, NaiveDate),
}

/// Bút toán sinh tự động từ chứng từ (dựng lại sổ xoá và sinh lại): không phải bút toán tay, không phải số dư đầu kỳ.
const AUTO_ENTRY: &str = "is_manual = 0 AND COALESCE(source_type, '') <> 'OPENING'";

/// Khoá riêng các kỳ đang mở (theo ngày bắt đầu) tới hết giao dịch; ghi sổ vào các kỳ đó (`open_period`) phải chờ.
pub async fn lock_open_periods(tx: &mut Tx<'_>) -> AppResult<Vec<(u64, NaiveDate, NaiveDate)>> {
    Ok(sqlx::query_as(
        "SELECT id, start_date, end_date FROM fiscal_periods WHERE status = 'OPEN' ORDER BY start_date FOR UPDATE",
    )
    .fetch_all(&mut **tx)
    .await?)
}

/// Dựng lại sổ cho các kỳ đang mở: xoá bút toán tự động trong các kỳ đó rồi sinh lại từ chứng từ theo đúng thứ tự
/// thời gian (bút toán đảo đọc bút toán gốc đã sinh trước). Bút toán thủ công, số dư đầu kỳ và kỳ đã khoá giữ nguyên.
/// Trả về (số bút toán đã xoá, số bút toán đã sinh).
pub async fn rebuild_open_periods(tx: &mut Tx<'_>, user: Option<u64>) -> AppResult<(u64, u64)> {
    let periods = lock_open_periods(tx).await?;
    if periods.is_empty() {
        return Ok((0, 0));
    }
    let in_open = |d: NaiveDate| periods.iter().any(|(_, s, e)| *s <= d && d <= *e);
    let ids = periods.iter().map(|p| p.0.to_string()).collect::<Vec<_>>().join(",");
    // Cận dưới cho các nguồn lọc theo thời điểm: đầu ngày (giờ VN) bắt đầu kỳ mở sớm nhất (các kỳ đã sắp theo ngày bắt
    // đầu). Không quét lịch sử đã khoá sổ; `in_open` vẫn lọc đúng các kỳ mở trong bộ nhớ.
    let first_day = periods[0].1;
    let since: DateTime<Utc> = first_day
        .and_hms_opt(0, 0, 0)
        .and_then(|t| t.and_local_timezone(vn_offset()).single())
        .expect("đầu ngày giờ VN hợp lệ")
        .with_timezone(&Utc);

    // Chứng từ nguồn đọc theo ảnh chụp của giao dịch, có thể chụp trước khi khoá được kỳ (ghi lùi ngày đọc chứng từ
    // trước). Giao dịch khác ghi sổ và commit trong khoảng đó thì ảnh chụp không thấy nguồn của nó, còn lệnh xoá bên
    // dưới thì vẫn xoá bút toán của nó: so số bút toán theo ảnh chụp với số thực (đọc khoá), lệch thì báo thử lại.
    let count = format!("SELECT COUNT(*) FROM journal_entries WHERE {AUTO_ENTRY} AND period_id IN ({ids})");
    let (seen,): (i64,) = sqlx::query_as(&count).fetch_one(&mut **tx).await?;
    let (actual,): (i64,) = sqlx::query_as(&format!("{count} FOR SHARE")).fetch_one(&mut **tx).await?;
    if seen != actual {
        return Err(AppError::Retry("Có chứng từ vừa ghi sổ cùng lúc, vui lòng thử lại".into()));
    }

    // Gỡ liên kết đảo trước (khoá ngoại tự tham chiếu) rồi xoá; dòng bút toán xoá theo ON DELETE CASCADE.
    sqlx::query(&format!(
        "UPDATE journal_entries SET reversal_of_id = NULL WHERE {AUTO_ENTRY} AND period_id IN ({ids})"
    ))
    .execute(&mut **tx)
    .await?;
    let deleted = sqlx::query(&format!("DELETE FROM journal_entries WHERE {AUTO_ENTRY} AND period_id IN ({ids})"))
        .execute(&mut **tx)
        .await?
        .rows_affected();
    // Bút toán gốc ở kỳ đã khoá có bút toán đảo vừa bị xoá: trở lại POSTED, bút toán đảo sẽ được sinh lại.
    sqlx::query(
        "UPDATE journal_entries e SET e.status = 'POSTED'
          WHERE e.status = 'REVERSED' AND NOT EXISTS (SELECT 1 FROM (SELECT reversal_of_id FROM journal_entries
                                                       WHERE reversal_of_id IS NOT NULL) r WHERE r.reversal_of_id = e.id)",
    )
    .execute(&mut **tx)
    .await?;

    // (thời điểm, thứ tự, nguồn)
    let mut sources: Vec<(DateTime<Utc>, u8, u64, Source)> = Vec::new();
    let stock: Vec<(u64, DateTime<Utc>)> = sqlx::query_as(&format!(
        "SELECT id, COALESCE(posted_at, created_at) FROM stock_documents WHERE status IN ('POSTED', 'CANCELLED') AND period_id IN ({ids})"
    ))
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(stock.into_iter().map(|(id, at)| (at, 0, id, Source::Stock(id))));
    let delivered: Vec<(u64, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, delivered_at FROM sales_orders WHERE delivered_at >= ?")
            .bind(since)
            .fetch_all(&mut **tx)
            .await?;
    sources.extend(
        delivered.into_iter().filter(|(_, at)| in_open(vn_date(*at))).map(|(id, at)| (at, 1, id, Source::Delivery(id))),
    );
    let cash: Vec<(u64, DateTime<Utc>)> = sqlx::query_as(&format!(
        "SELECT id, COALESCE(posted_at, created_at) FROM cash_vouchers WHERE status IN ('POSTED', 'CANCELLED') AND period_id IN ({ids})"
    ))
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(cash.into_iter().map(|(id, at)| (at, 2, id, Source::CashPost(id))));
    // `cancelled_at >= ? OR cancelled_at IS NULL` để dùng được index (status, cancelled_at); phiếu huỷ cũ chưa có
    // cancelled_at thì lấy updated_at.
    let cancelled: Vec<(u64, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, COALESCE(cancelled_at, updated_at) FROM cash_vouchers
          WHERE status = 'CANCELLED' AND (cancelled_at >= ? OR cancelled_at IS NULL) AND COALESCE(cancelled_at, updated_at) >= ?",
    )
    .bind(since)
    .bind(since)
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(
        cancelled
            .into_iter()
            .filter(|(_, at)| in_open(vn_date(*at)))
            .map(|(id, at)| (at, 3, id, Source::CashCancel(id, vn_date(at)))),
    );
    let returns: Vec<(u64, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, completed_at FROM return_orders WHERE return_type IN ('CUSTOMER_RETURN', 'EXCHANGE') AND status = 'COMPLETED' AND completed_at >= ?",
    )
    .bind(since)
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(
        returns
            .into_iter()
            .filter(|(_, at)| in_open(vn_date(*at)))
            .map(|(id, at)| (at, 4, id, Source::CustomerReturn(id))),
    );
    let landed: Vec<(u64, DateTime<Utc>, NaiveDate)> = sqlx::query_as(
        "SELECT id, posted_at, cost_date FROM landed_costs WHERE status IN ('POSTED', 'CANCELLED') AND posted_at IS NOT NULL AND cost_date >= ?",
    )
    .bind(first_day)
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(
        landed.into_iter().filter(|(_, _, d)| in_open(*d)).map(|(id, at, _)| (at, 5, id, Source::LandedPost(id))),
    );
    let landed_cancelled: Vec<(u64, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, cancelled_at FROM landed_costs WHERE status = 'CANCELLED' AND cancelled_at >= ?")
            .bind(since)
            .fetch_all(&mut **tx)
            .await?;
    sources.extend(
        landed_cancelled
            .into_iter()
            .filter(|(_, at)| in_open(vn_date(*at)))
            .map(|(id, at)| (at, 6, id, Source::LandedCancel(id, vn_date(at)))),
    );
    let cod: Vec<(u64, DateTime<Utc>, NaiveDate)> = sqlx::query_as(
        "SELECT id, confirmed_at, doc_date FROM cod_settlements WHERE confirmed_at IS NOT NULL AND status <> 'DRAFT' AND doc_date >= ?",
    )
    .bind(first_day)
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(cod.into_iter().filter(|(_, _, d)| in_open(*d)).map(|(id, at, _)| (at, 7, id, Source::CodPost(id))));
    let cod_cancelled: Vec<(u64, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, cancelled_at FROM cod_settlements WHERE status = 'CANCELLED' AND cancelled_at >= ? AND confirmed_at IS NOT NULL",
    )
    .bind(since)
    .fetch_all(&mut **tx)
    .await?;
    sources.extend(
        cod_cancelled
            .into_iter()
            .filter(|(_, at)| in_open(vn_date(*at)))
            .map(|(id, at)| (at, 8, id, Source::CodCancel(id, vn_date(at)))),
    );
    // Chi phí đơn nhập tay (chi phí do phiếu đối soát ghi đã nằm trong bút toán đối soát).
    let costs: Vec<(u64, DateTime<Utc>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, created_at, cancelled_at FROM sales_order_costs
          WHERE cod_settlement_line_id IS NULL AND (created_at >= ? OR cancelled_at >= ?)",
    )
    .bind(since)
    .bind(since)
    .fetch_all(&mut **tx)
    .await?;
    for (id, at, cancelled) in costs {
        if in_open(vn_date(at)) {
            sources.push((at, 9, id, Source::OrderCostPost(id)));
        }
        if let Some(c) = cancelled.filter(|c| in_open(vn_date(*c))) {
            sources.push((c, 10, id, Source::OrderCostCancel(id, vn_date(c))));
        }
    }
    // Chi phí vận hành (phiếu chi tự lập khi chi ngay đã có trong phiếu thu / chi).
    let expenses: Vec<(u64, DateTime<Utc>, NaiveDate, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, posted_at, expense_date, cancelled_at FROM expenses
          WHERE status IN ('POSTED', 'CANCELLED') AND posted_at IS NOT NULL AND (expense_date >= ? OR cancelled_at >= ?)",
    )
    .bind(first_day)
    .bind(since)
    .fetch_all(&mut **tx)
    .await?;
    for (id, at, date, cancelled) in expenses {
        if in_open(date) {
            sources.push((at, 11, id, Source::ExpensePost(id)));
        }
        if let Some(c) = cancelled.filter(|c| in_open(vn_date(*c))) {
            sources.push((c, 12, id, Source::ExpenseCancel(id, vn_date(c))));
        }
    }
    let payrolls: Vec<(u64, DateTime<Utc>, NaiveDate, Option<DateTime<Utc>>, Option<NaiveDate>)> = sqlx::query_as(
        "SELECT id, posted_at, posting_date, cancelled_at, cancel_date FROM payrolls
          WHERE posted_at IS NOT NULL AND (posting_date >= ? OR cancel_date >= ?)",
    )
    .bind(first_day)
    .bind(first_day)
    .fetch_all(&mut **tx)
    .await?;
    for (id, at, date, cancelled, cancel_date) in payrolls {
        if in_open(date) {
            sources.push((at, 13, id, Source::PayrollPost(id)));
        }
        if let (Some(c), Some(d)) = (cancelled, cancel_date.filter(|d| in_open(*d))) {
            sources.push((c, 14, id, Source::PayrollCancel(id, d)));
        }
    }
    sources.sort_by_key(|s| (s.0, s.1, s.2));

    for (_, _, _, src) in sources {
        match src {
            Source::Stock(id) => post_stock_document(tx, id, user).await?,
            Source::Delivery(id) => post_sales_delivery(tx, id, user).await?,
            Source::CashPost(id) => post_cash_voucher(tx, id, user).await?,
            Source::CashCancel(id, date) => cancel_cash_voucher(tx, id, date, user).await?,
            Source::CustomerReturn(id) => post_customer_return(tx, id, user).await?,
            Source::LandedPost(id) => post_landed_cost(tx, id, user).await?,
            Source::LandedCancel(id, date) => cancel_landed_cost(tx, id, date, user).await?,
            Source::CodPost(id) => post_cod_settlement(tx, id, user).await?,
            Source::OrderCostPost(id) => post_order_cost(tx, id, user).await?,
            Source::OrderCostCancel(id, date) => cancel_order_cost(tx, id, date, user).await?,
            Source::CodCancel(id, date) => cancel_cod_settlement(tx, id, date, user).await?,
            Source::ExpensePost(id) => post_expense(tx, id, user).await?,
            Source::ExpenseCancel(id, date) => cancel_expense(tx, id, date, user).await?,
            Source::PayrollPost(id) => post_payroll(tx, id, user).await?,
            Source::PayrollCancel(id, date) => cancel_payroll(tx, id, date, user).await?,
        }
    }
    let (created,): (i64,) =
        sqlx::query_as(&format!("SELECT COUNT(*) FROM journal_entries WHERE {AUTO_ENTRY} AND period_id IN ({ids})"))
            .fetch_one(&mut **tx)
            .await?;
    Ok((deleted, created as u64))
}

// ---------------------------------------------------------------- bút toán thủ công
// Bút toán tay (`source_type` MANUAL, `is_manual` = 1, nguồn = chính nó): nháp / chờ duyệt giữ status DRAFT nên
// không vào sổ; duyệt xong thành POSTED. Dựng lại sổ không đụng tới bút toán tay.

/// Loại chứng từ nguồn của bút toán tay.
pub const SRC_MANUAL: &str = "MANUAL";

/// Kiểm tra (Nợ, Có) các dòng bút toán tay: ít nhất 2 dòng, mỗi dòng ghi đúng một bên số dương
/// (tối đa 2 chữ số lẻ), tổng Nợ = tổng Có. Trả về tổng phát sinh.
pub fn check_manual_lines(lines: &[(Decimal, Decimal)]) -> Result<Decimal, String> {
    if lines.len() < 2 {
        return Err("Bút toán cần ít nhất 2 dòng".into());
    }
    for (i, &(d, c)) in lines.iter().enumerate() {
        let n = i + 1;
        if d < Decimal::ZERO || c < Decimal::ZERO {
            return Err(format!("Dòng {n}: số tiền không được âm"));
        }
        if d.is_zero() == c.is_zero() {
            return Err(format!("Dòng {n}: ghi số tiền vào đúng một bên Nợ hoặc Có"));
        }
        if d.round_dp(2) != d || c.round_dp(2) != c {
            return Err(format!("Dòng {n}: số tiền tối đa 2 chữ số thập phân"));
        }
    }
    let debit: Decimal = lines.iter().map(|l| l.0).sum();
    let credit: Decimal = lines.iter().map(|l| l.1).sum();
    if debit != credit {
        return Err(format!("Tổng Nợ ({debit}) phải bằng tổng Có ({credit})"));
    }
    Ok(debit)
}

/// Huỷ bút toán tay đã ghi sổ: bút toán đảo ngày `date` (cũng là bút toán tay, để dựng lại sổ giữ nguyên),
/// bút toán gốc chuyển REVERSED.
pub async fn reverse_manual(
    tx: &mut Tx<'_>,
    id: u64,
    code: &str,
    date: NaiveDate,
    description: String,
    user: Option<u64>,
) -> AppResult<()> {
    reverse_source(tx, SRC_MANUAL, id, SRC_MANUAL, id, code, date, description, user).await?;
    sqlx::query("UPDATE journal_entries SET is_manual = 1 WHERE reversal_of_id = ?")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

// ---------------------------------------------------------------- số dư đầu kỳ tài khoản
// Số dư đầu kỳ là một bút toán duy nhất (`source_type` OPENING, nguồn = chính nó, `is_manual` = 0, ghi sổ ngay) ngày
// số dư đầu; chỉ TK loại 1–4. Sổ cái / CĐPS coi nó là số dư đầu kỳ (không phải phát sinh); dựng lại sổ giữ nguyên.

/// Loại chứng từ nguồn của bút toán số dư đầu kỳ.
pub const SRC_OPENING: &str = "OPENING";

/// TK được nhập số dư đầu kỳ: TK bảng cân đối (loại 1–4). TK doanh thu, chi phí (5–9) đầu kỳ luôn bằng 0.
pub fn is_balance_sheet_account(code: &str) -> bool {
    matches!(code.chars().next(), Some('1'..='4'))
}

/// Dòng số dư đầu gợi ý từ các số dư `(TK, đối tượng, Nợ − Có)`: gộp cùng TK + đối tượng theo thứ tự gặp đầu tiên,
/// bỏ số dư 0, số dương ghi Nợ, số âm ghi Có. Không tự cân Nợ = Có (phần chênh do người nhập ghi vào TK vốn).
pub fn opening_lines(balances: &[(u64, Option<u64>, Decimal)]) -> Vec<Line> {
    let mut sums: Vec<(u64, Option<u64>, Decimal)> = Vec::new();
    for &(account_id, partner_id, amount) in balances {
        match sums.iter_mut().find(|s| s.0 == account_id && s.1 == partner_id) {
            Some(s) => s.2 += amount,
            None => sums.push((account_id, partner_id, amount)),
        }
    }
    sums.into_iter()
        .filter(|s| !s.2.is_zero())
        .map(|(account_id, partner_id, b)| {
            let (debit, credit) = if b > Decimal::ZERO { (b, Decimal::ZERO) } else { (Decimal::ZERO, -b) };
            Line { account_id, debit, credit, partner_id }
        })
        .collect()
}

// ---------------------------------------------------------------- kết chuyển cuối kỳ
// Bút toán kết chuyển không đi qua ánh xạ (không nằm trong EVENTS) và chỉ tồn tại ở kỳ đã đóng
// (mở lại kỳ thì xoá), nên dựng lại sổ các kỳ đang mở không đụng tới.

/// Dòng bút toán kết chuyển từ số dư (Nợ − Có) của các TK doanh thu, chi phí (loại 5–8):
/// bút toán 1 đưa từng TK về 0, đối ứng TK 911 (Nợ 911 tổng chi phí, Có 911 tổng doanh thu);
/// bút toán 2 kết chuyển chênh lệch trên 911 sang TK lợi nhuận (lãi: Nợ 911 / Có 421; lỗ: Nợ 421 / Có 911).
/// Trả về (dòng bút toán 1, dòng bút toán 2, lãi (+) / lỗ (−)).
pub fn closing_lines(balances: &[(u64, Decimal)], acc_911: u64, acc_profit: u64) -> (Vec<Line>, Vec<Line>, Decimal) {
    let zero = Decimal::ZERO;
    let (mut debits, mut credits) = (Vec::new(), Vec::new());
    let (mut to_911_debit, mut to_911_credit) = (zero, zero);
    for &(account_id, b) in balances.iter().filter(|(_, b)| !b.is_zero()) {
        if b > zero {
            credits.push(Line { account_id, debit: zero, credit: b, partner_id: None });
            to_911_debit += b;
        } else {
            debits.push(Line { account_id, debit: -b, credit: zero, partner_id: None });
            to_911_credit -= b;
        }
    }
    if !to_911_debit.is_zero() {
        debits.push(Line { account_id: acc_911, debit: to_911_debit, credit: zero, partner_id: None });
    }
    if !to_911_credit.is_zero() {
        credits.insert(0, Line { account_id: acc_911, debit: zero, credit: to_911_credit, partner_id: None });
    }
    debits.extend(credits);
    let profit = to_911_credit - to_911_debit;
    let result = if profit > zero {
        vec![
            Line { account_id: acc_911, debit: profit, credit: zero, partner_id: None },
            Line { account_id: acc_profit, debit: zero, credit: profit, partner_id: None },
        ]
    } else if profit < zero {
        vec![
            Line { account_id: acc_profit, debit: -profit, credit: zero, partner_id: None },
            Line { account_id: acc_911, debit: zero, credit: -profit, partner_id: None },
        ]
    } else {
        Vec::new()
    };
    (debits, result, profit)
}

/// Số dư (Nợ − Có) đến hết ngày `end` của các TK doanh thu, chi phí (loại 5–8), bỏ bút toán nháp.
/// Các kỳ trước đã đóng (đã kết chuyển về 0) nên đây chính là số phát sinh của kỳ đang đóng.
pub async fn pnl_balances<'e, E: sqlx::MySqlExecutor<'e>>(exec: E, end: NaiveDate) -> AppResult<Vec<(u64, Decimal)>> {
    let rows: Vec<(u64, Decimal)> = sqlx::query_as(
        "SELECT l.gl_account_id, SUM(l.debit - l.credit)
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.gl_account_id
          WHERE e.status <> 'DRAFT' AND e.entry_date <= ? AND LEFT(a.code, 1) IN ('5', '6', '7', '8')
          GROUP BY l.gl_account_id HAVING SUM(l.debit - l.credit) <> 0 ORDER BY MIN(a.code)",
    )
    .bind(end)
    .fetch_all(exec)
    .await?;
    Ok(rows)
}

/// TK 911 và TK nhận lãi / lỗ (4212 nếu có, không thì 421), phải là TK chi tiết đang dùng. Thiếu thì `None`.
pub async fn closing_accounts<'e, E: sqlx::MySqlExecutor<'e>>(
    exec: E,
) -> AppResult<(Option<u64>, Option<(u64, String)>)> {
    let rows: Vec<(u64, String)> = sqlx::query_as(
        "SELECT id, code FROM gl_accounts WHERE code IN ('911', '4212', '421') AND is_postable = 1 AND is_active = 1",
    )
    .fetch_all(exec)
    .await?;
    let find = |c: &str| rows.iter().find(|r| r.1 == c).cloned();
    Ok((find("911").map(|r| r.0), find("4212").or_else(|| find("421"))))
}

/// Loại chứng từ nguồn của bút toán kết chuyển (nguồn = kỳ kế toán).
pub const SRC_PERIOD: &str = "FISCAL_PERIOD";

/// Ghi bút toán kết chuyển 911 của kỳ (ngày cuối kỳ), gọi khi đóng kỳ, TRƯỚC khi đổi trạng thái kỳ.
/// Trả về lãi (+) / lỗ (−) của kỳ.
pub async fn post_period_close(
    tx: &mut Tx<'_>,
    period_id: u64,
    code: &str,
    end: NaiveDate,
    user: Option<u64>,
) -> AppResult<Decimal> {
    let (acc_911, profit_acc) = closing_accounts(&mut **tx).await?;
    let (Some(acc_911), Some((acc_profit, _))) = (acc_911, profit_acc) else {
        return Err(AppError::business("CLOSE_ACCOUNT_MISSING", "Thiếu TK 911 hoặc TK 421 / 4212 hạch toán được"));
    };
    let balances = pnl_balances(&mut **tx, end).await?;
    let (lines, result, profit) = closing_lines(&balances, acc_911, acc_profit);
    let head = |description: String| Head {
        date: end,
        source_type: SRC_PERIOD,
        source_id: period_id,
        source_code: code,
        event_code: "PERIOD_CLOSE",
        description,
        channel_id: None,
        reversal_of: None,
        user,
    };
    insert_entry(tx, head(format!("Kết chuyển doanh thu, chi phí kỳ {code} sang TK 911")), &lines).await?;
    let label = if profit >= Decimal::ZERO { "lãi" } else { "lỗ" };
    insert_entry(tx, head(format!("Kết chuyển {label} kỳ {code}")), &result).await?;
    Ok(profit)
}

/// Xoá bút toán kết chuyển của kỳ (khi mở lại kỳ). Trả về số bút toán đã xoá.
pub async fn remove_period_close(tx: &mut Tx<'_>, period_id: u64) -> AppResult<u64> {
    Ok(sqlx::query("DELETE FROM journal_entries WHERE source_type = ? AND source_id = ?")
        .bind(SRC_PERIOD)
        .bind(period_id)
        .execute(&mut **tx)
        .await?
        .rows_affected())
}

/// Số liệu một TK trên Bảng cân đối phát sinh: số dư đầu kỳ (Nợ − Có), phát sinh Nợ, phát sinh Có.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct TbAmounts {
    pub opening: Decimal,
    pub debit: Decimal,
    pub credit: Decimal,
}

impl TbAmounts {
    /// Số dư cuối kỳ (Nợ − Có).
    pub fn closing(&self) -> Decimal {
        self.opening + self.debit - self.credit
    }
}

/// Tách số dư ròng (Nợ − Có) thành (dư Nợ, dư Có).
pub fn split_balance(net: Decimal) -> (Decimal, Decimal) {
    if net >= Decimal::ZERO {
        (net, Decimal::ZERO)
    } else {
        (Decimal::ZERO, -net)
    }
}

/// Cộng số liệu của từng TK (bút toán chỉ ghi vào TK chi tiết) lên chính nó và mọi TK cha theo `parents`
/// (id TK → id TK cha).
pub fn roll_up(parents: &BTreeMap<u64, Option<u64>>, own: &BTreeMap<u64, TbAmounts>) -> BTreeMap<u64, TbAmounts> {
    let mut out: BTreeMap<u64, TbAmounts> = BTreeMap::new();
    for (&id, a) in own {
        let mut cur = Some(id);
        while let Some(acc) = cur {
            let t = out.entry(acc).or_default();
            t.opening += a.opening;
            t.debit += a.debit;
            t.credit += a.credit;
            cur = parents.get(&acc).copied().flatten();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dec(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn so_du_dau_ky_gop_va_tach_ben() {
        let l = |account_id, partner_id, debit: i64, credit: i64| Line {
            account_id,
            debit: dec(debit),
            credit: dec(credit),
            partner_id,
        };
        // Quỹ 1111 hai quỹ chung TK; 131 hai khách (một khách trả trước → dư Có); 331 phải trả → dư Có; một khoản về 0 bị bỏ.
        let lines = opening_lines(&[
            (1, None, dec(500)),
            (2, Some(10), dec(300)),
            (1, None, dec(200)),
            (2, Some(11), dec(-50)),
            (3, Some(20), dec(-400)),
            (2, Some(12), dec(100)),
            (2, Some(12), dec(-100)),
        ]);
        assert_eq!(
            lines,
            vec![l(1, None, 700, 0), l(2, Some(10), 300, 0), l(2, Some(11), 0, 50), l(3, Some(20), 0, 400)]
        );
        assert!(
            is_balance_sheet_account("1111") && is_balance_sheet_account("4111") && is_balance_sheet_account("331")
        );
        assert!(!is_balance_sheet_account("5111") && !is_balance_sheet_account("911") && !is_balance_sheet_account(""));
    }

    #[test]
    fn roll_up_cong_len_tk_cha() {
        // 156 ← 1561, 1562; 131 không có TK con.
        let parents = BTreeMap::from([(1, None), (2, Some(1)), (3, Some(1)), (4, None)]);
        let own = BTreeMap::from([
            (2, TbAmounts { opening: dec(100), debit: dec(50), credit: dec(30) }),
            (3, TbAmounts { opening: dec(10), debit: dec(0), credit: dec(5) }),
            (4, TbAmounts { opening: dec(-20), debit: dec(0), credit: dec(15) }),
        ]);
        let r = roll_up(&parents, &own);
        assert_eq!(r[&1], TbAmounts { opening: dec(110), debit: dec(50), credit: dec(35) });
        assert_eq!(r[&1].closing(), dec(125));
        assert_eq!(r[&2].closing(), dec(120));
        assert_eq!(split_balance(r[&4].closing()), (dec(0), dec(35)));
        assert_eq!(split_balance(r[&1].closing()), (dec(125), dec(0)));
    }

    fn m(id: u64, event: &str, cond: &[(&str, &str)], dr: u64, cr: u64, priority: i32) -> Mapping {
        Mapping {
            id,
            event_code: event.into(),
            conditions: cond.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
            debit_account_id: dr,
            credit_account_id: cr,
            priority,
        }
    }

    fn ctx(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn resolve_prefers_specific_rule() {
        let maps = vec![
            m(1, "STOCK_ISSUE_OTHER", &[], 6418, 1561, 0),
            m(2, "STOCK_ISSUE_OTHER", &[("reason", "INTERNAL")], 6428, 1561, 0),
            m(3, "STOCK_ISSUE_OTHER", &[("reason", "INTERNAL"), ("warehouse_id", "2")], 6427, 1561, 0),
        ];
        assert_eq!(resolve(&maps, "STOCK_ISSUE_OTHER", &ctx(&[("reason", "GIFT")])).unwrap().id, 1);
        assert_eq!(
            resolve(&maps, "STOCK_ISSUE_OTHER", &ctx(&[("reason", "INTERNAL"), ("warehouse_id", "1")])).unwrap().id,
            2
        );
        assert_eq!(
            resolve(&maps, "STOCK_ISSUE_OTHER", &ctx(&[("reason", "INTERNAL"), ("warehouse_id", "2")])).unwrap().id,
            3
        );
        assert!(resolve(&maps, "SALE_COGS", &ctx(&[])).is_none());
    }

    #[test]
    fn resolve_priority_beats_specificity() {
        let maps = vec![m(1, "E", &[], 1, 2, 5), m(2, "E", &[("channel_id", "3")], 3, 4, 0)];
        assert_eq!(resolve(&maps, "E", &ctx(&[("channel_id", "3")])).unwrap().id, 1);
    }

    #[test]
    fn conditions_normalize_numbers() {
        let v = serde_json::json!({ "warehouse_id": 2, "reason": "INTERNAL", "channel_id": null });
        let c = conditions_of(Some(&v));
        assert_eq!(c.get("warehouse_id").map(String::as_str), Some("2"));
        assert_eq!(c.get("reason").map(String::as_str), Some("INTERNAL"));
        assert!(!c.contains_key("channel_id"));
    }

    #[test]
    fn build_lines_merges_and_balances() {
        // 131 / 5111, 131 / 33311, 131 / 5113, 632 / 157; TK 131 (id 131) theo dõi đối tượng.
        let maps = vec![
            m(1, "SALE_REVENUE", &[], 131, 5111, 0),
            m(2, "SALE_VAT", &[], 131, 33311, 0),
            m(3, "SALE_SHIPPING_FEE", &[], 131, 5113, 0),
            m(4, "SALE_COGS", &[], 632, 157, 0),
        ];
        let amounts = [("SALE_REVENUE", dec(2930)), ("SALE_VAT", dec(293)), ("SALE_SHIPPING_FEE", dec(30000))];
        // COD 30.000 ghi nợ ĐVVC (id 9), phần còn lại 3.223 ghi nợ khách (id 7).
        let mut postings: Vec<Posting> = fill_shares(&amounts, &[(9, dec(30000)), (7, dec(3223))])
            .into_iter()
            .map(|(e, p, a)| Posting { debit_partner: Some(p), ..Posting::new(e, a) })
            .collect();
        postings.push(Posting::new("SALE_COGS", dec(2650)));
        postings.push(Posting::new("SALE_VAT", Decimal::ZERO));
        let lines = build_lines(&postings, &maps, &ctx(&[]), |a| a == 131).unwrap();
        let by = |acc: u64, partner: Option<u64>| {
            lines.iter().find(|l| l.account_id == acc && l.partner_id == partner).cloned()
        };
        assert_eq!(by(131, Some(9)).unwrap().debit, dec(30000));
        assert_eq!(by(131, Some(7)).unwrap().debit, dec(3223));
        assert_eq!(by(5111, None).unwrap().credit, dec(2930));
        assert_eq!(by(33311, None).unwrap().credit, dec(293));
        assert_eq!(by(5113, None).unwrap().credit, dec(30000));
        assert_eq!(by(632, None).unwrap().debit, dec(2650));
        assert_eq!(lines.len(), 7);
        // Nợ trước, Có sau.
        assert!(lines[..3].iter().all(|l| !l.debit.is_zero()));
        let total_d: Decimal = lines.iter().map(|l| l.debit).sum();
        let total_c: Decimal = lines.iter().map(|l| l.credit).sum();
        assert_eq!(total_d, total_c);
    }

    #[test]
    fn build_lines_drops_partner_on_untracked_account() {
        let maps = vec![m(1, "PURCHASE_RECEIPT", &[], 1561, 331, 0), m(2, "PURCHASE_VAT", &[], 1331, 331, 0)];
        let postings = vec![
            Posting { credit_partner: Some(5), ..Posting::new("PURCHASE_RECEIPT", dec(59429)) },
            Posting { credit_partner: Some(5), ..Posting::new("PURCHASE_VAT", dec(5943)) },
        ];
        let lines = build_lines(&postings, &maps, &ctx(&[]), |a| a == 331).unwrap();
        assert_eq!(
            lines,
            vec![
                Line { account_id: 1561, debit: dec(59429), credit: Decimal::ZERO, partner_id: None },
                Line { account_id: 1331, debit: dec(5943), credit: Decimal::ZERO, partner_id: None },
                Line { account_id: 331, debit: Decimal::ZERO, credit: dec(65372), partner_id: Some(5) },
            ]
        );
    }

    #[test]
    fn build_lines_reports_missing_mapping() {
        let postings = vec![Posting::new("SALE_GOODS_OUT_LANDED", dec(1))];
        assert_eq!(build_lines(&postings, &[], &ctx(&[]), |_| false), Err("SALE_GOODS_OUT_LANDED"));
        // Số tiền 0 không cần ánh xạ.
        assert_eq!(build_lines(&[Posting::new("X", Decimal::ZERO)], &[], &ctx(&[]), |_| false), Ok(vec![]));
    }

    #[test]
    fn fill_shares_exact_per_partner() {
        let out = fill_shares(&[("A", dec(100)), ("B", dec(10)), ("C", dec(5))], &[(1, dec(50)), (2, dec(65))]);
        let sum = |p: u64| out.iter().filter(|x| x.1 == p).map(|x| x.2).sum::<Decimal>();
        assert_eq!(sum(1), dec(50));
        assert_eq!(sum(2), dec(65));
        assert_eq!(out, vec![("A", 1, dec(50)), ("A", 2, dec(50)), ("B", 2, dec(10)), ("C", 2, dec(5))]);
    }

    fn l(account_id: u64, debit: i64, credit: i64) -> Line {
        Line { account_id, debit: dec(debit), credit: dec(credit), partner_id: None }
    }

    #[test]
    fn closing_lines_ket_chuyen_lai() {
        // 5111 dư Có 230, 5212 dư Nợ 50, 632 dư Nợ 120, 6417 dư Nợ 25, 711 dư Có 3; TK 0 bỏ qua.
        let bal = [(5111, dec(-230)), (5212, dec(50)), (632, dec(120)), (6417, dec(25)), (711, dec(-3)), (811, dec(0))];
        let (lines, result, profit) = closing_lines(&bal, 911, 421);
        assert_eq!(
            lines,
            vec![
                l(5111, 230, 0),
                l(711, 3, 0),
                l(911, 195, 0),
                l(911, 0, 233),
                l(5212, 0, 50),
                l(632, 0, 120),
                l(6417, 0, 25)
            ]
        );
        let sum = |f: fn(&Line) -> Decimal| lines.iter().map(f).sum::<Decimal>();
        assert_eq!(sum(|x| x.debit), sum(|x| x.credit));
        assert_eq!(profit, dec(38));
        assert_eq!(result, vec![l(911, 38, 0), l(421, 0, 38)]);
    }

    #[test]
    fn closing_lines_ket_chuyen_lo_va_ky_trong() {
        let (lines, result, profit) = closing_lines(&[(5111, dec(-10)), (6428, dec(40))], 911, 4212);
        assert_eq!(lines, vec![l(5111, 10, 0), l(911, 40, 0), l(911, 0, 10), l(6428, 0, 40)]);
        assert_eq!(profit, dec(-30));
        assert_eq!(result, vec![l(4212, 30, 0), l(911, 0, 30)]);
        assert_eq!(closing_lines(&[], 911, 421), (vec![], vec![], Decimal::ZERO));
    }

    #[test]
    fn check_manual_lines_can_doi() {
        let z = Decimal::ZERO;
        let half = Decimal::new(5, 1);
        assert_eq!(check_manual_lines(&[(dec(100), z), (z, dec(60)), (z, dec(40))]), Ok(dec(100)));
        assert_eq!(check_manual_lines(&[(half, z), (z, half)]), Ok(half));
        assert!(check_manual_lines(&[(dec(100), z)]).is_err());
        assert!(check_manual_lines(&[(dec(100), z), (z, dec(90))]).unwrap_err().contains("Tổng Nợ"));
        assert!(check_manual_lines(&[(dec(100), dec(100)), (z, z)]).unwrap_err().starts_with("Dòng 1"));
        assert!(check_manual_lines(&[(dec(100), z), (z, z)]).unwrap_err().starts_with("Dòng 2"));
        assert!(check_manual_lines(&[(dec(-5), z), (z, dec(-5))]).unwrap_err().contains("âm"));
        assert!(check_manual_lines(&[(Decimal::new(1001, 3), z), (z, Decimal::new(1001, 3))])
            .unwrap_err()
            .contains("2 chữ số"));
    }
}
