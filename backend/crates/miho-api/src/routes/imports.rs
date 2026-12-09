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

use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::str::FromStr;

use axum::extract::{Multipart, Path, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use calamine::{open_workbook_from_rs, Data, Reader, Xlsx};
use miho_core::product::{default_sku, variant_combinations};
use miho_core::text::normalize_search;
use miho_core::AppError;
use rust_decimal::Decimal;
use rust_xlsxwriter::{Format, Workbook};
use serde::{Deserialize, Serialize};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::middleware::hit;
use crate::routes::partners::{self, own_only, Kind, PartnerReq};
use crate::routes::products::{self, AttrReq, ProductReq, VariantReq};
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
}

impl ImportKind {
    fn perm(self) -> &'static str {
        match self {
            Self::Customer => "partner.customer.create",
            Self::Supplier => "partner.supplier.create",
            Self::Product => "product.product.create",
        }
    }

    fn columns(self) -> &'static [Col] {
        match self {
            Self::Customer => CUSTOMER_COLS,
            Self::Supplier => SUPPLIER_COLS,
            Self::Product => PRODUCT_COLS,
        }
    }

    fn file_name(self) -> &'static str {
        match self {
            Self::Customer => "mau-import-khach-hang.xlsx",
            Self::Supplier => "mau-import-nha-cung-cap.xlsx",
            Self::Product => "mau-import-san-pham.xlsx",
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

// ---------------------------------------------------------------- file mẫu

async fn template(user: AuthUser, Path(kind): Path<ImportKind>) -> ApiResult<Response> {
    user.require(kind.perm())?;
    let bytes = build_template(kind.columns())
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
fn build_template(cols: &[Col]) -> Result<Vec<u8>, rust_xlsxwriter::XlsxError> {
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
    guide.write_string(last + 1, 0, "Import chỉ thêm mới: mã / SĐT / SKU đã có trong hệ thống sẽ báo lỗi. Còn dòng lỗi thì không ghi dòng nào.")?;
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
}

/// Kết quả kiểm tra: lỗi theo từng dòng và bản ghi sẵn sàng ghi (chỉ dùng khi không còn lỗi).
enum Ready {
    Partners(Kind, Vec<partners::Clean>),
    Products(Vec<(u64, ProductReq)>),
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

async fn commit(
    State(state): State<AppState>,
    user: AuthUser,
    Path(kind): Path<ImportKind>,
    mp: Multipart,
) -> ApiResult<Json<Preview>> {
    user.require(kind.perm())?;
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
    };
    tx.commit().await?;
    // Trả lại đúng số bản ghi đã tạo (phần bản ghi sẵn sàng đã dùng hết ở trên).
    let mut p = checked.preview(kind.columns(), created);
    p.records = created;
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

    #[test]
    fn template_builds() {
        for kind in [
            ImportKind::Customer,
            ImportKind::Supplier,
            ImportKind::Product,
        ] {
            let bytes = build_template(kind.columns()).unwrap();
            let rows = read_rows(&bytes, kind.columns());
            // File mẫu chỉ có tiêu đề: đọc được tiêu đề, báo không có dòng dữ liệu.
            assert!(
                matches!(rows, Err(AppError::Validation(m)) if m["file"][0].contains("không có dòng dữ liệu"))
            );
        }
    }
}
