//! Đối soát COD / tiền sàn (§5.11.1, UC-DEBT-06), không phụ thuộc CSDL.
//!
//! Mỗi dòng là một đơn đã giao còn phải thu ĐVVC / sàn: số đối tác đã thu hộ, các khoản phí bị trừ, thực nhận.
//! Nháp → Đã xác nhận (phí thành chi phí đơn + bút toán Nợ 6417 / Có 131) → Đã nhận tiền (phiếu thu thu đủ thực nhận).
//! Huỷ khi chưa nhận tiền.

use rust_decimal::Decimal;

/// Số liệu một dòng đối soát (đã làm tròn đến đồng).
#[derive(Debug, Clone, Copy, Default)]
pub struct CodLine {
    /// Số còn phải thu của đơn với đối tác.
    pub expected: Decimal,
    /// Số đối tác báo đã thu hộ.
    pub collected: Decimal,
    pub shipping_fee: Decimal,
    pub cod_fee: Decimal,
    pub marketplace_fee: Decimal,
    pub other_fee: Decimal,
}

impl CodLine {
    pub fn fees(&self) -> Decimal {
        self.shipping_fee + self.cod_fee + self.marketplace_fee + self.other_fee
    }

    /// Thực nhận = đã thu hộ − phí (có thể âm khi phí lớn hơn số thu hộ của đơn).
    pub fn net(&self) -> Decimal {
        self.collected - self.fees()
    }

    /// Chênh lệch so với số phải thu (âm = đối tác thu thiếu; phần thiếu vẫn là công nợ của đối tác).
    pub fn difference(&self) -> Decimal {
        self.collected - self.expected
    }

    /// Lỗi của dòng (mã trường, thông báo), rỗng nếu hợp lệ.
    pub fn errors(&self) -> Vec<(&'static str, &'static str)> {
        let mut out = Vec::new();
        if self.collected < Decimal::ZERO {
            out.push(("collected_amount", "Số đã thu hộ không được âm"));
        }
        if self.collected > self.expected {
            out.push(("collected_amount", "Số đã thu hộ lớn hơn số còn phải thu của đơn"));
        }
        for (field, v) in [
            ("shipping_fee", self.shipping_fee),
            ("cod_fee", self.cod_fee),
            ("marketplace_fee", self.marketplace_fee),
            ("other_fee", self.other_fee),
        ] {
            if v < Decimal::ZERO {
                out.push((field, "Phí không được âm"));
            }
        }
        out
    }
}

/// Trạng thái phiếu đã xác nhận theo số đã nhận qua phiếu thu.
pub fn received_status(total_net: Decimal, received: Decimal) -> &'static str {
    if received >= total_net {
        "RECEIVED"
    } else {
        "CONFIRMED"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn net_and_difference() {
        let l = CodLine {
            expected: d(330_000),
            collected: d(300_000),
            shipping_fee: d(25_000),
            cod_fee: d(3_000),
            ..Default::default()
        };
        assert_eq!(l.fees(), d(28_000));
        assert_eq!(l.net(), d(272_000));
        assert_eq!(l.difference(), d(-30_000));
        assert!(l.errors().is_empty());
    }

    #[test]
    fn fees_larger_than_collected_gives_negative_net() {
        let l = CodLine { expected: d(100), collected: d(0), shipping_fee: d(30), ..Default::default() };
        assert_eq!(l.net(), d(-30));
        assert!(l.errors().is_empty());
    }

    #[test]
    fn line_errors() {
        let over = CodLine { expected: d(100), collected: d(101), ..Default::default() };
        assert_eq!(over.errors(), vec![("collected_amount", "Số đã thu hộ lớn hơn số còn phải thu của đơn")]);
        let neg = CodLine { expected: d(100), collected: d(-1), other_fee: d(-5), ..Default::default() };
        let fields: Vec<_> = neg.errors().into_iter().map(|e| e.0).collect();
        assert_eq!(fields, vec!["collected_amount", "other_fee"]);
    }

    #[test]
    fn status_by_received() {
        assert_eq!(received_status(d(500), d(0)), "CONFIRMED");
        assert_eq!(received_status(d(500), d(499)), "CONFIRMED");
        assert_eq!(received_status(d(500), d(500)), "RECEIVED");
        assert_eq!(received_status(d(0), d(0)), "RECEIVED");
    }
}
