//! Import Excel danh mục: khách hàng, nhà cung cấp, sản phẩm (mục "Nhập dữ liệu" của đặc tả).
//!
//! Luồng: tải file mẫu (`GET /imports/{kind}/template`) → tải file lên xem trước (`POST /imports/{kind}/validate`,
//! báo lỗi từng dòng, chưa ghi gì) → xác nhận (`POST /imports/{kind}/commit`, gửi lại cùng file: kiểm lại rồi ghi
//! toàn bộ trong một giao dịch; còn dòng lỗi thì không ghi dòng nào).
//!
//! - Chỉ thêm mới: mã / SĐT / SKU đã có trong hệ thống thì báo lỗi, không cập nhật đối tác / SP đang có.
//! - Mỗi dòng đi qua đúng phần kiểm tra và hàm ghi của màn thêm mới (`partners::clean` / `insert`,
//!   `products::validate` / `insert`), nên quy tắc và nhật ký hoạt động giống hệt nhập tay.
//! - Chỉ đọc sheet đầu tiên của file .xlsx, dòng 1 là tiêu đề (khớp theo tên cột, không phân biệt hoa thường / dấu,
//!   bỏ dấu `*`), cột lạ bỏ qua. File không được lưu lại nên không qua ClamAV.
//! - Sản phẩm: mỗi dòng là một SKU; các dòng cùng "Mã SP" (để trống mã thì cùng "Tên SP") là các biến thể của một SP.
//!   Tổ hợp thuộc tính không có trong file được tạo ở trạng thái Ngừng bán (SP luôn có đủ tổ hợp).
//! - Tồn kho (`stock_receipt`, dùng nhập tồn đầu): mỗi dòng là một dòng phiếu nhập (SKU đã có, SL, đơn giá, lô / hạn dùng,
//!   serial). Kho, lý do nhập, ngày chứng từ chọn trên màn hình và gửi kèm khi xác nhận. Xác nhận tạo một phiếu nhập khác
//!   qua đúng hàm của form (`stock_documents::validate` / `insert`) rồi ghi sổ ngay trong cùng giao dịch; sai thì huỷ phiếu
//!   bằng phiếu đảo như phiếu nhập tay.
//! - Công nợ đầu kỳ (`debt_receivable` / `debt_payable`): mỗi dòng là một dòng số dư đầu kỳ của một đối tác đã có (tra
//!   theo mã hoặc SĐT), ghi qua đúng hàm của form (`debts::insert_opening`); một đối tác được nhiều dòng (vd theo hoá đơn
//!   còn nợ, mỗi dòng một hạn thanh toán); sai thì xoá từng dòng ở sổ chi tiết công nợ như nhập tay.
//! - Bảng giá (`price_list`): mỗi dòng là một giá SKU × ĐVT, ghi vào bảng giá đang mở (`price_list_id` gửi kèm khi xác
//!   nhận): SKU × ĐVT đã có trong bảng giá thì thay giá, chưa có thì thêm dòng, các dòng khác giữ nguyên
//!   (`price_lists::import_items`); import lại cùng file cho cùng kết quả.

use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::str::FromStr;

use axum::extract::{Multipart, Path, Query, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use calamine::{open_workbook_from_rs, Data, Reader, Xlsx};
use chrono::NaiveDate;
use miho_core::inventory::Direction;
use miho_core::product::{default_sku, variant_combinations};
use miho_core::stock::post_document;
use miho_core::text::{normalize_phone, normalize_search};
use miho_core::AppError;
use rust_decimal::Decimal;
use rust_xlsxwriter::{Format, Workbook};
use serde::{Deserialize, Serialize};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::log_change;
use crate::error::ApiResult;
use crate::middleware::hit;
use crate::routes::debts::{self, OpeningReq};
use crate::routes::partners::{self, own_only, Kind, PartnerReq};
use crate::routes::price_lists;
use crate::routes::products::{self, AttrReq, ProductReq, VariantReq};
use crate::routes::stock_documents::{self, warehouse_allowed, DocReq, LineReq};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/{kind}/template", get(template))
        .route("/{kind}/validate", post(validate))
        .route("/{kind}/commit", post(commit))
}

/// Số dòng dữ liệu tối đa của một file.
const MAX_ROWS: usize = 5_000;
/// Số cặp thuộc tính / giá trị trong mẫu sản phẩm.
const ATTRS: usize = 3;

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ImportKind {
    Customer,
    Supplier,
    Product,
    #[serde(rename = "stock_receipt")]
    StockReceipt,
    #[serde(rename = "debt_receivable")]
    DebtReceivable,
    #[serde(rename = "debt_payable")]
    DebtPayable,
    #[serde(rename = "price_list")]
    PriceList,
}

impl ImportKind {
    fn perm(self) -> &'static str {
        match self {
            Self::Customer => "partner.customer.create",
            Self::Supplier => "partner.supplier.create",
            Self::Product => "product.product.create",
            Self::StockReceipt => "inventory.receipt.create",
            Self::DebtReceivable | Self::DebtPayable => "debt.opening.create",
            Self::PriceList => "sales.price_list.update",
        }
    }

    fn columns(self) -> &'static [Col] {
        match self {
            Self::Customer => CUSTOMER_COLS,
            Self::Supplier => SUPPLIER_COLS,
            Self::Product => PRODUCT_COLS,
            Self::StockReceipt => STOCK_COLS,
            Self::DebtReceivable | Self::DebtPayable => DEBT_COLS,
            Self::PriceList => PRICE_COLS,
        }
    }

    fn file_name(self) -> &'static str {
        match self {
            Self::Customer => "mau-import-khach-hang.xlsx",
            Self::Supplier => "mau-import-nha-cung-cap.xlsx",
            Self::Product => "mau-import-san-pham.xlsx",
            Self::StockReceipt => "mau-import-ton-kho.xlsx",
            Self::DebtReceivable => "mau-import-cong-no-phai-thu.xlsx",
            Self::DebtPayable => "mau-import-cong-no-phai-tra.xlsx",
            Self::PriceList => "mau-import-bang-gia.xlsx",
        }
    }
}

/// Một cột của file mẫu. `text`: định dạng ô kiểu Text để Excel không bỏ số 0 đầu (SĐT, MST, mã vạch...).
struct Col {
    key: &'static str,
    title: &'static str,
    required: bool,
    text: bool,
    note: &'static str,
}

const fn col(
    key: &'static str,
    title: &'static str,
    required: bool,
    text: bool,
    note: &'static str,
) -> Col {
    Col {
        key,
        title,
        required,
        text,
        note,
    }
}

const CUSTOMER_COLS: &[Col] = &[
    col(
        "code",
        "Mã KH",
        false,
        true,
        "Để trống để hệ thống tự cấp mã",
    ),
    col("name", "Tên khách hàng", true, false, ""),
    col(
        "phone",
        "Số điện thoại",
        true,
        true,
        "10 số, bắt đầu bằng 0 hoặc +84; mỗi SĐT chỉ thuộc một đối tác",
    ),
    col("email", "Email", false, false, ""),
    col(
        "tax_code",
        "Mã số thuế",
        false,
        true,
        "10 số hoặc 13 số (dạng 0123456789-001)",
    ),
    col("address", "Địa chỉ", false, false, ""),
    col(
        "customer_type",
        "Loại khách hàng",
        false,
        false,
        "Mã hoặc tên như ở Danh mục dùng chung → Loại khách hàng",
    ),
    col(
        "owner",
        "NV phụ trách",
        false,
        false,
        "Tên đăng nhập của nhân viên; để trống là chưa gán",
    ),
    col(
        "credit_limit",
        "Hạn mức nợ",
        false,
        false,
        "Số tiền; để trống là không giới hạn",
    ),
    col(
        "payment_term_days",
        "Số ngày được nợ",
        false,
        false,
        "Số nguyên, để trống là 0",
    ),
    col("note", "Ghi chú", false, false, ""),
];

const SUPPLIER_COLS: &[Col] = &[
    col(
        "code",
        "Mã NCC",
        false,
        true,
        "Để trống để hệ thống tự cấp mã",
    ),
    col("name", "Tên nhà cung cấp", true, false, ""),
    col(
        "phone",
        "Số điện thoại",
        false,
        true,
        "10 số, bắt đầu bằng 0 hoặc +84; mỗi SĐT chỉ thuộc một đối tác",
    ),
    col("email", "Email", false, false, ""),
    col(
        "tax_code",
        "Mã số thuế",
        false,
        true,
        "10 số hoặc 13 số (dạng 0123456789-001)",
    ),
    col("address", "Địa chỉ", false, false, ""),
    col(
        "supplier_group",
        "Nhóm NCC",
        false,
        false,
        "Mã hoặc tên như ở Danh mục dùng chung → Nhóm nhà cung cấp",
    ),
    col(
        "payment_term_days",
        "Số ngày được nợ",
        false,
        false,
        "Số nguyên, để trống là 0",
    ),
    col("bank_account_no", "Số tài khoản", false, true, ""),
    col("bank_name", "Ngân hàng", false, false, ""),
    col("note", "Ghi chú", false, false, ""),
];

const PRODUCT_COLS: &[Col] = &[
    col("code", "Mã SP", false, true, "Các dòng cùng mã SP là các biến thể (SKU) của một SP. Để trống thì gộp theo tên SP và hệ thống tự cấp mã"),
    col("name", "Tên SP", true, false, "Các dòng biến thể sau của cùng SP được để trống các cột của SP (tên, danh mục, ĐVT...)"),
    col("category", "Danh mục", false, false, "Mã hoặc tên danh mục sản phẩm"),
    col("brand", "Thương hiệu", false, false, "Mã hoặc tên như ở Danh mục dùng chung → Thương hiệu"),
    col("unit", "ĐVT cơ sở", true, false, "Mã hoặc tên đơn vị tính"),
    col("tracking", "Theo dõi", false, false, "Không / Lô / Serial; để trống là Không"),
    col("expiry_days", "Cảnh báo cận date (ngày)", false, false, "Chỉ dùng khi theo dõi Lô"),
    col("attr1", "Thuộc tính 1", false, false, "Tên thuộc tính, vd Màu; SP không có biến thể thì để trống các cột thuộc tính"),
    col("val1", "Giá trị 1", false, false, "Giá trị của thuộc tính 1 cho SKU của dòng này, vd Đỏ"),
    col("attr2", "Thuộc tính 2", false, false, "vd Size"),
    col("val2", "Giá trị 2", false, false, "vd XL"),
    col("attr3", "Thuộc tính 3", false, false, ""),
    col("val3", "Giá trị 3", false, false, ""),
    col("sku", "SKU", false, true, "Để trống để tự sinh (mã SP + giá trị thuộc tính)"),
    col("barcode", "Mã vạch", false, true, ""),
    col("price", "Giá niêm yết", false, false, "Chưa VAT, theo ĐVT cơ sở; để trống là 0"),
    col("description", "Mô tả", false, false, ""),
];

const STOCK_COLS: &[Col] = &[
    col(
        "sku",
        "SKU",
        true,
        true,
        "SKU đã có trong hệ thống; một SKU được nhiều dòng (vd mỗi lô một dòng)",
    ),
    col(
        "unit",
        "ĐVT",
        false,
        false,
        "Mã hoặc tên một ĐVT của SP; để trống là ĐVT cơ sở",
    ),
    col(
        "qty",
        "Số lượng",
        true,
        false,
        "Lớn hơn 0, theo ĐVT của dòng",
    ),
    col(
        "unit_price",
        "Đơn giá nhập",
        true,
        false,
        "Giá vốn theo ĐVT của dòng, chưa VAT; hàng không có giá vốn ghi 0",
    ),
    col(
        "lot_no",
        "Số lô",
        false,
        true,
        "Bắt buộc với SP theo dõi lô, bỏ trống với SP khác; lô chưa có thì tạo mới",
    ),
    col("mfg_date", "Ngày sản xuất", false, false, "dd/mm/yyyy"),
    col(
        "exp_date",
        "Hạn dùng",
        false,
        false,
        "dd/mm/yyyy; lô đã có thì phải trùng hạn dùng đã lưu",
    ),
    col(
        "serials",
        "Serial",
        false,
        true,
        "SP theo dõi serial: đủ số serial bằng số lượng (theo ĐVT cơ sở), cách nhau bằng dấu phẩy",
    ),
    col(
        "status",
        "Tình trạng",
        false,
        false,
        "Tốt / Lỗi; để trống là Tốt",
    ),
    col("note", "Ghi chú", false, false, ""),
];

const DEBT_COLS: &[Col] = &[
    col(
        "partner",
        "Mã / SĐT đối tác",
        true,
        true,
        "Mã hoặc số điện thoại của đối tác đã có; công nợ phải trả: đối tác phải là NCC",
    ),
    col(
        "partner_name",
        "Tên đối tác",
        false,
        false,
        "Chỉ để đối chiếu, không dùng khi ghi",
    ),
    col(
        "amount",
        "Số dư",
        true,
        false,
        "Khác 0, làm tròn đồng. Dương = đối tác còn nợ mình (phải thu) / mình còn nợ đối tác (phải trả); âm = trả trước",
    ),
    col("doc_date", "Ngày số dư", true, false, "dd/mm/yyyy"),
    col(
        "due_date",
        "Hạn thanh toán",
        false,
        false,
        "dd/mm/yyyy; để trống là bằng ngày số dư (tuổi nợ tính theo hạn này)",
    ),
    col(
        "description",
        "Diễn giải",
        false,
        false,
        "Để trống là \"Số dư công nợ đầu kỳ\"",
    ),
];

const PRICE_COLS: &[Col] = &[
    col("sku", "SKU", true, true, "SKU đã có trong hệ thống"),
    col(
        "unit",
        "ĐVT",
        false,
        false,
        "Mã hoặc tên một ĐVT của SP; để trống là ĐVT cơ sở. Mỗi cặp SKU × ĐVT chỉ một dòng",
    ),
    col(
        "price",
        "Giá bán",
        true,
        false,
        "Giá chưa VAT theo ĐVT của dòng, không âm",
    ),
];

// ---------------------------------------------------------------- file mẫu

async fn template(user: AuthUser, Path(kind): Path<ImportKind>) -> ApiResult<Response> {
    user.require(kind.perm())?;
    let bytes = build_template(kind)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("tạo file mẫu: {e}")))?;
    Ok((
        [
            (
                header::CONTENT_TYPE,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".to_string(),
            ),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{}\"", kind.file_name()),
            ),
        ],
        bytes,
    )
        .into_response())
}

/// Sheet "Dữ liệu" (dòng tiêu đề, cột bắt buộc có `*`) và sheet "Hướng dẫn" (ghi chú từng cột).
fn build_template(kind: ImportKind) -> Result<Vec<u8>, rust_xlsxwriter::XlsxError> {
    let cols = kind.columns();
    let mut wb = Workbook::new();
    let bold = Format::new().set_bold();
    let text = Format::new().set_num_format("@");
    let ws = wb.add_worksheet();
    ws.set_name("Dữ liệu")?;
    for (i, c) in cols.iter().enumerate() {
        let i = i as u16;
        let title = if c.required {
            format!("{} *", c.title)
        } else {
            c.title.to_string()
        };
        ws.set_column_width(i, (title.chars().count() as f64 + 4.0).max(14.0))?;
        if c.text {
            ws.set_column_format(i, &text)?;
        }
        ws.write_string_with_format(0, i, &title, &bold)?;
    }
    ws.set_freeze_panes(1, 0)?;

    let guide = wb.add_worksheet();
    guide.set_name("Hướng dẫn")?;
    guide.write_string_with_format(0, 0, "Cột", &bold)?;
    guide.write_string_with_format(0, 1, "Bắt buộc", &bold)?;
    guide.write_string_with_format(0, 2, "Ghi chú", &bold)?;
    for (i, c) in cols.iter().enumerate() {
        let r = i as u32 + 1;
        guide.write_string(r, 0, c.title)?;
        guide.write_string(r, 1, if c.required { "Có" } else { "" })?;
        guide.write_string(r, 2, c.note)?;
    }
    let last = cols.len() as u32 + 2;
    guide.write_string(
        last,
        0,
        "Nhập dữ liệu ở sheet đầu tiên (Dữ liệu), mỗi dòng một bản ghi; giữ nguyên dòng tiêu đề.",
    )?;
    let rule = if kind == ImportKind::StockReceipt {
        "Mỗi lần import tạo và ghi sổ một phiếu nhập khác vào kho chọn trên màn hình. Còn dòng lỗi thì không ghi dòng nào."
    } else if kind == ImportKind::PriceList {
        "Import ghi vào bảng giá đang mở: SKU × ĐVT đã có trong bảng giá được thay giá mới, chưa có thì thêm dòng, các dòng khác giữ nguyên. Còn dòng lỗi thì không ghi dòng nào."
    } else {
        "Import chỉ thêm mới: mã / SĐT / SKU đã có trong hệ thống sẽ báo lỗi. Còn dòng lỗi thì không ghi dòng nào."
    };
    guide.write_string(last + 1, 0, rule)?;
    guide.set_column_width(0, 26)?;
    guide.set_column_width(1, 10)?;
    guide.set_column_width(2, 100)?;
    wb.save_to_buffer()
}

// ---------------------------------------------------------------- đọc file

/// Một dòng dữ liệu: số dòng trên Excel và giá trị theo thứ tự cột của mẫu ("" khi trống / thiếu cột).
struct Row {
    no: u32,
    cells: Vec<String>,
}

impl Row {
    fn get<'a>(&'a self, cols: &[Col], key: &str) -> &'a str {
        cols.iter()
            .position(|c| c.key == key)
            .map(|i| self.cells[i].as_str())
            .unwrap_or("")
    }
}

fn cell_text(d: &Data) -> String {
    match d {
        Data::Empty | Data::Error(_) => String::new(),
        Data::String(s) => s.trim().to_string(),
        // Ô số nguyên Excel lưu dạng số thực: 901234567.0 → "901234567".
        Data::Float(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", *f as i64),
        // Ô kiểu ngày: đọc ra dd/mm/yyyy như khi gõ tay.
        Data::DateTime(d) if d.is_datetime() => {
            let (y, m, day, ..) = d.to_ymd_hms_milli();
            format!("{day:02}/{m:02}/{y}")
        }
        other => other.to_string().trim().to_string(),
    }
}

fn header_key(s: &str) -> String {
    normalize_search(s.trim().trim_end_matches('*').trim())
}

/// Đọc sheet đầu tiên, khớp tiêu đề với cột mẫu, bỏ dòng trống.
fn read_rows(data: &[u8], cols: &[Col]) -> Result<Vec<Row>, AppError> {
    let bad = || {
        AppError::field(
            "file",
            "Không đọc được file, chỉ nhận file Excel .xlsx (dùng file mẫu)",
        )
    };
    let mut wb: Xlsx<_> = open_workbook_from_rs(Cursor::new(data)).map_err(|_| bad())?;
    let range = wb
        .worksheet_range_at(0)
        .ok_or_else(bad)?
        .map_err(|_| bad())?;
    let mut rows = range.rows();
    let head = rows
        .next()
        .ok_or_else(|| AppError::field("file", "File không có dòng tiêu đề"))?;
    // Vị trí cột trong file của từng cột mẫu.
    let pos: Vec<Option<usize>> = cols
        .iter()
        .map(|c| {
            head.iter()
                .position(|h| header_key(&cell_text(h)) == header_key(c.title))
        })
        .collect();
    let missing: Vec<&str> = cols
        .iter()
        .zip(&pos)
        .filter(|(c, p)| c.required && p.is_none())
        .map(|(c, _)| c.title)
        .collect();
    if !missing.is_empty() {
        return Err(AppError::field(
            "file",
            format!("Thiếu cột bắt buộc: {} (dùng file mẫu)", missing.join(", ")),
        ));
    }
    let start = range.start().map(|(r, _)| r).unwrap_or(0);
    let mut out = Vec::new();
    for (i, r) in rows.enumerate() {
        let cells: Vec<String> = pos
            .iter()
            .map(|p| p.and_then(|p| r.get(p)).map(cell_text).unwrap_or_default())
            .collect();
        if cells.iter().all(String::is_empty) {
            continue;
        }
        if out.len() == MAX_ROWS {
            return Err(AppError::field(
                "file",
                format!("Tối đa {MAX_ROWS} dòng dữ liệu mỗi lần import, hãy chia nhỏ file"),
            ));
        }
        // Dòng 1 là tiêu đề nên dòng dữ liệu đầu là dòng 2 (cộng thêm phần trống phía trên nếu có).
        out.push(Row {
            no: start + i as u32 + 2,
            cells,
        });
    }
    if out.is_empty() {
        return Err(AppError::field("file", "File không có dòng dữ liệu"));
    }
    Ok(out)
}

async fn read_file(state: &AppState, user: &AuthUser, mut mp: Multipart) -> ApiResult<Vec<u8>> {
    let limit = state.rate.read().await.upload_per_min;
    hit(state, &format!("rl:upload:{}", user.id), limit, 60_000).await?;
    while let Some(field) = mp
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("Dữ liệu upload lỗi: {e}")))?
    {
        if field.name() == Some("file") {
            let data = field.bytes().await.map_err(|_| {
                AppError::BadRequest(format!(
                    "File vượt quá {} MB",
                    state.cfg.max_upload_bytes / 1024 / 1024
                ))
            })?;
            if data.is_empty() {
                return Err(AppError::field("file", "File rỗng").into());
            }
            return Ok(data.to_vec());
        }
    }
    Err(AppError::field("file", "Chưa chọn file").into())
}

// ---------------------------------------------------------------- chuyển đổi giá trị

/// Số tiền: `1500000`, `1500000.5`, hoặc có dấu phân cách hàng nghìn `1.500.000` / `1,500,000`.
fn parse_money(s: &str) -> Option<Decimal> {
    let s: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if let Ok(d) = Decimal::from_str(&s) {
        return Some(d);
    }
    for sep in ['.', ','] {
        let groups: Vec<&str> = s.split(sep).collect();
        let grouped = groups.len() > 1
            && (1..=3).contains(&groups[0].len())
            && groups.iter().all(|g| g.chars().all(|c| c.is_ascii_digit()))
            && groups[1..].iter().all(|g| g.len() == 3);
        if grouped {
            return Decimal::from_str(&groups.concat()).ok();
        }
    }
    None
}

/// SĐT bị Excel lưu thành số thì mất số 0 đầu (901234567): thêm lại.
fn fix_phone(s: &str) -> String {
    if s.len() == 9 && s.chars().all(|c| c.is_ascii_digit()) && !s.starts_with('0') {
        format!("0{s}")
    } else {
        s.to_string()
    }
}

fn parse_tracking(s: &str) -> Option<&'static str> {
    match normalize_search(s).as_str() {
        "" | "khong" | "none" => Some("NONE"),
        "lo" | "lot" | "lo + han dung" => Some("LOT"),
        "serial" | "imei" => Some("SERIAL"),
        _ => None,
    }
}

fn opt(s: &str) -> Option<String> {
    (!s.is_empty()).then(|| s.to_string())
}

/// Bảng tra id theo mã hoặc tên (đã chuẩn hoá); trùng giữa tên và mã thì mã thắng.
async fn name_map(
    db: &MySqlPool,
    sql: &str,
    bind: Option<&str>,
) -> ApiResult<HashMap<String, u64>> {
    let mut q = sqlx::query_as::<_, (u64, String, String)>(sql);
    if let Some(b) = bind {
        q = q.bind(b.to_string());
    }
    let rows = q.fetch_all(db).await?;
    let mut m = HashMap::new();
    for (id, _, name) in &rows {
        m.insert(normalize_search(name), *id);
    }
    for (id, code, _) in &rows {
        m.insert(normalize_search(code), *id);
    }
    Ok(m)
}

const LOOKUP_SQL: &str =
    "SELECT v.id, v.code, v.name FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
                           WHERE t.code = ? AND v.is_active = 1";

/// Tra cột danh mục: trống → None, không thấy → ghi lỗi.
fn resolve(
    map: &HashMap<String, u64>,
    value: &str,
    label: &str,
    errors: &mut Vec<String>,
) -> Option<u64> {
    if value.is_empty() {
        return None;
    }
    let id = map.get(&normalize_search(value)).copied();
    if id.is_none() {
        errors.push(format!("Không tìm thấy {label} \"{value}\""));
    }
    id
}

/// Những giá trị trong `values` đã có ở cột `column` của `table`.
async fn existing(
    db: &MySqlPool,
    table: &str,
    column: &str,
    values: &[String],
) -> ApiResult<HashSet<String>> {
    if values.is_empty() {
        return Ok(HashSet::new());
    }
    let mut out = HashSet::new();
    for chunk in values.chunks(1000) {
        let mut qb =
            QueryBuilder::<MySql>::new(format!("SELECT {column} FROM {table} WHERE {column} IN ("));
        let mut sep = qb.separated(", ");
        for v in chunk {
            sep.push_bind(v.clone());
        }
        qb.push(")");
        let rows: Vec<(String,)> = qb.build_query_as().fetch_all(db).await?;
        out.extend(rows.into_iter().map(|(v,)| v.to_lowercase()));
    }
    Ok(out)
}

fn messages(e: AppError) -> Vec<String> {
    match e {
        AppError::Validation(map) => map.into_values().flatten().collect(),
        other => vec![other.to_string()],
    }
}

// ---------------------------------------------------------------- xem trước / xác nhận

#[derive(Serialize)]
struct ColOut {
    key: &'static str,
    title: &'static str,
}

#[derive(Serialize)]
struct RowOut {
    row: u32,
    values: Vec<String>,
    errors: Vec<String>,
}

#[derive(Serialize)]
struct Preview {
    columns: Vec<ColOut>,
    rows: Vec<RowOut>,
    /// Số bản ghi sẽ tạo (KH / NCC: số dòng; SP: số SP).
    records: usize,
    error_rows: usize,
    created: usize,
    /// Phiếu nhập đã tạo và ghi sổ (import tồn kho).
    document: Option<DocRef>,
}

#[derive(Serialize)]
struct DocRef {
    id: u64,
    code: String,
}

/// Kết quả kiểm tra: lỗi theo từng dòng và bản ghi sẵn sàng ghi (chỉ dùng khi không còn lỗi).
enum Ready {
    Partners(Kind, Vec<partners::Clean>),
    Products(Vec<(u64, ProductReq)>),
    /// Dòng phiếu nhập (import tồn kho).
    Stock(Vec<LineReq>),
    /// Dòng công nợ đầu kỳ.
    Debts(Vec<OpeningReq>),
    /// Dòng giá (variant_id, unit_id, giá).
    Prices(Vec<(u64, u64, Decimal)>),
}

struct Checked {
    rows: Vec<Row>,
    errors: Vec<Vec<String>>,
    ready: Ready,
}

impl Checked {
    fn preview(self, cols: &[Col], created: usize) -> Preview {
        let records = match &self.ready {
            Ready::Partners(_, v) => v.len(),
            Ready::Products(v) => v.len(),
            Ready::Stock(v) => v.len(),
            Ready::Debts(v) => v.len(),
            Ready::Prices(v) => v.len(),
        };
        Preview {
            columns: cols
                .iter()
                .map(|c| ColOut {
                    key: c.key,
                    title: c.title,
                })
                .collect(),
            error_rows: self.errors.iter().filter(|e| !e.is_empty()).count(),
            records,
            created,
            document: None,
            rows: self
                .rows
                .into_iter()
                .zip(self.errors)
                .map(|(r, errors)| RowOut {
                    row: r.no,
                    values: r.cells,
                    errors,
                })
                .collect(),
        }
    }
}

async fn check(
    state: &AppState,
    user: &AuthUser,
    kind: ImportKind,
    data: &[u8],
) -> ApiResult<Checked> {
    let rows = read_rows(data, kind.columns())?;
    match kind {
        ImportKind::Customer => check_partners(state, user, Kind::Customer, rows).await,
        ImportKind::Supplier => check_partners(state, user, Kind::Supplier, rows).await,
        ImportKind::Product => check_products(state, rows).await,
        ImportKind::StockReceipt => check_stock(state, rows).await,
        ImportKind::DebtReceivable => check_debts(state, user, "AR", rows).await,
        ImportKind::DebtPayable => check_debts(state, user, "AP", rows).await,
        ImportKind::PriceList => check_prices(state, rows).await,
    }
}

async fn validate(
    State(state): State<AppState>,
    user: AuthUser,
    Path(kind): Path<ImportKind>,
    mp: Multipart,
) -> ApiResult<Json<Preview>> {
    user.require(kind.perm())?;
    let data = read_file(&state, &user, mp).await?;
    Ok(Json(
        check(&state, &user, kind, &data)
            .await?
            .preview(kind.columns(), 0),
    ))
}

/// Thông tin chọn trên màn hình khi xác nhận: phiếu nhập (import tồn kho) hoặc bảng giá (import bảng giá).
#[derive(Deserialize)]
struct CommitQuery {
    warehouse_id: Option<u64>,
    reason_id: Option<u64>,
    /// Ngày chứng từ (giờ VN); bỏ trống là hôm nay.
    doc_date: Option<NaiveDate>,
    note: Option<String>,
    price_list_id: Option<u64>,
}

async fn commit(
    State(state): State<AppState>,
    user: AuthUser,
    Path(kind): Path<ImportKind>,
    Query(q): Query<CommitQuery>,
    mp: Multipart,
) -> ApiResult<Json<Preview>> {
    user.require(kind.perm())?;
    if kind == ImportKind::StockReceipt {
        user.require("inventory.receipt.post")?;
        if q.warehouse_id.is_some_and(|w| !warehouse_allowed(&user, w)) {
            return Err(AppError::Forbidden.into());
        }
    }
    if kind == ImportKind::PriceList && q.price_list_id.is_none() {
        return Err(AppError::BadRequest("Thiếu bảng giá cần import".into()).into());
    }
    let data = read_file(&state, &user, mp).await?;
    let mut checked = check(&state, &user, kind, &data).await?;
    let bad = checked.errors.iter().filter(|e| !e.is_empty()).count();
    if bad > 0 {
        return Err(AppError::business(
            "IMPORT_HAS_ERRORS",
            format!("File còn {bad} dòng lỗi nên chưa ghi dòng nào; sửa file rồi xem trước lại"),
        )
        .into());
    }
    let ready = std::mem::replace(&mut checked.ready, Ready::Products(Vec::new()));
    let mut tx = state.db.begin().await?;
    let mut document = None;
    let created = match ready {
        Ready::Partners(k, list) => {
            let n = list.len();
            for c in list {
                partners::insert(&mut tx, &user, k, c).await?;
            }
            n
        }
        Ready::Products(list) => {
            let n = list.len();
            for (base, req) in list {
                products::insert(&mut tx, &user, base, req).await?;
            }
            n
        }
        Ready::Stock(lines) => {
            let n = lines.len();
            let mut req = DocReq {
                kind: Some("receipt".into()),
                warehouse_id: q.warehouse_id.unwrap_or(0),
                reason_id: q.reason_id,
                partner_id: None,
                doc_date: q.doc_date,
                supplier_invoice_no: None,
                supplier_invoice_date: None,
                note: q.note,
                lines,
                version: None,
            };
            stock_documents::validate(&mut req, Direction::In)?;
            let (id, code) = stock_documents::insert(&mut tx, &user, Direction::In, &req).await?;
            post_document(&mut tx, id, Some(user.id)).await?;
            log_change(
                &mut *tx,
                &user.actor,
                "POST",
                "inventory",
                "stock_document",
                id,
                Some(&code),
                None,
                None,
            )
            .await?;
            document = Some(DocRef { id, code });
            n
        }
        Ready::Debts(list) => {
            for req in &list {
                debts::insert_opening(&mut tx, &user, req).await?;
            }
            list.len()
        }
        Ready::Prices(items) => {
            let id = q.price_list_id.unwrap_or(0);
            price_lists::import_items(&state, &mut tx, &user, id, &items).await?;
            items.len()
        }
    };
    tx.commit().await?;
    // Trả lại đúng số bản ghi đã tạo (phần bản ghi sẵn sàng đã dùng hết ở trên).
    let mut p = checked.preview(kind.columns(), created);
    p.records = created;
    p.document = document;
    Ok(Json(p))
}

// ---------------------------------------------------------------- khách hàng / NCC

async fn check_partners(
    state: &AppState,
    user: &AuthUser,
    kind: Kind,
    rows: Vec<Row>,
) -> ApiResult<Checked> {
    let cols = if kind == Kind::Customer {
        CUSTOMER_COLS
    } else {
        SUPPLIER_COLS
    };
    let types = name_map(&state.db, LOOKUP_SQL, Some("CUSTOMER_TYPE")).await?;
    let groups = name_map(&state.db, LOOKUP_SQL, Some("SUPPLIER_GROUP")).await?;
    let users = name_map(
        &state.db,
        "SELECT id, username, username FROM users WHERE status = 'ACTIVE'",
        None,
    )
    .await?;

    let mut errors: Vec<Vec<String>> = vec![Vec::new(); rows.len()];
    let mut cleaned: Vec<Option<partners::Clean>> = Vec::with_capacity(rows.len());
    for (i, r) in rows.iter().enumerate() {
        let e = &mut errors[i];
        let g = |k: &str| r.get(cols, k);
        let mut req = PartnerReq {
            code: opt(g("code")),
            name: g("name").to_string(),
            phone: opt(&fix_phone(g("phone"))),
            email: opt(g("email")),
            tax_code: opt(g("tax_code")),
            address: opt(g("address")),
            bank_account_no: opt(g("bank_account_no")),
            bank_name: opt(g("bank_name")),
            note: opt(g("note")),
            ..Default::default()
        };
        if kind == Kind::Customer {
            req.customer_type_id = resolve(&types, g("customer_type"), "loại khách hàng", e);
            req.owner_user_id = resolve(&users, g("owner"), "nhân viên có tên đăng nhập", e);
            if !g("credit_limit").is_empty() {
                req.credit_limit = parse_money(g("credit_limit"));
                if req.credit_limit.is_none() {
                    e.push("Hạn mức nợ không phải số".into());
                }
            }
        } else {
            req.supplier_group_id = resolve(&groups, g("supplier_group"), "nhóm NCC", e);
        }
        let days = g("payment_term_days");
        if !days.is_empty() {
            match days.parse::<i32>() {
                Ok(d) if kind == Kind::Customer => req.payment_term_days = Some(d),
                Ok(d) => req.supplier_payment_term_days = Some(d),
                Err(_) => e.push("Số ngày được nợ phải là số nguyên".into()),
            }
        }
        match partners::clean(req, kind) {
            Ok(mut c) => {
                if own_only(user, kind) {
                    c.owner_user_id = Some(user.id);
                }
                cleaned.push(Some(c));
            }
            Err(err) => {
                e.extend(messages(err));
                cleaned.push(None);
            }
        }
    }

    // Trùng trong file và trùng với dữ liệu đã có.
    let codes: Vec<String> = cleaned
        .iter()
        .flatten()
        .filter_map(|c| c.code.clone())
        .collect();
    let phones: Vec<String> = cleaned
        .iter()
        .flatten()
        .filter_map(|c| c.phone.clone())
        .collect();
    let used_codes = existing(&state.db, "partners", "code", &codes).await?;
    let used_phones = existing(&state.db, "partners", "phone", &phones).await?;
    let mut seen_code: HashMap<String, u32> = HashMap::new();
    let mut seen_phone: HashMap<String, u32> = HashMap::new();
    for (i, c) in cleaned.iter().enumerate() {
        let Some(c) = c else { continue };
        let no = rows[i].no;
        if let Some(code) = &c.code {
            let k = code.to_lowercase();
            if used_codes.contains(&k) {
                errors[i].push(format!("Mã {code} đã có trong hệ thống"));
            } else if let Some(first) = seen_code.insert(k, no) {
                errors[i].push(format!("Trùng mã với dòng {first}"));
            }
        }
        if let Some(phone) = &c.phone {
            if used_phones.contains(phone) {
                errors[i].push(format!("SĐT {phone} đã thuộc một đối tác trong hệ thống"));
            } else if let Some(first) = seen_phone.insert(phone.clone(), no) {
                errors[i].push(format!("Trùng SĐT với dòng {first}"));
            }
        }
    }
    let ready = cleaned.into_iter().flatten().collect();
    Ok(Checked {
        rows,
        errors,
        ready: Ready::Partners(kind, ready),
    })
}

// ---------------------------------------------------------------- sản phẩm

/// Cột của SP cha: các dòng biến thể sau để trống hoặc phải giống dòng đầu của SP.
const PRODUCT_LEVEL: &[&str] = &[
    "name",
    "category",
    "brand",
    "unit",
    "tracking",
    "expiry_days",
    "attr1",
    "attr2",
    "attr3",
    "description",
];

/// Gộp dòng theo SP: cùng mã SP, hoặc cùng tên khi để trống mã. Giữ thứ tự xuất hiện.
fn group_rows(rows: &[Row]) -> Vec<Vec<usize>> {
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        let code = r.get(PRODUCT_COLS, "code");
        let key = if code.is_empty() {
            format!("name:{}", normalize_search(r.get(PRODUCT_COLS, "name")))
        } else {
            format!("code:{}", code.to_lowercase())
        };
        match index.get(&key) {
            Some(&g) => groups[g].push(i),
            None => {
                index.insert(key, groups.len());
                groups.push(vec![i]);
            }
        }
    }
    groups
}

async fn check_products(state: &AppState, rows: Vec<Row>) -> ApiResult<Checked> {
    let cols = PRODUCT_COLS;
    let units = name_map(
        &state.db,
        "SELECT id, code, name FROM units WHERE is_active = 1 AND deleted_at IS NULL",
        None,
    )
    .await?;
    let categories = name_map(
        &state.db,
        "SELECT id, code, name FROM product_categories WHERE is_active = 1 AND deleted_at IS NULL",
        None,
    )
    .await?;
    let brands = name_map(&state.db, LOOKUP_SQL, Some("BRAND")).await?;

    let mut errors: Vec<Vec<String>> = vec![Vec::new(); rows.len()];
    let mut ready: Vec<(u64, ProductReq)> = Vec::new();
    // SKU sẽ ghi (đã biết trước) → dòng, để báo trùng trong file và với hệ thống.
    let mut skus: Vec<(String, usize)> = Vec::new();
    let mut codes: Vec<(String, usize)> = Vec::new();

    for group in group_rows(&rows) {
        let first = group[0];
        let r0 = &rows[first];
        let g0 = |k: &str| r0.get(cols, k);
        let mut gerr: Vec<String> = Vec::new();
        if g0("name").is_empty() {
            gerr.push("Nhập tên SP ở dòng đầu của SP".into());
        }
        if g0("unit").is_empty() {
            gerr.push("Nhập ĐVT cơ sở ở dòng đầu của SP".into());
        }
        for &i in &group[1..] {
            for key in PRODUCT_LEVEL {
                let v = rows[i].get(cols, key);
                if !v.is_empty() && normalize_search(v) != normalize_search(g0(key)) {
                    let title = cols
                        .iter()
                        .find(|c| c.key == *key)
                        .map(|c| c.title)
                        .unwrap_or(key);
                    errors[i].push(format!("Cột \"{title}\" khác dòng {} của cùng SP", r0.no));
                }
            }
        }

        // Thuộc tính lấy từ dòng đầu; mỗi dòng là một tổ hợp giá trị.
        let attr_names: Vec<(usize, String)> = (1..=ATTRS)
            .filter_map(|n| opt(g0(&format!("attr{n}"))).map(|a| (n, a)))
            .collect();
        if attr_names.is_empty() && group.len() > 1 {
            for &i in &group[1..] {
                errors[i].push(format!(
                    "SP không có thuộc tính chỉ có một dòng (trùng SP ở dòng {})",
                    r0.no
                ));
            }
        }
        let mut attrs: Vec<AttrReq> = attr_names
            .iter()
            .map(|(_, a)| AttrReq {
                name: a.clone(),
                values: Vec::new(),
            })
            .collect();
        let mut variants: Vec<VariantReq> = Vec::new();
        let mut combos_seen: HashMap<Vec<String>, u32> = HashMap::new();
        for &i in &group {
            let r = &rows[i];
            let mut values = Vec::new();
            for (n, _) in &attr_names {
                let v = r.get(cols, &format!("val{n}"));
                if v.is_empty() {
                    errors[i].push(format!(
                        "Nhập giá trị {n} (thuộc tính \"{}\")",
                        g0(&format!("attr{n}"))
                    ));
                }
                values.push(v.to_string());
            }
            for n in 1..=ATTRS {
                if !attr_names.iter().any(|(k, _)| *k == n)
                    && !r.get(cols, &format!("val{n}")).is_empty()
                {
                    errors[i].push(format!(
                        "Có giá trị {n} nhưng dòng đầu của SP chưa có tên thuộc tính {n}"
                    ));
                }
            }
            let key: Vec<String> = values.iter().map(|v| normalize_search(v)).collect();
            if let Some(prev) = combos_seen.insert(key, r.no) {
                if !attr_names.is_empty() {
                    errors[i].push(format!("Trùng tổ hợp thuộc tính với dòng {prev}"));
                }
            }
            for (a, v) in attrs.iter_mut().zip(&values) {
                if !v.is_empty()
                    && !a
                        .values
                        .iter()
                        .any(|x| normalize_search(x) == normalize_search(v))
                {
                    a.values.push(v.clone());
                }
            }
            let price = match r.get(cols, "price") {
                "" => Decimal::ZERO,
                p => parse_money(p).unwrap_or_else(|| {
                    errors[i].push("Giá niêm yết không phải số".into());
                    Decimal::ZERO
                }),
            };
            variants.push(VariantReq {
                values,
                sku: opt(r.get(cols, "sku")),
                barcode: opt(r.get(cols, "barcode")),
                list_price: price,
                is_active: true,
                image_file_id: None,
            });
        }
        let listed = variants.len();
        // Tổ hợp không có trong file: tạo ở trạng thái Ngừng bán.
        let all_values: Vec<Vec<String>> = attrs.iter().map(|a| a.values.clone()).collect();
        for combo in variant_combinations(&all_values) {
            let key: Vec<String> = combo.iter().map(|v| normalize_search(v)).collect();
            if !combos_seen.contains_key(&key) {
                variants.push(VariantReq {
                    values: combo,
                    sku: None,
                    barcode: None,
                    list_price: Decimal::ZERO,
                    is_active: false,
                    image_file_id: None,
                });
            }
        }

        let tracking = parse_tracking(g0("tracking")).unwrap_or_else(|| {
            gerr.push(format!(
                "Theo dõi \"{}\" không hợp lệ (Không / Lô / Serial)",
                g0("tracking")
            ));
            "NONE"
        });
        let expiry = match g0("expiry_days") {
            "" => None,
            d => d.parse::<i32>().map(Some).unwrap_or_else(|_| {
                gerr.push("Cảnh báo cận date phải là số nguyên".into());
                None
            }),
        };
        let mut req = ProductReq {
            code: opt(g0("code")),
            name: g0("name").to_string(),
            category_id: resolve(&categories, g0("category"), "danh mục", &mut gerr),
            brand_id: resolve(&brands, g0("brand"), "thương hiệu", &mut gerr),
            base_unit_id: resolve(&units, g0("unit"), "ĐVT", &mut gerr),
            tracking_type: Some(tracking.to_string()),
            expiry_warning_days: expiry,
            sale_tax_rate_id: None,
            purchase_tax_rate_id: None,
            description: opt(g0("description")),
            is_active: Some(true),
            units: Vec::new(),
            attributes: attrs,
            variants,
            images: Vec::new(),
            version: None,
        };
        let base = match products::validate(&mut req) {
            Ok(b) => Some(b),
            Err(AppError::Validation(map)) => {
                for (field, msgs) in map {
                    // Lỗi của một SKU trong file gắn vào dòng đó, còn lại gắn vào dòng đầu của SP.
                    let row = field
                        .strip_prefix("variants[")
                        .and_then(|s| s.split(']').next())
                        .and_then(|s| s.parse::<usize>().ok())
                        .filter(|&v| v < listed)
                        .map(|v| group[v])
                        .unwrap_or(first);
                    errors[row].extend(msgs);
                }
                None
            }
            Err(e) => {
                gerr.extend(messages(e));
                None
            }
        };
        errors[first].extend(gerr);

        if let Some(code) = &req.code {
            codes.push((code.clone(), first));
        }
        for (v, variant) in req.variants.iter().enumerate() {
            let row = if v < listed { group[v] } else { first };
            match (&variant.sku, &req.code) {
                (Some(s), _) => skus.push((s.clone(), row)),
                // Mã SP có sẵn trong file thì biết trước SKU tự sinh.
                (None, Some(code)) => skus.push((default_sku(code, &variant.values), row)),
                (None, None) => {}
            }
        }
        if let Some(base) = base {
            ready.push((base, req));
        }
    }

    let code_list: Vec<String> = codes.iter().map(|(c, _)| c.clone()).collect();
    let used_codes = existing(&state.db, "products", "code", &code_list).await?;
    for (code, row) in &codes {
        if used_codes.contains(&code.to_lowercase()) {
            errors[*row].push(format!("Mã SP {code} đã có trong hệ thống"));
        }
    }
    let sku_list: Vec<String> = skus.iter().map(|(s, _)| s.clone()).collect();
    let used_skus = existing(&state.db, "product_variants", "sku", &sku_list).await?;
    let mut seen: HashMap<String, u32> = HashMap::new();
    for (sku, row) in &skus {
        let k = sku.to_lowercase();
        if used_skus.contains(&k) {
            errors[*row].push(format!("SKU {sku} đã có trong hệ thống"));
        } else if let Some(prev) = seen.insert(k, rows[*row].no) {
            if prev != rows[*row].no {
                errors[*row].push(format!("Trùng SKU {sku} với dòng {prev}"));
            }
        }
    }
    Ok(Checked {
        rows,
        errors,
        ready: Ready::Products(ready),
    })
}

// ---------------------------------------------------------------- tồn kho

/// Ngày dd/mm/yyyy (ô kiểu ngày cũng được đọc ra dạng này) hoặc yyyy-mm-dd.
fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%d/%m/%Y")
        .or_else(|_| NaiveDate::parse_from_str(s, "%Y-%m-%d"))
        .ok()
}

fn date_cell(s: &str, label: &str, errors: &mut Vec<String>) -> Option<NaiveDate> {
    if s.is_empty() {
        return None;
    }
    let d = parse_date(s);
    if d.is_none() {
        errors.push(format!("{label} \"{s}\" không đúng dạng dd/mm/yyyy"));
    }
    d
}

fn parse_status(s: &str) -> Option<&'static str> {
    match normalize_search(s).as_str() {
        "" | "tot" | "good" => Some("GOOD"),
        "loi" | "defective" => Some("DEFECTIVE"),
        _ => None,
    }
}

/// Serial trong một ô: cách nhau bằng dấu phẩy, chấm phẩy, khoảng trắng hoặc xuống dòng (như ô nhập serial trên form).
fn split_serials(s: &str) -> Vec<String> {
    s.split(|c: char| c == ',' || c == ';' || c.is_whitespace())
        .filter(|x| !x.is_empty())
        .map(str::to_string)
        .collect()
}

#[derive(sqlx::FromRow)]
struct SkuInfo {
    id: u64,
    sku: String,
    product_id: u64,
    tracking_type: String,
}

#[derive(sqlx::FromRow)]
struct UnitInfo {
    product_id: u64,
    unit_id: u64,
    factor: Decimal,
    is_base: bool,
    code: String,
    name: String,
}

/// SKU có trong cột `sku` của file (khoá: SKU viết thường).
async fn load_skus(
    db: &MySqlPool,
    rows: &[Row],
    cols: &[Col],
) -> ApiResult<HashMap<String, SkuInfo>> {
    let sku_list: HashSet<String> = rows
        .iter()
        .map(|r| r.get(cols, "sku").to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let mut skus: HashMap<String, SkuInfo> = HashMap::new();
    if !sku_list.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT v.id, v.sku, v.product_id, p.tracking_type FROM product_variants v
               JOIN products p ON p.id = v.product_id WHERE v.sku IN (",
        );
        let mut sep = qb.separated(", ");
        for s in sku_list {
            sep.push_bind(s);
        }
        qb.push(")");
        for v in qb.build_query_as::<SkuInfo>().fetch_all(db).await? {
            skus.insert(v.sku.to_lowercase(), v);
        }
    }
    Ok(skus)
}

/// ĐVT theo SP của các SKU.
async fn load_units(
    db: &MySqlPool,
    skus: &HashMap<String, SkuInfo>,
) -> ApiResult<HashMap<u64, Vec<UnitInfo>>> {
    let mut units: HashMap<u64, Vec<UnitInfo>> = HashMap::new();
    if !skus.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT pu.product_id, pu.unit_id, pu.factor, pu.is_base, u.code, u.name
               FROM product_units pu JOIN units u ON u.id = pu.unit_id WHERE pu.product_id IN (",
        );
        let mut sep = qb.separated(", ");
        for id in skus.values().map(|v| v.product_id).collect::<HashSet<_>>() {
            sep.push_bind(id);
        }
        qb.push(")");
        for u in qb.build_query_as::<UnitInfo>().fetch_all(db).await? {
            units.entry(u.product_id).or_default().push(u);
        }
    }
    Ok(units)
}

/// Ô ĐVT: trống → ĐVT cơ sở, còn lại khớp mã rồi đến tên (không phân biệt hoa thường / dấu).
fn find_unit<'a>(pu: &'a [UnitInfo], value: &str) -> Option<&'a UnitInfo> {
    if value.is_empty() {
        pu.iter().find(|u| u.is_base)
    } else {
        let k = normalize_search(value);
        pu.iter()
            .find(|u| normalize_search(&u.code) == k)
            .or_else(|| pu.iter().find(|u| normalize_search(&u.name) == k))
    }
}

async fn check_stock(state: &AppState, rows: Vec<Row>) -> ApiResult<Checked> {
    let cols = STOCK_COLS;
    let skus = load_skus(&state.db, &rows, cols).await?;
    // ĐVT của các SP và lô đã có của các SKU trong file.
    let units = load_units(&state.db, &skus).await?;
    let mut lots: HashMap<(u64, String), Option<NaiveDate>> = HashMap::new();
    if !skus.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT variant_id, lot_no, exp_date FROM lots WHERE variant_id IN (",
        );
        let mut sep = qb.separated(", ");
        for v in skus.values() {
            sep.push_bind(v.id);
        }
        qb.push(")");
        let rows: Vec<(u64, String, Option<NaiveDate>)> =
            qb.build_query_as().fetch_all(&state.db).await?;
        lots.extend(rows.into_iter().map(|(v, l, e)| ((v, l.to_lowercase()), e)));
    }

    let mut errors: Vec<Vec<String>> = vec![Vec::new(); rows.len()];
    let mut lines: Vec<LineReq> = Vec::with_capacity(rows.len());
    let mut serial_seen: HashMap<(u64, String), u32> = HashMap::new();
    // Lô trong file (SKU, số lô) → (hạn dùng đầu tiên gặp, dòng của hạn dùng đó).
    let mut lot_seen: HashMap<(u64, String), (Option<NaiveDate>, u32)> = HashMap::new();
    for (i, r) in rows.iter().enumerate() {
        let e = &mut errors[i];
        let g = |k: &str| r.get(cols, k);
        let Some(v) = skus.get(&g("sku").to_lowercase()) else {
            e.push(if g("sku").is_empty() {
                "Nhập SKU".into()
            } else {
                format!("Không tìm thấy SKU \"{}\"", g("sku"))
            });
            continue;
        };
        let pu = units.get(&v.product_id).map(Vec::as_slice).unwrap_or(&[]);
        let unit = find_unit(pu, g("unit"));
        if unit.is_none() {
            e.push(format!(
                "ĐVT \"{}\" không phải ĐVT của SP {}",
                g("unit"),
                v.sku
            ));
        }
        let qty = match parse_money(g("qty")) {
            Some(q) if q > Decimal::ZERO => q,
            _ => {
                e.push("Số lượng phải là số lớn hơn 0".into());
                Decimal::ZERO
            }
        };
        let price = match parse_money(g("unit_price")) {
            Some(p) if !p.is_sign_negative() => p,
            _ => {
                e.push("Đơn giá nhập phải là số không âm (hàng không có giá vốn ghi 0)".into());
                Decimal::ZERO
            }
        };
        let mfg = date_cell(g("mfg_date"), "Ngày sản xuất", e);
        let exp = date_cell(g("exp_date"), "Hạn dùng", e);
        let status = parse_status(g("status")).unwrap_or_else(|| {
            e.push(format!(
                "Tình trạng \"{}\" không hợp lệ (Tốt / Lỗi)",
                g("status")
            ));
            "GOOD"
        });
        let lot_no = opt(g("lot_no"));
        let serials = split_serials(g("serials"));
        let tracking = v.tracking_type.as_str();

        if tracking == "LOT" {
            match &lot_no {
                None => e.push(format!("SKU {} theo dõi lô: nhập số lô", v.sku)),
                Some(l) if l.chars().count() > 64 => e.push("Số lô tối đa 64 ký tự".into()),
                Some(l) => {
                    let key = (v.id, l.to_lowercase());
                    if let (Some(Some(saved)), Some(new)) = (lots.get(&key), exp) {
                        if *saved != new {
                            e.push(format!(
                                "Lô {l} đã có với hạn dùng {}",
                                saved.format("%d/%m/%Y")
                            ));
                        }
                    }
                    let seen = lot_seen.entry(key).or_insert((None, r.no));
                    match (seen.0, exp) {
                        (Some(a), Some(b)) if a != b => {
                            e.push(format!("Lô {l} khác hạn dùng với dòng {}", seen.1))
                        }
                        (None, Some(b)) => *seen = (Some(b), r.no),
                        _ => {}
                    }
                }
            }
        } else if lot_no.is_some() || mfg.is_some() || exp.is_some() {
            e.push(format!(
                "SKU {} không theo dõi lô, bỏ trống số lô, ngày sản xuất, hạn dùng",
                v.sku
            ));
        }

        if tracking == "SERIAL" {
            if let Some(u) = unit {
                let base = (qty * u.factor).round_dp(4);
                if !base.fract().is_zero() || Decimal::from(serials.len()) != base {
                    e.push(format!(
                        "SKU {} theo dõi serial: cần đúng {} số serial, dòng này có {}",
                        v.sku,
                        base.normalize(),
                        serials.len()
                    ));
                }
            }
            for s in &serials {
                if s.chars().count() > 128 {
                    e.push(format!("Serial {s} dài quá 128 ký tự"));
                } else if let Some(prev) = serial_seen.insert((v.id, s.to_lowercase()), r.no) {
                    e.push(format!("Serial {s} trùng với dòng {prev}"));
                }
            }
        } else if !serials.is_empty() {
            e.push(format!(
                "SKU {} không theo dõi serial, bỏ trống cột Serial",
                v.sku
            ));
        }

        if let Some(u) = unit {
            lines.push(LineReq {
                variant_id: v.id,
                unit_id: u.unit_id,
                qty,
                lot_id: None,
                lot_no,
                mfg_date: mfg,
                exp_date: exp,
                serial_nos: serials,
                unit_price: Some(price),
                stock_status: Some(status.into()),
                note: opt(g("note")),
                source_line_id: None,
            });
        }
    }
    Ok(Checked {
        rows,
        errors,
        ready: Ready::Stock(lines),
    })
}

// ---------------------------------------------------------------- bảng giá

async fn check_prices(state: &AppState, rows: Vec<Row>) -> ApiResult<Checked> {
    let cols = PRICE_COLS;
    let skus = load_skus(&state.db, &rows, cols).await?;
    let units = load_units(&state.db, &skus).await?;
    let mut errors: Vec<Vec<String>> = vec![Vec::new(); rows.len()];
    let mut items: Vec<(u64, u64, Decimal)> = Vec::with_capacity(rows.len());
    // (SKU, ĐVT) → dòng đầu tiên gặp.
    let mut seen: HashMap<(u64, u64), u32> = HashMap::new();
    for (i, r) in rows.iter().enumerate() {
        let e = &mut errors[i];
        let g = |k: &str| r.get(cols, k);
        let price = match parse_money(g("price")) {
            Some(p) if !p.is_sign_negative() => Some(p),
            _ => {
                e.push("Giá bán phải là số không âm".into());
                None
            }
        };
        let Some(v) = skus.get(&g("sku").to_lowercase()) else {
            e.push(if g("sku").is_empty() {
                "Nhập SKU".into()
            } else {
                format!("Không tìm thấy SKU \"{}\"", g("sku"))
            });
            continue;
        };
        let pu = units.get(&v.product_id).map(Vec::as_slice).unwrap_or(&[]);
        let Some(u) = find_unit(pu, g("unit")) else {
            e.push(format!(
                "ĐVT \"{}\" không phải ĐVT của SP {}",
                g("unit"),
                v.sku
            ));
            continue;
        };
        if let Some(prev) = seen.insert((v.id, u.unit_id), r.no) {
            e.push(format!(
                "SKU {} ĐVT {} trùng với dòng {prev}",
                v.sku, u.name
            ));
        }
        if let Some(p) = price {
            items.push((v.id, u.unit_id, p));
        }
    }
    Ok(Checked {
        rows,
        errors,
        ready: Ready::Prices(items),
    })
}

// ---------------------------------------------------------------- công nợ đầu kỳ

/// Số tiền có thể âm: `-1.500.000` hoặc kiểu kế toán `(1.500.000)`.
fn parse_signed_money(s: &str) -> Option<Decimal> {
    let s = s.trim();
    if let Some(inner) = s.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        return parse_money(inner).map(|v| -v);
    }
    match s.strip_prefix('-') {
        Some(rest) if !rest.starts_with('-') => parse_money(rest).map(|v| -v),
        Some(_) => None,
        None => parse_money(s),
    }
}

/// Ô đối tác → (mã viết thường, SĐT chuẩn hoá như form đối tác, kể cả SĐT bị Excel bỏ số 0 đầu).
fn partner_keys(s: &str) -> (String, Option<String>) {
    (s.to_lowercase(), normalize_phone(&fix_phone(s)))
}

#[derive(sqlx::FromRow)]
struct PartnerInfo {
    id: u64,
    code: String,
    phone: Option<String>,
    is_supplier: bool,
    owner_user_id: Option<u64>,
}

async fn check_debts(
    state: &AppState,
    user: &AuthUser,
    side: &'static str,
    rows: Vec<Row>,
) -> ApiResult<Checked> {
    let cols = DEBT_COLS;
    let values: HashSet<String> = rows
        .iter()
        .map(|r| r.get(cols, "partner").to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let mut found: Vec<PartnerInfo> = Vec::new();
    if !values.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT id, code, phone, is_supplier, owner_user_id FROM partners WHERE code IN (",
        );
        let mut sep = qb.separated(", ");
        for v in &values {
            sep.push_bind(v.clone());
        }
        let phones: Vec<String> = values.iter().filter_map(|v| partner_keys(v).1).collect();
        if !phones.is_empty() {
            qb.push(") OR phone IN (");
            let mut sep = qb.separated(", ");
            for p in phones {
                sep.push_bind(p);
            }
        }
        qb.push(")");
        found = qb.build_query_as().fetch_all(&state.db).await?;
    }
    let by_code: HashMap<String, &PartnerInfo> =
        found.iter().map(|p| (p.code.to_lowercase(), p)).collect();
    let by_phone: HashMap<&str, &PartnerInfo> = found
        .iter()
        .filter_map(|p| p.phone.as_deref().map(|ph| (ph, p)))
        .collect();
    // Số dư đầu kỳ đã ghi của các đối tác trong file, để chặn import lại cùng file (công nợ đầu kỳ nhân đôi).
    // Trong một file nhiều dòng giống nhau vẫn hợp lệ (nhiều hoá đơn), chỉ so với dòng đã có trong sổ.
    let mut existing: HashSet<(u64, NaiveDate, Decimal, Decimal, String)> = HashSet::new();
    if !found.is_empty() {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT partner_id, doc_date, debit, credit, COALESCE(description, '') FROM debt_entries
              WHERE doc_type = 'OPENING' AND side = ",
        );
        qb.push_bind(side).push(" AND partner_id IN (");
        let mut sep = qb.separated(", ");
        for p in &found {
            sep.push_bind(p.id);
        }
        qb.push(")");
        existing = qb.build_query_as().fetch_all(&state.db).await?.into_iter().collect();
    }

    let mut errors: Vec<Vec<String>> = vec![Vec::new(); rows.len()];
    let mut ready: Vec<OpeningReq> = Vec::with_capacity(rows.len());
    for (i, r) in rows.iter().enumerate() {
        let e = &mut errors[i];
        let g = |k: &str| r.get(cols, k);
        let (code, phone) = partner_keys(g("partner"));
        // Ô khớp cả mã lẫn SĐT của hai đối tác khác nhau thì lấy theo mã.
        let partner = by_code
            .get(&code)
            .or_else(|| phone.as_deref().and_then(|ph| by_phone.get(ph)))
            .copied();
        match partner {
            None if g("partner").is_empty() => e.push("Nhập mã hoặc SĐT đối tác".into()),
            None => e.push(format!("Không tìm thấy đối tác \"{}\"", g("partner"))),
            Some(p) if side == "AP" && !p.is_supplier => {
                e.push(format!("Đối tác {} không phải nhà cung cấp", p.code))
            }
            Some(p)
                if side == "AR"
                    && user.authz.data_scope == DataScope::Own
                    && p.owner_user_id != Some(user.id) =>
            {
                e.push(format!("Khách hàng {} không do bạn phụ trách", p.code))
            }
            Some(_) => {}
        }
        let amount = match parse_signed_money(g("amount")) {
            Some(a) if !a.round_dp(0).is_zero() => a,
            _ => {
                e.push("Số dư phải là số khác 0".into());
                Decimal::ZERO
            }
        };
        if g("doc_date").is_empty() {
            e.push("Nhập ngày số dư".into());
        }
        let doc_date = date_cell(g("doc_date"), "Ngày số dư", e);
        let due_date = date_cell(g("due_date"), "Hạn thanh toán", e);
        if let (Some(p), Some(doc_date)) = (partner, doc_date) {
            let req = OpeningReq {
                side: side.into(),
                partner_id: p.id,
                amount,
                doc_date,
                due_date,
                description: opt(g("description")),
            };
            let (debit, credit, description) = debts::opening_entry(side, &req);
            if !amount.is_zero() && existing.contains(&(p.id, doc_date, debit, credit, description)) {
                e.push(format!(
                    "Đối tác {} đã có số dư đầu kỳ y hệt dòng này (ngày, số tiền, diễn giải); file có thể đã được import",
                    p.code
                ));
            }
            ready.push(req);
        }
    }
    Ok(Checked {
        rows,
        errors,
        ready: Ready::Debts(ready),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(no: u32, pairs: &[(&str, &str)]) -> Row {
        let cells = PRODUCT_COLS
            .iter()
            .map(|c| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == c.key)
                    .map(|(_, v)| v.to_string())
                    .unwrap_or_default()
            })
            .collect();
        Row { no, cells }
    }

    #[test]
    fn money() {
        assert_eq!(parse_money("1500000"), Some(Decimal::from(1_500_000)));
        assert_eq!(parse_money("1.500.000"), Some(Decimal::from(1_500_000)));
        assert_eq!(parse_money("1,500,000"), Some(Decimal::from(1_500_000)));
        assert_eq!(parse_money("1 500 000"), Some(Decimal::from(1_500_000)));
        assert_eq!(parse_money("12.5"), Some(Decimal::new(125, 1)));
        assert_eq!(parse_money("1.50.000"), None);
        assert_eq!(parse_money("abc"), None);
    }

    #[test]
    fn phone_lost_leading_zero() {
        assert_eq!(fix_phone("901234567"), "0901234567");
        assert_eq!(fix_phone("0901234567"), "0901234567");
        assert_eq!(fix_phone("+84 901 234 567"), "+84 901 234 567");
    }

    #[test]
    fn tracking() {
        assert_eq!(parse_tracking(""), Some("NONE"));
        assert_eq!(parse_tracking("Không"), Some("NONE"));
        assert_eq!(parse_tracking("Lô"), Some("LOT"));
        assert_eq!(parse_tracking("serial"), Some("SERIAL"));
        assert_eq!(parse_tracking("abc"), None);
    }

    #[test]
    fn cells() {
        assert_eq!(cell_text(&Data::Float(901234567.0)), "901234567");
        assert_eq!(cell_text(&Data::Float(12.5)), "12.5");
        assert_eq!(cell_text(&Data::String("  Áo  ".into())), "Áo");
        assert_eq!(cell_text(&Data::Empty), "");
        let date =
            calamine::ExcelDateTime::new(46368.0, calamine::ExcelDateTimeType::DateTime, false);
        assert_eq!(cell_text(&Data::DateTime(date)), "12/12/2026");
    }

    #[test]
    fn dates() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 12);
        assert_eq!(parse_date("12/12/2026"), d);
        assert_eq!(parse_date("2026-12-12"), d);
        assert_eq!(parse_date("1/2/2027"), NaiveDate::from_ymd_opt(2027, 2, 1));
        assert_eq!(parse_date("31/02/2026"), None);
        assert_eq!(parse_date("12.12.2026"), None);
    }

    #[test]
    fn signed_money() {
        assert_eq!(
            parse_signed_money("1.500.000"),
            Some(Decimal::from(1_500_000))
        );
        assert_eq!(
            parse_signed_money("-1.500.000"),
            Some(Decimal::from(-1_500_000))
        );
        assert_eq!(
            parse_signed_money("(250000)"),
            Some(Decimal::from(-250_000))
        );
        assert_eq!(parse_signed_money("--5"), None);
        assert_eq!(parse_signed_money(""), None);
    }

    #[test]
    fn partner_cell() {
        assert_eq!(partner_keys("KH001"), ("kh001".to_string(), None));
        assert_eq!(partner_keys("901234567").1.as_deref(), Some("0901234567"));
        assert_eq!(partner_keys("0901234567").1.as_deref(), Some("0901234567"));
    }

    #[test]
    fn stock_status() {
        assert_eq!(parse_status(""), Some("GOOD"));
        assert_eq!(parse_status("Tốt"), Some("GOOD"));
        assert_eq!(parse_status("lỗi"), Some("DEFECTIVE"));
        assert_eq!(parse_status("hỏng"), None);
    }

    #[test]
    fn serials() {
        assert_eq!(
            split_serials("SN1, SN2;SN3\nSN4  SN5"),
            vec!["SN1", "SN2", "SN3", "SN4", "SN5"]
        );
        assert!(split_serials(" , ").is_empty());
    }

    #[test]
    fn unit_cell() {
        let u = |id: u64, code: &str, name: &str, is_base: bool| UnitInfo {
            product_id: 1,
            unit_id: id,
            factor: Decimal::ONE,
            is_base,
            code: code.into(),
            name: name.into(),
        };
        let pu = vec![u(1, "CAI", "Cái", true), u(2, "HOP", "Hộp", false)];
        assert_eq!(find_unit(&pu, "").map(|x| x.unit_id), Some(1));
        assert_eq!(find_unit(&pu, "hop").map(|x| x.unit_id), Some(2));
        assert_eq!(find_unit(&pu, "Hộp").map(|x| x.unit_id), Some(2));
        assert!(find_unit(&pu, "Thùng").is_none());
    }

    #[test]
    fn headers_ignore_star_case_and_accents() {
        assert_eq!(header_key("Tên SP *"), header_key("ten sp"));
        assert_eq!(header_key("ĐVT cơ sở*"), header_key("DVT CO SO"));
    }

    #[test]
    fn groups_by_code_then_name() {
        let rows = vec![
            row(2, &[("code", "SP1"), ("name", "Áo")]),
            row(3, &[("code", "sp1")]),
            row(4, &[("name", "Quần")]),
            row(5, &[("name", "quan")]),
            row(6, &[("code", "SP2"), ("name", "Quần")]),
        ];
        assert_eq!(group_rows(&rows), vec![vec![0, 1], vec![2, 3], vec![4]]);
    }

    /// Khoá kiểm trùng số dư đầu kỳ: số tiền đọc từ CSDL (2 chữ số lẻ) phải khớp số đã làm tròn đồng khi import.
    #[test]
    fn opening_duplicate_key() {
        let date = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        let req = |amount: &str, description: Option<&str>| OpeningReq {
            side: "AR".into(),
            partner_id: 7,
            amount: Decimal::from_str(amount).unwrap(),
            doc_date: date,
            due_date: None,
            description: description.map(str::to_string),
        };
        let stored: HashSet<(u64, NaiveDate, Decimal, Decimal, String)> = [
            (7, date, Decimal::new(150_000_000, 2), Decimal::new(0, 2), "Số dư công nợ đầu kỳ".to_string()),
            (7, date, Decimal::new(0, 2), Decimal::new(20_000, 2), "KH trả trước".to_string()),
        ]
        .into();
        let key = |r: &OpeningReq| {
            let (d, c, s) = debts::opening_entry("AR", r);
            (7, date, d, c, s)
        };
        assert!(stored.contains(&key(&req("1500000.4", None))));
        assert!(stored.contains(&key(&req("-200", Some("KH trả trước")))));
        // Khác diễn giải / số tiền / dấu thì không coi là trùng.
        assert!(!stored.contains(&key(&req("1500000", Some("HĐ 001")))));
        assert!(!stored.contains(&key(&req("200", Some("KH trả trước")))));
    }

    #[test]
    fn template_builds() {
        for kind in [
            ImportKind::Customer,
            ImportKind::Supplier,
            ImportKind::Product,
            ImportKind::StockReceipt,
            ImportKind::DebtReceivable,
            ImportKind::DebtPayable,
            ImportKind::PriceList,
        ] {
            let bytes = build_template(kind).unwrap();
            let rows = read_rows(&bytes, kind.columns());
            // File mẫu chỉ có tiêu đề: đọc được tiêu đề, báo không có dòng dữ liệu.
            assert!(
                matches!(rows, Err(AppError::Validation(m)) if m["file"][0].contains("không có dòng dữ liệu"))
            );
        }
    }
}
