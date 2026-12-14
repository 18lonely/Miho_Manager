use unicode_normalization::UnicodeNormalization;

/// Chuẩn hoá văn bản để tìm kiếm không dấu: chữ thường, bỏ dấu, đ -> d,
/// gộp khoảng trắng. Dùng cho cột `search_text`.
pub fn normalize_search(input: &str) -> String {
    let lowered = input.to_lowercase().replace('đ', "d");
    let stripped: String = lowered.nfd().filter(|c| !unicode_normalization::char::is_combining_mark(*c)).collect();
    stripped.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Chuẩn hoá số điện thoại Việt Nam: bỏ ký tự không phải số, +84/84 -> 0.
/// Trả về None nếu không phải số điện thoại hợp lệ (10 số, bắt đầu bằng 0).
pub fn normalize_phone(input: &str) -> Option<String> {
    let digits: String = input.chars().filter(|c| c.is_ascii_digit()).collect();
    let local = if let Some(rest) = digits.strip_prefix("84") {
        if digits.len() == 11 {
            format!("0{rest}")
        } else {
            digits.clone()
        }
    } else {
        digits
    };
    (local.len() == 10 && local.starts_with('0')).then_some(local)
}

/// Mã số thuế Việt Nam: 10 số, hoặc 13 số (chi nhánh) viết liền hay dạng `0123456789-001`.
pub fn is_valid_tax_code(input: &str) -> bool {
    let (main, branch) = match input.split_once('-') {
        Some((m, b)) => (m, Some(b)),
        None if input.len() == 13 && input.is_char_boundary(10) => {
            let (m, b) = input.split_at(10);
            (m, Some(b))
        }
        None => (input, None),
    };
    let digits = |s: &str, n: usize| s.len() == n && s.chars().all(|c| c.is_ascii_digit());
    digits(main, 10) && branch.is_none_or(|b| digits(b, 3))
}

/// Đọc số tiền bằng chữ (VND), dùng cho phiếu thu/chi.
pub fn amount_in_words(amount: i64) -> String {
    if amount == 0 {
        return "Không đồng".into();
    }
    const DIGITS: [&str; 10] = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
    const UNITS: [&str; 4] = ["", " nghìn", " triệu", " tỷ"];

    fn read_triple(n: u64, full: bool) -> String {
        let (h, t, u) = (n / 100, (n / 10) % 10, n % 10);
        let mut parts: Vec<String> = Vec::new();
        if h > 0 || full {
            parts.push(format!("{} trăm", DIGITS[h as usize]));
        }
        match t {
            0 if u > 0 && (h > 0 || full) => parts.push("linh".into()),
            0 => {}
            1 => parts.push("mười".into()),
            _ => parts.push(format!("{} mươi", DIGITS[t as usize])),
        }
        match u {
            0 => {}
            1 if t > 1 => parts.push("mốt".into()),
            4 if t > 1 => parts.push("tư".into()),
            5 if t > 0 => parts.push("lăm".into()),
            _ => parts.push(DIGITS[u as usize].into()),
        }
        parts.join(" ")
    }

    let negative = amount < 0;
    let mut n = amount.unsigned_abs();
    let mut groups = Vec::new();
    while n > 0 {
        groups.push(n % 1000);
        n /= 1000;
    }
    let mut words: Vec<String> = Vec::new();
    for (i, g) in groups.iter().enumerate().rev() {
        if *g == 0 {
            continue;
        }
        let full = i < groups.len() - 1;
        // Nhóm thứ 4 trở lên lặp lại "tỷ"
        let unit = if i == 0 { "" } else { UNITS[(i - 1) % 3 + 1] };
        let suffix = if i >= 4 { " tỷ".repeat((i - 1) / 3) } else { String::new() };
        words.push(format!("{}{}{}", read_triple(*g, full), unit, suffix));
    }
    let mut s = words.join(" ");
    if negative {
        s = format!("âm {s}");
    }
    let mut chars = s.chars();
    match chars.next() {
        Some(f) => format!("{}{} đồng", f.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_normalization() {
        assert_eq!(normalize_search("  Nguyễn  Văn Đức "), "nguyen van duc");
        assert_eq!(normalize_search("ÁO THUN Đỏ"), "ao thun do");
    }

    #[test]
    fn phone_normalization() {
        assert_eq!(normalize_phone("+84 901 234 567").as_deref(), Some("0901234567"));
        assert_eq!(normalize_phone("0901.234.567").as_deref(), Some("0901234567"));
        assert_eq!(normalize_phone("12345"), None);
    }

    #[test]
    fn tax_code() {
        assert!(is_valid_tax_code("0123456789"));
        assert!(is_valid_tax_code("0123456789-001"));
        assert!(is_valid_tax_code("0123456789001"));
        assert!(!is_valid_tax_code("012345678"));
        assert!(!is_valid_tax_code("0123456789-01"));
        assert!(!is_valid_tax_code("01234567ab"));
    }

    #[test]
    fn words() {
        assert_eq!(amount_in_words(1_000_000), "Một triệu đồng");
        assert_eq!(amount_in_words(1_250_000), "Một triệu hai trăm năm mươi nghìn đồng");
        assert_eq!(amount_in_words(105), "Một trăm linh năm đồng");
        assert_eq!(amount_in_words(21_000), "Hai mươi mốt nghìn đồng");
        assert_eq!(amount_in_words(1_005_000), "Một triệu không trăm linh năm nghìn đồng");
    }
}
