//! Tìm kiếm nhanh toàn cục (Ctrl+K, §5.16): đối tác, sản phẩm, chứng từ.
//!
//! - Đối tác và sản phẩm tìm không dấu theo `search_text` (mã, tên, SĐT, SKU...), nhiều từ thì phải khớp đủ các từ, không cần
//!   đúng thứ tự; barcode phải đúng cả mã. Chứng từ tìm theo đầu số phiếu (đơn bán thêm SĐT nhận hàng, mã vận đơn) để dùng
//!   index, không quét bảng lớn.
//! - Mỗi loại chỉ tìm khi người dùng có quyền xem loại đó, lọc phạm vi dữ liệu bằng đúng điều kiện của màn danh sách.
//! - Mỗi kết quả kèm đường dẫn `?open=<id>` mở thẳng chi tiết.

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use miho_core::inventory::Direction;
use miho_core::stock::vn_date;
use miho_core::text::normalize_search;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::{like_pattern, prefix_pattern};
use crate::error::ApiResult;
use crate::routes::partners::{own_only, Kind};
use crate::routes::reports::push_order_scope;
use crate::routes::stock_documents::{doc_types, perm as stock_perm, push_warehouse_scope};
use crate::routes::{cash_vouchers, cod_settlements, landed_costs, stock_transfers};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(search))
}

/// Số kết quả tối đa mỗi loại.
const LIMIT: u32 = 5;

/// Số phiếu khớp tối đa lấy ra ở mỗi cột trước khi lọc loại phiếu và phạm vi. Nhờ vậy gõ đầu số rất chung ("PN") hay chuỗi
/// không khớp gì cũng không quét cả bảng; đổi lại, người có phạm vi hẹp phải gõ thêm vài ký tự mới thấy phiếu cũ.
const CANDIDATES: u32 = 1000;

#[derive(Serialize, sqlx::FromRow)]
struct Row {
    id: u64,
    code: String,
    name: Option<String>,
    /// Dòng phụ: SĐT của đối tác, SKU khớp của sản phẩm.
    sub: Option<String>,
}

#[derive(Serialize)]
struct Hit {
    id: u64,
    code: String,
    name: Option<String>,
    sub: Option<String>,
    date: Option<NaiveDate>,
    path: String,
}

#[derive(Serialize)]
struct Group {
    key: &'static str,
    label: &'static str,
    items: Vec<Hit>,
}

/// Từ khoá đã tách cho hai kiểu tìm.
#[derive(Debug, PartialEq)]
struct Terms {
    /// Các từ không dấu để tìm trong `search_text`.
    words: Vec<String>,
    /// Đầu số phiếu / SĐT / mã vận đơn / barcode; không có khi gõ tên nhiều từ.
    code: Option<String>,
}

/// Dưới 2 ký tự thì chưa tìm. SĐT hay gõ cách quãng ("0901 234 567") nên bỏ khoảng trắng khi toàn chữ số.
fn parse(q: &str) -> Option<Terms> {
    let q: String = q.trim().chars().take(100).collect();
    if q.chars().count() < 2 {
        return None;
    }
    let digits = q.chars().all(|c| c.is_ascii_digit() || c.is_whitespace());
    let compact: String = q.chars().filter(|c| !c.is_whitespace()).collect();
    let words = if digits {
        vec![compact.clone()]
    } else {
        normalize_search(&q).split_whitespace().map(String::from).collect()
    };
    Some(Terms { words, code: (digits || compact == q).then_some(compact) })
}

fn push_words(qb: &mut QueryBuilder<'_, MySql>, col: &str, words: &[String]) {
    for (i, w) in words.iter().enumerate() {
        qb.push(if i == 0 { "" } else { " AND " }).push(format!("{col} LIKE ")).push_bind(like_pattern(w));
    }
}

// ---------------------------------------------------------------- đối tác, sản phẩm

async fn partners(db: &MySqlPool, user: &AuthUser, kind: Kind, t: &Terms) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new("SELECT p.id, p.code, p.name, p.phone AS sub FROM partners p WHERE ");
    qb.push(kind.condition());
    if own_only(user, kind) {
        qb.push(" AND p.owner_user_id = ").push_bind(user.id);
    }
    qb.push(" AND (");
    push_words(&mut qb, "p.search_text", &t.words);
    let first = t.words.first().cloned().unwrap_or_default();
    // Khớp đầu mã hoặc đầu tên lên trước.
    qb.push(") ORDER BY (p.code LIKE ").push_bind(prefix_pattern(t.code.as_deref().unwrap_or(&first)));
    qb.push(" OR p.search_text LIKE ").push_bind(prefix_pattern(&t.words.join(" ")));
    qb.push(") DESC, p.name, p.id LIMIT ").push_bind(LIMIT);
    Ok(qb.build_query_as().fetch_all(db).await?)
}

/// Một dòng mỗi sản phẩm; dòng phụ là SKU khớp đầu tiên.
async fn products(db: &MySqlPool, t: &Terms) -> ApiResult<Vec<Row>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT p.id, p.code, p.name, MIN(v.sku) AS sub FROM product_variants v JOIN products p ON p.id = v.product_id
          WHERE (",
    );
    push_words(&mut qb, "v.search_text", &t.words);
    qb.push(")");
    if let Some(code) = &t.code {
        qb.push(" OR v.barcode = ")
            .push_bind(code.clone())
            .push(" OR p.id IN (SELECT u.product_id FROM product_units u WHERE u.barcode = ")
            .push_bind(code.clone())
            .push(")");
    }
    let first = t.code.clone().or_else(|| t.words.first().cloned()).unwrap_or_default();
    qb.push(" GROUP BY p.id, p.code, p.name ORDER BY (p.code LIKE ").push_bind(prefix_pattern(&first));
    qb.push(" OR MIN(v.sku) LIKE ").push_bind(prefix_pattern(&first));
    qb.push(") DESC, p.name, p.id LIMIT ").push_bind(LIMIT);
    Ok(qb.build_query_as().fetch_all(db).await?)
}

// ---------------------------------------------------------------- chứng từ

type Scope = fn(&mut QueryBuilder<'_, MySql>, &AuthUser);

struct Doc {
    key: &'static str,
    label: &'static str,
    perm: String,
    path: &'static str,
    table: &'static str,
    alias: &'static str,
    /// Bảng lấy tên hiện kèm (đối tác hoặc kho), bí danh `x`.
    join: &'static str,
    date: &'static str,
    /// Điều kiện riêng của loại (vd loại phiếu kho), rỗng khi không có.
    filter: String,
    /// Cột tìm thêm theo tiền tố ngoài số phiếu.
    extra: &'static [&'static str],
    scope: Scope,
}

fn no_scope(_: &mut QueryBuilder<'_, MySql>, _: &AuthUser) {}

/// Khách trả / đổi hàng: Sales chỉ thấy phiếu của đơn mình phụ trách. Trả hàng NCC không có đơn bán gốc nên họ không thấy.
fn return_scope(qb: &mut QueryBuilder<'_, MySql>, user: &AuthUser) {
    push_warehouse_scope(qb, user, "r.warehouse_id");
    if user.authz.data_scope == DataScope::Own {
        qb.push(" AND r.origin_type = 'SO' AND r.origin_id IN (SELECT id FROM sales_orders WHERE salesperson_id = ")
            .push_bind(user.id)
            .push(")");
    }
}

fn docs() -> Vec<Doc> {
    let stock = |dir: Direction, key, label, path| Doc {
        key,
        label,
        perm: stock_perm(dir, "view"),
        path,
        table: "stock_documents",
        alias: "d",
        join: "LEFT JOIN warehouses x ON x.id = d.warehouse_id",
        date: "d.doc_date",
        filter: format!(" AND d.doc_type IN ('{}')", doc_types(dir).join("', '")),
        extra: &[],
        scope: |qb, user| push_warehouse_scope(qb, user, "d.warehouse_id"),
    };
    let returns = |types: &str, key, label, perm: &str, path| Doc {
        key,
        label,
        perm: perm.into(),
        path,
        table: "return_orders",
        alias: "r",
        join: "LEFT JOIN partners x ON x.id = r.partner_id",
        date: "r.created_at",
        filter: format!(" AND r.return_type = '{types}'"),
        extra: &[],
        scope: return_scope,
    };
    vec![
        Doc {
            key: "sales_order",
            label: "Đơn bán",
            perm: "sales.order.view".into(),
            path: "/sales/orders",
            table: "sales_orders",
            alias: "so",
            join: "LEFT JOIN partners x ON x.id = so.customer_id",
            date: "so.order_date",
            filter: String::new(),
            extra: &["shipping_phone", "tracking_no"],
            scope: push_order_scope,
        },
        Doc {
            key: "purchase_order",
            label: "Đơn mua",
            perm: "purchase.order.view".into(),
            path: "/purchase/orders",
            table: "purchase_orders",
            alias: "po",
            join: "LEFT JOIN partners x ON x.id = po.supplier_id",
            date: "CAST(po.order_date AS DATETIME)",
            filter: String::new(),
            extra: &[],
            scope: |qb, user| push_warehouse_scope(qb, user, "po.warehouse_id"),
        },
        stock(Direction::In, "receipt", "Phiếu nhập kho", "/inventory/receipts"),
        stock(Direction::Out, "issue", "Phiếu xuất kho", "/inventory/issues"),
        Doc {
            key: "transfer",
            label: "Chuyển kho",
            perm: "inventory.transfer.view".into(),
            path: "/inventory/transfers",
            table: "stock_transfers",
            alias: "t",
            join: "LEFT JOIN warehouses x ON x.id = t.from_warehouse_id",
            date: "t.created_at",
            filter: String::new(),
            extra: &[],
            scope: stock_transfers::push_scope,
        },
        Doc {
            key: "damage",
            label: "Hàng lỗi / hỏng",
            perm: "inventory.damage.view".into(),
            path: "/inventory/damages",
            table: "damage_reports",
            alias: "dr",
            join: "LEFT JOIN warehouses x ON x.id = dr.warehouse_id",
            date: "dr.created_at",
            filter: String::new(),
            extra: &[],
            scope: |qb, user| push_warehouse_scope(qb, user, "dr.warehouse_id"),
        },
        Doc {
            key: "count",
            label: "Kiểm kê",
            perm: "inventory.count.view".into(),
            path: "/inventory/counts",
            table: "stock_counts",
            alias: "sc",
            join: "LEFT JOIN warehouses x ON x.id = sc.warehouse_id",
            date: "sc.created_at",
            filter: String::new(),
            extra: &[],
            scope: |qb, user| push_warehouse_scope(qb, user, "sc.warehouse_id"),
        },
        returns("CUSTOMER_RETURN", "customer_return", "Khách trả hàng", "sales.return.view", "/sales/returns"),
        returns("EXCHANGE", "exchange", "Khách đổi hàng", "sales.return.view", "/sales/exchanges"),
        returns("SUPPLIER_RETURN", "supplier_return", "Trả hàng NCC", "purchase.return.view", "/purchase/returns"),
        Doc {
            key: "landed_cost",
            label: "Chi phí mua hàng",
            perm: "purchase.landed_cost.view".into(),
            path: "/purchase/landed-costs",
            table: "landed_costs",
            alias: "c",
            join: "LEFT JOIN partners x ON 1 = 0",
            date: "CAST(c.cost_date AS DATETIME)",
            filter: String::new(),
            extra: &[],
            scope: landed_costs::push_scope,
        },
        Doc {
            key: "cod_settlement",
            label: "Đối soát COD / sàn",
            perm: "sales.cod.view".into(),
            path: "/sales/cod",
            table: "cod_settlements",
            alias: "s",
            join: "LEFT JOIN partners x ON x.id = s.partner_id",
            date: "CAST(s.doc_date AS DATETIME)",
            filter: String::new(),
            extra: &["partner_statement_no"],
            scope: cod_settlements::push_scope,
        },
        Doc {
            key: "cash_voucher",
            label: "Phiếu thu / chi",
            perm: "cash.voucher.view".into(),
            path: "/cash/vouchers",
            table: "cash_vouchers",
            alias: "v",
            join: "LEFT JOIN partners x ON x.id = v.partner_id",
            date: "CAST(v.posting_date AS DATETIME)",
            filter: String::new(),
            extra: &[],
            scope: cash_vouchers::push_scope,
        },
        Doc {
            key: "expense",
            label: "Chi phí hoạt động",
            perm: "expense.expense.view".into(),
            path: "/expenses/list",
            table: "expenses",
            alias: "e",
            join: "LEFT JOIN partners x ON x.id = e.partner_id",
            date: "CAST(e.expense_date AS DATETIME)",
            filter: String::new(),
            extra: &["invoice_no"],
            scope: no_scope,
        },
    ]
}

/// Phiếu có số (hoặc cột phụ) bắt đầu bằng `code`, mới nhất trước.
async fn find_doc(db: &MySqlPool, user: &AuthUser, d: &Doc, code: &str) -> ApiResult<Vec<Hit>> {
    let a = d.alias;
    // Ngày kiểu DATE đã là ngày VN, đổi sang DATETIME 00:00; kiểu DATETIME là giờ UTC nên `vn_date` cộng 7 giờ. Cả hai cho
    // đúng ngày vì 00:00 + 7 giờ vẫn cùng ngày.
    let mut qb = QueryBuilder::<MySql>::new(format!("SELECT {a}.id, {a}.code, x.name, {} FROM (", d.date));
    // Mỗi cột một câu con sắp theo chính cột đó để MySQL đi theo index, không quét ngược khoá chính.
    for (i, col) in ["code"].iter().chain(d.extra).enumerate() {
        qb.push(if i == 0 { "(SELECT id FROM " } else { " UNION (SELECT id FROM " })
            .push(format!("{} WHERE {col} LIKE ", d.table))
            .push_bind(prefix_pattern(code))
            .push(format!(" ORDER BY {col} DESC LIMIT "))
            .push_bind(CANDIDATES)
            .push(")");
    }
    qb.push(format!(") hit JOIN {} {a} ON {a}.id = hit.id {} WHERE 1 = 1", d.table, d.join)).push(&d.filter);
    (d.scope)(&mut qb, user);
    qb.push(format!(" ORDER BY {a}.id DESC LIMIT ")).push_bind(LIMIT);
    let rows: Vec<(u64, String, Option<String>, Option<DateTime<Utc>>)> = qb.build_query_as().fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .map(|(id, code, name, at)| Hit {
            id,
            code,
            name,
            sub: None,
            date: at.map(vn_date),
            path: format!("{}?open={id}", d.path),
        })
        .collect())
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
}

async fn search(State(state): State<AppState>, user: AuthUser, Query(q): Query<SearchQuery>) -> ApiResult<Json<Value>> {
    let Some(t) = parse(&q.q) else { return Ok(Json(json!({ "groups": [] }))) };
    let db = &state.db;
    let mut groups: Vec<Group> = Vec::new();
    let mut add = |key, label, items: Vec<Hit>| {
        if !items.is_empty() {
            groups.push(Group { key, label, items });
        }
    };
    let hits = |rows: Vec<Row>, path: &str| -> Vec<Hit> {
        rows.into_iter()
            .map(|r| Hit {
                path: format!("{path}?open={}", r.id),
                id: r.id,
                code: r.code,
                name: r.name,
                sub: r.sub,
                date: None,
            })
            .collect()
    };
    if let Some(code) = &t.code {
        for d in docs().iter().filter(|d| user.can(&d.perm)) {
            add(d.key, d.label, find_doc(db, &user, d, code).await?);
        }
    }
    for (kind, key, label, path) in [
        (Kind::Customer, "customer", "Khách hàng", "/partners/customers"),
        (Kind::Supplier, "supplier", "Nhà cung cấp", "/partners/suppliers"),
        (Kind::Collector, "collector", "ĐVVC & sàn thu hộ", "/partners/collectors"),
    ] {
        if user.can(&kind.perm("view")) {
            add(key, label, hits(partners(db, &user, kind, &t).await?, path));
        }
    }
    if user.can("product.product.view") {
        add("product", "Sản phẩm", hits(products(db, &t).await?, "/products/list"));
    }
    Ok(Json(json!({ "groups": groups })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn terms(words: &[&str], code: Option<&str>) -> Option<Terms> {
        Some(Terms { words: words.iter().map(|s| s.to_string()).collect(), code: code.map(String::from) })
    }

    #[test]
    fn parse_splits_names_and_keeps_codes() {
        assert_eq!(parse("  DH2701 "), terms(&["dh2701"], Some("DH2701")));
        assert_eq!(parse("Đặng  Văn An"), terms(&["dang", "van", "an"], None));
        assert_eq!(parse("0901 234 567"), terms(&["0901234567"], Some("0901234567")));
        assert_eq!((parse("a"), parse("  ")), (None, None));
    }

    #[test]
    fn docs_are_unique_and_permissions_exist() {
        let all: Vec<String> = miho_core::permissions::all().into_iter().map(|p| p.code).collect();
        let docs = docs();
        let keys: std::collections::HashSet<_> = docs.iter().map(|d| d.key).collect();
        assert_eq!(keys.len(), docs.len());
        for d in &docs {
            assert!(all.contains(&d.perm), "{}: không có quyền {}", d.key, d.perm);
        }
    }
}
