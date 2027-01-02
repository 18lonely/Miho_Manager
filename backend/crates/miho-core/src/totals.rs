//! Số cộng sẵn của các kỳ kế toán đã đóng (`period_gl_totals`, `period_cash_totals`, `period_debt_totals`), để sổ cái,
//! CĐPS, sổ quỹ, tổng hợp công nợ và Tổng quan không phải cộng lại từ đầu sổ.
//!
//! Kỳ đã đóng không nhận thêm bút toán, phiếu thu chi, dòng công nợ (`stock::open_period`, `ensure_not_closed_from`) nên
//! số chỉ cần ghi khi đóng kỳ (`store`) và xoá khi mở lại (`clear`). Ngoại lệ duy nhất: huỷ phiếu thu chi thuộc kỳ đã
//! đóng làm phiếu biến khỏi sổ quỹ của kỳ đó, `cancel_cash` trừ ngay vào số cộng sẵn.
//!
//! Nơi đọc phải đọc danh sách kỳ đã đóng và số liệu trong CÙNG một giao dịch (một ảnh chụp), để đóng / mở kỳ xen giữa
//! không làm thiếu hoặc trùng số.

use std::collections::BTreeMap;

use chrono::{Days, NaiveDate};
use rust_decimal::Decimal;
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::journal::TbAmounts;
use crate::AppResult;

type Tx<'a> = Transaction<'a, MySql>;

/// Đầu sổ / cuối sổ khi không giới hạn ngày.
pub const FIRST_DAY: NaiveDate = NaiveDate::from_ymd_opt(1900, 1, 1).expect("ngày hợp lệ");
pub const LAST_DAY: NaiveDate = NaiveDate::from_ymd_opt(9999, 12, 31).expect("ngày hợp lệ");

/// Cách lấy số cho khoảng ngày `from`..`to`: kỳ nào lấy số cộng sẵn, khoảng ngày nào cộng trực tiếp.
#[derive(Debug, Default, PartialEq)]
pub struct Cover {
    /// Kỳ đã đóng nằm trọn trước `from`.
    pub before: Vec<u64>,
    /// Kỳ đã đóng nằm trọn trong `from`..`to`.
    pub inside: Vec<u64>,
    /// Các khoảng ngày còn lại tới `to` (gồm hai đầu, có thể nằm vắt qua `from`), tăng dần.
    pub live: Vec<(NaiveDate, NaiveDate)>,
}

/// `closed`: (id, ngày cuối) các kỳ đã đóng, ngày tăng dần. Một kỳ gồm mọi ngày sau ngày cuối của kỳ đã đóng liền trước.
pub fn cover(closed: &[(u64, NaiveDate)], from: NaiveDate, to: NaiveDate) -> Cover {
    let mut out = Cover::default();
    let mut live = |start: NaiveDate, end: NaiveDate| match out.live.last_mut() {
        Some(last) if last.1 + Days::new(1) == start => last.1 = end,
        _ => out.live.push((start, end)),
    };
    let mut start = FIRST_DAY;
    for &(id, end) in closed {
        if start > to {
            break;
        }
        if end < from {
            out.before.push(id);
        } else if start >= from && end <= to {
            out.inside.push(id);
        } else {
            live(start, end.min(to));
        }
        start = end + Days::new(1);
    }
    if start <= to {
        live(start, to);
    }
    out
}

async fn closed_periods(tx: &mut Tx<'_>) -> AppResult<Vec<(u64, NaiveDate)>> {
    Ok(sqlx::query_as("SELECT id, end_date FROM fiscal_periods WHERE status <> 'OPEN' ORDER BY end_date")
        .fetch_all(&mut **tx)
        .await?)
}

fn push_ids(qb: &mut QueryBuilder<'_, MySql>, ids: &[u64]) {
    // `IN (0)` khi không có kỳ nào (id bắt đầu từ 1).
    let mut sep = qb.push(" IN (0").separated("");
    for id in ids {
        sep.push(", ").push_bind(*id);
    }
    qb.push(")");
}

// ---------------------------------------------------------------- ghi / xoá khi đóng, mở kỳ

/// Ghi số cộng sẵn của kỳ đang đóng. Gọi sau bút toán kết chuyển, TRƯỚC khi đổi trạng thái kỳ, khi giao dịch đã khoá
/// riêng mọi dòng `fiscal_periods`.
pub async fn store(tx: &mut Tx<'_>, period_id: u64, end: NaiveDate) -> AppResult<()> {
    let after = closed_periods(tx).await?.last().map_or(FIRST_DAY - Days::new(1), |p| p.1);
    sqlx::query(
        "INSERT INTO period_gl_totals (period_id, gl_account_id, opening, debit, credit)
         SELECT ?, l.gl_account_id,
                SUM(IF(e.source_type <=> 'OPENING', l.debit - l.credit, 0)),
                SUM(IF(e.source_type <=> 'OPENING', 0, l.debit)),
                SUM(IF(e.source_type <=> 'OPENING', 0, l.credit))
           FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
          WHERE e.entry_date > ? AND e.entry_date <= ? AND e.status <> 'DRAFT'
          GROUP BY l.gl_account_id",
    )
    .bind(period_id)
    .bind(after)
    .bind(end)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO period_cash_totals (period_id, cash_account_id, receipt, payment)
         SELECT ?, t.account_id, SUM(t.receipt), SUM(t.payment)
           FROM (SELECT cash_account_id AS account_id, IF(voucher_type = 'RECEIPT', amount, 0) AS receipt,
                        IF(voucher_type = 'RECEIPT', 0, amount) AS payment
                   FROM cash_vouchers WHERE status = 'POSTED' AND posting_date > ? AND posting_date <= ?
                 UNION ALL
                 SELECT to_cash_account_id, amount, 0 FROM cash_vouchers
                  WHERE status = 'POSTED' AND voucher_type = 'TRANSFER' AND posting_date > ? AND posting_date <= ?) t
          GROUP BY t.account_id",
    )
    .bind(period_id)
    .bind(after)
    .bind(end)
    .bind(after)
    .bind(end)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO period_debt_totals (period_id, side, partner_id, debit, credit)
         SELECT ?, side, partner_id, SUM(debit), SUM(credit) FROM debt_entries
          WHERE side IN ('AR', 'AP') AND doc_date > ? AND doc_date <= ? GROUP BY side, partner_id",
    )
    .bind(period_id)
    .bind(after)
    .bind(end)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Xoá số cộng sẵn của kỳ được mở lại.
pub async fn clear(tx: &mut Tx<'_>, period_id: u64) -> AppResult<()> {
    for table in ["period_gl_totals", "period_cash_totals", "period_debt_totals"] {
        sqlx::query(&format!("DELETE FROM {table} WHERE period_id = ?")).bind(period_id).execute(&mut **tx).await?;
    }
    Ok(())
}

/// Phiếu thu chi vừa chuyển từ POSTED sang CANCELLED: trừ khỏi số cộng sẵn của kỳ chứa phiếu (kỳ còn mở thì không có dòng
/// nào). Gọi SAU khi cập nhật trạng thái phiếu: đóng kỳ đọc khoá phiếu nên hoặc đã ghi xong số, hoặc thấy phiếu đã huỷ.
pub async fn cancel_cash(tx: &mut Tx<'_>, voucher_id: u64) -> AppResult<()> {
    sqlx::query(
        "UPDATE period_cash_totals t JOIN cash_vouchers v ON v.id = ? AND v.period_id = t.period_id
            SET t.receipt = t.receipt - IF(v.voucher_type = 'RECEIPT' OR NOT (t.cash_account_id = v.cash_account_id), v.amount, 0),
                t.payment = t.payment - IF(v.voucher_type <> 'RECEIPT' AND t.cash_account_id = v.cash_account_id, v.amount, 0)
          WHERE t.cash_account_id = v.cash_account_id OR (v.voucher_type = 'TRANSFER' AND t.cash_account_id = v.to_cash_account_id)",
    )
    .bind(voucher_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

// ---------------------------------------------------------------- đọc

/// Số dư đầu kỳ và phát sinh từng TK trong `from`..`to` (bút toán OPENING tới `to` luôn là số dư đầu kỳ).
/// `prefix`: chỉ các TK có số hiệu bắt đầu như vậy.
pub async fn gl_amounts(
    tx: &mut Tx<'_>,
    from: NaiveDate,
    to: NaiveDate,
    prefix: Option<&str>,
) -> AppResult<BTreeMap<u64, TbAmounts>> {
    let c = cover(&closed_periods(tx).await?, from, to);
    let pattern = format!("{}%", prefix.unwrap_or_default());
    let mut qb = QueryBuilder::<MySql>::new("SELECT u.id, SUM(u.opening), SUM(u.debit), SUM(u.credit) FROM (");
    qb.push("SELECT gl_account_id AS id, opening + debit - credit AS opening, 0 AS debit, 0 AS credit");
    qb.push(" FROM period_gl_totals WHERE period_id");
    push_ids(&mut qb, &c.before);
    qb.push(" UNION ALL SELECT gl_account_id, opening, debit, credit FROM period_gl_totals WHERE period_id");
    push_ids(&mut qb, &c.inside);
    for (start, end) in c.live {
        qb.push(" UNION ALL SELECT l.gl_account_id, SUM(IF(e.entry_date < ").push_bind(from);
        qb.push(" OR e.source_type <=> 'OPENING', l.debit - l.credit, 0)), SUM(IF(e.entry_date < ").push_bind(from);
        qb.push(" OR e.source_type <=> 'OPENING', 0, l.debit)), SUM(IF(e.entry_date < ").push_bind(from);
        qb.push(
            " OR e.source_type <=> 'OPENING', 0, l.credit))
               FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
              WHERE e.status <> 'DRAFT' AND e.entry_date BETWEEN ",
        );
        qb.push_bind(start).push(" AND ").push_bind(end);
        // Khoảng tính từ đầu sổ (chưa đóng kỳ nào): đọc theo TK. Khoảng ngắn: để MySQL đọc theo ngày, lọc TK ở ngoài; thêm
        // điều kiện TK ở đây thì MySQL quét mọi dòng của TK từ đầu sổ.
        if prefix.is_some() && start == FIRST_DAY {
            qb.push(" AND l.gl_account_id IN (SELECT id FROM gl_accounts WHERE code LIKE ").push_bind(pattern.clone());
            qb.push(")");
        }
        qb.push(" GROUP BY l.gl_account_id");
    }
    qb.push(") u JOIN gl_accounts a ON a.id = u.id WHERE a.code LIKE ").push_bind(pattern).push(" GROUP BY u.id");
    let rows: Vec<(u64, Decimal, Decimal, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().map(|(id, opening, debit, credit)| (id, TbAmounts { opening, debit, credit })).collect())
}

/// Biến động đã ghi sổ của một quỹ: trước kỳ (thu − chi), thu và chi trong kỳ.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct CashAmounts {
    pub before: Decimal,
    pub receipt: Decimal,
    pub payment: Decimal,
}

/// Biến động từng quỹ (hoặc một quỹ) theo phiếu đã ghi sổ; chuyển quỹ là chi ở quỹ đi, thu ở quỹ đến.
pub async fn cash_amounts(
    tx: &mut Tx<'_>,
    from: NaiveDate,
    to: NaiveDate,
    account: Option<u64>,
) -> AppResult<BTreeMap<u64, CashAmounts>> {
    let c = cover(&closed_periods(tx).await?, from, to);
    let mut qb = QueryBuilder::<MySql>::new("SELECT u.id, SUM(u.opening), SUM(u.receipt), SUM(u.payment) FROM (");
    qb.push("SELECT cash_account_id AS id, receipt - payment AS opening, 0 AS receipt, 0 AS payment");
    qb.push(" FROM period_cash_totals WHERE period_id");
    push_ids(&mut qb, &c.before);
    qb.push(" UNION ALL SELECT cash_account_id, 0, receipt, payment FROM period_cash_totals WHERE period_id");
    push_ids(&mut qb, &c.inside);
    for (start, end) in c.live {
        for (col, receipt, payment, cond) in [
            (
                "cash_account_id",
                "IF(voucher_type = 'RECEIPT', amount, 0)",
                "IF(voucher_type = 'RECEIPT', 0, amount)",
                "",
            ),
            ("to_cash_account_id", "amount", "0", " AND voucher_type = 'TRANSFER'"),
        ] {
            qb.push(format!(" UNION ALL SELECT {col}, SUM(IF(posting_date < ")).push_bind(from);
            qb.push(format!(", {receipt} - {payment}, 0)), SUM(IF(posting_date < ")).push_bind(from);
            qb.push(format!(", 0, {receipt})), SUM(IF(posting_date < ")).push_bind(from);
            qb.push(format!(
                ", 0, {payment})) FROM cash_vouchers WHERE status = 'POSTED'{cond} AND posting_date BETWEEN "
            ));
            qb.push_bind(start).push(" AND ").push_bind(end);
            if let Some(id) = account {
                qb.push(format!(" AND {col} = ")).push_bind(id);
            }
            qb.push(format!(" GROUP BY {col}"));
        }
    }
    qb.push(") u");
    if let Some(id) = account {
        qb.push(" WHERE u.id = ").push_bind(id);
    }
    qb.push(" GROUP BY u.id");
    let rows: Vec<(u64, Decimal, Decimal, Decimal)> = qb.build_query_as().fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().map(|(id, before, receipt, payment)| (id, CashAmounts { before, receipt, payment })).collect())
}

/// Ngày cuối của kỳ đã đóng gần nhất (chưa đóng kỳ nào thì trước đầu sổ): công nợ tới ngày này nằm trong
/// `period_debt_totals`, sau ngày này cộng trực tiếp từ `debt_entries`.
pub async fn closed_through(tx: &mut Tx<'_>) -> AppResult<NaiveDate> {
    Ok(closed_periods(tx).await?.last().map_or(FIRST_DAY - Days::new(1), |p| p.1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    /// Ba kỳ đã đóng: tháng 1, 2, 3 / 2026.
    fn closed() -> Vec<(u64, NaiveDate)> {
        vec![(1, day(2026, 1, 31)), (2, day(2026, 2, 28)), (3, day(2026, 3, 31))]
    }

    #[test]
    fn nothing_closed_reads_everything_live() {
        let c = cover(&[], day(2026, 2, 1), day(2026, 2, 28));
        assert_eq!(c, Cover { live: vec![(FIRST_DAY, day(2026, 2, 28))], ..Default::default() });
    }

    #[test]
    fn open_month_after_closed_periods() {
        let c = cover(&closed(), day(2026, 4, 1), day(2026, 4, 30));
        assert_eq!(c, Cover { before: vec![1, 2, 3], inside: vec![], live: vec![(day(2026, 4, 1), day(2026, 4, 30))] });
    }

    #[test]
    fn whole_closed_month_needs_no_live_rows() {
        let c = cover(&closed(), day(2026, 2, 1), day(2026, 2, 28));
        assert_eq!(c, Cover { before: vec![1], inside: vec![2], live: vec![] });
    }

    #[test]
    fn partial_months_are_live_on_both_ends() {
        let c = cover(&closed(), day(2026, 1, 15), day(2026, 3, 10));
        assert_eq!(
            c,
            Cover {
                before: vec![],
                inside: vec![2],
                live: vec![(FIRST_DAY, day(2026, 1, 31)), (day(2026, 3, 1), day(2026, 3, 10))]
            }
        );
    }

    #[test]
    fn adjacent_live_ranges_are_merged() {
        // Khoảng nằm giữa tháng 2: phần đầu tháng 2 (trước kỳ) và phần trong kỳ là một khoảng liền.
        let c = cover(&closed(), day(2026, 2, 10), day(2026, 2, 20));
        assert_eq!(c, Cover { before: vec![1], inside: vec![], live: vec![(day(2026, 2, 1), day(2026, 2, 20))] });
        // Từ giữa tháng 3 sang tháng 4 còn mở.
        let c = cover(&closed(), day(2026, 3, 15), day(2026, 4, 10));
        assert_eq!(c, Cover { before: vec![1, 2], inside: vec![], live: vec![(day(2026, 3, 1), day(2026, 4, 10))] });
    }

    #[test]
    fn whole_book_uses_every_closed_period() {
        let c = cover(&closed(), FIRST_DAY, LAST_DAY);
        assert_eq!(c, Cover { before: vec![], inside: vec![1, 2, 3], live: vec![(day(2026, 4, 1), LAST_DAY)] });
    }

    /// Mỗi ngày tới `to` được tính đúng một lần, và đúng phía trước / trong kỳ.
    #[test]
    fn every_day_counted_once() {
        let closed = closed();
        let days: Vec<NaiveDate> = day(2025, 12, 20).iter_days().take(140).collect();
        for &from in &days {
            for &to in days.iter().filter(|d| **d >= from) {
                let c = cover(&closed, from, to);
                for &d in &days {
                    let period = closed.iter().find(|p| d <= p.1).map(|p| p.0);
                    let before = period.is_some_and(|p| c.before.contains(&p)) as u8;
                    let inside = period.is_some_and(|p| c.inside.contains(&p)) as u8;
                    let live = c.live.iter().filter(|(s, e)| *s <= d && d <= *e).count() as u8;
                    assert_eq!(before + inside + live, (d <= to) as u8, "{from} {to} {d}");
                    assert!(before == 0 || d < from, "{from} {to} {d}");
                    assert!(inside == 0 || (from <= d && d <= to), "{from} {to} {d}");
                }
            }
        }
    }
}
