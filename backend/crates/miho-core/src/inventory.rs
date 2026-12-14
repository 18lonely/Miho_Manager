//! Quy tắc giá vốn không phụ thuộc CSDL: phân bổ FIFO theo lớp nhập, bình quân di động,
//! bình quân cuối kỳ. Engine ghi sổ kho (`stock.rs`) dùng các hàm này trong giao dịch.

use rust_decimal::Decimal;

/// Phương pháp giá vốn dùng chung toàn hệ thống (§5.7 đặc tả).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CostMethod {
    Fifo,
    AvgMoving,
    AvgPeriod,
}

impl CostMethod {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "FIFO" => Some(Self::Fifo),
            "AVG_MOVING" => Some(Self::AvgMoving),
            "AVG_PERIOD" => Some(Self::AvgPeriod),
            _ => None,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::Fifo => "FIFO",
            Self::AvgMoving => "AVG_MOVING",
            Self::AvgPeriod => "AVG_PERIOD",
        }
    }
}

/// Chiều biến động tồn của một loại chứng từ kho.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    In,
    Out,
}

impl Direction {
    /// `None` với loại chứng từ chưa được engine hỗ trợ (điều chỉnh kiểm kê, đổi tình trạng).
    pub fn of(doc_type: &str) -> Option<Self> {
        match doc_type {
            "RECEIPT" | "RETURN_IN" | "TRANSFER_IN" => Some(Self::In),
            "ISSUE" | "RETURN_OUT" | "TRANSFER_OUT" | "DAMAGE" => Some(Self::Out),
            _ => None,
        }
    }

    pub fn flip(self) -> Self {
        match self {
            Self::In => Self::Out,
            Self::Out => Self::In,
        }
    }
}

/// Làm tròn tiền đến 2 chữ số (cột giá trị DECIMAL(19,2)).
pub fn money(v: Decimal) -> Decimal {
    v.round_dp(2)
}

/// Đơn giá (4 chữ số) = giá trị / số lượng; số lượng 0 thì đơn giá 0.
pub fn unit_cost(value: Decimal, qty: Decimal) -> Decimal {
    if qty.is_zero() {
        Decimal::ZERO
    } else {
        (value / qty).round_dp(4)
    }
}

/// Xuất FIFO: lấy lần lượt từ các lớp (đã sắp theo thứ tự nhập) tới khi đủ `qty`.
/// Trả về (id lớp, số lượng lấy); `None` khi tổng còn lại của các lớp không đủ.
pub fn fifo_allocate(layers: &[(u64, Decimal)], qty: Decimal) -> Option<Vec<(u64, Decimal)>> {
    let mut need = qty;
    let mut out = Vec::new();
    for &(id, remaining) in layers {
        if need <= Decimal::ZERO {
            break;
        }
        let take = remaining.min(need);
        if take > Decimal::ZERO {
            out.push((id, take));
            need -= take;
        }
    }
    if need > Decimal::ZERO {
        None
    } else {
        Some(out)
    }
}

/// Số dư giá trị tồn của một SKU (toàn công ty), tách phần giá mua (1561) và chi phí mua (1562).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AvgState {
    pub qty: Decimal,
    pub purchase_value: Decimal,
    pub landed_value: Decimal,
}

impl AvgState {
    pub fn value(&self) -> Decimal {
        self.purchase_value + self.landed_value
    }

    pub fn unit_cost(&self) -> Decimal {
        unit_cost(self.value(), self.qty)
    }

    /// Nhập: cộng số lượng và giá trị, đơn giá mới = tổng giá trị / tổng số lượng.
    pub fn receive(&mut self, qty: Decimal, purchase: Decimal, landed: Decimal) {
        self.qty += qty;
        self.purchase_value += purchase;
        self.landed_value += landed;
    }

    /// Giá trị (giá mua, chi phí mua) của `qty` theo đơn giá bình quân hiện hành.
    /// Xuất hết thì lấy toàn bộ giá trị còn lại để không để sót tiền lẻ do làm tròn.
    pub fn avg_value(&self, qty: Decimal) -> (Decimal, Decimal) {
        if self.qty.is_zero() {
            return (Decimal::ZERO, Decimal::ZERO);
        }
        if qty >= self.qty {
            return (self.purchase_value, self.landed_value);
        }
        (money(self.purchase_value * qty / self.qty), money(self.landed_value * qty / self.qty))
    }

    /// Ghi giảm theo giá vốn đã chốt cho dòng xuất. Hết hàng thì đưa giá trị về 0
    /// (chênh lệch của giá tạm tính bình quân cuối kỳ được xử lý khi tính lại cuối kỳ).
    pub fn issue(&mut self, qty: Decimal, purchase: Decimal, landed: Decimal) {
        self.qty -= qty;
        if self.qty <= Decimal::ZERO {
            *self = Self::default();
        } else {
            self.purchase_value -= purchase;
            self.landed_value -= landed;
        }
    }
}

/// Đơn giá bình quân cuối kỳ = (giá trị tồn đầu + giá trị nhập trong kỳ) / (SL tồn đầu + SL nhập).
pub fn period_avg_unit_cost(
    opening_qty: Decimal,
    opening_value: Decimal,
    in_qty: Decimal,
    in_value: Decimal,
) -> Decimal {
    unit_cost(opening_value + in_value, opening_qty + in_qty)
}

/// Tách một giá trị thành (giá mua, chi phí mua) theo tỉ lệ của hai phần cho trước
/// (đơn giá hoặc giá trị tồn). Hai phần đều 0 thì coi toàn bộ là giá mua.
pub fn split_value(total: Decimal, purchase_part: Decimal, landed_part: Decimal) -> (Decimal, Decimal) {
    let whole = purchase_part + landed_part;
    if whole.is_zero() {
        return (total, Decimal::ZERO);
    }
    let landed = money(total * landed_part / whole);
    (total - landed, landed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    /// Bộ chứng từ mẫu dùng chung cho 3 phương pháp:
    /// nhập 10 × 100, nhập 10 × 130, xuất 15, nhập 5 × 160, xuất 8. Tồn cuối 2.
    /// Tổng giá trị nhập 3.100 = giá vốn xuất + giá trị tồn cuối ở mọi phương pháp.
    #[test]
    fn fifo_sample() {
        // (id, còn lại, đơn giá)
        fn issue(layers: &mut [(u64, Decimal, Decimal)], qty: Decimal) -> Decimal {
            let view: Vec<(u64, Decimal)> = layers.iter().map(|(id, r, _)| (*id, *r)).collect();
            let alloc = fifo_allocate(&view, qty).expect("đủ hàng");
            let mut value = Decimal::ZERO;
            for (id, q) in alloc {
                let l = layers.iter_mut().find(|l| l.0 == id).unwrap();
                l.1 -= q;
                value += q * l.2;
            }
            value
        }
        let mut layers = vec![(1u64, d(10), d(100)), (2, d(10), d(130))];
        assert_eq!(issue(&mut layers, d(15)), d(1650)); // 10×100 + 5×130
        layers.push((3, d(5), d(160)));
        assert_eq!(issue(&mut layers, d(8)), d(1130)); // 5×130 + 3×160
        let closing: Decimal = layers.iter().map(|(_, r, c)| r * c).sum();
        assert_eq!(closing, d(320)); // 2 × 160
        assert_eq!(d(1650) + d(1130) + closing, d(3100));
    }

    #[test]
    fn moving_avg_sample() {
        let mut s = AvgState::default();
        s.receive(d(10), d(1000), Decimal::ZERO);
        s.receive(d(10), d(1300), Decimal::ZERO);
        assert_eq!(s.unit_cost(), d(115));
        let (p, l) = s.avg_value(d(15));
        assert_eq!(p + l, d(1725));
        s.issue(d(15), p, l);
        s.receive(d(5), d(800), Decimal::ZERO);
        assert_eq!(s.unit_cost(), Decimal::new(1375, 1)); // 1.375 / 10
        let (p2, l2) = s.avg_value(d(8));
        assert_eq!(p2 + l2, d(1100));
        s.issue(d(8), p2, l2);
        assert_eq!((s.qty, s.value()), (d(2), d(275)));
        assert_eq!(d(1725) + d(1100) + s.value(), d(3100));
    }

    #[test]
    fn period_avg_sample() {
        let unit = period_avg_unit_cost(Decimal::ZERO, Decimal::ZERO, d(25), d(3100));
        assert_eq!(unit, d(124));
        assert_eq!(d(23) * unit, d(2852));
        assert_eq!(d(2852) + d(2) * unit, d(3100));
    }

    #[test]
    fn fifo_not_enough() {
        assert!(fifo_allocate(&[(1, d(3)), (2, d(2))], d(6)).is_none());
        assert_eq!(fifo_allocate(&[(1, d(0)), (2, d(2))], d(2)), Some(vec![(2, d(2))]));
    }

    #[test]
    fn issue_all_leaves_no_residue() {
        // 3 cái tổng 10 đồng: đơn giá lẻ, xuất 1 rồi xuất hết phải lấy đúng phần còn lại.
        let mut s = AvgState::default();
        s.receive(d(3), d(10), Decimal::ZERO);
        let (p, l) = s.avg_value(d(1));
        assert_eq!(p, Decimal::new(333, 2));
        s.issue(d(1), p, l);
        let (p, l) = s.avg_value(d(2));
        assert_eq!(p, Decimal::new(667, 2));
        s.issue(d(2), p, l);
        assert_eq!(s, AvgState::default());
    }

    #[test]
    fn split_and_direction() {
        assert_eq!(split_value(d(110), d(100), d(10)), (d(100), d(10)));
        assert_eq!(split_value(d(50), Decimal::ZERO, Decimal::ZERO), (d(50), Decimal::ZERO));
        assert_eq!(Direction::of("RECEIPT"), Some(Direction::In));
        assert_eq!(Direction::of("DAMAGE"), Some(Direction::Out));
        assert_eq!(Direction::of("ADJUST"), None);
        assert_eq!(CostMethod::parse("AVG_PERIOD").map(CostMethod::code), Some("AVG_PERIOD"));
    }
}
