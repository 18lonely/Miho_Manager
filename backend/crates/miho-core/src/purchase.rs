//! Quy tắc đơn mua hàng không phụ thuộc CSDL: giới hạn nhận vượt số lượng đặt, trạng thái nhận hàng.

use rust_decimal::Decimal;

use crate::inventory::money;
use crate::pricing::round_dong;

/// Số lượng còn được nhận của một dòng PO khi cho nhận vượt tối đa `over_percent` % số lượng đặt;
/// `over_percent` = `None` là không giới hạn (trả về `None`).
pub fn remaining_allowed(ordered: Decimal, received: Decimal, over_percent: Option<Decimal>) -> Option<Decimal> {
    let limit = ordered + ordered * over_percent? / Decimal::ONE_HUNDRED;
    Some((limit - received).max(Decimal::ZERO))
}

/// Trạng thái PO sau khi nhận / huỷ phiếu nhập, theo (SL đặt, SL đã nhận) từng dòng:
/// mọi dòng nhận đủ → RECEIVED; có dòng đã nhận → PARTIAL; chưa nhận gì → APPROVED.
pub fn receipt_status(lines: &[(Decimal, Decimal)]) -> &'static str {
    if !lines.is_empty() && lines.iter().all(|(qty, received)| received >= qty) {
        "RECEIVED"
    } else if lines.iter().any(|(_, received)| *received > Decimal::ZERO) {
        "PARTIAL"
    } else {
        "APPROVED"
    }
}

/// Phân bổ chi phí mua `total` cho các dòng nhập theo tiêu thức `bases` (giá trị hoặc số lượng), làm tròn đến đồng;
/// phần lệch do làm tròn dồn vào dòng có tiêu thức lớn nhất. Tổng tiêu thức bằng 0 thì không phân bổ được (`None`).
pub fn allocate_by_basis(total: Decimal, bases: &[Decimal]) -> Option<Vec<Decimal>> {
    let sum: Decimal = bases.iter().sum();
    if sum <= Decimal::ZERO {
        return None;
    }
    let mut out: Vec<Decimal> = bases.iter().map(|b| round_dong(total * b / sum)).collect();
    let diff = total - out.iter().sum::<Decimal>();
    if !diff.is_zero() {
        let (i, _) = bases.iter().enumerate().max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(&a.0)))?;
        out[i] += diff;
    }
    Some(out)
}

/// Tách phần chi phí mua của một dòng nhập thành (vào hàng còn tồn — Nợ 1562, vào giá vốn — Nợ 632)
/// theo SL còn lại của lớp giá so với SL nhập.
pub fn split_by_remaining(amount: Decimal, qty_in: Decimal, remaining: Decimal) -> (Decimal, Decimal) {
    if qty_in <= Decimal::ZERO || remaining >= qty_in {
        return (amount, Decimal::ZERO);
    }
    let to_inventory = money(amount * remaining.max(Decimal::ZERO) / qty_in);
    (to_inventory, amount - to_inventory)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn phan_bo_chi_phi_mua_theo_tieu_thuc() {
        // 100.000 chia theo giá trị 59.800 / 39.867 / 333 (lệch làm tròn dồn vào dòng lớn nhất).
        let r = allocate_by_basis(d(100_000), &[d(59_800), d(39_867), d(333)]).unwrap();
        assert_eq!(r, vec![d(59_800), d(39_867), d(333)]);
        // 10.000 chia đều 3 dòng theo SL → 3.333 / 3.334 / 3.333 (dòng đầu có cùng tiêu thức lớn nhất nhận phần lệch).
        let r = allocate_by_basis(d(10_000), &[d(1), d(1), d(1)]).unwrap();
        assert_eq!(r.iter().sum::<Decimal>(), d(10_000));
        assert_eq!(r, vec![d(3_334), d(3_333), d(3_333)]);
        assert_eq!(allocate_by_basis(d(1), &[d(0)]), None);
    }

    #[test]
    fn tach_phan_hang_da_ban() {
        // Nhập 10, còn 4 → 40% vào tồn, 60% vào giá vốn.
        assert_eq!(split_by_remaining(d(1_000), d(10), d(4)), (d(400), d(600)));
        assert_eq!(split_by_remaining(d(1_000), d(10), d(10)), (d(1_000), d(0)));
        assert_eq!(split_by_remaining(d(1_000), d(10), d(0)), (d(0), d(1_000)));
        // Làm tròn đến 2 chữ số, tổng luôn bằng số phân bổ.
        let (a, b) = split_by_remaining(d(100), d(3), d(1));
        assert_eq!(a + b, d(100));
    }

    #[test]
    fn over_receipt_limit() {
        assert_eq!(remaining_allowed(d(100), d(60), Some(d(0))), Some(d(40)));
        assert_eq!(remaining_allowed(d(100), d(60), Some(d(5))), Some(d(45)));
        assert_eq!(remaining_allowed(d(100), d(105), Some(d(5))), Some(d(0)));
        assert_eq!(remaining_allowed(d(100), d(110), Some(d(5))), Some(d(0)));
        assert_eq!(remaining_allowed(d(100), d(500), None), None);
    }

    #[test]
    fn status_by_received() {
        assert_eq!(receipt_status(&[(d(100), d(0)), (d(5), d(0))]), "APPROVED");
        assert_eq!(receipt_status(&[(d(100), d(60)), (d(5), d(0))]), "PARTIAL");
        assert_eq!(receipt_status(&[(d(100), d(100)), (d(5), d(6))]), "RECEIVED");
    }
}
