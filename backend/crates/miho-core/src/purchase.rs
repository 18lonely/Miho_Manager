//! Quy tắc đơn mua hàng không phụ thuộc CSDL: giới hạn nhận vượt số lượng đặt, trạng thái nhận hàng.

use rust_decimal::Decimal;

/// Số lượng còn được nhận của một dòng PO khi cho nhận vượt tối đa `over_percent` % số lượng đặt.
pub fn remaining_allowed(ordered: Decimal, received: Decimal, over_percent: Decimal) -> Decimal {
    let limit = ordered + ordered * over_percent / Decimal::ONE_HUNDRED;
    (limit - received).max(Decimal::ZERO)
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

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn over_receipt_limit() {
        assert_eq!(remaining_allowed(d(100), d(60), d(0)), d(40));
        assert_eq!(remaining_allowed(d(100), d(60), d(5)), d(45));
        assert_eq!(remaining_allowed(d(100), d(105), d(5)), d(0));
        assert_eq!(remaining_allowed(d(100), d(110), d(5)), d(0));
    }

    #[test]
    fn status_by_received() {
        assert_eq!(receipt_status(&[(d(100), d(0)), (d(5), d(0))]), "APPROVED");
        assert_eq!(receipt_status(&[(d(100), d(60)), (d(5), d(0))]), "PARTIAL");
        assert_eq!(receipt_status(&[(d(100), d(100)), (d(5), d(6))]), "RECEIVED");
    }
}
