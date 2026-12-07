use chrono::{DateTime, Datelike, FixedOffset, Utc};
use sqlx::{MySql, Transaction};

use crate::{AppError, AppResult};

/// Múi giờ nghiệp vụ (Việt Nam, UTC+7). CSDL lưu UTC.
pub fn vn_offset() -> FixedOffset {
    FixedOffset::east_opt(7 * 3600).expect("offset hợp lệ")
}

/// Cấp số chứng từ tiếp theo theo mẫu trong bảng `number_sequences`,
/// chạy TRONG giao dịch của chứng từ (khoá dòng bằng FOR UPDATE) để không trùng / không nhảy số
/// khi giao dịch bị huỷ.
///
/// Mẫu hỗ trợ: `{YYYY}` `{YY}` `{YYMM}` `{YYYYMM}` `{MM}` `{DD}` và `{###…}` (số chạy, đệm 0 theo số dấu #).
pub async fn next_number(tx: &mut Transaction<'_, MySql>, doc_type: &str) -> AppResult<String> {
    next_number_at(tx, doc_type, Utc::now()).await
}

pub async fn next_number_at(tx: &mut Transaction<'_, MySql>, doc_type: &str, at: DateTime<Utc>) -> AppResult<String> {
    let row: Option<(u64, String, String, Option<String>, u64)> = sqlx::query_as(
        "SELECT id, pattern, reset_cycle, current_period, current_value
           FROM number_sequences WHERE doc_type = ? FOR UPDATE",
    )
    .bind(doc_type)
    .fetch_optional(&mut **tx)
    .await?;
    let (id, pattern, reset_cycle, current_period, current_value) =
        row.ok_or_else(|| AppError::Internal(anyhow::anyhow!("chưa cấu hình đánh số cho {doc_type}")))?;

    let local = at.with_timezone(&vn_offset());
    let period = match reset_cycle.as_str() {
        "YEAR" => Some(format!("{:04}", local.year())),
        "MONTH" => Some(format!("{:04}{:02}", local.year(), local.month())),
        _ => None,
    };
    let next = if period.is_some() && period != current_period { 1 } else { current_value + 1 };

    sqlx::query("UPDATE number_sequences SET current_value = ?, current_period = ? WHERE id = ?")
        .bind(next)
        .bind(&period)
        .bind(id)
        .execute(&mut **tx)
        .await?;

    Ok(render(&pattern, local.year(), local.month(), local.day(), next))
}

pub fn render(pattern: &str, year: i32, month: u32, day: u32, value: u64) -> String {
    let mut out = String::with_capacity(pattern.len() + 8);
    let mut rest = pattern;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        let Some(end) = rest[start..].find('}') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let token = &rest[start + 1..start + end];
        match token {
            "YYYY" => out.push_str(&format!("{year:04}")),
            "YY" => out.push_str(&format!("{:02}", year % 100)),
            "YYYYMM" => out.push_str(&format!("{year:04}{month:02}")),
            "YYMM" => out.push_str(&format!("{:02}{month:02}", year % 100)),
            "MM" => out.push_str(&format!("{month:02}")),
            "DD" => out.push_str(&format!("{day:02}")),
            t if !t.is_empty() && t.chars().all(|c| c == '#') => {
                out.push_str(&format!("{value:0width$}", width = t.len()))
            }
            other => {
                out.push('{');
                out.push_str(other);
                out.push('}');
            }
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::render;

    #[test]
    fn render_patterns() {
        assert_eq!(render("DH{YYMM}{#####}", 2026, 12, 7, 42), "DH261200042");
        assert_eq!(render("DH{YY}{MM}{#####}", 2026, 12, 7, 42), "DH261200042");
        assert_eq!(render("KH{#####}", 2026, 1, 1, 7), "KH00007");
        assert_eq!(render("BT{YYYY}{######}", 2026, 1, 1, 7), "BT2026000007");
        assert_eq!(render("BBDC{YYMM}{###}", 2027, 3, 1, 12), "BBDC2703012");
    }
}
