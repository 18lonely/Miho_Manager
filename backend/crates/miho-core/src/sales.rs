//! Quy tắc đơn bán không phụ thuộc CSDL: chiết khấu theo % / số tiền, quy tắc duyệt 1 cấp (§5.1.4).

use rust_decimal::Decimal;

use crate::pricing::round_dong;

/// Tiền chiết khấu: `PERCENT` → % × cơ sở (làm tròn đến đồng), ngược lại `value` là số tiền.
pub fn discount_amount(kind: Option<&str>, value: Decimal, base: Decimal) -> Decimal {
    match kind {
        Some("PERCENT") => round_dong(base * value / Decimal::ONE_HUNDRED),
        _ => value,
    }
}

/// Ngưỡng duyệt (`system_settings.sales_approval`); `None` = quy tắc chưa áp dụng.
#[derive(Debug, Clone, Default)]
pub struct ApprovalConfig {
    pub max_discount_percent: Option<Decimal>,
    pub order_amount_threshold: Option<Decimal>,
    pub check_credit_limit: bool,
    pub check_below_cost: bool,
}

/// Số liệu của đơn để xét duyệt.
#[derive(Debug, Clone, Default)]
pub struct ApprovalFacts {
    /// % chiết khấu lớn nhất trong các dòng và chiết khấu toàn đơn.
    pub max_discount_percent: Decimal,
    pub total: Decimal,
    /// (hạn mức nợ, dư nợ hiện tại) của khách khi đơn ghi nợ khách; `None` khi khách không đặt hạn mức.
    pub credit: Option<(Decimal, Decimal)>,
    /// SKU có giá bán sau chiết khấu thấp hơn giá vốn.
    pub below_cost_skus: Vec<String>,
    /// SKU lấy hàng Lỗi (bán thanh lý).
    pub defective_skus: Vec<String>,
}

/// % chiết khấu trên cơ sở (0 khi cơ sở bằng 0).
pub fn discount_percent(discount: Decimal, base: Decimal) -> Decimal {
    if base.is_zero() {
        Decimal::ZERO
    } else {
        (discount * Decimal::ONE_HUNDRED / base).round_dp(2)
    }
}

/// Các quy tắc bị vi phạm: (mã quy tắc như `approval_rules.rule_type`, diễn giải). Rỗng = không cần duyệt.
pub fn approval_reasons(cfg: &ApprovalConfig, f: &ApprovalFacts) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    // Thanh lý hàng lỗi luôn phải duyệt (§5.6), không phụ thuộc ngưỡng cấu hình.
    if !f.defective_skus.is_empty() {
        out.push(("DEFECTIVE_SALE", format!("Bán thanh lý hàng lỗi: {}", f.defective_skus.join(", "))));
    }
    if let Some(max) = cfg.max_discount_percent {
        if f.max_discount_percent > max {
            out.push((
                "DISCOUNT_PERCENT",
                format!("Chiết khấu {}% vượt ngưỡng {}%", f.max_discount_percent.normalize(), max.normalize()),
            ));
        }
    }
    if cfg.check_credit_limit {
        if let Some((limit, outstanding)) = f.credit {
            if outstanding + f.total > limit {
                out.push((
                    "CREDIT_LIMIT",
                    format!(
                        "Dư nợ {} + đơn {} vượt hạn mức nợ {}",
                        outstanding.normalize(),
                        f.total.normalize(),
                        limit.normalize()
                    ),
                ));
            }
        }
    }
    if cfg.check_below_cost && !f.below_cost_skus.is_empty() {
        out.push(("BELOW_COST", format!("Giá bán dưới giá vốn: {}", f.below_cost_skus.join(", "))));
    }
    if let Some(t) = cfg.order_amount_threshold {
        if f.total > t {
            out.push(("ORDER_AMOUNT", format!("Tổng đơn {} vượt ngưỡng {}", f.total.normalize(), t.normalize())));
        }
    }
    out
}

/// Lãi của một đơn đã giao (§5.1.3): DT thuần = tiền hàng sau chiết khấu (chưa VAT) + phí ship − hàng bị trả lại (chưa VAT);
/// giá vốn = giá vốn đã xuất − giá vốn hàng nhận lại; lãi gộp = DT thuần − giá vốn; lãi ròng = lãi gộp − chi phí đơn hàng.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct OrderProfit {
    pub net_revenue: Decimal,
    pub cogs: Decimal,
    pub gross_profit: Decimal,
    pub direct_cost: Decimal,
    pub net_profit: Decimal,
}

impl OrderProfit {
    /// `goods` = tạm tính − CK toàn đơn (tổng giá tính thuế các dòng).
    pub fn new(
        goods: Decimal,
        shipping_fee: Decimal,
        returned_revenue: Decimal,
        cogs: Decimal,
        returned_cogs: Decimal,
        direct_cost: Decimal,
    ) -> Self {
        let net_revenue = goods + shipping_fee - returned_revenue;
        let cogs = cogs - returned_cogs;
        let gross_profit = net_revenue - cogs;
        Self { net_revenue, cogs, gross_profit, direct_cost, net_profit: gross_profit - direct_cost }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    #[test]
    fn lai_don_tru_hang_tra_lai_va_chi_phi() {
        // Hàng 200.000 sau CK, ship 30.000; trả lại 50.000 (chưa VAT) giá vốn 20.000; giá vốn xuất 80.000; chi phí đơn 25.000.
        let p = OrderProfit::new(d(200_000), d(30_000), d(50_000), d(80_000), d(20_000), d(25_000));
        assert_eq!(p.net_revenue, d(180_000));
        assert_eq!(p.cogs, d(60_000));
        assert_eq!(p.gross_profit, d(120_000));
        assert_eq!(p.net_profit, d(95_000));
    }

    #[test]
    fn discount_by_kind() {
        assert_eq!(discount_amount(Some("PERCENT"), d(10), d(123_455)), d(12_346)); // 12.345,5 → 12.346
        assert_eq!(discount_amount(Some("AMOUNT"), d(5_000), d(100_000)), d(5_000));
        assert_eq!(discount_amount(None, d(0), d(100_000)), d(0));
        assert_eq!(discount_percent(d(15_000), d(100_000)), d(15));
        assert_eq!(discount_percent(d(1), d(0)), d(0));
    }

    #[test]
    fn rules_not_configured_never_trigger() {
        let facts = ApprovalFacts { max_discount_percent: d(90), total: d(1_000_000_000), ..Default::default() };
        assert!(approval_reasons(&ApprovalConfig::default(), &facts).is_empty());
    }

    #[test]
    fn defective_sale_always_needs_approval() {
        let facts = ApprovalFacts { defective_skus: vec!["SP1".into()], ..Default::default() };
        let reasons = approval_reasons(&ApprovalConfig::default(), &facts);
        assert_eq!(reasons, vec![("DEFECTIVE_SALE", "Bán thanh lý hàng lỗi: SP1".to_string())]);
    }

    #[test]
    fn each_rule_triggers() {
        let cfg = ApprovalConfig {
            max_discount_percent: Some(d(10)),
            order_amount_threshold: Some(d(50_000_000)),
            check_credit_limit: true,
            check_below_cost: true,
        };
        let ok = ApprovalFacts {
            max_discount_percent: d(10),
            total: d(50_000_000),
            credit: Some((d(60_000_000), d(10_000_000))),
            below_cost_skus: vec![],
            defective_skus: vec![],
        };
        assert!(approval_reasons(&cfg, &ok).is_empty());

        let bad = ApprovalFacts {
            max_discount_percent: Decimal::new(1001, 2),
            total: d(50_000_001),
            credit: Some((d(60_000_000), d(10_000_000))),
            below_cost_skus: vec!["SP1".into()],
            defective_skus: vec![],
        };
        let codes: Vec<_> = approval_reasons(&cfg, &bad).into_iter().map(|(c, _)| c).collect();
        assert_eq!(codes, vec!["DISCOUNT_PERCENT", "CREDIT_LIMIT", "BELOW_COST", "ORDER_AMOUNT"]);
    }
}
