//! Báo cáo quản trị (§5.13). Lãi lỗ dựng từ bút toán đã ghi sổ theo nhóm tài khoản (đầu số TK),
//! nên khớp với Bảng cân đối phát sinh cùng kỳ.

use rust_decimal::Decimal;
use serde::Serialize;

/// Nhóm chỉ tiêu: (khoá, tên, đầu số TK, dấu). Dấu 1 = doanh thu / thu nhập (Có − Nợ), −1 = giảm trừ / chi phí (Nợ − Có).
const GROUPS: [(&str, &str, &str, i8); 9] = [
    ("revenue", "Doanh thu bán hàng và cung cấp dịch vụ", "511", 1),
    ("deductions", "Các khoản giảm trừ doanh thu", "521", -1),
    ("cogs", "Giá vốn hàng bán", "632", -1),
    ("selling", "Chi phí bán hàng", "641", -1),
    ("admin", "Chi phí quản lý doanh nghiệp", "642", -1),
    ("fin_income", "Doanh thu hoạt động tài chính", "515", 1),
    ("fin_expense", "Chi phí tài chính", "635", -1),
    ("other_income", "Thu nhập khác", "711", 1),
    ("other_expense", "Chi phí khác", "811", -1),
];

/// Đầu số TK của các nhóm chỉ tiêu (để lọc dòng bút toán cần đọc).
pub fn pnl_prefixes() -> impl Iterator<Item = &'static str> {
    GROUPS.iter().map(|g| g.2)
}

/// Tài khoản trong hệ thống TK (để lấy tên nhóm / TK con).
pub struct PnlAccount {
    pub id: u64,
    pub code: String,
    pub name: String,
    pub level: i8,
}

/// Phát sinh Nợ / Có của một TK chi tiết trong cột `col` (vd tháng, đếm từ 0).
pub struct PnlCell {
    pub code: String,
    pub col: usize,
    pub debit: Decimal,
    pub credit: Decimal,
}

#[derive(Debug, Serialize)]
pub struct PnlRow {
    /// Khoá nhóm / chỉ tiêu tính (`net_revenue`, `gross_profit`, `profit_before_tax`) hoặc `acc:<số hiệu TK>`.
    pub key: String,
    pub label: String,
    /// GROUP (nhóm TK) | ACCOUNT (TK con của nhóm) | RESULT (chỉ tiêu tính)
    pub kind: &'static str,
    pub account_id: Option<u64>,
    pub code: Option<String>,
    /// Số tiền theo từng cột, phần tử cuối là tổng các cột.
    pub amounts: Vec<Decimal>,
}

impl PnlRow {
    fn result(key: &str, label: &str, amounts: Vec<Decimal>) -> Self {
        PnlRow { key: key.into(), label: label.into(), kind: "RESULT", account_id: None, code: None, amounts }
    }
}

/// Dựng báo cáo Lãi lỗ: mỗi nhóm TK (kèm các TK cấp 2 có phát sinh, TK sâu hơn cộng vào TK cấp 2 chứa nó),
/// Doanh thu thuần = 511 − 521, Lãi gộp = DT thuần − 632,
/// Lãi thuần trước thuế = Lãi gộp − 641 − 642 + 515 − 635 + 711 − 811.
pub fn build_pnl(accounts: &[PnlAccount], cells: &[PnlCell], cols: usize) -> Vec<PnlRow> {
    let zero = || vec![Decimal::ZERO; cols + 1];
    let mut groups: Vec<Vec<Decimal>> = GROUPS.iter().map(|_| zero()).collect();
    // TK con cấp 2 theo nhóm: (TK, số tiền).
    let mut children: Vec<Vec<(&PnlAccount, Vec<Decimal>)>> = GROUPS
        .iter()
        .map(|g| {
            accounts
                .iter()
                .filter(|a| a.level == 2 && a.code.starts_with(g.2) && a.code != g.2)
                .map(|a| (a, zero()))
                .collect()
        })
        .collect();
    for c in cells.iter().filter(|c| c.col < cols) {
        let Some(gi) = GROUPS.iter().position(|g| c.code.starts_with(g.2)) else { continue };
        let v = if GROUPS[gi].3 > 0 { c.credit - c.debit } else { c.debit - c.credit };
        for idx in [c.col, cols] {
            groups[gi][idx] += v;
        }
        if let Some((_, amounts)) = children[gi].iter_mut().find(|(a, _)| c.code.starts_with(&a.code)) {
            for idx in [c.col, cols] {
                amounts[idx] += v;
            }
        }
    }
    let g = |key: &str| &groups[GROUPS.iter().position(|x| x.0 == key).expect("nhóm có trong GROUPS")];
    let combine = |terms: &[(&[Decimal], i8)]| -> Vec<Decimal> {
        (0..=cols)
            // Cộng / trừ dồn từ 0 (không đổi dấu số 0 thành "-0").
            .map(|i| terms.iter().fold(Decimal::ZERO, |acc, (v, s)| if *s > 0 { acc + v[i] } else { acc - v[i] }))
            .collect()
    };
    let net_revenue = combine(&[(g("revenue"), 1), (g("deductions"), -1)]);
    let gross_profit = combine(&[(&net_revenue, 1), (g("cogs"), -1)]);
    let profit = combine(&[
        (&gross_profit, 1),
        (g("selling"), -1),
        (g("admin"), -1),
        (g("fin_income"), 1),
        (g("fin_expense"), -1),
        (g("other_income"), 1),
        (g("other_expense"), -1),
    ]);

    let mut rows = Vec::new();
    for (gi, (key, label, prefix, _)) in GROUPS.iter().enumerate() {
        let account = accounts.iter().find(|a| a.code == *prefix);
        rows.push(PnlRow {
            key: (*key).into(),
            label: (*label).into(),
            kind: "GROUP",
            account_id: account.map(|a| a.id),
            code: Some((*prefix).into()),
            amounts: groups[gi].clone(),
        });
        for (a, amounts) in std::mem::take(&mut children[gi]) {
            if amounts.iter().any(|v| !v.is_zero()) {
                rows.push(PnlRow {
                    key: format!("acc:{}", a.code),
                    label: a.name.clone(),
                    kind: "ACCOUNT",
                    account_id: Some(a.id),
                    code: Some(a.code.clone()),
                    amounts,
                });
            }
        }
        match *key {
            "deductions" => rows.push(PnlRow::result("net_revenue", "Doanh thu thuần", net_revenue.clone())),
            "cogs" => rows.push(PnlRow::result("gross_profit", "Lãi gộp", gross_profit.clone())),
            _ => {}
        }
    }
    rows.push(PnlRow::result("profit_before_tax", "Lãi thuần trước thuế", profit));
    rows
}

// ---------------------------------------------------------------- đối chiếu sổ chi tiết với sổ cái

/// Chênh lệch dưới 1 đồng (làm tròn giá vốn đơn vị) coi như khớp.
const RECON_TOLERANCE: Decimal = Decimal::ONE;

/// Một dòng đối chiếu: số theo sổ chi tiết (kho / công nợ / quỹ) với số dư TK trên sổ cái, cùng theo chiều số dư
/// tự nhiên của TK. `unposted` là phần sổ chi tiết chưa có bút toán (số dư ban đầu: công nợ đầu kỳ, số dư đầu quỹ)
/// nên giải thích được; `unexplained` = chênh lệch − phần đó, khác 0 là cần kiểm tra.
#[derive(Debug, Serialize)]
pub struct ReconLine {
    pub key: String,
    pub label: String,
    pub account_id: Option<u64>,
    pub book: Decimal,
    pub gl: Decimal,
    pub unposted: Decimal,
    pub diff: Decimal,
    pub unexplained: Decimal,
    pub matched: bool,
}

impl ReconLine {
    pub fn new(
        key: impl Into<String>,
        label: impl Into<String>,
        account_id: Option<u64>,
        book: Decimal,
        gl: Decimal,
        unposted: Decimal,
    ) -> Self {
        let diff = book - gl;
        let unexplained = diff - unposted;
        ReconLine {
            key: key.into(),
            label: label.into(),
            account_id,
            book,
            gl,
            unposted,
            diff,
            unexplained,
            matched: unexplained.abs() < RECON_TOLERANCE,
        }
    }
}

/// Ghép sổ chi tiết `(khoá, số dư, phần chưa có bút toán)` với số dư sổ cái `(khoá, số dư)` theo khoá (vd đối tượng),
/// chỉ giữ khoá có chênh lệch; dòng cần kiểm tra lên trước, chênh lệch cần kiểm tra lớn hơn lên trước.
pub fn recon_by_key(
    book: &[(u64, Decimal, Decimal)],
    gl: &[(u64, Decimal)],
    label: impl Fn(u64) -> String,
) -> Vec<ReconLine> {
    let mut merged: std::collections::BTreeMap<u64, (Decimal, Decimal, Decimal)> = Default::default();
    for (k, b, u) in book {
        let m = merged.entry(*k).or_default();
        m.0 += b;
        m.2 += u;
    }
    for (k, g) in gl {
        merged.entry(*k).or_default().1 += g;
    }
    let mut lines: Vec<ReconLine> = merged
        .into_iter()
        .map(|(k, (b, g, u))| ReconLine::new(k.to_string(), label(k), None, b, g, u))
        .filter(|l| l.diff.abs() >= RECON_TOLERANCE)
        .collect();
    lines.sort_by(|a, b| a.matched.cmp(&b.matched).then(b.unexplained.abs().cmp(&a.unexplained.abs())));
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dec(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn acc(id: u64, code: &str, level: i8) -> PnlAccount {
        PnlAccount { id, code: code.into(), name: format!("TK {code}"), level }
    }

    fn cell(code: &str, col: usize, debit: i64, credit: i64) -> PnlCell {
        PnlCell { code: code.into(), col, debit: dec(debit), credit: dec(credit) }
    }

    fn row<'a>(rows: &'a [PnlRow], key: &str) -> &'a PnlRow {
        rows.iter().find(|r| r.key == key).unwrap()
    }

    #[test]
    fn lai_lo_theo_thang() {
        let accounts = vec![
            acc(1, "511", 1),
            acc(2, "5111", 2),
            acc(3, "5113", 2),
            acc(4, "521", 1),
            acc(5, "5212", 2),
            acc(6, "632", 1),
            acc(7, "641", 1),
            acc(8, "6417", 2),
            acc(9, "641701", 3),
            acc(10, "6418", 2),
            acc(11, "642", 1),
            acc(12, "6428", 2),
            acc(13, "711", 1),
        ];
        let cells = vec![
            // Tháng 1: bán 100 + ship 10, trả lại 20 (huỷ một phần 5), giá vốn 60, chi phí đơn 8 (TK cấp 3), QLDN 4.
            cell("5111", 0, 0, 100),
            cell("5113", 0, 0, 10),
            cell("5212", 0, 20, 5),
            cell("632", 0, 60, 0),
            cell("641701", 0, 8, 0),
            cell("6428", 0, 4, 0),
            // Tháng 2: bán 50, giá vốn 30, thu nhập khác 3; TK ngoài báo cáo bị bỏ qua.
            cell("5111", 1, 0, 50),
            cell("632", 1, 30, 0),
            cell("711", 1, 0, 3),
            cell("1561", 1, 30, 0),
        ];
        let rows = build_pnl(&accounts, &cells, 2);
        assert_eq!(row(&rows, "revenue").amounts, vec![dec(110), dec(50), dec(160)]);
        assert_eq!(row(&rows, "deductions").amounts, vec![dec(15), dec(0), dec(15)]);
        assert_eq!(row(&rows, "net_revenue").amounts, vec![dec(95), dec(50), dec(145)]);
        assert_eq!(row(&rows, "gross_profit").amounts, vec![dec(35), dec(20), dec(55)]);
        assert_eq!(row(&rows, "selling").amounts, vec![dec(8), dec(0), dec(8)]);
        // TK cấp 3 cộng vào TK cấp 2 chứa nó; TK con không phát sinh không hiện.
        assert_eq!(row(&rows, "acc:6417").amounts, vec![dec(8), dec(0), dec(8)]);
        assert!(rows.iter().all(|r| r.key != "acc:6418" && r.key != "acc:641701"));
        // 35 − 8 − 4 = 23; 20 + 3 = 23.
        assert_eq!(row(&rows, "profit_before_tax").amounts, vec![dec(23), dec(23), dec(46)]);
        // Nhóm không có TK trong hệ thống vẫn hiện, không có id TK.
        assert_eq!(row(&rows, "fin_income").account_id, None);
        assert_eq!(row(&rows, "cogs").account_id, Some(6));
        // Thứ tự: DT thuần ngay sau giảm trừ, lãi gộp ngay sau giá vốn, lãi thuần cuối cùng.
        let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
        let pos = |k: &str| keys.iter().position(|x| *x == k).unwrap();
        assert_eq!(pos("net_revenue"), pos("acc:5212") + 1);
        assert_eq!(pos("gross_profit"), pos("cogs") + 1);
        assert_eq!(*keys.last().unwrap(), "profit_before_tax");
    }

    #[test]
    fn doi_chieu_tach_phan_so_du_ban_dau() {
        // Sổ quỹ 1.000 (gồm số dư đầu 300), sổ cái 700 → chênh 300 đã giải thích được.
        let l = ReconLine::new("1111", "Tiền mặt", Some(1), dec(1000), dec(700), dec(300));
        assert_eq!((l.diff, l.unexplained, l.matched), (dec(1000 - 700), dec(0), true));
        // Lệch thêm 50 ngoài số dư đầu → cần kiểm tra.
        let l = ReconLine::new("1111", "Tiền mặt", Some(1), dec(1050), dec(700), dec(300));
        assert_eq!((l.unexplained, l.matched), (dec(50), false));
        // Lệch dưới 1 đồng do làm tròn coi như khớp.
        let l = ReconLine::new("1561", "Hàng hoá", None, Decimal::new(10_005, 1), dec(1000), dec(0));
        assert!(l.matched);
    }

    #[test]
    fn doi_chieu_theo_doi_tuong() {
        let book = [(1, dec(500), dec(0)), (2, dec(200), dec(200)), (3, dec(100), dec(0)), (4, dec(80), dec(0))];
        let gl = [(1, dec(500)), (3, dec(40)), (4, dec(0)), (0, dec(-30))];
        let lines = recon_by_key(&book, &gl, |k| format!("ĐT {k}"));
        // Đối tượng 1 khớp nên không hiện; 2 lệch đúng bằng công nợ đầu kỳ (khớp) xếp sau các dòng cần kiểm tra.
        let keys: Vec<&str> = lines.iter().map(|l| l.key.as_str()).collect();
        assert_eq!(keys, vec!["4", "3", "0", "2"]);
        assert_eq!(lines[0].label, "ĐT 4");
        assert_eq!((lines[2].book, lines[2].gl, lines[2].unexplained), (dec(0), dec(-30), dec(30)));
        assert!(lines[3].matched && !lines[0].matched);
    }

    #[test]
    fn khong_phat_sinh_thi_bang_0_khong_am() {
        let rows = build_pnl(&[], &[], 1);
        assert!(rows.iter().all(|r| r.amounts.iter().all(|v| v.is_zero() && !v.is_sign_negative())));
    }
}
