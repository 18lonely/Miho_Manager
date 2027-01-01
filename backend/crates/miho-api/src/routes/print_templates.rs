//! Mẫu in chứng từ xếp theo khối (§5.15, UC-SYS-09).
//!
//! - Mẫu gốc của từng loại phiếu nằm trong giao diện (`frontend/src/print/catalog.ts`); CSDL chỉ lưu mẫu người dùng tự chỉnh.
//!   Mỗi loại nhiều mẫu, tối đa một mẫu mặc định; không có mẫu mặc định thì nút In dùng mẫu gốc.
//! - Trang in dựng ở trình duyệt. API chỉ nhận đúng cấu trúc `Layout` bên dưới (khớp `print/layout.ts`), trường lạ bị chặn.
//! - Lấy mẫu để in (`/active`) chỉ cần đăng nhập: ai in được chứng từ thì cần mẫu, quyền in kiểm ở màn chứng từ.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::types::Json as SqlJson;
use sqlx::{MySql, Transaction};

use crate::auth::AuthUser;
use crate::common::{log_change, require_version};
use crate::error::ApiResult;
use crate::state::AppState;

type Tx<'a> = Transaction<'a, MySql>;

/// Loại phiếu có mẫu in; khớp `DocType` trong `print/catalog.ts`.
const DOC_TYPES: [&str; 9] = [
    "SALES_ORDER",
    "DELIVERY_NOTE",
    "SALES_BILL",
    "PURCHASE_ORDER",
    "STOCK_RECEIPT",
    "STOCK_ISSUE",
    "CASH_RECEIPT",
    "CASH_PAYMENT",
    "CASH_TRANSFER",
];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/active", get(active))
        .route("/{id}", put(update).delete(remove))
        .route("/{id}/default", post(set_default))
        .route("/reset-default", post(reset_default))
}

// ---------------------------------------------------------------- cấu trúc mẫu

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Font {
    Sans,
    Serif,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Orientation {
    Portrait,
    Landscape,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Align {
    Left,
    Center,
    Right,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum LineStyle {
    Table,
    Bill,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct FieldItem {
    label: String,
    value: String,
    full: bool,
    hide_empty: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct ColumnItem {
    key: String,
    label: String,
    visible: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct TotalItem {
    key: String,
    label: String,
    visible: bool,
    bold: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct SignItem {
    title: String,
    note: String,
    name: String,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Block {
    Company {
        id: String,
        name: String,
        visible: bool,
        show_logo: bool,
        show_address: bool,
        show_tax_code: bool,
        show_phone: bool,
        show_email: bool,
        logo_height: f64,
        right_text: String,
    },
    Text {
        id: String,
        name: String,
        visible: bool,
        text: String,
        align: Align,
        size: u32,
        bold: bool,
        italic: bool,
        hide_empty: bool,
    },
    Fields {
        id: String,
        name: String,
        visible: bool,
        columns: u32,
        items: Vec<FieldItem>,
    },
    Lines {
        id: String,
        name: String,
        visible: bool,
        style: LineStyle,
        show_detail: bool,
        columns: Vec<ColumnItem>,
    },
    Totals {
        id: String,
        name: String,
        visible: bool,
        rows: Vec<TotalItem>,
    },
    Sign {
        id: String,
        name: String,
        visible: bool,
        items: Vec<SignItem>,
        space: f64,
    },
    Divider {
        id: String,
        name: String,
        visible: bool,
    },
}

impl Block {
    /// Số phần tử con và các số đo của khối nằm trong giới hạn in được.
    fn is_valid(&self) -> bool {
        match self {
            Self::Company { logo_height, .. } => (5.0..=60.0).contains(logo_height),
            Self::Text { size, .. } => *size == 0 || (6..=60).contains(size),
            Self::Fields { columns, items, .. } => (1..=2).contains(columns) && items.len() <= 40,
            Self::Lines { columns, .. } => columns.len() <= 30,
            Self::Totals { rows, .. } => rows.len() <= 30,
            Self::Sign { items, space, .. } => items.len() <= 6 && (0.0..=60.0).contains(space),
            Self::Divider { .. } => true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct Layout {
    font: Font,
    font_size: u32,
    margin: f64,
    orientation: Orientation,
    blocks: Vec<Block>,
}

/// Dung lượng tối đa của một mẫu (byte JSON); mẫu gốc lớn nhất khoảng 4 KB.
const MAX_LAYOUT: usize = 60_000;

fn parse_layout(v: Value) -> Result<Layout, AppError> {
    let bad = |msg: &str| AppError::field("layout", msg);
    let layout: Layout = serde_json::from_value(v).map_err(|e| bad(&format!("Mẫu in không đúng cấu trúc: {e}")))?;
    if !(8..=24).contains(&layout.font_size) || !(0.0..=40.0).contains(&layout.margin) {
        return Err(bad("Cỡ chữ từ 8 đến 24, lề giấy từ 0 đến 40 mm"));
    }
    if layout.blocks.is_empty() || layout.blocks.len() > 40 {
        return Err(bad("Mẫu in cần từ 1 đến 40 khối"));
    }
    if !layout.blocks.iter().all(Block::is_valid) {
        return Err(bad("Có khối vượt giới hạn: logo 5-60 mm, chữ 6-60, tối đa 40 dòng thông tin và 6 chữ ký"));
    }
    if serde_json::to_string(&layout).map_or(true, |s| s.len() > MAX_LAYOUT) {
        return Err(bad("Mẫu in quá dài, hãy rút bớt chữ"));
    }
    Ok(layout)
}

fn check_doc_type(doc_type: &str) -> Result<(), AppError> {
    if !DOC_TYPES.contains(&doc_type) {
        return Err(AppError::field("doc_type", "Loại phiếu không hợp lệ"));
    }
    Ok(())
}

// ---------------------------------------------------------------- API

#[derive(Serialize, sqlx::FromRow, Clone)]
struct Row {
    id: u64,
    doc_type: String,
    name: String,
    paper_size: String,
    layout: SqlJson<Value>,
    is_default: bool,
    version: u32,
    updated_at: DateTime<Utc>,
}

const SELECT: &str =
    "SELECT id, doc_type, name, paper_size, layout, is_default, version, updated_at FROM print_templates";

#[derive(Deserialize)]
struct TypeQuery {
    doc_type: String,
}

async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("admin.print_template.view")?;
    let items: Vec<Row> = sqlx::query_as(&format!("{SELECT} ORDER BY doc_type, name, id")).fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": items })))
}

/// Mẫu mặc định của loại phiếu; null = dùng mẫu gốc.
async fn active(State(state): State<AppState>, _user: AuthUser, Query(q): Query<TypeQuery>) -> ApiResult<Json<Value>> {
    check_doc_type(&q.doc_type)?;
    let row: Option<Row> =
        sqlx::query_as(&format!("{SELECT} WHERE doc_type = ? AND is_default = 1 ORDER BY id LIMIT 1"))
            .bind(&q.doc_type)
            .fetch_optional(&state.db)
            .await?;
    Ok(Json(json!(row.map(|r| json!({ "id": r.id, "name": r.name, "paper_size": r.paper_size, "layout": r.layout })))))
}

#[derive(Deserialize)]
struct SaveReq {
    doc_type: String,
    name: String,
    paper_size: String,
    layout: Value,
    version: Option<u32>,
}

/// Kiểm tên, khổ giấy, cấu trúc; trả tên đã cắt khoảng trắng và mẫu đã chuẩn hoá.
fn validate(req: SaveReq) -> Result<(String, Layout), AppError> {
    check_doc_type(&req.doc_type)?;
    let name = req.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 255 {
        return Err(AppError::field("name", "Tên mẫu bắt buộc, tối đa 255 ký tự"));
    }
    if !["A4", "A5", "K80"].contains(&req.paper_size.as_str()) {
        return Err(AppError::field("paper_size", "Khổ giấy phải là A4, A5 hoặc K80"));
    }
    Ok((name, parse_layout(req.layout)?))
}

/// Tên không trùng trong cùng loại phiếu (để chọn đúng mẫu trong danh sách).
async fn check_name(tx: &mut Tx<'_>, doc_type: &str, name: &str, except: u64) -> ApiResult<()> {
    let (used,): (bool,) =
        sqlx::query_as("SELECT EXISTS(SELECT 1 FROM print_templates WHERE doc_type = ? AND name = ? AND id <> ?)")
            .bind(doc_type)
            .bind(name)
            .bind(except)
            .fetch_one(&mut **tx)
            .await?;
    if used {
        return Err(AppError::field("name", "Đã có mẫu cùng tên cho loại phiếu này").into());
    }
    Ok(())
}

async fn lock(tx: &mut Tx<'_>, id: u64) -> ApiResult<Row> {
    sqlx::query_as(&format!("{SELECT} WHERE id = ? FOR UPDATE"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy mẫu in".into()).into())
}

async fn log(
    tx: &mut Tx<'_>,
    user: &AuthUser,
    action: &str,
    id: u64,
    name: &str,
    change: [Option<Value>; 2],
) -> sqlx::Result<()> {
    let [before, after] = change;
    log_change(&mut **tx, &user.actor, action, "admin", "print_template", id, Some(name), before, after).await
}

async fn create(State(state): State<AppState>, user: AuthUser, Json(req): Json<SaveReq>) -> ApiResult<Json<Row>> {
    user.require("admin.print_template.create")?;
    let (doc_type, paper) = (req.doc_type.clone(), req.paper_size.clone());
    let (name, layout) = validate(req)?;
    let mut tx = state.db.begin().await?;
    check_name(&mut tx, &doc_type, &name, 0).await?;
    let id = sqlx::query("INSERT INTO print_templates (doc_type, name, paper_size, layout) VALUES (?, ?, ?, ?)")
        .bind(&doc_type)
        .bind(&name)
        .bind(&paper)
        .bind(SqlJson(&layout))
        .execute(&mut *tx)
        .await?
        .last_insert_id();
    let row = lock(&mut tx, id).await?;
    log(&mut tx, &user, "CREATE", id, &name, [None, Some(json!(row))]).await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// Sửa tên, khổ giấy, bố cục; loại phiếu giữ nguyên.
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Json(req): Json<SaveReq>,
) -> ApiResult<Json<Row>> {
    user.require("admin.print_template.update")?;
    let version = require_version(req.version)?;
    let paper = req.paper_size.clone();
    let (name, layout) = validate(req)?;
    let mut tx = state.db.begin().await?;
    let before = lock(&mut tx, id).await?;
    if before.version != version {
        return Err(AppError::Conflict("Mẫu in đã được người khác sửa, vui lòng tải lại".into()).into());
    }
    check_name(&mut tx, &before.doc_type, &name, id).await?;
    sqlx::query("UPDATE print_templates SET name = ?, paper_size = ?, layout = ?, version = version + 1 WHERE id = ?")
        .bind(&name)
        .bind(&paper)
        .bind(SqlJson(&layout))
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let row = lock(&mut tx, id).await?;
    log(&mut tx, &user, "UPDATE", id, &name, [Some(json!(before)), Some(json!(row))]).await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// Xoá mẫu; xoá mẫu đang mặc định thì loại phiếu đó quay về mẫu gốc.
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("admin.print_template.delete")?;
    let mut tx = state.db.begin().await?;
    let before = lock(&mut tx, id).await?;
    sqlx::query("DELETE FROM print_templates WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log(&mut tx, &user, "DELETE", id, &before.name, [Some(json!(before)), None]).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// Khoá mọi mẫu của loại phiếu (theo thứ tự id) rồi bỏ mặc định: hai người cùng đặt thì vẫn chỉ còn một mẫu mặc định.
async fn clear_default(tx: &mut Tx<'_>, doc_type: &str) -> ApiResult<()> {
    sqlx::query("SELECT id FROM print_templates WHERE doc_type = ? ORDER BY id FOR UPDATE")
        .bind(doc_type)
        .fetch_all(&mut **tx)
        .await?;
    sqlx::query("UPDATE print_templates SET is_default = 0 WHERE doc_type = ? AND is_default = 1")
        .bind(doc_type)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn set_default(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("admin.print_template.update")?;
    let doc_type: Option<(String,)> =
        sqlx::query_as("SELECT doc_type FROM print_templates WHERE id = ?").bind(id).fetch_optional(&state.db).await?;
    let (doc_type,) = doc_type.ok_or_else(|| AppError::NotFound("Không tìm thấy mẫu in".into()))?;
    let mut tx = state.db.begin().await?;
    clear_default(&mut tx, &doc_type).await?;
    let row = lock(&mut tx, id).await?;
    sqlx::query("UPDATE print_templates SET is_default = 1 WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log(&mut tx, &user, "SET_DEFAULT", id, &row.name, [None, Some(json!({ "doc_type": doc_type }))]).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// Quay về in bằng mẫu gốc; các mẫu đã lưu vẫn giữ.
async fn reset_default(
    State(state): State<AppState>,
    user: AuthUser,
    Json(q): Json<TypeQuery>,
) -> ApiResult<Json<Value>> {
    user.require("admin.print_template.update")?;
    check_doc_type(&q.doc_type)?;
    let mut tx = state.db.begin().await?;
    clear_default(&mut tx, &q.doc_type).await?;
    log(&mut tx, &user, "RESET_DEFAULT", 0, &q.doc_type, [None, None]).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layout(blocks: Value) -> Value {
        json!({ "font": "sans", "font_size": 13, "margin": 12, "orientation": "portrait", "blocks": blocks })
    }

    fn sign(count: usize) -> Value {
        let items = vec![json!({ "title": "A", "note": "", "name": "" }); count];
        json!({ "id": "s", "name": "Chữ ký", "visible": true, "type": "sign", "space": 18, "items": items })
    }

    #[test]
    fn accepts_known_blocks_and_round_trips() {
        let v = layout(json!([
            { "id": "t", "name": "Tiêu đề", "visible": true, "type": "text", "text": "{so_phieu}", "align": "center", "size": 20,
              "bold": true, "italic": false, "hide_empty": false },
            { "id": "l", "name": "Bảng hàng", "visible": true, "type": "lines", "style": "table", "show_detail": true,
              "columns": [{ "key": "sku", "label": "SKU", "visible": false }] },
            sign(2),
            { "id": "d", "name": "Đường kẻ", "visible": true, "type": "divider" }
        ]));
        let parsed = parse_layout(v).unwrap();
        assert_eq!(parsed.blocks.len(), 4);
        assert_eq!(parse_layout(json!(parsed)).unwrap(), parsed);
    }

    #[test]
    fn rejects_bad_layouts() {
        let bad = |v: Value| parse_layout(v).is_err();
        assert!(bad(layout(json!([]))));
        assert!(bad(layout(json!([{ "id": "x", "name": "", "visible": true, "type": "script" }]))));
        assert!(bad(layout(json!([{ "id": "x", "name": "", "visible": true, "type": "divider", "html": "<b>" }]))));
        assert!(bad(layout(json!([sign(7)]))));
        let mut big = layout(json!([sign(1)]));
        big["font_size"] = json!(200);
        assert!(bad(big));
        let long = "a".repeat(MAX_LAYOUT);
        assert!(bad(layout(json!([{ "id": long, "name": "", "visible": true, "type": "divider" }]))));
    }
}
