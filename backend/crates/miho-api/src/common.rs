//! Tiện ích dùng chung cho các route: phân trang, chuẩn hoá đầu vào, ghi nhật ký.

use miho_core::audit::{self, ActivityEntry, Actor};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::MySqlExecutor;

/// Lưu ý: không dùng `#[serde(flatten)]` với Query (serde_urlencoded không đọc được số qua flatten).
#[derive(Debug, Deserialize, Clone)]
pub struct PageQuery {
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

impl PageQuery {
    pub fn page(&self) -> u32 {
        self.page.unwrap_or(1).max(1)
    }
    pub fn size(&self) -> u32 {
        self.page_size.unwrap_or(20).clamp(1, 200)
    }
    pub fn offset(&self) -> u64 {
        (self.page() as u64 - 1) * self.size() as u64
    }
}

#[derive(Debug, Serialize)]
pub struct Page<T: Serialize> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
}

impl<T: Serialize> Page<T> {
    pub fn new(items: Vec<T>, total: i64, q: &PageQuery) -> Self {
        Self { items, total, page: q.page(), page_size: q.size() }
    }
}

/// Chuỗi tìm kiếm LIKE an toàn (escape % _ \).
pub fn like_pattern(q: &str) -> String {
    let escaped = q.trim().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{escaped}%")
}

/// Tìm theo tiền tố (`x%`) cho mã / SĐT / mã vận đơn: dùng được index, khác `like_pattern` phải quét cả bảng.
pub fn prefix_pattern(q: &str) -> String {
    let escaped = q.trim().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("{escaped}%")
}

/// Trần đếm của danh sách chứng từ lớn (§3.5 đặc tả): đếm trên câu con `LIMIT COUNT_CAP + 1`,
/// tổng trả về bằng `COUNT_CAP + 1` nghĩa là "hơn 10.000".
pub const COUNT_CAP: u32 = 10_000;

/// Trang theo con trỏ (keyset, §3.5 đặc tả) cho nhật ký: không đếm tổng, `next_cursor` là id dòng cuối khi còn trang sau.
/// Câu lấy dữ liệu lọc `id < con trỏ`, sắp `id DESC`, `LIMIT size + 1`.
#[derive(Debug, Serialize)]
pub struct CursorPage<T: Serialize> {
    pub items: Vec<T>,
    pub next_cursor: Option<u64>,
}

impl<T: Serialize> CursorPage<T> {
    /// `rows` lấy tối đa `size + 1` dòng; dòng thừa chỉ để biết còn trang sau.
    pub fn new(mut rows: Vec<T>, size: u32, id: impl Fn(&T) -> u64) -> Self {
        let more = rows.len() > size as usize;
        rows.truncate(size as usize);
        let next_cursor = if more { rows.last().map(id) } else { None };
        Self { items: rows, next_cursor }
    }
}

pub fn non_empty(s: Option<&str>) -> Option<&str> {
    s.map(str::trim).filter(|s| !s.is_empty())
}

/// Khoá lạc quan khi sửa: `version` trong body là bắt buộc (thiếu thì không biết người sửa đang xem bản nào,
/// sẽ ghi đè thay đổi của người khác mà không báo).
pub fn require_version(sent: Option<u32>) -> Result<u32, AppError> {
    sent.ok_or_else(|| AppError::field("version", "Thiếu phiên bản dữ liệu, vui lòng tải lại trang rồi sửa lại"))
}

/// Ghi nhật ký hoạt động gọn cho thao tác CRUD.
#[allow(clippy::too_many_arguments)]
pub async fn log_change<'e, E: MySqlExecutor<'e>>(
    exec: E,
    actor: &Actor,
    action: &str,
    module: &str,
    entity_type: &str,
    entity_id: u64,
    entity_code: Option<&str>,
    before: Option<Value>,
    after: Option<Value>,
) -> sqlx::Result<()> {
    audit::log(
        exec,
        actor,
        ActivityEntry {
            action,
            module,
            entity_type: Some(entity_type),
            entity_id: Some(entity_id),
            entity_code,
            before,
            after,
        },
    )
    .await
}

/// Màu dạng #RRGGBB hoặc #RGB.
pub fn is_hex_color(s: &str) -> bool {
    let h = s.strip_prefix('#').unwrap_or("");
    (h.len() == 6 || h.len() == 3) && h.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefix_pattern_escapes() {
        assert_eq!(prefix_pattern(" DH2612 "), "DH2612%");
        assert_eq!(prefix_pattern("a%b_c\\"), "a\\%b\\_c\\\\%");
    }

    #[test]
    fn cursor_page_next() {
        let p = CursorPage::new(vec![9u64, 8, 7], 2, |x| *x);
        assert_eq!(p.items, vec![9, 8]);
        assert_eq!(p.next_cursor, Some(8));
        let p = CursorPage::new(vec![9u64, 8], 2, |x| *x);
        assert_eq!(p.next_cursor, None);
        let p = CursorPage::new(Vec::<u64>::new(), 2, |x| *x);
        assert!(p.items.is_empty() && p.next_cursor.is_none());
    }
}
