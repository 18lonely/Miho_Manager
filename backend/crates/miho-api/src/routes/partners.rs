//! Đối tác: khách hàng, nhà cung cấp, ĐVVC & sàn thu hộ dùng chung bảng `partners`,
//! mỗi loại một màn hình và một nhóm quyền riêng (`kind` trên query string).
//!
//! - SĐT chuẩn hoá (+84 → 0) rồi mới so trùng; mỗi SĐT chỉ thuộc một đối tác.
//! - Phạm vi `Own`: màn khách hàng chỉ thấy KH mình phụ trách, KH tạo mới tự gán cho mình.
//! - Một đối tác có thể vừa là KH vừa là NCC; thêm/bỏ vai trò khác cần quyền của vai trò đó.

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::sequence::next_number;
use miho_core::text::{is_valid_tax_code, normalize_phone, normalize_search};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder, Transaction};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, log_change, non_empty, require_version, Page, PageQuery};
use crate::error::ApiResult;
use crate::routes::list_export::{self, num, opt, Line, EXPORT_MAX};
use crate::routes::list_filter;
use crate::routes::stock_documents::push_warehouse_scope;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/export", get(export))
        .route("/{id}", get(get_one).put(update).delete(remove))
        .route("/{id}/stats", get(stats))
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Customer,
    Supplier,
    Collector,
}

impl Kind {
    pub(crate) fn perm(self, action: &str) -> String {
        let f = match self {
            Self::Customer => "customer",
            Self::Supplier => "supplier",
            Self::Collector => "collector",
        };
        format!("partner.{f}.{action}")
    }

    /// Điều kiện SQL để đối tác thuộc loại này (alias `p`).
    pub(crate) fn condition(self) -> &'static str {
        match self {
            Self::Customer => "p.is_customer = 1",
            Self::Supplier => "p.is_supplier = 1",
            Self::Collector => "(p.is_carrier = 1 OR p.is_marketplace = 1)",
        }
    }

    fn sequence(self) -> Option<&'static str> {
        match self {
            Self::Customer => Some("CUSTOMER"),
            Self::Supplier => Some("SUPPLIER"),
            Self::Collector => None,
        }
    }
}

#[derive(Deserialize)]
struct KindQ {
    kind: Kind,
}

/// Người dùng phạm vi `Own` trên màn khách hàng chỉ thấy KH mình phụ trách.
pub(crate) fn own_only(user: &AuthUser, kind: Kind) -> bool {
    kind == Kind::Customer && user.authz.data_scope == DataScope::Own
}

#[derive(Serialize, sqlx::FromRow)]
struct PartnerRow {
    id: u64,
    code: String,
    name: String,
    is_customer: bool,
    is_supplier: bool,
    is_carrier: bool,
    is_marketplace: bool,
    customer_type_id: Option<u64>,
    supplier_group_id: Option<u64>,
    phone: Option<String>,
    email: Option<String>,
    tax_code: Option<String>,
    address: Option<String>,
    owner_user_id: Option<u64>,
    owner_name: Option<String>,
    price_list_id: Option<u64>,
    price_list_name: Option<String>,
    credit_limit: Option<Decimal>,
    payment_term_days: i32,
    supplier_payment_term_days: i32,
    bank_account_no: Option<String>,
    bank_name: Option<String>,
    note: Option<String>,
    status: String,
    tag_ids: Value,
    created_at: DateTime<Utc>,
    version: u32,
}

const SELECT: &str = "SELECT p.id, p.code, p.name, p.is_customer, p.is_supplier, p.is_carrier, p.is_marketplace,
        p.customer_type_id, p.supplier_group_id, p.phone, p.email, p.tax_code, p.address,
        p.owner_user_id, u.full_name AS owner_name, p.price_list_id, pl.name AS price_list_name,
        p.credit_limit, p.payment_term_days, p.supplier_payment_term_days, p.bank_account_no, p.bank_name,
        p.note, p.status,
        COALESCE((SELECT JSON_ARRAYAGG(t.tag_id) FROM partner_tags t WHERE t.partner_id = p.id), JSON_ARRAY()) AS tag_ids,
        p.created_at, p.version
   FROM partners p
   LEFT JOIN users u ON u.id = p.owner_user_id
   LEFT JOIN price_lists pl ON pl.id = p.price_list_id";

#[derive(Deserialize)]
struct ListQuery {
    kind: Kind,
    q: Option<String>,
    status: Option<String>,
    customer_type_id: Option<u64>,
    supplier_group_id: Option<u64>,
    owner_user_id: Option<u64>,
    tag_id: Option<u64>,
    /// Bộ lọc nâng cao (JSON), xem `list_filter`.
    conditions: Option<String>,
    /// Cột sắp xếp: `cột` tăng dần, `-cột` giảm dần, xem `list_filter::order_by`.
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
}

fn push_filters(qb: &mut QueryBuilder<'_, MySql>, q: &ListQuery, user: &AuthUser) -> Result<(), AppError> {
    qb.push(" WHERE ").push(q.kind.condition());
    if own_only(user, q.kind) {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
    if let Some(s) = non_empty(q.q.as_deref()) {
        qb.push(" AND p.search_text LIKE ").push_bind(like_pattern(&normalize_search(s)));
    }
    if let Some(s) = non_empty(q.status.as_deref()) {
        qb.push(" AND p.status = ").push_bind(s.to_string());
    }
    if let Some(v) = q.customer_type_id {
        qb.push(" AND p.customer_type_id = ").push_bind(v);
    }
    if let Some(v) = q.supplier_group_id {
        qb.push(" AND p.supplier_group_id = ").push_bind(v);
    }
    if let Some(v) = q.owner_user_id {
        qb.push(" AND p.owner_user_id = ").push_bind(v);
    }
    if let Some(v) = q.tag_id {
        qb.push(" AND EXISTS (SELECT 1 FROM partner_tags x WHERE x.partner_id = p.id AND x.tag_id = ")
            .push_bind(v)
            .push(")");
    }
    list_filter::push(qb, filter_key(q.kind), q.conditions.as_deref(), user)
}

/// Khoá bộ lọc của màn theo loại đối tác.
fn filter_key(kind: Kind) -> &'static str {
    match kind {
        Kind::Customer => "partners-customer",
        Kind::Supplier => "partners-supplier",
        Kind::Collector => "partners-collector",
    }
}

async fn list_rows(
    state: &AppState,
    user: &AuthUser,
    q: &ListQuery,
    limit: u32,
    offset: u64,
) -> ApiResult<Vec<PartnerRow>> {
    let mut qb = QueryBuilder::<MySql>::new(SELECT);
    push_filters(&mut qb, q, user)?;
    qb.push(list_filter::order_by(filter_key(q.kind), q.sort.as_deref(), user, "p.id", "p.code")?);
    qb.push(" LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    Ok(qb.build_query_as::<PartnerRow>().fetch_all(&state.db).await?)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Page<PartnerRow>>> {
    user.require(&q.kind.perm("view"))?;
    let pq = PageQuery { page: q.page, page_size: q.page_size };
    let mut c = QueryBuilder::<MySql>::new("SELECT COUNT(*) FROM partners p");
    push_filters(&mut c, &q, &user)?;
    let (total,): (i64,) = c.build_query_as().fetch_one(&state.db).await?;
    let rows = list_rows(&state, &user, &q, pq.size(), pq.offset()).await?;
    Ok(Json(Page::new(rows, total, &pq)))
}

async fn export(State(state): State<AppState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let (feature, file, title) = match q.kind {
        Kind::Customer => ("partner.customer", "khach-hang", "Khách hàng"),
        Kind::Supplier => ("partner.supplier", "nha-cung-cap", "Nhà cung cấp"),
        Kind::Collector => ("partner.collector", "dvvc-san-thu-ho", "ĐVVC & sàn thu hộ"),
    };
    let names = list_export::begin(&state, &user, feature).await?;
    let rows = list_rows(&state, &user, &q, EXPORT_MAX + 1, 0).await?;
    let lines = rows
        .into_iter()
        .map(|r| {
            let cells = vec![
                list_export::text(r.code),
                list_export::text(r.name),
                opt(r.phone),
                opt(r.email),
                opt(r.tax_code),
                opt(r.address),
                names.id(r.customer_type_id),
                names.id(r.supplier_group_id),
                opt(r.owner_name),
                opt(r.price_list_name),
                num(r.credit_limit),
                num(Some(r.payment_term_days.into())),
                num(Some(r.supplier_payment_term_days.into())),
                opt(r.bank_account_no),
                opt(r.bank_name),
                list_export::text(if r.status == "ACTIVE" { "Đang hoạt động" } else { "Ngừng hoạt động" }),
                opt(r.note),
            ];
            Line::new(cells)
        })
        .collect();
    let columns = [
        "Mã",
        "Tên",
        "SĐT",
        "Email",
        "MST",
        "Địa chỉ",
        "Loại KH",
        "Nhóm NCC",
        "NV phụ trách",
        "Bảng giá",
        "Hạn mức nợ",
        "Số ngày nợ (KH)",
        "Số ngày được nợ (NCC)",
        "Số tài khoản",
        "Ngân hàng",
        "Trạng thái",
        "Ghi chú",
    ];
    list_export::finish(file, title, (None, None), &columns, &[], lines)
}

/// Đọc một đối tác thuộc loại `kind` trong phạm vi của người dùng (ngoài phạm vi → 404).
async fn load(state: &AppState, user: &AuthUser, kind: Kind, id: u64) -> ApiResult<PartnerRow> {
    let mut qb = QueryBuilder::<MySql>::new(SELECT);
    qb.push(" WHERE p.id = ").push_bind(id).push(" AND ").push(kind.condition());
    if own_only(user, kind) {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
    qb.build_query_as::<PartnerRow>()
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Không tìm thấy đối tác".into()).into())
}

async fn get_one(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(k): Query<KindQ>,
) -> ApiResult<Json<PartnerRow>> {
    user.require(&k.kind.perm("view"))?;
    Ok(Json(load(&state, &user, k.kind, id).await?))
}

/// Số liệu lịch sử mua bán của một đối tác (tab Lịch sử đặt hàng / Lịch sử PO).
#[derive(Serialize, sqlx::FromRow)]
struct OrderStats {
    /// Số đơn trừ nháp và đã huỷ.
    order_count: i64,
    /// Đơn bán: số đơn đã giao / hoàn tất; PO: bằng `order_count`.
    done_count: i64,
    /// Đơn bán: tổng tiền đơn đã giao / hoàn tất (chưa trừ trả hàng); PO: tổng tiền PO.
    total: Decimal,
    last_order: Option<DateTime<Utc>>,
}

/// Lịch sử đơn bán (KH) và PO (NCC) theo phạm vi dữ liệu như màn danh sách đơn; phần không có quyền xem trả `null`.
async fn stats(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(k): Query<KindQ>,
) -> ApiResult<Json<Value>> {
    user.require(&k.kind.perm("view"))?;
    let p = load(&state, &user, k.kind, id).await?;
    let sales = if p.is_customer && user.can("sales.order.view") {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT COUNT(*) AS order_count,
                    COUNT(CASE WHEN so.status IN ('DELIVERED', 'COMPLETED') THEN 1 END) AS done_count,
                    COALESCE(SUM(CASE WHEN so.status IN ('DELIVERED', 'COMPLETED') THEN so.total_amount END), 0) AS total,
                    MAX(so.order_date) AS last_order
               FROM sales_orders so WHERE so.status NOT IN ('DRAFT', 'CANCELLED') AND so.customer_id = ",
        );
        qb.push_bind(id);
        push_warehouse_scope(&mut qb, &user, "so.warehouse_id");
        if user.authz.data_scope == DataScope::Own {
            qb.push(" AND so.salesperson_id = ").push_bind(user.id);
        }
        Some(qb.build_query_as::<OrderStats>().fetch_one(&state.db).await?)
    } else {
        None
    };
    let purchase = if p.is_supplier && user.can("purchase.order.view") {
        let mut qb = QueryBuilder::<MySql>::new(
            "SELECT COUNT(*) AS order_count, COUNT(*) AS done_count, COALESCE(SUM(po.total_amount), 0) AS total,
                    CAST(MAX(po.order_date) AS DATETIME) AS last_order
               FROM purchase_orders po WHERE po.status NOT IN ('DRAFT', 'CANCELLED') AND po.supplier_id = ",
        );
        qb.push_bind(id);
        push_warehouse_scope(&mut qb, &user, "po.warehouse_id");
        Some(qb.build_query_as::<OrderStats>().fetch_one(&state.db).await?)
    } else {
        None
    };
    Ok(Json(json!({ "sales": sales, "purchase": purchase })))
}

#[derive(Default, Deserialize)]
pub(crate) struct PartnerReq {
    pub(crate) code: Option<String>,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) is_customer: bool,
    #[serde(default)]
    pub(crate) is_supplier: bool,
    #[serde(default)]
    pub(crate) is_carrier: bool,
    #[serde(default)]
    pub(crate) is_marketplace: bool,
    pub(crate) customer_type_id: Option<u64>,
    pub(crate) supplier_group_id: Option<u64>,
    pub(crate) phone: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) tax_code: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) owner_user_id: Option<u64>,
    pub(crate) price_list_id: Option<u64>,
    pub(crate) credit_limit: Option<Decimal>,
    pub(crate) payment_term_days: Option<i32>,
    pub(crate) supplier_payment_term_days: Option<i32>,
    pub(crate) bank_account_no: Option<String>,
    pub(crate) bank_name: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) status: Option<String>,
    #[serde(default)]
    pub(crate) tag_ids: Vec<u64>,
    pub(crate) version: Option<u32>,
}

/// Dữ liệu đã kiểm tra, sẵn sàng ghi.
#[derive(Serialize)]
pub(crate) struct Clean {
    pub(crate) code: Option<String>,
    pub(crate) name: String,
    pub(crate) is_customer: bool,
    pub(crate) is_supplier: bool,
    pub(crate) is_carrier: bool,
    pub(crate) is_marketplace: bool,
    pub(crate) customer_type_id: Option<u64>,
    pub(crate) supplier_group_id: Option<u64>,
    pub(crate) phone: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) tax_code: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) owner_user_id: Option<u64>,
    pub(crate) price_list_id: Option<u64>,
    pub(crate) credit_limit: Option<Decimal>,
    pub(crate) payment_term_days: i32,
    pub(crate) supplier_payment_term_days: i32,
    pub(crate) bank_account_no: Option<String>,
    pub(crate) bank_name: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) status: String,
    pub(crate) tag_ids: Vec<u64>,
}

fn text(
    s: Option<&str>,
    max: usize,
    field: &str,
    label: &str,
    errors: &mut BTreeMap<String, Vec<String>>,
) -> Option<String> {
    let v = non_empty(s).map(str::to_string);
    if v.as_ref().is_some_and(|x| x.chars().count() > max) {
        errors.entry(field.into()).or_default().push(format!("{label} tối đa {max} ký tự"));
    }
    v
}

pub(crate) fn clean(req: PartnerReq, kind: Kind) -> Result<Clean, AppError> {
    let mut e: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let code = text(req.code.as_deref(), 64, "code", "Mã", &mut e);
    if code.is_none() && kind.sequence().is_none() {
        e.entry("code".into()).or_default().push("Nhập mã đối tác".into());
    }
    let name = req.name.trim().to_string();
    if name.is_empty() {
        e.entry("name".into()).or_default().push("Tên không được để trống".into());
    } else if name.chars().count() > 255 {
        e.entry("name".into()).or_default().push("Tên tối đa 255 ký tự".into());
    }
    // Màn hình đang dùng luôn giữ vai trò tương ứng.
    let mut c = Clean {
        code,
        name,
        is_customer: req.is_customer || kind == Kind::Customer,
        is_supplier: req.is_supplier || kind == Kind::Supplier,
        is_carrier: req.is_carrier,
        is_marketplace: req.is_marketplace,
        customer_type_id: req.customer_type_id,
        supplier_group_id: req.supplier_group_id,
        phone: None,
        email: text(req.email.as_deref(), 255, "email", "Email", &mut e).map(|s| s.to_lowercase()),
        tax_code: text(req.tax_code.as_deref(), 32, "tax_code", "Mã số thuế", &mut e),
        address: text(req.address.as_deref(), 1024, "address", "Địa chỉ", &mut e),
        owner_user_id: req.owner_user_id,
        price_list_id: req.price_list_id,
        credit_limit: req.credit_limit,
        payment_term_days: req.payment_term_days.unwrap_or(0),
        supplier_payment_term_days: req.supplier_payment_term_days.unwrap_or(0),
        bank_account_no: text(req.bank_account_no.as_deref(), 64, "bank_account_no", "Số tài khoản", &mut e),
        bank_name: text(req.bank_name.as_deref(), 255, "bank_name", "Ngân hàng", &mut e),
        note: non_empty(req.note.as_deref()).map(str::to_string),
        status: non_empty(req.status.as_deref()).unwrap_or("ACTIVE").to_string(),
        tag_ids: req.tag_ids,
    };
    if kind == Kind::Collector && !c.is_carrier && !c.is_marketplace {
        e.entry("is_carrier".into()).or_default().push("Chọn ít nhất một: ĐVVC thu hộ COD hoặc Sàn thu hộ".into());
    }
    match non_empty(req.phone.as_deref()) {
        Some(p) => match normalize_phone(p) {
            Some(n) => c.phone = Some(n),
            None => e
                .entry("phone".into())
                .or_default()
                .push("Số điện thoại không hợp lệ (10 số, bắt đầu bằng 0 hoặc +84)".into()),
        },
        None if c.is_customer => {
            e.entry("phone".into()).or_default().push("Khách hàng bắt buộc có số điện thoại".into())
        }
        None => {}
    }
    if c.email.as_deref().is_some_and(|m| !m.contains('@')) {
        e.entry("email".into()).or_default().push("Email không hợp lệ".into());
    }
    if c.tax_code.as_deref().is_some_and(|t| !is_valid_tax_code(t)) {
        e.entry("tax_code".into()).or_default().push("Mã số thuế gồm 10 số hoặc 13 số (dạng 0123456789-001)".into());
    }
    if c.credit_limit.is_some_and(|v| v.is_sign_negative()) {
        e.entry("credit_limit".into()).or_default().push("Hạn mức nợ không được âm".into());
    }
    if c.payment_term_days < 0 {
        e.entry("payment_term_days".into()).or_default().push("Số ngày được nợ không được âm".into());
    }
    if c.supplier_payment_term_days < 0 {
        e.entry("supplier_payment_term_days".into()).or_default().push("Số ngày được nợ không được âm".into());
    }
    if c.status != "ACTIVE" && c.status != "INACTIVE" {
        e.entry("status".into()).or_default().push("Trạng thái không hợp lệ".into());
    }
    if e.is_empty() {
        Ok(c)
    } else {
        Err(AppError::Validation(e))
    }
}

/// Thêm/bỏ một vai trò khác với màn hình đang dùng cần quyền thêm/xoá của vai trò đó.
fn check_role_changes(user: &AuthUser, before: Option<&PartnerRow>, c: &Clean) -> ApiResult<()> {
    let pairs = [
        (Kind::Customer, before.is_some_and(|b| b.is_customer), c.is_customer),
        (Kind::Supplier, before.is_some_and(|b| b.is_supplier), c.is_supplier),
        (Kind::Collector, before.is_some_and(|b| b.is_carrier || b.is_marketplace), c.is_carrier || c.is_marketplace),
    ];
    for (k, had, has) in pairs {
        if !had && has {
            user.require(&k.perm("create"))?;
        } else if had && !has {
            user.require(&k.perm("delete"))?;
        }
    }
    Ok(())
}

/// Báo trùng SĐT kèm tên đối tác đang giữ số đó (rõ hơn lỗi khoá duy nhất).
pub(crate) async fn check_phone(state: &AppState, phone: Option<&str>, except: u64) -> ApiResult<()> {
    let Some(phone) = phone else { return Ok(()) };
    let row: Option<(String, String)> = sqlx::query_as("SELECT code, name FROM partners WHERE phone = ? AND id <> ?")
        .bind(phone)
        .bind(except)
        .fetch_optional(&state.db)
        .await?;
    match row {
        Some((code, name)) => Err(AppError::field("phone", format!("SĐT đã thuộc đối tác {code} - {name}")).into()),
        None => Ok(()),
    }
}

fn search_text(c: &Clean, code: &str) -> String {
    let parts = [
        Some(code),
        Some(c.name.as_str()),
        c.phone.as_deref(),
        c.email.as_deref(),
        c.tax_code.as_deref(),
        c.address.as_deref(),
    ];
    let joined = parts.into_iter().flatten().collect::<Vec<_>>().join(" ");
    normalize_search(&joined).chars().take(2048).collect()
}

async fn set_tags(tx: &mut Transaction<'_, MySql>, id: u64, tag_ids: &[u64]) -> ApiResult<()> {
    sqlx::query("DELETE FROM partner_tags WHERE partner_id = ?").bind(id).execute(&mut **tx).await?;
    for t in tag_ids {
        sqlx::query("INSERT IGNORE INTO partner_tags (partner_id, tag_id) VALUES (?, ?)")
            .bind(id)
            .bind(t)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Query(k): Query<KindQ>,
    Json(req): Json<PartnerReq>,
) -> ApiResult<Json<PartnerRow>> {
    user.require(&k.kind.perm("create"))?;
    let mut c = clean(req, k.kind)?;
    check_role_changes(&user, None, &c)?;
    if own_only(&user, k.kind) {
        c.owner_user_id = Some(user.id);
    }
    check_phone(&state, c.phone.as_deref(), 0).await?;

    let mut tx = state.db.begin().await?;
    let id = insert(&mut tx, &user, k.kind, c).await?;
    tx.commit().await?;
    Ok(Json(load(&state, &user, k.kind, id).await?))
}

/// Ghi một đối tác mới đã qua `clean` (cấp mã theo mẫu đánh số nếu chưa nhập) kèm nhật ký; dùng cho thêm mới và import.
pub(crate) async fn insert(
    tx: &mut Transaction<'_, MySql>,
    user: &AuthUser,
    kind: Kind,
    mut c: Clean,
) -> ApiResult<u64> {
    let code = match (c.code.clone(), kind.sequence()) {
        (Some(code), _) => code,
        (None, Some(seq)) => next_number(tx, seq).await?,
        (None, None) => unreachable!("clean() bắt buộc nhập mã khi không có mẫu đánh số"),
    };
    let id = sqlx::query(
        "INSERT INTO partners (code, name, is_customer, is_supplier, is_carrier, is_marketplace, customer_type_id,
                               supplier_group_id, phone, email, tax_code, address, owner_user_id, price_list_id, credit_limit,
                               payment_term_days, supplier_payment_term_days, bank_account_no, bank_name, note, status,
                               search_text, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&code)
    .bind(&c.name)
    .bind(c.is_customer)
    .bind(c.is_supplier)
    .bind(c.is_carrier)
    .bind(c.is_marketplace)
    .bind(c.customer_type_id)
    .bind(c.supplier_group_id)
    .bind(&c.phone)
    .bind(&c.email)
    .bind(&c.tax_code)
    .bind(&c.address)
    .bind(c.owner_user_id)
    .bind(c.price_list_id)
    .bind(c.credit_limit)
    .bind(c.payment_term_days)
    .bind(c.supplier_payment_term_days)
    .bind(&c.bank_account_no)
    .bind(&c.bank_name)
    .bind(&c.note)
    .bind(&c.status)
    .bind(search_text(&c, &code))
    .bind(user.id)
    .bind(user.id)
    .execute(&mut **tx)
    .await?
    .last_insert_id();
    set_tags(tx, id, &c.tag_ids).await?;
    c.code = Some(code.clone());
    log_change(&mut **tx, &user.actor, "CREATE", "partner", "partner", id, Some(&code), None, Some(json!(c))).await?;
    Ok(id)
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(k): Query<KindQ>,
    Json(req): Json<PartnerReq>,
) -> ApiResult<Json<PartnerRow>> {
    user.require(&k.kind.perm("update"))?;
    let before = load(&state, &user, k.kind, id).await?;
    if require_version(req.version)? != before.version {
        return Err(AppError::Conflict("Đối tác đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    let mut c = clean(req, k.kind)?;
    check_role_changes(&user, Some(&before), &c)?;
    if own_only(&user, k.kind) {
        // Sales không tự chuyển KH sang người khác phụ trách.
        c.owner_user_id = before.owner_user_id;
    }
    check_phone(&state, c.phone.as_deref(), id).await?;
    let code = c.code.clone().unwrap_or_else(|| before.code.clone());

    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "UPDATE partners SET code = ?, name = ?, is_customer = ?, is_supplier = ?, is_carrier = ?, is_marketplace = ?,
                customer_type_id = ?, supplier_group_id = ?, phone = ?, email = ?, tax_code = ?, address = ?,
                owner_user_id = ?, price_list_id = ?, credit_limit = ?, payment_term_days = ?, supplier_payment_term_days = ?,
                bank_account_no = ?, bank_name = ?, note = ?, status = ?, search_text = ?, updated_by = ?, version = version + 1
          WHERE id = ? AND version = ?",
    )
    .bind(&code)
    .bind(&c.name)
    .bind(c.is_customer)
    .bind(c.is_supplier)
    .bind(c.is_carrier)
    .bind(c.is_marketplace)
    .bind(c.customer_type_id)
    .bind(c.supplier_group_id)
    .bind(&c.phone)
    .bind(&c.email)
    .bind(&c.tax_code)
    .bind(&c.address)
    .bind(c.owner_user_id)
    .bind(c.price_list_id)
    .bind(c.credit_limit)
    .bind(c.payment_term_days)
    .bind(c.supplier_payment_term_days)
    .bind(&c.bank_account_no)
    .bind(&c.bank_name)
    .bind(&c.note)
    .bind(&c.status)
    .bind(search_text(&c, &code))
    .bind(user.id)
    .bind(id)
    .bind(before.version)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("Đối tác đã được người khác cập nhật, vui lòng tải lại".into()).into());
    }
    set_tags(&mut tx, id, &c.tag_ids).await?;
    c.code = Some(code.clone());
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "partner",
        "partner",
        id,
        Some(&code),
        Some(json!(before)),
        Some(json!(c)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(load(&state, &user, k.kind, id).await?))
}

/// Xoá hẳn đối tác chưa phát sinh chứng từ. Đối tác còn vai trò khác thì phải bỏ vai trò trên form thay vì xoá.
async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<u64>,
    Query(k): Query<KindQ>,
) -> ApiResult<Json<Value>> {
    user.require(&k.kind.perm("delete"))?;
    let before = load(&state, &user, k.kind, id).await?;
    let roles = [before.is_customer, before.is_supplier, before.is_carrier || before.is_marketplace];
    if roles.iter().filter(|r| **r).count() > 1 {
        return Err(AppError::business(
            "PARTNER_HAS_OTHER_ROLES",
            "Đối tác còn vai trò khác (KH / NCC / thu hộ): bỏ chọn vai trò này trên form thay vì xoá",
        )
        .into());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM partners WHERE id = ?").bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "partner",
        "partner",
        id,
        Some(&before.code),
        Some(json!(before)),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
