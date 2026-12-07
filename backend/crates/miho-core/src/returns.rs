//! Quy tắc phiếu trả hàng (§5.4, UC-RET-01 / 03), không phụ thuộc CSDL.
//!
//! Nháp → Xác nhận → Nhập / xuất kho & hoàn tất (Hoàn tất); huỷ được khi chưa hoàn tất.
//! Giá trị trả của dòng chia theo tỷ lệ SL trên giá trị dòng gốc (đơn giá sau chiết khấu + VAT), làm tròn đến đồng;
//! lần trả hết phần còn lại lấy đúng phần giá trị còn lại để tổng các lần trả bằng giá trị dòng gốc.
//! Khách đổi hàng dùng cùng luồng; giá trị hàng nhận về cấn trừ vào đơn giao đổi trước (`exchange_split`).

use rust_decimal::Decimal;

use crate::pricing::round_dong;
use crate::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Confirm,
    Complete,
    Cancel,
}

pub fn next_status(status: &str, action: Action) -> AppResult<&'static str> {
    match (action, status) {
        (Action::Confirm, "DRAFT") => Ok("CONFIRMED"),
        (Action::Complete, "CONFIRMED") => Ok("COMPLETED"),
        (Action::Cancel, "DRAFT" | "CONFIRMED") => Ok("CANCELLED"),
        _ => Err(AppError::business("RETURN_INVALID_STATE", "Phiếu trả hàng không ở trạng thái cho phép thao tác này")),
    }
}

/// Phần giá trị của `qty` trên dòng gốc (`total`, `line_qty`) khi đã trả trước đó `done_qty` / `done_amount`.
pub fn prorate(total: Decimal, line_qty: Decimal, done_qty: Decimal, done_amount: Decimal, qty: Decimal) -> Decimal {
    if line_qty.is_zero() {
        return Decimal::ZERO;
    }
    if done_qty + qty >= line_qty {
        total - done_amount
    } else {
        round_dong(total * qty / line_qty)
    }
}

/// SL còn được trả của dòng gốc.
pub fn returnable(line_qty: Decimal, done_qty: Decimal) -> Decimal {
    (line_qty - done_qty).max(Decimal::ZERO)
}

/// Khách đổi hàng (UC-RET-02): chia giá trị hàng nhận về `returned` so với tổng đơn giao đổi `new_total`.
/// Trả về (phần cấn trừ vào đơn giao đổi, phần dư hoàn tiền / trừ công nợ khác, phần khách phải trả thêm).
pub fn exchange_split(returned: Decimal, new_total: Decimal) -> (Decimal, Decimal, Decimal) {
    let applied = returned.min(new_total).max(Decimal::ZERO);
    (applied, returned - applied, (new_total - returned).max(Decimal::ZERO))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn prorate_sums_to_line_total() {
        // Dòng 3 cái, thành tiền 10.000: trả 1 → 3.333, trả thêm 1 → 3.333, trả nốt 1 → 3.334.
        let total = d(10_000);
        let a = prorate(total, d(3), d(0), d(0), d(1));
        let b = prorate(total, d(3), d(1), a, d(1));
        let c = prorate(total, d(3), d(2), a + b, d(1));
        assert_eq!((a, b, c), (d(3_333), d(3_333), d(3_334)));
        assert_eq!(a + b + c, total);
        // Trả hết một lần = đúng thành tiền dòng.
        assert_eq!(prorate(total, d(3), d(0), d(0), d(3)), total);
        assert_eq!(returnable(d(3), d(2)), d(1));
        assert_eq!(returnable(d(3), d(4)), d(0));
    }

    #[test]
    fn exchange_split_covers_both_directions() {
        // Hàng mới đắt hơn: toàn bộ hàng trả cấn trừ vào đơn mới, khách trả thêm chênh lệch.
        assert_eq!(exchange_split(d(300), d(500)), (d(300), d(0), d(200)));
        // Hàng mới rẻ hơn: cấn trừ bằng tổng đơn mới, phần dư hoàn lại / giảm nợ.
        assert_eq!(exchange_split(d(500), d(300)), (d(300), d(200), d(0)));
        // Ngang giá: không phát sinh tiền.
        assert_eq!(exchange_split(d(400), d(400)), (d(400), d(0), d(0)));
        // Đơn giao đổi đã huỷ (tổng coi như 0): toàn bộ là phần dư.
        assert_eq!(exchange_split(d(400), d(0)), (d(0), d(400), d(0)));
    }

    #[test]
    fn flow() {
        assert_eq!(next_status("DRAFT", Action::Confirm).unwrap(), "CONFIRMED");
        assert_eq!(next_status("CONFIRMED", Action::Complete).unwrap(), "COMPLETED");
        assert!(next_status("DRAFT", Action::Complete).is_err());
        assert_eq!(next_status("CONFIRMED", Action::Cancel).unwrap(), "CANCELLED");
        assert!(next_status("COMPLETED", Action::Cancel).is_err());
    }
}
