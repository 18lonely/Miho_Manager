//! Bảng tính chứng từ mua / bán (§5.1.3 đặc tả): chiết khấu dòng, chiết khấu toàn đơn phân bổ xuống dòng
//! theo tỷ lệ tiền hàng, VAT từng dòng. Làm tròn đến đồng ở từng dòng; tổng = cộng các dòng; phần lệch
//! do phân bổ chiết khấu toàn đơn dồn vào dòng có tiền hàng lớn nhất.

use rust_decimal::{Decimal, RoundingStrategy};

#[derive(Debug, Clone, Copy)]
pub struct LineInput {
    pub qty: Decimal,
    pub unit_price: Decimal,
    /// Chiết khấu dòng (số tiền).
    pub discount: Decimal,
    /// Thuế suất dạng tỷ lệ (0.1 = 10%).
    pub tax_rate: Decimal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct LineCalc {
    /// SL × đơn giá.
    pub gross: Decimal,
    /// Tiền hàng dòng = thành tiền − CK dòng.
    pub net: Decimal,
    /// Phần chiết khấu toàn đơn phân bổ cho dòng.
    pub order_discount: Decimal,
    /// Giá tính thuế = tiền hàng − CK toàn đơn phân bổ.
    pub taxable: Decimal,
    pub tax: Decimal,
    /// Giá tính thuế + VAT.
    pub total: Decimal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Totals {
    /// Tạm tính = Σ tiền hàng dòng.
    pub subtotal: Decimal,
    pub order_discount: Decimal,
    pub tax: Decimal,
    /// Tạm tính − CK toàn đơn + VAT.
    pub total: Decimal,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CalcError {
    /// Chiết khấu dòng âm hoặc lớn hơn thành tiền dòng (chỉ số dòng).
    LineDiscount(usize),
    /// Chiết khấu toàn đơn âm hoặc lớn hơn tạm tính.
    OrderDiscount,
}

/// Làm tròn đến đồng, nửa đồng làm tròn lên (không dùng kiểu làm tròn chẵn mặc định).
pub fn round_dong(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(0, RoundingStrategy::MidpointAwayFromZero)
}

fn round(v: Decimal) -> Decimal {
    round_dong(v)
}

pub fn calculate(lines: &[LineInput], order_discount: Decimal) -> Result<(Vec<LineCalc>, Totals), CalcError> {
    let mut out = Vec::with_capacity(lines.len());
    for (i, l) in lines.iter().enumerate() {
        let gross = round(l.qty * l.unit_price);
        let discount = round(l.discount);
        if discount.is_sign_negative() || discount > gross {
            return Err(CalcError::LineDiscount(i));
        }
        out.push(LineCalc { gross, net: gross - discount, ..Default::default() });
    }
    let subtotal: Decimal = out.iter().map(|l| l.net).sum();
    let order_discount = round(order_discount);
    if order_discount.is_sign_negative() || order_discount > subtotal {
        return Err(CalcError::OrderDiscount);
    }
    if !order_discount.is_zero() {
        let mut allocated = Decimal::ZERO;
        for l in out.iter_mut() {
            l.order_discount = round(order_discount * l.net / subtotal);
            allocated += l.order_discount;
        }
        // Phần lệch làm tròn dồn vào dòng có tiền hàng lớn nhất (dòng đầu tiên nếu bằng nhau).
        let biggest = out.iter().enumerate().max_by(|a, b| a.1.net.cmp(&b.1.net).then(b.0.cmp(&a.0))).map(|(i, _)| i);
        if let Some(i) = biggest {
            out[i].order_discount += order_discount - allocated;
        }
    }
    let mut totals = Totals { subtotal, order_discount, ..Default::default() };
    for (l, input) in out.iter_mut().zip(lines) {
        l.taxable = l.net - l.order_discount;
        l.tax = round(l.taxable * input.tax_rate);
        l.total = l.taxable + l.tax;
        totals.tax += l.tax;
    }
    totals.total = subtotal - order_discount + totals.tax;
    Ok((out, totals))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn line(qty: i64, price: i64, discount: i64, rate_percent: i64) -> LineInput {
        LineInput { qty: d(qty), unit_price: d(price), discount: d(discount), tax_rate: Decimal::new(rate_percent, 2) }
    }

    #[test]
    fn line_discount_and_vat() {
        let (lines, t) = calculate(&[line(2, 100_000, 20_000, 10), line(1, 50_000, 0, 8)], Decimal::ZERO).unwrap();
        assert_eq!(lines[0].net, d(180_000));
        assert_eq!(lines[0].tax, d(18_000));
        assert_eq!(lines[1].tax, d(4_000));
        assert_eq!(t, Totals { subtotal: d(230_000), order_discount: d(0), tax: d(22_000), total: d(252_000) });
    }

    #[test]
    fn order_discount_allocated_by_net_with_remainder_on_biggest() {
        // 100 chia theo 3 dòng bằng nhau: 33 + 33 + 33 = 99, lệch 1 dồn vào dòng lớn nhất (dòng đầu).
        let (lines, t) =
            calculate(&[line(1, 1000, 0, 10), line(1, 1000, 0, 10), line(1, 1000, 0, 10)], d(100)).unwrap();
        let alloc: Vec<_> = lines.iter().map(|l| l.order_discount).collect();
        assert_eq!(alloc, vec![d(34), d(33), d(33)]);
        assert_eq!(lines[0].taxable, d(966));
        assert_eq!(lines[0].tax, d(97)); // 96,6 làm tròn
        assert_eq!(t.tax, d(97 + 97 + 97));
        assert_eq!(t.total, d(3000 - 100 + 291));
        assert_eq!(lines.iter().map(|l| l.total).sum::<Decimal>(), t.total);
    }

    #[test]
    fn rejects_bad_discounts() {
        assert_eq!(calculate(&[line(1, 100, 101, 0)], Decimal::ZERO).unwrap_err(), CalcError::LineDiscount(0));
        assert_eq!(calculate(&[line(1, 100, 0, 0)], d(101)).unwrap_err(), CalcError::OrderDiscount);
        assert_eq!(calculate(&[line(1, 100, -1, 0)], Decimal::ZERO).unwrap_err(), CalcError::LineDiscount(0));
    }

    #[test]
    fn rounds_each_line_to_dong() {
        let (lines, _) = calculate(
            &[LineInput { qty: Decimal::new(15, 1), unit_price: d(333), discount: d(0), tax_rate: Decimal::new(8, 2) }],
            d(0),
        )
        .unwrap();
        assert_eq!(lines[0].gross, d(500)); // 499,5 → 500
        assert_eq!(lines[0].tax, d(40));
        // 2,5 đồng → 3 (không làm tròn chẵn về 2)
        let (lines, _) =
            calculate(&[LineInput { qty: d(5), unit_price: Decimal::new(5, 1), discount: d(0), tax_rate: d(0) }], d(0))
                .unwrap();
        assert_eq!(lines[0].gross, d(3));
    }
}
