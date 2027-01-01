//! Chỉ số quản trị tồn kho và công nợ (§5.13), phần tính thuần: phân loại ABC, số dư bình quân theo ngày, vòng quay,
//! số ngày tồn / thu tiền / trả tiền.

use chrono::NaiveDate;
use rust_decimal::Decimal;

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

    #[test]
    fn turnover_and_days() {
        assert_eq!((turnover(d(300), d(100)), turnover(d(300), d(0))), (Some(d(3)), None));
        assert_eq!(days_outstanding(d(100), d(300), 30), Some(d(10)));
        assert_eq!(days_outstanding(d(100), d(0), 30), None);
    }
}
