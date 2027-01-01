//! Danh mục quyền (module.feature.action) khai báo trong code, đồng bộ vào bảng
//! `permissions` khi API khởi động. Vai trò ADMIN luôn được gán toàn bộ quyền.
//! Các vai trò dựng sẵn khác được gán quyền mặc định một lần (`DEFAULT_ROLES`), sau đó do Admin
//! tích chọn trên màn hình phân quyền.

use sqlx::MySqlPool;

/// (module, feature, tên nhóm chức năng, danh sách (action, tên thao tác))
type FeatureDef = (&'static str, &'static str, &'static str, &'static [(&'static str, &'static str)]);

const CRUD: &[(&str, &str)] =
    &[("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá"), ("export", "Xuất Excel")];
const CRUD_IMPORT: &[(&str, &str)] = &[
    ("view", "Xem"),
    ("create", "Thêm"),
    ("update", "Sửa"),
    ("delete", "Xoá"),
    ("import", "Nhập Excel"),
    ("export", "Xuất Excel"),
];
const DOC: &[(&str, &str)] = &[
    ("view", "Xem"),
    ("create", "Thêm"),
    ("update", "Sửa"),
    ("delete", "Xoá nháp"),
    ("post", "Ghi sổ / Hoàn tất"),
    ("cancel", "Huỷ"),
    ("print", "In"),
    ("export", "Xuất Excel"),
];
const VIEW_EXPORT: &[(&str, &str)] = &[("view", "Xem"), ("export", "Xuất Excel")];

pub const FEATURES: &[FeatureDef] = &[
    // Bán hàng
    (
        "sales",
        "order",
        "Đơn bán hàng",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("delete", "Xoá nháp"),
            ("confirm", "Xác nhận"),
            ("approve", "Duyệt"),
            ("pack", "Đóng gói"),
            ("ship", "Giao vận chuyển"),
            ("deliver", "Xác nhận giao thành công"),
            ("cancel", "Huỷ"),
            ("price_override", "Sửa giá / chiết khấu"),
            ("view_cost", "Xem giá vốn & lãi gộp"),
            ("print", "In"),
            ("export", "Xuất Excel"),
            ("import", "Nhập Excel"),
        ],
    ),
    ("sales", "order_cost", "Chi phí đơn hàng", CRUD),
    ("sales", "return", "Trả hàng / Đổi hàng", DOC),
    ("sales", "cod", "Đối soát COD / sàn", DOC),
    ("sales", "price_list", "Bảng giá", CRUD_IMPORT),
    // Đối tác
    ("partner", "customer", "Khách hàng", CRUD_IMPORT),
    ("partner", "supplier", "Nhà cung cấp", CRUD_IMPORT),
    ("partner", "collector", "ĐVVC & sàn thu hộ (công nợ COD / tiền sàn)", CRUD),
    // Mua hàng
    (
        "purchase",
        "order",
        "Đơn mua hàng",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("delete", "Xoá nháp"),
            ("approve", "Duyệt"),
            ("close", "Đóng đơn"),
            ("cancel", "Huỷ"),
            ("print", "In"),
            ("export", "Xuất Excel"),
        ],
    ),
    ("purchase", "landed_cost", "Chi phí mua hàng (phân bổ vào giá vốn)", DOC),
    ("purchase", "return", "Trả hàng nhà cung cấp", DOC),
    // Sản phẩm
    (
        "product",
        "product",
        "Sản phẩm",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("delete", "Xoá"),
            ("view_cost", "Xem giá vốn"),
            ("import", "Nhập Excel"),
            ("export", "Xuất Excel"),
            ("print_label", "In tem / mã vạch"),
        ],
    ),
    ("product", "category", "Danh mục sản phẩm", CRUD),
    // Kho
    ("inventory", "stock", "Tồn kho", &[("view", "Xem"), ("view_value", "Xem giá trị tồn"), ("export", "Xuất Excel")]),
    ("inventory", "receipt", "Phiếu nhập kho", DOC),
    ("inventory", "issue", "Phiếu xuất kho", DOC),
    (
        "inventory",
        "transfer",
        "Chuyển kho",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("delete", "Xoá nháp"),
            ("ship", "Xuất đi"),
            ("receive", "Nhận hàng"),
            ("cancel", "Huỷ"),
            ("print", "In"),
            ("export", "Xuất Excel"),
        ],
    ),
    (
        "inventory",
        "damage",
        "Hàng lỗi / hỏng",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("delete", "Xoá nháp"),
            ("approve", "Duyệt"),
            ("post", "Xử lý"),
            ("cancel", "Huỷ"),
            ("print", "In"),
            ("export", "Xuất Excel"),
        ],
    ),
    (
        "inventory",
        "count",
        "Kiểm kê",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Nhập số đếm"),
            ("delete", "Xoá nháp"),
            ("approve", "Duyệt chênh lệch"),
            ("cancel", "Huỷ"),
            ("print", "In"),
            ("export", "Xuất Excel"),
        ],
    ),
    ("inventory", "warehouse", "Kho & vị trí", CRUD),
    // Quỹ
    ("cash", "voucher", "Phiếu thu / chi / chuyển quỹ", DOC),
    ("cash", "book", "Sổ quỹ", VIEW_EXPORT),
    ("cash", "account", "Tài khoản quỹ", CRUD),
    // Chi phí
    ("expense", "expense", "Chi phí hoạt động", DOC),
    (
        "expense",
        "allocation",
        "Phân bổ chi phí",
        &[("view", "Xem"), ("create", "Thêm quy tắc"), ("update", "Sửa"), ("delete", "Xoá"), ("run", "Chạy phân bổ")],
    ),
    ("expense", "payroll", "Bảng lương", DOC),
    // Công nợ
    ("debt", "receivable", "Công nợ phải thu", VIEW_EXPORT),
    ("debt", "payable", "Công nợ phải trả", VIEW_EXPORT),
    ("debt", "reconciliation", "Đối chiếu công nợ", DOC),
    ("debt", "opening", "Công nợ đầu kỳ", &[("view", "Xem"), ("create", "Nhập"), ("delete", "Xoá")]),
    ("debt", "offset", "Cấn trừ trả trước", &[("create", "Cấn trừ"), ("cancel", "Huỷ cấn trừ")]),
    // Kế toán quản trị
    (
        "accounting",
        "period",
        "Kỳ kế toán",
        &[("view", "Xem"), ("open", "Mở kỳ"), ("close", "Khoá kỳ"), ("reopen", "Mở lại kỳ")],
    ),
    ("accounting", "account", "Hệ thống tài khoản", CRUD),
    ("accounting", "mapping", "Định khoản tự động", &[("view", "Xem"), ("update", "Sửa")]),
    (
        "accounting",
        "journal",
        "Sổ nhật ký chung & bút toán tay",
        &[
            ("view", "Xem"),
            ("create", "Bút toán tay: thêm / sửa / gửi duyệt"),
            ("approve", "Duyệt bút toán tay"),
            ("cancel", "Huỷ bút toán tay"),
            ("regenerate", "Sinh lại bút toán"),
            ("export", "Xuất Excel"),
        ],
    ),
    ("accounting", "opening", "Số dư đầu kỳ", &[("view", "Xem"), ("update", "Nhập / sửa")]),
    // Báo cáo
    ("report", "sales", "Báo cáo bán hàng", VIEW_EXPORT),
    ("report", "profit", "Báo cáo lãi lỗ", VIEW_EXPORT),
    ("report", "inventory", "Báo cáo xuất nhập tồn", VIEW_EXPORT),
    ("report", "debt", "Báo cáo công nợ", VIEW_EXPORT),
    ("report", "cash", "Báo cáo dòng tiền", VIEW_EXPORT),
    ("report", "expense", "Báo cáo chi phí", VIEW_EXPORT),
    ("report", "ledger", "Sổ cái & bảng cân đối phát sinh", VIEW_EXPORT),
    ("report", "dashboard", "Tổng quan", &[("view", "Xem")]),
    // Danh mục & quản trị
    ("catalog", "lookup", "Danh mục dùng chung (nhãn, lý do, loại…)", CRUD),
    ("catalog", "channel", "Kênh bán", CRUD),
    ("catalog", "carrier", "Đơn vị vận chuyển", CRUD),
    ("catalog", "tax", "Thuế suất", CRUD),
    ("catalog", "unit", "Đơn vị tính", CRUD),
    ("catalog", "expense_category", "Danh mục chi phí", CRUD),
    ("catalog", "department", "Phòng ban", CRUD),
    (
        "admin",
        "user",
        "Người dùng",
        &[
            ("view", "Xem"),
            ("create", "Thêm"),
            ("update", "Sửa"),
            ("lock", "Khoá / mở khoá"),
            ("reset_password", "Đặt lại mật khẩu"),
            ("logout", "Buộc đăng xuất"),
        ],
    ),
    ("admin", "role", "Vai trò & phân quyền", CRUD),
    ("admin", "setting", "Cấu hình hệ thống", &[("view", "Xem"), ("update", "Sửa")]),
    ("admin", "print_template", "Mẫu in", CRUD),
    ("admin", "saved_view", "Bộ lọc đã lưu", &[("share", "Chia sẻ cho vai trò")]),
    ("admin", "notification", "Thông báo & Zalo bot", CRUD),
    ("admin", "mcp", "Kết nối AI (MCP)", CRUD),
    // Giám sát
    ("monitor", "activity", "Nhật ký hoạt động", VIEW_EXPORT),
    ("monitor", "tech", "Nhật ký kỹ thuật", &[("view", "Xem")]),
    (
        "monitor",
        "backup",
        "Sao lưu",
        &[("view", "Xem"), ("run", "Chạy sao lưu"), ("restore", "Kiểm tra khôi phục"), ("download", "Tải bản sao lưu")],
    ),
    ("monitor", "ip", "Quy tắc IP", CRUD),
];

/// Tên hiển thị của các phân hệ (dùng cho màn hình phân quyền).
pub const MODULES: &[(&str, &str)] = &[
    ("sales", "Bán hàng"),
    ("partner", "Đối tác"),
    ("purchase", "Mua hàng"),
    ("product", "Sản phẩm"),
    ("inventory", "Kho"),
    ("cash", "Quỹ"),
    ("expense", "Chi phí"),
    ("debt", "Công nợ"),
    ("accounting", "Kế toán quản trị"),
    ("report", "Báo cáo"),
    ("catalog", "Danh mục"),
    ("admin", "Quản trị"),
    ("monitor", "Giám sát"),
];

pub struct PermissionDef {
    pub code: String,
    pub module: &'static str,
    pub feature: &'static str,
    pub action: &'static str,
    pub name: String,
}

pub fn all() -> Vec<PermissionDef> {
    FEATURES
        .iter()
        .flat_map(|(module, feature, fname, actions)| {
            actions.iter().map(move |(action, aname)| PermissionDef {
                code: format!("{module}.{feature}.{action}"),
                module,
                feature,
                action,
                name: format!("{fname} — {aname}"),
            })
        })
        .collect()
}

/// Đồng bộ danh mục quyền vào CSDL (thêm mới / cập nhật tên, không xoá quyền cũ đã gán)
/// và gán toàn bộ quyền cho vai trò ADMIN.
pub async fn sync(pool: &MySqlPool) -> anyhow::Result<usize> {
    let defs = all();
    let mut tx = pool.begin().await?;
    for (i, p) in defs.iter().enumerate() {
        sqlx::query(
            "INSERT INTO permissions (code, module, feature, action, name, sort_order) VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE module = VALUES(module), feature = VALUES(feature), action = VALUES(action),
                                     name = VALUES(name), sort_order = VALUES(sort_order)",
        )
        .bind(&p.code)
        .bind(p.module)
        .bind(p.feature)
        .bind(p.action)
        .bind(&p.name)
        .bind(i as i32)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT IGNORE INTO role_permissions (role_id, permission_id)
         SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'ADMIN'",
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(defs.len())
}

/// Quyền mặc định của các vai trò dựng sẵn, theo bảng tác nhân và use case của đặc tả (§4, §6).
/// Mẫu dạng `module.feature.action`, `*` thay cho cả một đoạn. Chỉ gán một lần (`seed_default_roles`);
/// sau đó Admin sửa trên ma trận quyền.
pub const DEFAULT_ROLES: &[(&str, &[&str])] = &[
    // Giám đốc: duyệt đơn / PO / huỷ hàng lỗi / chênh lệch kiểm kê / bút toán tay, xem toàn bộ báo cáo
    (
        "DIRECTOR",
        &[
            "sales.*.view",
            "partner.*.view",
            "purchase.*.view",
            "product.*.view",
            "inventory.*.view",
            "cash.*.view",
            "expense.*.view",
            "debt.*.view",
            "accounting.*.view",
            "report.*.*",
            "monitor.activity.view",
            "sales.order.view_cost",
            "product.product.view_cost",
            "inventory.stock.view_value",
            "sales.order.approve",
            "purchase.order.approve",
            "inventory.damage.approve",
            "inventory.count.approve",
            "accounting.journal.approve",
        ],
    ),
    // Quản lý bán hàng: toàn bộ phân hệ bán hàng (gồm duyệt đơn, bảng giá), khách hàng, công nợ phải thu
    (
        "SALES_MGR",
        &[
            "sales.*.*",
            "partner.customer.*",
            "partner.collector.view",
            "debt.receivable.*",
            "cash.voucher.view",
            "cash.voucher.create",
            "cash.voucher.print",
            "inventory.stock.view",
            "product.*.view",
            "report.dashboard.view",
            "report.sales.*",
            "report.debt.*",
        ],
    ),
    // Nhân viên kinh doanh: đơn của mình từ tạo đến giao, chi phí đơn, khách trả / đổi hàng, lập phiếu thu
    (
        "SALES",
        &[
            "sales.order.view",
            "sales.order.create",
            "sales.order.update",
            "sales.order.delete",
            "sales.order.confirm",
            "sales.order.ship",
            "sales.order.deliver",
            "sales.order.cancel",
            "sales.order.print",
            "sales.order.export",
            "sales.order_cost.view",
            "sales.order_cost.create",
            "sales.order_cost.update",
            "sales.order_cost.delete",
            "sales.return.view",
            "sales.return.create",
            "sales.return.update",
            "sales.return.delete",
            "sales.return.print",
            "sales.price_list.view",
            "partner.customer.view",
            "partner.customer.create",
            "partner.customer.update",
            "partner.customer.export",
            "debt.receivable.view",
            "cash.voucher.view",
            "cash.voucher.create",
            "cash.voucher.print",
            "inventory.stock.view",
            "product.*.view",
            "report.dashboard.view",
        ],
    ),
    // Mua hàng: NCC, sản phẩm, PO (không tự duyệt), trả hàng NCC
    (
        "PURCHASER",
        &[
            "purchase.order.view",
            "purchase.order.create",
            "purchase.order.update",
            "purchase.order.delete",
            "purchase.order.close",
            "purchase.order.cancel",
            "purchase.order.print",
            "purchase.order.export",
            "purchase.return.view",
            "purchase.return.create",
            "purchase.return.update",
            "purchase.return.delete",
            "purchase.return.cancel",
            "purchase.return.print",
            "purchase.return.export",
            "purchase.landed_cost.view",
            "partner.supplier.*",
            "product.product.view",
            "product.product.create",
            "product.product.update",
            "product.product.view_cost",
            "product.product.export",
            "product.product.print_label",
            "product.category.view",
            "debt.payable.view",
            "inventory.stock.view",
            "inventory.receipt.view",
            "report.dashboard.view",
            "report.inventory.view",
        ],
    ),
    // Thủ kho: nhập / xuất / chuyển kho, hàng lỗi, kiểm kê (không tự duyệt), xuất hàng cho đơn, nhập theo PO, nhận hàng trả
    (
        "WAREHOUSE",
        &[
            "inventory.stock.view",
            "inventory.stock.export",
            "inventory.receipt.*",
            "inventory.issue.*",
            "inventory.transfer.*",
            "inventory.damage.view",
            "inventory.damage.create",
            "inventory.damage.update",
            "inventory.damage.delete",
            "inventory.damage.post",
            "inventory.damage.cancel",
            "inventory.damage.print",
            "inventory.damage.export",
            "inventory.count.view",
            "inventory.count.create",
            "inventory.count.update",
            "inventory.count.delete",
            "inventory.count.cancel",
            "inventory.count.print",
            "inventory.count.export",
            "inventory.warehouse.view",
            "sales.order.view",
            "sales.order.pack",
            "sales.order.ship",
            "sales.order.print",
            "sales.return.view",
            "sales.return.update",
            "sales.return.post",
            "sales.return.print",
            "purchase.order.view",
            "purchase.order.print",
            "purchase.return.view",
            "purchase.return.update",
            "purchase.return.post",
            "purchase.return.print",
            "product.*.view",
            "product.product.print_label",
            "report.dashboard.view",
        ],
    ),
    // Thủ quỹ: phiếu thu / chi / chuyển quỹ, sổ quỹ, trả chi phí
    (
        "CASHIER",
        &[
            "cash.voucher.*",
            "cash.book.*",
            "cash.account.view",
            "debt.receivable.view",
            "debt.payable.view",
            "sales.order.view",
            "expense.expense.view",
            "report.dashboard.view",
            "report.cash.*",
        ],
    ),
    // Kế toán: quỹ, chi phí, công nợ, đối soát, chi phí mua hàng, kỳ kế toán, sổ sách, báo cáo
    (
        "ACCOUNTANT",
        &[
            "cash.*.*",
            "expense.*.*",
            "debt.*.*",
            "accounting.*.*",
            "report.*.*",
            "purchase.landed_cost.*",
            "sales.cod.*",
            "sales.order_cost.*",
            "sales.order.view",
            "sales.order.view_cost",
            "sales.order.print",
            "sales.order.export",
            "sales.return.view",
            "purchase.order.view",
            "purchase.order.print",
            "purchase.order.export",
            "purchase.return.view",
            "partner.*.view",
            "partner.collector.*",
            "inventory.*.view",
            "inventory.stock.view_value",
            "inventory.stock.export",
            "product.*.view",
            "product.product.view_cost",
            "catalog.expense_category.*",
        ],
    ),
];

/// Mẫu quyền khớp mã quyền: cùng số đoạn, `*` khớp mọi đoạn.
fn pattern_matches(pattern: &str, code: &str) -> bool {
    let (p, c): (Vec<_>, Vec<_>) = (pattern.split('.').collect(), code.split('.').collect());
    p.len() == c.len() && p.iter().zip(&c).all(|(p, c)| *p == "*" || p == c)
}

/// Mã quyền mặc định của một vai trò (theo thứ tự danh mục quyền).
pub fn default_codes(patterns: &[&str]) -> Vec<String> {
    all().into_iter().map(|p| p.code).filter(|c| patterns.iter().any(|p| pattern_matches(p, c))).collect()
}

/// Gán quyền mặc định cho các vai trò dựng sẵn, một lần duy nhất (đánh dấu bằng khoá
/// `system_settings.default_role_permissions`). Chỉ thêm, không gỡ quyền đã tích; vai trò đã bị xoá thì bỏ qua.
/// Người dùng của vai trò được tăng `version` để nạp lại quyền. Trả về số quyền đã thêm.
pub async fn seed_default_roles(pool: &MySqlPool) -> anyhow::Result<u64> {
    let mut tx = pool.begin().await?;
    let done: Option<(String,)> = sqlx::query_as(
        "SELECT setting_key FROM system_settings WHERE setting_key = 'default_role_permissions' FOR UPDATE",
    )
    .fetch_optional(&mut *tx)
    .await?;
    if done.is_some() {
        return Ok(0);
    }
    let mut added = 0;
    for (role, patterns) in DEFAULT_ROLES {
        for code in default_codes(patterns) {
            added += sqlx::query(
                "INSERT IGNORE INTO role_permissions (role_id, permission_id)
                 SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ? WHERE r.code = ?",
            )
            .bind(&code)
            .bind(role)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        sqlx::query(
            "UPDATE users SET version = version + 1
              WHERE id IN (SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = ?)",
        )
        .bind(role)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query("INSERT INTO system_settings (setting_key, setting_value) VALUES ('default_role_permissions', JSON_OBJECT('seeded_at', UTC_TIMESTAMP()))")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(added)
}

#[cfg(test)]
mod tests {
    #[test]
    fn default_role_patterns_valid() {
        for (role, patterns) in super::DEFAULT_ROLES {
            for p in *patterns {
                assert!(!super::default_codes(&[p]).is_empty(), "{role}: mẫu {p} không khớp quyền nào");
            }
            let codes = super::default_codes(patterns);
            assert!(!codes.iter().any(|c| c.starts_with("admin.")), "{role} không được có quyền quản trị");
        }
        assert!(super::pattern_matches("sales.*.view", "sales.order.view"));
        assert!(!super::pattern_matches("sales.*.view", "sales.order.view_cost"));
        assert!(!super::pattern_matches("inventory.*.view", "inventory.stock"));
    }

    #[test]
    fn default_roles_respect_approval_split() {
        let has = |role: &str, code: &str| {
            let (_, p) = super::DEFAULT_ROLES.iter().find(|(r, _)| *r == role).unwrap();
            super::default_codes(p).iter().any(|c| c == code)
        };
        assert!(has("SALES", "sales.order.create") && !has("SALES", "sales.order.approve"));
        assert!(has("SALES_MGR", "sales.order.approve"));
        assert!(has("PURCHASER", "purchase.order.create") && !has("PURCHASER", "purchase.order.approve"));
        assert!(has("DIRECTOR", "purchase.order.approve"));
        assert!(has("WAREHOUSE", "inventory.receipt.post") && !has("WAREHOUSE", "inventory.count.approve"));
        assert!(has("ACCOUNTANT", "accounting.period.close"));
    }

    #[test]
    fn codes_unique() {
        let all = super::all();
        let mut codes: Vec<_> = all.iter().map(|p| p.code.clone()).collect();
        codes.sort();
        codes.dedup();
        assert_eq!(codes.len(), all.len());
    }
}
