//! Xuất Excel cho các màn danh sách: cùng bộ lọc, phạm vi dữ liệu và thứ tự với danh sách trên màn hình.

use std::collections::HashMap;

use axum::response::Response;
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::sequence::vn_offset;
use miho_core::stock::vn_date;
use miho_core::AppError;
use rust_decimal::Decimal;

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::routes::report_tables::{build_xlsx, limit_export, titles, xlsx_response, Cell};
use crate::state::AppState;

/// Số dòng tối đa của một file (tạo ngay trong request); nhiều hơn thì người dùng thu hẹp bộ lọc.
pub const EXPORT_MAX: u32 = 20_000;

/// Kiểm quyền xem + xuất của màn (`feature`, vd `sales.order`) và hạn mức xuất file, rồi trả tên danh mục để ghi vào file.
pub async fn begin(state: &AppState, user: &AuthUser, feature: &str) -> ApiResult<Names> {
    user.require(&format!("{feature}.view"))?;
    user.require(&format!("{feature}.export"))?;
    limit_export(state, user).await?;
    let rows: Vec<(u64, String, String, String)> = sqlx::query_as(
        "SELECT v.id, t.code, v.code, v.name FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut names = Names::default();
    for (id, kind, code, name) in rows {
        names.by_id.insert(id, name.clone());
        names.by_code.insert((kind, code), name);
    }
    Ok(names)
}

/// Tên giá trị danh mục dùng chung (trạng thái, lý do, loại…).
#[derive(Default)]
pub struct Names {
    by_id: HashMap<u64, String>,
    by_code: HashMap<(String, String), String>,
}

impl Names {
    pub fn id(&self, id: Option<u64>) -> Cell {
        opt(id.and_then(|i| self.by_id.get(&i).cloned()))
    }
    pub fn code(&self, kind: &str, code: &str) -> Cell {
        Cell::Text(self.by_code.get(&(kind.into(), code.into())).cloned().unwrap_or_else(|| code.into()))
    }
}

pub fn text(s: impl Into<String>) -> Cell {
    Cell::Text(s.into())
}

pub fn opt(s: Option<String>) -> Cell {
    s.map_or(Cell::Empty, Cell::Text)
}

pub fn num(v: Option<Decimal>) -> Cell {
    v.map_or(Cell::Empty, Cell::Num)
}

pub fn date(d: Option<NaiveDate>) -> Cell {
    opt(d.map(|d| d.format("%d/%m/%Y").to_string()))
}

pub fn time(t: DateTime<Utc>) -> Cell {
    Cell::Text(t.with_timezone(&vn_offset()).format("%d/%m/%Y %H:%M").to_string())
}

/// Tình trạng hàng trên phiếu và số dư tồn.
pub fn stock_status(s: &str) -> Cell {
    text(match s {
        "GOOD" => "Tốt",
        "DEFECTIVE" => "Lỗi",
        "IN_TRANSIT" => "Đang chuyển",
        other => other,
    })
}

/// Một dòng của file; `counted = false` (chứng từ đã huỷ) thì không cộng vào dòng tổng.
pub struct Line {
    pub cells: Vec<Cell>,
    pub counted: bool,
}

impl Line {
    pub fn new(cells: Vec<Cell>) -> Self {
        Self { cells, counted: true }
    }
    pub fn doc(status: &str, cells: Vec<Cell>) -> Self {
        Self { cells, counted: status != "CANCELLED" }
    }
}

/// Dòng tổng: các cột `sums` cộng những dòng được tính, cột đầu là nhãn.
fn total_line(columns: usize, sums: &[usize], lines: &[Line]) -> Vec<Cell> {
    let label = if lines.iter().all(|l| l.counted) {
        "Tổng cộng"
    } else {
        "Tổng cộng (không tính phiếu đã huỷ)"
    };
    (0..columns)
        .map(|c| match c {
            0 => text(label),
            c if sums.contains(&c) => Cell::Num(
                lines
                    .iter()
                    .filter(|l| l.counted)
                    .map(|l| if let Cell::Num(v) = &l.cells[c] { *v } else { Decimal::ZERO })
                    .sum(),
            ),
            _ => Cell::Empty,
        })
        .collect()
}

/// Chặn khi số dòng lấy được vượt trần (không tính dòng số dư đầu kỳ nơi gọi thêm vào).
pub fn check_size(rows: usize) -> ApiResult<()> {
    if rows > EXPORT_MAX as usize {
        return Err(AppError::business(
            "EXPORT_TOO_LARGE",
            "Có hơn 20.000 dòng khớp bộ lọc, hãy thu hẹp khoảng ngày hoặc bộ lọc rồi xuất lại",
        )
        .into());
    }
    Ok(())
}

/// Dựng file từ các dòng đã lấy với `LIMIT EXPORT_MAX + 1`; quá trần thì báo lỗi, không cắt bớt dòng.
pub fn finish(
    file: &str,
    title: &str,
    (from, to): (Option<NaiveDate>, Option<NaiveDate>),
    columns: &[&str],
    sums: &[usize],
    lines: Vec<Line>,
) -> ApiResult<Response> {
    check_size(lines.len())?;
    let totals = total_line(columns.len(), sums, &lines);
    finish_with(file, title, (from, to), columns, totals, lines)
}

/// Như `finish`, dòng cuối do nơi gọi tính (sổ có số dư cuối kỳ).
pub fn finish_with(
    file: &str,
    title: &str,
    (from, to): (Option<NaiveDate>, Option<NaiveDate>),
    columns: &[&str],
    totals: Vec<Cell>,
    lines: Vec<Line>,
) -> ApiResult<Response> {
    let today = vn_date(Utc::now());
    let fmt = |d: NaiveDate| d.format("%d/%m/%Y");
    let title = match (from, to) {
        (None, None) => format!("{title} (xuất ngày {})", fmt(today)),
        (Some(f), Some(t)) => format!("{title} từ {} đến {}", fmt(f), fmt(t)),
        (Some(f), None) => format!("{title} từ {}", fmt(f)),
        (None, Some(t)) => format!("{title} đến {}", fmt(t)),
    };
    let rows: Vec<Vec<Cell>> = lines.into_iter().map(|l| l.cells).collect();
    let to = to.unwrap_or(today);
    xlsx_response(file, from.unwrap_or(to), to, build_xlsx(&title, &titles(columns), &rows, &totals))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn total_skips_cancelled() {
        let row = |s: &str, v: i64| Line::doc(s, vec![text("A"), Cell::Num(v.into()), Cell::Num(1.into())]);
        let t = total_line(3, &[1], &[row("POSTED", 100), row("CANCELLED", 40), row("DRAFT", 5)]);
        assert!(matches!(&t[0], Cell::Text(s) if s.contains("không tính")));
        assert!(matches!(&t[1], Cell::Num(v) if *v == Decimal::from(105)));
        assert!(matches!(t[2], Cell::Empty));
    }

    #[test]
    fn too_many_rows_is_an_error() {
        let lines = (0..=EXPORT_MAX).map(|_| Line::new(vec![Cell::Empty])).collect();
        assert!(finish("x", "X", (None, None), &["A"], &[], lines).is_err());
        assert!(finish("x", "X", (None, None), &["A"], &[], vec![Line::new(vec![Cell::Empty])]).is_ok());
    }
}
