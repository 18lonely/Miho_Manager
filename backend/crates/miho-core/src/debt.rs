//! Công nợ theo chứng từ (open item, §5.11): mỗi chứng từ tăng / giảm nợ là một dòng `debt_entries` có phần
//! chưa cấn trừ `open_amount`; cấn trừ ghi `debt_settlements` giữa một dòng bên Nợ và một dòng bên Có.
//! Phải thu (AR): Nợ = tăng phải thu (đơn đã giao, hoàn tiền KH), Có = giảm (thu tiền).
//! Phải trả (AP): Có = tăng phải trả (nhập kho mua), Nợ = giảm (trả tiền NCC). Chạy TRONG giao dịch của chứng từ.

use std::collections::BTreeSet;

use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::{AppError, AppResult};

type Tx<'a> = Transaction<'a, MySql>;

pub struct NewEntry<'a> {
    pub partner_id: u64,
    /// AR | AP
    pub side: &'a str,
    pub doc_type: &'a str,
    pub doc_id: u64,
    pub doc_code: &'a str,
    pub doc_date: NaiveDate,
    pub due_date: Option<NaiveDate>,
    pub debit: Decimal,
    pub credit: Decimal,
    pub description: String,
    pub period_id: Option<u64>,
}

/// Ghi một dòng công nợ, phần chưa cấn trừ = toàn bộ số tiền.
pub async fn add_entry(tx: &mut Tx<'_>, e: NewEntry<'_>) -> AppResult<u64> {
    Ok(sqlx::query(
        "INSERT INTO debt_entries (partner_id, side, doc_type, doc_id, doc_code, doc_date, due_date, debit, credit, open_amount,
                                   description, period_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(e.partner_id)
    .bind(e.side)
    .bind(e.doc_type)
    .bind(e.doc_id)
    .bind(e.doc_code)
    .bind(e.doc_date)
    .bind(e.due_date)
    .bind(e.debit)
    .bind(e.credit)
    .bind(e.debit + e.credit)
    .bind(e.description)
    .bind(e.period_id)
    .execute(&mut **tx)
    .await?
    .last_insert_id())
}

/// Cấn trừ `amount` giữa hai dòng công nợ ngược chiều của cùng đối tác, cùng phía. Khoá cả hai dòng.
/// Trả về id dòng `debt_settlements` (không ghi khi số tiền không dương).
pub async fn settle(tx: &mut Tx<'_>, a: u64, b: u64, amount: Decimal, date: NaiveDate) -> AppResult<Option<u64>> {
    if amount <= Decimal::ZERO {
        return Ok(None);
    }
    // (id, đối tác, phía, là dòng bên Nợ, còn mở)
    let mut rows: Vec<(u64, u64, String, bool, Decimal)> = Vec::new();
    for id in [a.min(b), a.max(b)] {
        let r: (u64, u64, String, bool, Decimal) = sqlx::query_as(
            "SELECT id, partner_id, side, debit > 0, open_amount FROM debt_entries WHERE id = ? FOR UPDATE",
        )
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
        rows.push(r);
    }
    let (x, y) = (&rows[0], &rows[1]);
    if x.1 != y.1 || x.2 != y.2 || x.3 == y.3 {
        return Err(AppError::Internal(anyhow::anyhow!("cấn trừ công nợ giữa hai dòng không tương ứng {a} / {b}")));
    }
    if x.4 < amount || y.4 < amount {
        return Err(AppError::business("DEBT_OVER_SETTLE", "Số tiền cấn trừ lớn hơn phần còn nợ của chứng từ"));
    }
    let (debit, credit) = if x.3 { (x.0, y.0) } else { (y.0, x.0) };
    sqlx::query("UPDATE debt_entries SET open_amount = open_amount - ? WHERE id IN (?, ?)")
        .bind(amount)
        .bind(debit)
        .bind(credit)
        .execute(&mut **tx)
        .await?;
    Ok(Some(
        sqlx::query(
            "INSERT INTO debt_settlements (debit_entry_id, credit_entry_id, amount, settled_date) VALUES (?, ?, ?, ?)",
        )
        .bind(debit)
        .bind(credit)
        .bind(amount)
        .bind(date)
        .execute(&mut **tx)
        .await?
        .last_insert_id(),
    ))
}

/// Khoá các dòng công nợ theo id tăng dần, cùng thứ tự với `settle`. Mọi hàm cấn trừ / bỏ cấn trừ khoá dòng công nợ
/// trước rồi mới đụng `debt_settlements`, để thu tiền và huỷ cấn trừ cùng lúc trên một khoản nợ không deadlock.
async fn lock_entries(tx: &mut Tx<'_>, ids: &BTreeSet<u64>) -> AppResult<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut qb = QueryBuilder::<MySql>::new("SELECT id FROM debt_entries WHERE id IN (");
    let mut sep = qb.separated(", ");
    for id in ids {
        sep.push_bind(*id);
    }
    qb.push(") ORDER BY id FOR UPDATE");
    qb.build().fetch_all(&mut **tx).await?;
    Ok(())
}

/// Bỏ một lần cấn trừ (huỷ phiếu cấn trừ công nợ): trả lại phần còn mở cho cả hai dòng.
pub async fn unsettle(tx: &mut Tx<'_>, settlement: u64) -> AppResult<()> {
    let find = "SELECT debit_entry_id, credit_entry_id, amount FROM debt_settlements WHERE id = ?";
    // Hai dòng công nợ của một lần cấn trừ không đổi: đọc thường để biết cần khoá dòng nào, khoá xong mới khoá cấn trừ.
    let (debit, credit, _): (u64, u64, Decimal) = sqlx::query_as(find).bind(settlement).fetch_one(&mut **tx).await?;
    lock_entries(tx, &BTreeSet::from([debit, credit])).await?;
    let (debit, credit, amount): (u64, u64, Decimal) =
        sqlx::query_as(&format!("{find} FOR UPDATE")).bind(settlement).fetch_one(&mut **tx).await?;
    sqlx::query("UPDATE debt_entries SET open_amount = open_amount + ? WHERE id IN (?, ?)")
        .bind(amount)
        .bind(debit)
        .bind(credit)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM debt_settlements WHERE id = ?").bind(settlement).execute(&mut **tx).await?;
    Ok(())
}

/// Bỏ mọi cấn trừ của một dòng công nợ (huỷ chứng từ): trả lại phần còn mở cho cả hai phía.
pub async fn unsettle_all(tx: &mut Tx<'_>, entry: u64) -> AppResult<()> {
    // Chỉ tìm theo index của phía dòng này (dòng bên Nợ chỉ nằm ở debit_entry_id và ngược lại), không dùng OR: đọc khoá
    // chỉ khoá khoảng quanh dòng này, không quét cả bảng hay khoá khoảng cuối index chặn mọi lần cấn trừ mới.
    let (is_debit,): (bool,) =
        sqlx::query_as("SELECT debit > 0 FROM debt_entries WHERE id = ?").bind(entry).fetch_one(&mut **tx).await?;
    let col = if is_debit { "debit_entry_id" } else { "credit_entry_id" };
    let find = format!("SELECT id, debit_entry_id, credit_entry_id, amount FROM debt_settlements WHERE {col} = ?");
    // Đọc thường để biết các dòng đối ứng, khoá chúng cùng dòng này theo id tăng dần rồi mới đọc khoá các lần cấn trừ.
    // Lần cấn trừ ghi trước khi khoá mà ảnh chụp không thấy thì đọc khoá lấy được, khoá thêm dòng đối ứng của nó.
    let seen: Vec<(u64, u64, u64, Decimal)> = sqlx::query_as(&find).bind(entry).fetch_all(&mut **tx).await?;
    let mut locked: BTreeSet<u64> = seen.iter().flat_map(|r| [r.1, r.2]).collect();
    locked.insert(entry);
    lock_entries(tx, &locked).await?;
    let rows: Vec<(u64, u64, u64, Decimal)> =
        sqlx::query_as(&format!("{find} FOR UPDATE")).bind(entry).fetch_all(&mut **tx).await?;
    let extra: BTreeSet<u64> = rows.iter().flat_map(|r| [r.1, r.2]).filter(|id| !locked.contains(id)).collect();
    lock_entries(tx, &extra).await?;
    for (id, debit, credit, amount) in rows {
        sqlx::query("UPDATE debt_entries SET open_amount = open_amount + ? WHERE id IN (?, ?)")
            .bind(amount)
            .bind(debit)
            .bind(credit)
            .execute(&mut **tx)
            .await?;
        sqlx::query("DELETE FROM debt_settlements WHERE id = ?").bind(id).execute(&mut **tx).await?;
    }
    Ok(())
}

/// Phân bổ `amount` lần lượt vào các khoản còn mở (đã sắp theo hạn cũ trước); trả về (id, số cấn trừ).
/// Phần thừa (nếu có) không phân bổ.
pub fn allocate_oldest_first(open: &[(u64, Decimal)], amount: Decimal) -> Vec<(u64, Decimal)> {
    let mut left = amount;
    let mut out = Vec::new();
    for &(id, open_amount) in open {
        if left <= Decimal::ZERO {
            break;
        }
        let take = open_amount.min(left);
        if take > Decimal::ZERO {
            out.push((id, take));
            left -= take;
        }
    }
    out
}

/// Ghép các khoản trả trước còn mở với các khoản nợ còn mở (cả hai đã sắp theo thứ tự cấn trừ: cũ trước),
/// tối đa `limit`; trả về (khoản trả trước, khoản nợ, số cấn trừ).
pub fn pair_oldest_first(
    sources: &[(u64, Decimal)],
    targets: &[(u64, Decimal)],
    limit: Decimal,
) -> Vec<(u64, u64, Decimal)> {
    let mut out = Vec::new();
    let mut left = limit;
    let mut src = sources.iter().copied().filter(|s| s.1 > Decimal::ZERO);
    let mut cur = src.next();
    for &(target, open) in targets {
        let mut need = open;
        while need > Decimal::ZERO && left > Decimal::ZERO {
            let Some((source, avail)) = cur.as_mut() else { return out };
            let take = need.min(*avail).min(left);
            out.push((*source, target, take));
            need -= take;
            left -= take;
            *avail -= take;
            if avail.is_zero() {
                cur = src.next();
            }
        }
        if left <= Decimal::ZERO {
            break;
        }
    }
    out
}

/// Nhóm tuổi nợ theo số ngày quá hạn và các mốc cấu hình (vd [0, 30, 60, 90]):
/// 0 = chưa đến hạn, 1 = quá hạn 1–30, 2 = 31–60, 3 = 61–90, 4 = trên 90 ngày.
pub fn aging_bucket(days_overdue: i64, bounds: &[i64]) -> usize {
    if days_overdue <= bounds.first().copied().unwrap_or(0) {
        return 0;
    }
    bounds.iter().skip(1).position(|b| days_overdue <= *b).map(|i| i + 1).unwrap_or(bounds.len())
}

/// Trạng thái thanh toán đơn theo số đã thu (sau hoàn) và tổng tiền.
pub fn payment_status(total: Decimal, paid: Decimal) -> &'static str {
    if paid <= Decimal::ZERO {
        "UNPAID"
    } else if paid < total {
        "PARTIAL"
    } else {
        "PAID"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn allocate_oldest_first_partial() {
        let open = [(1, d(100)), (2, d(50)), (3, d(70))];
        assert_eq!(allocate_oldest_first(&open, d(120)), vec![(1, d(100)), (2, d(20))]);
        assert_eq!(allocate_oldest_first(&open, d(500)), vec![(1, d(100)), (2, d(50)), (3, d(70))]);
        assert!(allocate_oldest_first(&open, d(0)).is_empty());
    }

    #[test]
    fn pair_oldest_first_spans_sources_and_targets() {
        let sources = [(10, d(30)), (11, d(50))];
        let targets = [(1, d(40)), (2, d(60))];
        // Trả trước 80 cấn trừ hết khoản 1 (40), khoản 2 được 40.
        assert_eq!(
            pair_oldest_first(&sources, &targets, d(1000)),
            vec![(10, 1, d(30)), (11, 1, d(10)), (11, 2, d(40))]
        );
        // Giới hạn số tiền.
        assert_eq!(pair_oldest_first(&sources, &targets, d(35)), vec![(10, 1, d(30)), (11, 1, d(5))]);
        // Nợ ít hơn trả trước: phần trả trước thừa để mở.
        assert_eq!(pair_oldest_first(&sources, &[(1, d(20))], d(1000)), vec![(10, 1, d(20))]);
        assert!(pair_oldest_first(&[], &targets, d(100)).is_empty());
        assert!(pair_oldest_first(&sources, &targets, d(0)).is_empty());
    }

    #[test]
    fn aging_buckets() {
        let b = [0, 30, 60, 90];
        assert_eq!(aging_bucket(-5, &b), 0);
        assert_eq!(aging_bucket(0, &b), 0);
        assert_eq!(aging_bucket(1, &b), 1);
        assert_eq!(aging_bucket(30, &b), 1);
        assert_eq!(aging_bucket(31, &b), 2);
        assert_eq!(aging_bucket(90, &b), 3);
        assert_eq!(aging_bucket(91, &b), 4);
    }

    #[test]
    fn payment_status_by_paid() {
        assert_eq!(payment_status(d(100), d(0)), "UNPAID");
        assert_eq!(payment_status(d(100), d(40)), "PARTIAL");
        assert_eq!(payment_status(d(100), d(100)), "PAID");
        assert_eq!(payment_status(d(0), d(0)), "UNPAID");
    }
}
