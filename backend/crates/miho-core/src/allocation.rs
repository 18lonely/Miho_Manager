//! Phân bổ chi phí quản trị (§5.10), phần tính thuần: chia chi phí nguồn cho các đích theo tiêu thức, khớp nguồn của
//! quy tắc với từng ô chi phí (danh mục × bộ phận). Chỉ phục vụ báo cáo, không sinh bút toán.

use std::collections::{HashMap, HashSet};

use rust_decimal::Decimal;

#[derive(Debug, Clone, PartialEq)]
pub struct Share {
    pub target_id: u64,
    pub basis: Decimal,
    /// Tỷ lệ trên tổng tiêu thức (0..1), làm tròn 6 số lẻ để hiển thị; số tiền tính từ tiêu thức gốc.
    pub ratio: Decimal,
    pub amount: Decimal,
}

/// Chia `pool` theo tiêu thức, làm tròn xuống đồng; phần dư dồn vào đích có tiêu thức lớn nhất nên tổng luôn bằng `pool`.
/// Đích có tiêu thức ≤ 0 (trả hàng nhiều hơn bán) không nhận chi phí. Trả danh sách xếp theo tiêu thức giảm dần.
pub fn allocate(pool: Decimal, targets: &[(u64, Decimal)]) -> Vec<Share> {
    let mut kept: Vec<(u64, Decimal)> = targets.iter().copied().filter(|t| t.1 > Decimal::ZERO).collect();
    kept.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let total: Decimal = kept.iter().map(|t| t.1).sum();
    let mut out: Vec<Share> = kept
        .into_iter()
        .map(|(target_id, basis)| Share {
            target_id,
            basis,
            ratio: (basis / total).round_dp(6),
            amount: (pool * basis / total).floor(),
        })
        .collect();
    let given: Decimal = out.iter().map(|s| s.amount).sum();
    if let Some(first) = out.first_mut() {
        first.amount += pool - given;
    }
    out
}

/// Các mục đã chọn kèm mọi cấp con trong cây (id → cha).
pub fn with_descendants(selected: &[u64], parents: &HashMap<u64, Option<u64>>) -> HashSet<u64> {
    let mut out: HashSet<u64> = selected.iter().copied().collect();
    loop {
        let before = out.len();
        let found: Vec<u64> =
            parents.iter().filter(|(_, p)| p.is_some_and(|p| out.contains(&p))).map(|(id, _)| *id).collect();
        out.extend(found);
        if out.len() == before {
            return out;
        }
    }
}

/// Nguồn chi phí của quy tắc: danh mục và / hoặc bộ phận (đã gồm cấp con). Chọn cả hai thì chi phí phải khớp cả hai.
pub struct Source {
    pub categories: Option<HashSet<u64>>,
    pub departments: Option<HashSet<u64>>,
}

impl Source {
    pub fn matches(&self, category: Option<u64>, department: Option<u64>) -> bool {
        let hit = |set: &Option<HashSet<u64>>, id: Option<u64>| {
            set.as_ref().is_none_or(|s| id.is_some_and(|i| s.contains(&i)))
        };
        (self.categories.is_some() || self.departments.is_some())
            && hit(&self.categories, category)
            && hit(&self.departments, department)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn amounts(s: &[Share]) -> Vec<(u64, Decimal)> {
        s.iter().map(|x| (x.target_id, x.amount)).collect()
    }

    /// Ví dụ §5.10: marketing 100 triệu, doanh thu 600 / 300 / 100 triệu.
    #[test]
    fn spec_example() {
        let m = 1_000_000;
        let s = allocate(d(100 * m), &[(3, d(100 * m)), (1, d(600 * m)), (2, d(300 * m))]);
        assert_eq!(amounts(&s), [(1, d(60 * m)), (2, d(30 * m)), (3, d(10 * m))]);
        assert_eq!(s[0].ratio, Decimal::new(6, 1));
    }

    #[test]
    fn remainder_goes_to_largest_and_sum_is_exact() {
        let s = allocate(d(100), &[(1, d(1)), (2, d(1)), (3, d(1))]);
        assert_eq!(amounts(&s), [(1, d(34)), (2, d(33)), (3, d(33))]);
        // Nhiều đích, chi phí nhỏ: không đích nào bị âm.
        let many: Vec<_> = (1..=1000).map(|i| (i, d(7))).collect();
        let s = allocate(Decimal::new(60050, 2), &many);
        assert_eq!(s.iter().map(|x| x.amount).sum::<Decimal>(), Decimal::new(60050, 2));
        assert!(s.iter().all(|x| x.amount >= Decimal::ZERO));
    }

    #[test]
    fn negative_or_zero_basis_gets_nothing() {
        let s = allocate(d(90), &[(1, d(-50)), (2, d(0)), (3, d(10))]);
        assert_eq!(amounts(&s), [(3, d(90))]);
        assert!(allocate(d(90), &[(1, d(-50))]).is_empty());
    }

    #[test]
    fn tree_and_source_match() {
        let parents = HashMap::from([(1, None), (2, Some(1)), (3, Some(2)), (4, None)]);
        let cats = with_descendants(&[1], &parents);
        assert_eq!(cats, HashSet::from([1, 2, 3]));
        let only_cat = Source { categories: Some(cats.clone()), departments: None };
        assert!(
            only_cat.matches(Some(3), None) && !only_cat.matches(Some(4), Some(9)) && !only_cat.matches(None, None)
        );
        let both = Source { categories: Some(cats), departments: Some(HashSet::from([9])) };
        assert!(both.matches(Some(2), Some(9)) && !both.matches(Some(2), None) && !both.matches(None, Some(9)));
        assert!(!Source { categories: None, departments: None }.matches(Some(1), Some(1)));
    }
}
