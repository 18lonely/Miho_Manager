//! Quy tắc phiếu kiểm kê (§5.6, UC-INV-07), không phụ thuộc CSDL.
//!
//! Nháp → Bắt đầu kiểm (chụp số sổ sách) → Đang đếm → Gửi duyệt → Chờ duyệt → Duyệt (sinh phiếu điều chỉnh)
//! hoặc Đếm lại (về Đang đếm). Huỷ được khi chưa duyệt. Không khoá kho:
//! chênh lệch = thực đếm − (sổ lúc chụp + biến động sau thời điểm chụp).

use rust_decimal::Decimal;

use crate::inventory::money;
use crate::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Start,
    Submit,
    Recount,
    Approve,
    Cancel,
}

/// Trạng thái tiếp theo của phiếu sau thao tác, hoặc lỗi nếu thao tác không hợp lệ ở trạng thái hiện tại.
pub fn next_status(status: &str, action: Action) -> AppResult<&'static str> {
    match (action, status) {
        (Action::Start, "DRAFT") => Ok("COUNTING"),
        (Action::Submit, "COUNTING") => Ok("REVIEW"),
        (Action::Recount, "REVIEW") => Ok("COUNTING"),
        (Action::Approve, "REVIEW") => Ok("APPROVED"),
        (Action::Cancel, "DRAFT" | "COUNTING" | "REVIEW") => Ok("CANCELLED"),
        _ => Err(AppError::business("COUNT_INVALID_STATE", "Phiếu kiểm kê không ở trạng thái cho phép thao tác này")),
    }
}

/// Số sổ sách dự kiến tại thời điểm đếm = sổ lúc chụp + biến động (nhập − xuất) sau khi chụp.
pub fn expected_qty(system_qty: Decimal, moves_after: Decimal) -> Decimal {
    system_qty + moves_after
}

/// Chênh lệch (dương = thừa, âm = thiếu) và giá trị theo đơn giá.
pub fn difference(
    counted: Decimal,
    system_qty: Decimal,
    moves_after: Decimal,
    unit_cost: Decimal,
) -> (Decimal, Decimal) {
    let diff = counted - expected_qty(system_qty, moves_after);
    (diff, money(diff * unit_cost))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn flow() {
        assert_eq!(next_status("DRAFT", Action::Start).unwrap(), "COUNTING");
        assert_eq!(next_status("COUNTING", Action::Submit).unwrap(), "REVIEW");
        assert_eq!(next_status("REVIEW", Action::Recount).unwrap(), "COUNTING");
        assert_eq!(next_status("REVIEW", Action::Approve).unwrap(), "APPROVED");
        assert!(next_status("COUNTING", Action::Approve).is_err());
        assert!(next_status("DRAFT", Action::Submit).is_err());
        for s in ["DRAFT", "COUNTING", "REVIEW"] {
            assert_eq!(next_status(s, Action::Cancel).unwrap(), "CANCELLED");
        }
        for s in ["APPROVED", "CANCELLED"] {
            assert!(next_status(s, Action::Cancel).is_err());
            assert!(next_status(s, Action::Start).is_err());
        }
    }

    #[test]
    fn diff_includes_moves_after_snapshot() {
        // Chụp sổ 10, sau đó xuất 3 (biến động −3), đếm được 6 → thiếu 1.
        assert_eq!(difference(d(6), d(10), d(-3), d(100)), (d(-1), d(-100)));
        // Chụp sổ 10, sau đó nhập 5, đếm được 16 → thừa 1.
        assert_eq!(difference(d(16), d(10), d(5), Decimal::new(12_345, 2)), (d(1), Decimal::new(12_345, 2)));
        // Khớp.
        assert_eq!(difference(d(7), d(10), d(-3), d(100)), (d(0), d(0)));
    }
}
