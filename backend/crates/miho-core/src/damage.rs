//! Quy tắc phiếu hàng lỗi / hỏng (§5.6, UC-INV-05/06), không phụ thuộc CSDL.
//!
//! Hàng lỗi là tình trạng "Lỗi" trong cùng kho. Cách xử lý:
//! - Ghi nhận lỗi (MARK_DEFECTIVE): Tốt → Lỗi, xử lý ngay.
//! - Sửa xong (REPAIR): Lỗi → Tốt, xử lý ngay.
//! - Huỷ (DESTROY): xuất huỷ hàng Lỗi (Nợ 632), phải gửi duyệt và được duyệt trước khi xử lý.
//!
//! Trả NCC và thanh lý chưa hỗ trợ (làm cùng trả hàng NCC / bán thanh lý).

use crate::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposition {
    MarkDefective,
    Repair,
    Destroy,
}

impl Disposition {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "MARK_DEFECTIVE" => Some(Self::MarkDefective),
            "REPAIR" => Some(Self::Repair),
            "DESTROY" => Some(Self::Destroy),
            _ => None,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::MarkDefective => "MARK_DEFECTIVE",
            Self::Repair => "REPAIR",
            Self::Destroy => "DESTROY",
        }
    }

    pub fn needs_approval(self) -> bool {
        self == Self::Destroy
    }

    /// Tình trạng hàng bị lấy ra khi xử lý.
    pub fn from_status(self) -> &'static str {
        match self {
            Self::MarkDefective => "GOOD",
            Self::Repair | Self::Destroy => "DEFECTIVE",
        }
    }

    /// Tình trạng hàng sau xử lý; `None` = hàng ra khỏi kho (xuất huỷ).
    pub fn to_status(self) -> Option<&'static str> {
        match self {
            Self::MarkDefective => Some("DEFECTIVE"),
            Self::Repair => Some("GOOD"),
            Self::Destroy => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Submit,
    Approve,
    Reject,
    Process,
    Cancel,
}

/// Trạng thái tiếp theo của phiếu sau thao tác, hoặc lỗi nếu thao tác không hợp lệ ở trạng thái hiện tại.
pub fn next_status(d: Disposition, status: &str, action: Action) -> AppResult<&'static str> {
    let next = match (action, status) {
        (Action::Submit, "DRAFT") if d.needs_approval() => Some("PENDING_APPROVAL"),
        (Action::Approve, "PENDING_APPROVAL") => Some("APPROVED"),
        (Action::Reject, "PENDING_APPROVAL") => Some("DRAFT"),
        (Action::Process, "DRAFT") if !d.needs_approval() => Some("DONE"),
        (Action::Process, "APPROVED") => Some("DONE"),
        (Action::Cancel, "DRAFT" | "PENDING_APPROVAL" | "APPROVED") => Some("CANCELLED"),
        _ => None,
    };
    next.ok_or_else(|| {
        let msg = match (action, status) {
            (Action::Process, "DRAFT" | "PENDING_APPROVAL") => "Huỷ hàng lỗi phải được duyệt trước khi xử lý",
            (Action::Submit, "DRAFT") => "Cách xử lý này không cần duyệt",
            _ => "Phiếu không ở trạng thái cho phép thao tác này",
        };
        AppError::business("DAMAGE_INVALID_STATE", msg)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mark_and_repair_process_directly() {
        for d in [Disposition::MarkDefective, Disposition::Repair] {
            assert_eq!(next_status(d, "DRAFT", Action::Process).unwrap(), "DONE");
            assert!(next_status(d, "DRAFT", Action::Submit).is_err());
        }
        assert_eq!(Disposition::MarkDefective.from_status(), "GOOD");
        assert_eq!(Disposition::MarkDefective.to_status(), Some("DEFECTIVE"));
        assert_eq!(Disposition::Repair.to_status(), Some("GOOD"));
    }

    #[test]
    fn destroy_needs_approval() {
        let d = Disposition::Destroy;
        assert!(next_status(d, "DRAFT", Action::Process).is_err());
        assert_eq!(next_status(d, "DRAFT", Action::Submit).unwrap(), "PENDING_APPROVAL");
        assert!(next_status(d, "PENDING_APPROVAL", Action::Process).is_err());
        assert_eq!(next_status(d, "PENDING_APPROVAL", Action::Reject).unwrap(), "DRAFT");
        assert_eq!(next_status(d, "PENDING_APPROVAL", Action::Approve).unwrap(), "APPROVED");
        assert_eq!(next_status(d, "APPROVED", Action::Process).unwrap(), "DONE");
        assert_eq!(d.from_status(), "DEFECTIVE");
        assert_eq!(d.to_status(), None);
    }

    #[test]
    fn cancel_only_before_done() {
        let d = Disposition::Destroy;
        for s in ["DRAFT", "PENDING_APPROVAL", "APPROVED"] {
            assert_eq!(next_status(d, s, Action::Cancel).unwrap(), "CANCELLED");
        }
        for s in ["DONE", "CANCELLED"] {
            assert!(next_status(d, s, Action::Cancel).is_err());
            assert!(next_status(d, s, Action::Process).is_err());
        }
    }

    #[test]
    fn parse_codes() {
        for d in [Disposition::MarkDefective, Disposition::Repair, Disposition::Destroy] {
            assert_eq!(Disposition::parse(d.code()), Some(d));
        }
        assert_eq!(Disposition::parse("LIQUIDATE"), None);
    }
}
