//! Danh mục nền dạng bảng đơn giản (ĐVT, thuế suất, kho, vị trí kho, phòng ban, danh mục SP,
//! danh mục chi phí, kênh bán, đơn vị vận chuyển) dùng chung một bộ API CRUD khai báo bằng mô tả.
//!
//! - `GET    /catalogs/{key}`          danh sách quản trị (cần quyền view), có tìm kiếm/lọc/phân trang
//! - `GET    /catalogs/{key}/options`  danh sách rút gọn cho ô chọn (mọi người đã đăng nhập, chỉ bản ghi đang dùng)
//! - `GET    /catalogs/{key}/{id}`
//! - `POST   /catalogs/{key}`          thêm (quyền create)
//! - `PUT    /catalogs/{key}/{id}`     sửa (quyền update)
//! - `DELETE /catalogs/{key}/{id}`     xoá cứng nếu chưa được dùng (quyền delete), nếu đã dùng thì báo "Ngừng sử dụng"

use std::collections::{BTreeMap, HashMap};

use axum::extract::{Path, Query, State};
use axum::routing::get;
use axum::{Json, Router};
use miho_core::AppError;
use rust_decimal::Decimal;
use serde_json::{json, Map, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::{is_hex_color, like_pattern, log_change, Page, PageQuery};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

#[derive(Clone, Copy)]
pub enum Kind {
    Text(usize),
    Int,
    Decimal,
    Bool,
    Color,
    /// Khoá ngoại: bảng tham chiếu + biểu thức hiển thị (trên alias `r`).
    Ref {
        table: &'static str,
        display: &'static str,
    },
}

pub struct Field {
    pub name: &'static str,
    pub label: &'static str,
    pub kind: Kind,
    pub required: bool,
    /// Không cho sửa sau khi tạo.
    pub immutable: bool,
}

const fn fld(name: &'static str, label: &'static str, kind: Kind, required: bool) -> Field {
    Field { name, label, kind, required, immutable: false }
}

const fn fixed(name: &'static str, label: &'static str, kind: Kind, required: bool) -> Field {
    Field { name, label, kind, required, immutable: true }
}

const CODE: Field = fld("code", "Mã", Kind::Text(64), true);
const NAME: Field = fld("name", "Tên", Kind::Text(255), true);
const ACTIVE: Field = fld("is_active", "Đang sử dụng", Kind::Bool, false);
const TEXT_COLOR: Field = fld("text_color", "Màu chữ", Kind::Color, false);
const BG_COLOR: Field = fld("bg_color", "Màu nền", Kind::Color, false);
const USER_REF: Kind = Kind::Ref { table: "users", display: "r.full_name" };
const PARTNER_REF: Kind = Kind::Ref { table: "partners", display: "r.name" };

pub struct Catalog {
    pub key: &'static str,
    pub table: &'static str,
    pub label: &'static str,
    pub perm: &'static str,
    pub fields: &'static [Field],
    /// Cột cha cho cây (parent_id) — kiểm tra vòng lặp.
    pub tree: bool,
    /// Cột lọc theo bản ghi cha (vd warehouse_id của vị trí kho).
    pub parent_filter: Option<&'static str>,
    /// Cột chứa id kho để áp phạm vi dữ liệu WAREHOUSE.
    pub warehouse_scope: Option<&'static str>,
    pub has_deleted_at: bool,
    pub default_sort: &'static str,
}

pub const CATALOGS: &[Catalog] = &[
    Catalog {
        key: "units",
        table: "units",
        label: "Đơn vị tính",
        perm: "catalog.unit",
        fields: &[fld("code", "Mã", Kind::Text(32), true), fld("name", "Tên", Kind::Text(128), true), ACTIVE],
        tree: false,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.code",
    },
    Catalog {
        key: "tax-rates",
        table: "tax_rates",
        label: "Thuế suất",
        perm: "catalog.tax",
        fields: &[
            fld("code", "Mã", Kind::Text(32), true),
            fld("name", "Tên", Kind::Text(128), true),
            fld("rate", "Thuế suất (tỉ lệ, vd 0.1 = 10%)", Kind::Decimal, true),
            ACTIVE,
        ],
        tree: false,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: false,
        default_sort: "t.rate",
    },
    Catalog {
        key: "departments",
        table: "departments",
        label: "Phòng ban",
        perm: "catalog.department",
        fields: &[
            CODE,
            NAME,
            fld("parent_id", "Thuộc phòng ban", Kind::Ref { table: "departments", display: "r.name" }, false),
            fld("manager_user_id", "Trưởng phòng", USER_REF, false),
            ACTIVE,
        ],
        tree: true,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.code",
    },
    Catalog {
        key: "warehouses",
        table: "warehouses",
        label: "Kho",
        perm: "inventory.warehouse",
        fields: &[
            CODE,
            NAME,
            fld("address", "Địa chỉ", Kind::Text(512), false),
            fld("manager_user_id", "Thủ kho phụ trách", USER_REF, false),
            ACTIVE,
        ],
        tree: false,
        parent_filter: None,
        warehouse_scope: Some("id"),
        has_deleted_at: true,
        default_sort: "t.code",
    },
    Catalog {
        key: "warehouse-locations",
        table: "warehouse_locations",
        label: "Vị trí kho",
        perm: "inventory.warehouse",
        fields: &[
            fixed("warehouse_id", "Kho", Kind::Ref { table: "warehouses", display: "r.name" }, true),
            CODE,
            fld("name", "Mô tả", Kind::Text(255), false),
            ACTIVE,
        ],
        tree: false,
        parent_filter: Some("warehouse_id"),
        warehouse_scope: Some("warehouse_id"),
        has_deleted_at: false,
        default_sort: "t.code",
    },
    Catalog {
        key: "product-categories",
        table: "product_categories",
        label: "Danh mục sản phẩm",
        perm: "product.category",
        fields: &[
            CODE,
            NAME,
            fld("parent_id", "Danh mục cha", Kind::Ref { table: "product_categories", display: "r.name" }, false),
            fld("sort_order", "Thứ tự", Kind::Int, false),
            ACTIVE,
        ],
        tree: true,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.sort_order, t.code",
    },
    Catalog {
        key: "expense-categories",
        table: "expense_categories",
        label: "Danh mục chi phí",
        perm: "catalog.expense_category",
        fields: &[
            CODE,
            NAME,
            fld("parent_id", "Danh mục cha", Kind::Ref { table: "expense_categories", display: "r.name" }, false),
            fld(
                "gl_account_id",
                "Tài khoản hạch toán",
                Kind::Ref { table: "gl_accounts", display: "CONCAT(r.code, ' - ', r.name)" },
                false,
            ),
            fld("is_payroll", "Là chi phí lương", Kind::Bool, false),
            TEXT_COLOR,
            BG_COLOR,
            ACTIVE,
        ],
        tree: true,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.code",
    },
    Catalog {
        key: "sales-channels",
        table: "sales_channels",
        label: "Kênh bán",
        perm: "catalog.channel",
        fields: &[
            CODE,
            NAME,
            fld("partner_id", "Sàn / đối tác thu hộ", PARTNER_REF, false),
            TEXT_COLOR,
            BG_COLOR,
            ACTIVE,
        ],
        tree: false,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.code",
    },
    Catalog {
        key: "shipping-carriers",
        table: "shipping_carriers",
        label: "Đơn vị vận chuyển",
        perm: "catalog.carrier",
        fields: &[
            CODE,
            NAME,
            fld("partner_id", "Đối tác công nợ COD", PARTNER_REF, false),
            fld("phone", "Điện thoại", Kind::Text(32), false),
            fld("tracking_url_template", "Link tra cứu vận đơn (dùng {code})", Kind::Text(512), false),
            TEXT_COLOR,
            BG_COLOR,
            ACTIVE,
        ],
        tree: false,
        parent_filter: None,
        warehouse_scope: None,
        has_deleted_at: true,
        default_sort: "t.code",
    },
];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_catalogs))
        .route("/{key}", get(list).post(create))
        .route("/{key}/options", get(options))
        .route("/{key}/{id}", get(get_one).put(update).delete(remove))
}

fn find(key: &str) -> Result<&'static Catalog, ApiError> {
    CATALOGS.iter().find(|c| c.key == key).ok_or_else(|| AppError::NotFound("Danh mục không tồn tại".into()).into())
}

/// Mô tả các danh mục để frontend dựng form/bảng.
async fn list_catalogs(_user: AuthUser) -> Json<Value> {
    let items: Vec<Value> = CATALOGS
        .iter()
        .map(|c| {
            json!({
                "key": c.key, "label": c.label, "perm": c.perm, "tree": c.tree, "parent_filter": c.parent_filter,
                "fields": c.fields.iter().map(|f| json!({
                    "name": f.name, "label": f.label, "required": f.required, "immutable": f.immutable,
                    "kind": match f.kind {
                        Kind::Text(n) => json!({"type": "text", "max": n}),
                        Kind::Int => json!({"type": "int"}),
                        Kind::Decimal => json!({"type": "decimal"}),
                        Kind::Bool => json!({"type": "bool"}),
                        Kind::Color => json!({"type": "color"}),
                        Kind::Ref { table, .. } => json!({"type": "ref", "catalog": ref_catalog_key(table)}),
                    }
                })).collect::<Vec<_>>(),
            })
        })
        .collect();
    Json(json!({ "items": items }))
}

fn ref_catalog_key(table: &str) -> Option<&'static str> {
    CATALOGS.iter().find(|c| c.table == table).map(|c| c.key).or(match table {
        "users" => Some("users"),
        "partners" => Some("partners"),
        "gl_accounts" => Some("gl-accounts"),
        _ => None,
    })
}

fn select_json(c: &Catalog) -> String {
    let mut parts = vec!["'id', t.id".to_string()];
    for f in c.fields {
        parts.push(format!("'{0}', t.{0}", f.name));
        if let Kind::Ref { table, display } = f.kind {
            parts.push(format!("'{0}_label', (SELECT {display} FROM {table} r WHERE r.id = t.{0})", f.name));
        }
    }
    format!("JSON_OBJECT({})", parts.join(", "))
}

/// MySQL trả TINYINT(1) dạng 0/1 trong JSON — đổi sang true/false cho các trường Bool.
fn fix_bools(c: &Catalog, mut v: Value) -> Value {
    if let Some(obj) = v.as_object_mut() {
        for f in c.fields.iter().filter(|f| matches!(f.kind, Kind::Bool)) {
            if let Some(x) = obj.get_mut(f.name) {
                *x = Value::Bool(x.as_i64().unwrap_or(0) != 0);
            }
        }
    }
    v
}

fn push_scope(qb: &mut QueryBuilder<'_, MySql>, c: &Catalog, user: &AuthUser) {
    if c.has_deleted_at {
        qb.push(" AND t.deleted_at IS NULL");
    }
    if let (Some(col), DataScope::Warehouse) = (c.warehouse_scope, user.authz.data_scope) {
        if user.authz.warehouse_ids.is_empty() {
            qb.push(" AND 1 = 0");
        } else {
            qb.push(format!(" AND t.{col} IN ("));
            let mut sep = qb.separated(", ");
            for id in &user.authz.warehouse_ids {
                sep.push_bind(*id);
            }
            qb.push(")");
        }
    }
}

async fn fetch_one(state: &AppState, c: &Catalog, user: &AuthUser, id: u64) -> ApiResult<Value> {
    let mut qb = QueryBuilder::<MySql>::new(format!("SELECT {} FROM {} t WHERE t.id = ", select_json(c), c.table));
    qb.push_bind(id);
    push_scope(&mut qb, c, user);
    let row: Option<(Value,)> = qb.build_query_as().fetch_optional(&state.db).await?;
    row.map(|(v,)| fix_bools(c, v))
        .ok_or_else(|| AppError::NotFound(format!("Không tìm thấy {}", c.label.to_lowercase())).into())
}

fn has_field(c: &Catalog, name: &str) -> bool {
    c.fields.iter().any(|f| f.name == name)
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> ApiResult<Json<Page<Value>>> {
    let c = find(&key)?;
    user.require(&format!("{}.view", c.perm))?;
    let page = PageQuery {
        page: params.get("page").and_then(|v| v.parse().ok()),
        page_size: params.get("page_size").and_then(|v| v.parse().ok()),
    };

    let build_where = |qb: &mut QueryBuilder<'_, MySql>| {
        qb.push(" WHERE 1 = 1");
        push_scope(qb, c, &user);
        if let Some(q) = params.get("q").map(|s| s.trim()).filter(|s| !s.is_empty()) {
            let pat = like_pattern(q);
            qb.push(" AND (t.code LIKE ").push_bind(pat.clone());
            if has_field(c, "name") {
                qb.push(" OR t.name LIKE ").push_bind(pat);
            }
            qb.push(")");
        }
        if let Some(a) = params.get("is_active").filter(|_| has_field(c, "is_active")) {
            qb.push(" AND t.is_active = ").push_bind(a == "true" || a == "1");
        }
        if let Some(col) = c.parent_filter {
            if let Some(v) = params.get(col).and_then(|v| v.parse::<u64>().ok()) {
                qb.push(format!(" AND t.{col} = ")).push_bind(v);
            }
        }
    };

    let mut count_qb = QueryBuilder::<MySql>::new(format!("SELECT COUNT(*) FROM {} t", c.table));
    build_where(&mut count_qb);
    let (total,): (i64,) = count_qb.build_query_as().fetch_one(&state.db).await?;

    let mut qb = QueryBuilder::<MySql>::new(format!("SELECT {} FROM {} t", select_json(c), c.table));
    build_where(&mut qb);
    let sort = match params.get("sort").map(String::as_str) {
        Some(s) => {
            let (col, dir) = s.strip_prefix('-').map(|c| (c, "DESC")).unwrap_or((s, "ASC"));
            if col == "id" || has_field(c, col) {
                format!("t.{col} {dir}")
            } else {
                c.default_sort.to_string()
            }
        }
        None => c.default_sort.to_string(),
    };
    qb.push(format!(" ORDER BY {sort}, t.id LIMIT ")).push_bind(page.size()).push(" OFFSET ").push_bind(page.offset());
    let rows: Vec<(Value,)> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(Page::new(rows.into_iter().map(|(v,)| fix_bools(c, v)).collect(), total, &page)))
}

async fn options(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let c = find(&key)?;
    let mut parts = vec!["'id', t.id", "'code', t.code"];
    if has_field(c, "name") {
        parts.push("'name', t.name");
    }
    if has_field(c, "text_color") {
        parts.push("'text_color', t.text_color, 'bg_color', t.bg_color");
    }
    if c.tree {
        parts.push("'parent_id', t.parent_id");
    }
    if has_field(c, "rate") {
        parts.push("'rate', t.rate");
    }
    if has_field(c, "is_payroll") {
        parts.push("'is_payroll', t.is_payroll = 1");
    }
    let filter_expr;
    if let Some(col) = c.parent_filter {
        filter_expr = format!("'{col}', t.{col}");
        parts.push(&filter_expr);
    }
    let mut qb =
        QueryBuilder::<MySql>::new(format!("SELECT JSON_OBJECT({}) FROM {} t WHERE 1 = 1", parts.join(", "), c.table));
    push_scope(&mut qb, c, &user);
    if has_field(c, "is_active") && !params.contains_key("all") {
        qb.push(" AND t.is_active = 1");
    }
    if let Some(col) = c.parent_filter {
        if let Some(v) = params.get(col).and_then(|v| v.parse::<u64>().ok()) {
            qb.push(format!(" AND t.{col} = ")).push_bind(v);
        }
    }
    qb.push(format!(" ORDER BY {} LIMIT 2000", c.default_sort));
    let rows: Vec<(Value,)> = qb.build_query_as().fetch_all(&state.db).await?;
    Ok(Json(json!({ "items": rows.into_iter().map(|(v,)| v).collect::<Vec<_>>() })))
}

async fn get_one(
    State(state): State<AppState>,
    user: AuthUser,
    Path((key, id)): Path<(String, u64)>,
) -> ApiResult<Json<Value>> {
    let c = find(&key)?;
    user.require(&format!("{}.view", c.perm))?;
    Ok(Json(fetch_one(&state, c, &user, id).await?))
}

enum Bind {
    Str(Option<String>),
    I64(Option<i64>),
    U64(Option<u64>),
    Dec(Option<Decimal>),
    Bool(bool),
}

fn push_value(qb: &mut QueryBuilder<'_, MySql>, b: Bind) {
    match b {
        Bind::Str(v) => qb.push_bind(v),
        Bind::I64(v) => qb.push_bind(v),
        Bind::U64(v) => qb.push_bind(v),
        Bind::Dec(v) => qb.push_bind(v),
        Bind::Bool(v) => qb.push_bind(v),
    };
}

/// Đọc & kiểm tra giá trị từng trường từ body JSON.
fn parse_body(c: &Catalog, body: &Map<String, Value>, creating: bool) -> Result<Vec<(&'static str, Bind)>, AppError> {
    let mut errors: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut out = Vec::new();
    for f in c.fields {
        if !creating && f.immutable {
            continue;
        }
        let raw = body.get(f.name).filter(|v| !v.is_null());
        let text = raw.map(|v| match v {
            Value::String(s) => s.trim().to_string(),
            other => other.to_string(),
        });
        let text = text.filter(|s| !s.is_empty());
        let mut err = |m: String| errors.entry(f.name.to_string()).or_default().push(m);

        if f.required && text.is_none() && !matches!(f.kind, Kind::Bool) {
            err(format!("{} không được để trống", f.label));
            continue;
        }
        let bind = match f.kind {
            Kind::Text(max) => {
                if text.as_ref().is_some_and(|s| s.chars().count() > max) {
                    err(format!("{} tối đa {max} ký tự", f.label));
                }
                Bind::Str(text)
            }
            Kind::Color => {
                if text.as_ref().is_some_and(|s| !is_hex_color(s)) {
                    err(format!("{} phải có dạng #RRGGBB", f.label));
                }
                Bind::Str(text)
            }
            Kind::Int => match text.as_deref().map(str::parse::<i64>) {
                Some(Err(_)) => {
                    err(format!("{} phải là số nguyên", f.label));
                    continue;
                }
                Some(Ok(v)) => Bind::I64(Some(v)),
                None if f.name == "sort_order" => Bind::I64(Some(0)),
                None => Bind::I64(None),
            },
            Kind::Decimal => match text.as_deref().map(str::parse::<Decimal>) {
                Some(Err(_)) => {
                    err(format!("{} phải là số", f.label));
                    continue;
                }
                Some(Ok(v)) if v.is_sign_negative() => {
                    err(format!("{} không được âm", f.label));
                    continue;
                }
                v => Bind::Dec(v.and_then(Result::ok)),
            },
            Kind::Bool => Bind::Bool(match raw {
                Some(Value::Bool(b)) => *b,
                Some(Value::Number(n)) => n.as_i64() == Some(1),
                Some(Value::String(s)) => s == "true" || s == "1",
                _ => f.name == "is_active", // mặc định đang sử dụng
            }),
            Kind::Ref { .. } => match text.as_deref().map(str::parse::<u64>) {
                Some(Err(_)) => {
                    err(format!("{} không hợp lệ", f.label));
                    continue;
                }
                v => Bind::U64(v.and_then(Result::ok)),
            },
        };
        out.push((f.name, bind));
    }
    if errors.is_empty() {
        Ok(out)
    } else {
        Err(AppError::Validation(errors))
    }
}

/// Không cho chọn chính nó hoặc con cháu của nó làm cha.
async fn check_tree(state: &AppState, c: &Catalog, id: u64, parent: Option<u64>) -> ApiResult<()> {
    let mut cur = parent;
    for _ in 0..32 {
        let Some(p) = cur else { return Ok(()) };
        if p == id {
            return Err(AppError::field("parent_id", "Không thể chọn chính nó hoặc cấp con của nó làm cấp cha").into());
        }
        let row: Option<(Option<u64>,)> = sqlx::query_as(&format!("SELECT parent_id FROM {} WHERE id = ?", c.table))
            .bind(p)
            .fetch_optional(&state.db)
            .await?;
        cur = row.and_then(|(x,)| x);
    }
    Err(AppError::field("parent_id", "Cây danh mục quá sâu").into())
}

fn require_scope_for_write(c: &Catalog, user: &AuthUser, values: &[(&str, Bind)]) -> ApiResult<()> {
    if let (Some(col), DataScope::Warehouse) = (c.warehouse_scope, user.authz.data_scope) {
        if col == "id" {
            // Người chỉ được xem kho được gán thì không được tạo kho mới.
            return Err(AppError::Forbidden.into());
        }
        for (name, b) in values {
            if *name == col {
                if let Bind::U64(Some(w)) = b {
                    if !user.authz.warehouse_ids.contains(w) {
                        return Err(AppError::Forbidden.into());
                    }
                }
            }
        }
    }
    Ok(())
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(key): Path<String>,
    Json(body): Json<Map<String, Value>>,
) -> ApiResult<Json<Value>> {
    let c = find(&key)?;
    user.require(&format!("{}.create", c.perm))?;
    let values = parse_body(c, &body, true)?;
    require_scope_for_write(c, &user, &values)?;

    let mut tx = state.db.begin().await?;
    let mut qb = QueryBuilder::<MySql>::new(format!("INSERT INTO {} (", c.table));
    qb.push(values.iter().map(|(n, _)| *n).collect::<Vec<_>>().join(", "));
    qb.push(") VALUES (");
    for (i, (_, b)) in values.into_iter().enumerate() {
        if i > 0 {
            qb.push(", ");
        }
        push_value(&mut qb, b);
    }
    qb.push(")");
    let id = qb.build().execute(&mut *tx).await?.last_insert_id();

    let mut sel = QueryBuilder::<MySql>::new(format!("SELECT {} FROM {} t WHERE t.id = ", select_json(c), c.table));
    sel.push_bind(id);
    let (after,): (Value,) = sel.build_query_as().fetch_one(&mut *tx).await?;
    let after = fix_bools(c, after);
    log_change(
        &mut *tx,
        &user.actor,
        "CREATE",
        "catalog",
        c.table,
        id,
        after["code"].as_str(),
        None,
        Some(after.clone()),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((key, id)): Path<(String, u64)>,
    Json(body): Json<Map<String, Value>>,
) -> ApiResult<Json<Value>> {
    let c = find(&key)?;
    user.require(&format!("{}.update", c.perm))?;
    let before = fetch_one(&state, c, &user, id).await?;
    let values = parse_body(c, &body, false)?;
    if c.tree {
        let parent = values.iter().find_map(|(n, b)| match (n, b) {
            (&"parent_id", Bind::U64(p)) => Some(*p),
            _ => None,
        });
        check_tree(&state, c, id, parent.flatten()).await?;
    }

    let mut tx = state.db.begin().await?;
    let mut qb = QueryBuilder::<MySql>::new(format!("UPDATE {} SET ", c.table));
    for (i, (name, b)) in values.into_iter().enumerate() {
        if i > 0 {
            qb.push(", ");
        }
        qb.push(format!("{name} = "));
        push_value(&mut qb, b);
    }
    qb.push(" WHERE id = ").push_bind(id);
    qb.build().execute(&mut *tx).await?;

    let mut sel = QueryBuilder::<MySql>::new(format!("SELECT {} FROM {} t WHERE t.id = ", select_json(c), c.table));
    sel.push_bind(id);
    let (after,): (Value,) = sel.build_query_as().fetch_one(&mut *tx).await?;
    let after = fix_bools(c, after);
    log_change(
        &mut *tx,
        &user.actor,
        "UPDATE",
        "catalog",
        c.table,
        id,
        after["code"].as_str(),
        Some(before),
        Some(after.clone()),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((key, id)): Path<(String, u64)>,
) -> ApiResult<Json<Value>> {
    let c = find(&key)?;
    user.require(&format!("{}.delete", c.perm))?;
    let before = fetch_one(&state, c, &user, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query(&format!("DELETE FROM {} WHERE id = ?", c.table)).bind(id).execute(&mut *tx).await?;
    log_change(
        &mut *tx,
        &user.actor,
        "DELETE",
        "catalog",
        c.table,
        id,
        before["code"].as_str(),
        Some(before.clone()),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}
