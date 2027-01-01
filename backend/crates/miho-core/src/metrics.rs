//! Chỉ số quản trị tồn kho và công nợ (§5.13), phần tính thuần: phân loại ABC, số dư bình quân theo ngày, vòng quay,
//! số ngày tồn / thu tiền / trả tiền, kỳ so sánh của báo cáo.

use chrono::{Datelike, Duration, Months, NaiveDate};
use rust_decimal::Decimal;
use serde::Deserialize;

/// Kỳ đem ra so sánh với kỳ đang xem.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Compare {
    /// Kỳ liền trước
    Previous,
    /// Cùng kỳ năm trước
    LastYear,
}

impl Compare {
    /// Khoảng ngày so sánh. Kỳ bắt đầu từ mùng 1 thì lùi theo tháng (01–15/01 so với 01–15/12, trọn tháng so với trọn
    /// tháng); kỳ khác lùi đúng số ngày của kỳ. Ngày cuối tháng luôn ứng với ngày cuối tháng.
    pub fn range(self, from: NaiveDate, to: NaiveDate) -> Option<(NaiveDate, NaiveDate)> {
        let months = match self {
            Self::LastYear => 12,
            Self::Previous if from.day() == 1 => {
                let n = (to.year() - from.year()) * 12 + to.month() as i32 - from.month() as i32 + 1;
                u32::try_from(n).ok()?
            }
            Self::Previous => {
                let days = Duration::days(period_days(from, to));
                return Some((from.checked_sub_signed(days)?, to.checked_sub_signed(days)?));
            }
        };
        let is_month_end = |d: NaiveDate| d.succ_opt().is_some_and(|n| n.day() == 1);
        let start = from.checked_sub_months(Months::new(months))?;
        let end = to.checked_sub_months(Months::new(months))?;
        let end = if is_month_end(to) { end.with_day(1)?.checked_add_months(Months::new(1))?.pred_opt()? } else { end };
        Some((start, end))
    }
}

/// Tăng / giảm (%) so với kỳ trước, làm tròn 1 số lẻ. Kỳ trước âm thì chia cho trị tuyệt đối nên dấu vẫn đúng chiều tăng
/// giảm. Không có khi kỳ trước bằng 0.
pub fn change_percent(now: Decimal, before: Decimal) -> Option<Decimal> {
    (!before.is_zero()).then(|| ((now - before) * Decimal::from(100) / before.abs()).round_dp(1))
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AbcRank {
    pub class: char,
    /// Tỷ trọng (%) và tỷ trọng luỹ kế (%) trên tổng doanh thu dương.
    pub share: Decimal,
    pub cumulative: Decimal,
}

/// Phân loại ABC theo doanh thu giảm dần: hàng nằm trong 80% doanh thu đầu là A, tới 95% là B, còn lại là C. Món làm luỹ kế
/// vượt mốc vẫn thuộc nhóm trước, nên một món chiếm hết doanh thu vẫn là A. Doanh thu ≤ 0 là C. Trả đúng thứ tự đầu vào.
pub fn abc(revenues: &[Decimal]) -> Vec<AbcRank> {
    let total: Decimal = revenues.iter().filter(|r| **r > Decimal::ZERO).sum();
    let mut order: Vec<usize> = (0..revenues.len()).collect();
    order.sort_by(|a, b| revenues[*b].cmp(&revenues[*a]).then(a.cmp(b)));
    let hundred = Decimal::from(100);
    let mut out = vec![AbcRank { class: 'C', share: Decimal::ZERO, cumulative: hundred }; revenues.len()];
    let mut running = Decimal::ZERO;
    for i in order.into_iter().filter(|i| revenues[*i] > Decimal::ZERO) {
        let before = running * hundred / total;
        running += revenues[i];
        out[i] = AbcRank {
            class: match before {
                b if b < Decimal::from(80) => 'A',
                b if b < Decimal::from(95) => 'B',
                _ => 'C',
            },
            share: (revenues[i] * hundred / total).round_dp(2),
            cumulative: (running * hundred / total).round_dp(2),
        };
    }
    out
}

/// Số ngày của kỳ, tính cả hai đầu.
pub fn period_days(from: NaiveDate, to: NaiveDate) -> i64 {
    (to - from).num_days() + 1
}

/// Bình quân số dư cuối ngày trong kỳ; ngày có số dư âm (trả trước) tính là 0. `moves` là phát sinh thuần trong kỳ, xếp theo
/// ngày.
pub fn average_balance(opening: Decimal, moves: &[(NaiveDate, Decimal)], from: NaiveDate, to: NaiveDate) -> Decimal {
    let mut sum = Decimal::ZERO;
    let (mut balance, mut since) = (opening, from);
    for (day, net) in moves {
        sum += balance.max(Decimal::ZERO) * Decimal::from((*day - since).num_days());
        balance += net;
        since = *day;
    }
    sum += balance.max(Decimal::ZERO) * Decimal::from(period_days(since, to));
    sum / Decimal::from(period_days(from, to))
}

/// Số lần quay trong kỳ = giá trị luân chuyển / số dư bình quân. Không có khi số dư bình quân không dương.
pub fn turnover(flow: Decimal, average: Decimal) -> Option<Decimal> {
    (average > Decimal::ZERO).then(|| (flow / average).round_dp(2))
}

/// Số ngày của một vòng = số dư bình quân × số ngày kỳ / giá trị luân chuyển (số ngày tồn, DSO, DPO). Không có khi trong kỳ
/// không có luân chuyển.
pub fn days_outstanding(average: Decimal, flow: Decimal, days: i64) -> Option<Decimal> {
    (flow > Decimal::ZERO).then(|| (average.max(Decimal::ZERO) * Decimal::from(days) / flow).round_dp(1))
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

    #[test]
    fn abc_classes() {
        let r = abc(&[d(5), d(700), d(150), d(0), d(100), d(45), d(-20)]);
        let classes: String = r.iter().map(|x| x.class).collect();
        // Luỹ kế trước món: 700 → 0%, 150 → 70%, 100 → 85%, 45 → 95%, 5 → 99,5%.
        assert_eq!(classes, "CAACBCC");
        assert_eq!((r[1].share, r[2].cumulative), (d(70), d(85)));
        assert_eq!(abc(&[d(10)])[0].class, 'A');
        assert!(abc(&[d(0), d(-1)]).iter().all(|x| x.class == 'C'));
    }

    #[test]
    fn average_is_weighted_by_day() {
        // 10 ngày: 100 trong 4 ngày đầu, 300 từ ngày 5 (6 ngày) → (400 + 1800) / 10.
        assert_eq!(average_balance(d(100), &[(day(5), d(200))], day(1), day(10)), d(220));
        assert_eq!(average_balance(d(50), &[], day(1), day(31)), d(50));
        // Phát sinh ngày đầu kỳ tính đủ cả kỳ; ngày cuối kỳ tính một ngày.
        assert_eq!(average_balance(d(0), &[(day(1), d(10)), (day(10), d(90))], day(1), day(10)), d(19));
        // Trả trước 100 trong 5 ngày không bù trừ vào những ngày còn nợ.
        assert_eq!(average_balance(d(-100), &[(day(6), d(300))], day(1), day(10)), d(100));
    }

    fn ymd(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn compare_ranges() {
        let check = |c: Compare, from: &str, to: &str, start: &str, end: &str| {
            assert_eq!(c.range(ymd(from), ymd(to)), Some((ymd(start), ymd(end))), "{c:?} {from} {to}");
        };
        use Compare::{LastYear, Previous};
        check(Previous, "2027-01-01", "2027-01-15", "2026-12-01", "2026-12-15");
        check(Previous, "2027-02-01", "2027-02-28", "2027-01-01", "2027-01-31");
        check(Previous, "2027-03-01", "2027-03-30", "2027-02-01", "2027-02-28");
        check(Previous, "2027-01-01", "2027-03-31", "2026-10-01", "2026-12-31");
        check(Previous, "2027-01-01", "2027-12-31", "2026-01-01", "2026-12-31");
        // Không bắt đầu từ mùng 1: 7 ngày liền trước, không chồng lên kỳ đang xem.
        check(Previous, "2027-01-05", "2027-01-11", "2026-12-29", "2027-01-04");
        check(Previous, "2027-01-01", "2027-01-01", "2026-12-01", "2026-12-01");
        check(LastYear, "2027-01-05", "2027-01-11", "2026-01-05", "2026-01-11");
        check(LastYear, "2029-02-01", "2029-02-28", "2028-02-01", "2028-02-29");
        check(LastYear, "2028-02-29", "2028-02-29", "2027-02-28", "2027-02-28");
    }

    #[test]
    fn change_keeps_direction() {
        assert_eq!(change_percent(d(150), d(100)), Some(d(50)));
        assert_eq!(change_percent(d(-50), d(-100)), Some(d(50)));
        assert_eq!(change_percent(d(-150), d(100)), Some(d(-250)));
        assert_eq!((change_percent(d(0), d(40)), change_percent(d(40), d(0))), (Some(d(-100)), None));
    }

    #[test]
    fn turnover_and_days() {
        assert_eq!((turnover(d(300), d(100)), turnover(d(300), d(0))), (Some(d(3)), None));
        assert_eq!(days_outstanding(d(100), d(300), 30), Some(d(10)));
        assert_eq!(days_outstanding(d(100), d(0), 30), None);
    }
}
