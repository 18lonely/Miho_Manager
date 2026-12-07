//! Quy tắc sản phẩm không phụ thuộc CSDL: sinh tổ hợp biến thể, mã SKU tự sinh,
//! thứ tự ưu tiên giá bán (bảng giá KH → bảng giá loại KH → giá niêm yết).

use rust_decimal::Decimal;

use crate::text::normalize_search;

/// Mọi tổ hợp giá trị thuộc tính, giữ thứ tự thuộc tính và thứ tự giá trị.
/// Vd [Màu: Đỏ, Xanh] × [Size: M, L] → [Đỏ, M], [Đỏ, L], [Xanh, M], [Xanh, L].
/// Không có thuộc tính → đúng 1 tổ hợp rỗng (SP không có biến thể vẫn có 1 SKU).
pub fn variant_combinations<T: Clone>(values: &[Vec<T>]) -> Vec<Vec<T>> {
    values.iter().fold(vec![Vec::new()], |acc, vals| {
        acc.iter()
            .flat_map(|prefix| {
                vals.iter().map(move |v| {
                    let mut next = prefix.clone();
                    next.push(v.clone());
                    next
                })
            })
            .collect()
    })
}

/// SKU tự sinh: mã SP cha + giá trị thuộc tính viết hoa không dấu, vd `SP00001-DO-XL`.
pub fn default_sku(product_code: &str, values: &[String]) -> String {
    let mut sku = product_code.trim().to_string();
    for v in values {
        let part: String = normalize_search(v)
            .to_uppercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        if !part.is_empty() {
            sku.push('-');
            sku.push_str(&part);
        }
    }
    sku
}

/// Tên biến thể: tên SP + giá trị thuộc tính, vd `Áo thun - Đỏ / XL`.
pub fn variant_name(product_name: &str, values: &[String]) -> String {
    if values.is_empty() {
        product_name.to_string()
    } else {
        format!("{} - {}", product_name, values.join(" / "))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PriceSource {
    /// Bảng giá gán riêng cho khách hàng.
    Customer,
    /// Bảng giá theo loại khách hàng.
    CustomerType,
    /// Giá niêm yết của ĐVT quy đổi.
    UnitList,
    /// Giá niêm yết của SKU (theo ĐVT cơ sở) × hệ số quy đổi.
    List,
}

impl PriceSource {
    pub fn code(self) -> &'static str {
        match self {
            Self::Customer => "CUSTOMER",
            Self::CustomerType => "CUSTOMER_TYPE",
            Self::UnitList => "UNIT_LIST",
            Self::List => "LIST",
        }
    }
}

/// Chọn giá bán theo thứ tự ưu tiên. Các tham số `Option` là giá tìm được ở từng nguồn
/// (đã lọc bảng giá đang hiệu lực); giá niêm yết SKU luôn có.
pub fn pick_price(
    customer_list: Option<Decimal>,
    customer_type_list: Option<Decimal>,
    unit_list: Option<Decimal>,
    variant_list: Decimal,
    factor: Decimal,
) -> (Decimal, PriceSource) {
    if let Some(p) = customer_list {
        (p, PriceSource::Customer)
    } else if let Some(p) = customer_type_list {
        (p, PriceSource::CustomerType)
    } else if let Some(p) = unit_list {
        (p, PriceSource::UnitList)
    } else {
        ((variant_list * factor).round_dp(2), PriceSource::List)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn combinations() {
        let c = variant_combinations(&[s(&["Đỏ", "Xanh"]), s(&["M", "L", "XL"])]);
        assert_eq!(c.len(), 6);
        assert_eq!(c[0], s(&["Đỏ", "M"]));
        assert_eq!(c[5], s(&["Xanh", "XL"]));
        assert_eq!(variant_combinations::<String>(&[]), vec![Vec::<String>::new()]);
        // Thuộc tính chưa có giá trị → không sinh được tổ hợp nào.
        assert!(variant_combinations(&[s(&["Đỏ"]), vec![]]).is_empty());
    }

    #[test]
    fn sku_and_name() {
        assert_eq!(default_sku("SP00001", &s(&["Đỏ đô", "XL"])), "SP00001-DODO-XL");
        assert_eq!(default_sku("SP00001", &[]), "SP00001");
        assert_eq!(variant_name("Áo thun", &s(&["Đỏ", "XL"])), "Áo thun - Đỏ / XL");
        assert_eq!(variant_name("Áo thun", &[]), "Áo thun");
    }

    #[test]
    fn price_priority() {
        let d = |v: i64| Decimal::from(v);
        assert_eq!(pick_price(Some(d(90)), Some(d(95)), Some(d(2000)), d(100), d(24)), (d(90), PriceSource::Customer));
        assert_eq!(pick_price(None, Some(d(95)), None, d(100), d(1)), (d(95), PriceSource::CustomerType));
        assert_eq!(pick_price(None, None, Some(d(2000)), d(100), d(24)), (d(2000), PriceSource::UnitList));
        assert_eq!(pick_price(None, None, None, d(100), d(24)), (d(2400), PriceSource::List));
    }
}
