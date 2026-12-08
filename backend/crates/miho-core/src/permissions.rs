//! Danh mục quyền (module.feature.action) khai báo trong code, đồng bộ vào bảng
//! `permissions` khi API khởi động. Vai trò ADMIN luôn được gán toàn bộ quyền.
//! Quyền của các vai trò khác do Admin tích chọn trên màn hình phân quyền.

use sqlx::MySqlPool;

/// (module, feature, tên nhóm chức năng, danh sách (action, tên thao tác))
type FeatureDef = (&'static str, &'static str, &'static str, &'static [(&'static str, &'static str)]);

const CRUD: &[(&str, &str)] = &[("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá"), ("export", "Xuất Excel")];
const CRUD_IMPORT: &[(&str, &str)] = &[
    ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá"), ("import", "Nhập Excel"), ("export", "Xuất Excel"),
];
const DOC: &[(&str, &str)] = &[
    ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá nháp"), ("post", "Ghi sổ / Hoàn tất"),
    ("cancel", "Huỷ"), ("print", "In"), ("export", "Xuất Excel"),
];
const VIEW_EXPORT: &[(&str, &str)] = &[("view", "Xem"), ("export", "Xuất Excel")];

pub const FEATURES: &[FeatureDef] = &[
    // Bán hàng
    ("sales", "order", "Đơn bán hàng", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá nháp"), ("confirm", "Xác nhận"),
        ("approve", "Duyệt"), ("pack", "Đóng gói"), ("ship", "Giao vận chuyển"), ("deliver", "Xác nhận giao thành công"),
        ("cancel", "Huỷ"), ("price_override", "Sửa giá / chiết khấu"), ("view_cost", "Xem giá vốn & lãi gộp"),
        ("print", "In"), ("export", "Xuất Excel"), ("import", "Nhập Excel"),
    ]),
    ("sales", "order_cost", "Chi phí đơn hàng", CRUD),
    ("sales", "return", "Trả hàng / Đổi hàng", DOC),
    ("sales", "cod", "Đối soát COD / sàn", DOC),
    ("sales", "price_list", "Bảng giá", CRUD_IMPORT),
    // Đối tác
    ("partner", "customer", "Khách hàng", CRUD_IMPORT),
    ("partner", "supplier", "Nhà cung cấp", CRUD_IMPORT),
    ("partner", "collector", "ĐVVC & sàn thu hộ (công nợ COD / tiền sàn)", CRUD),
    // Mua hàng
    ("purchase", "order", "Đơn mua hàng", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá nháp"), ("approve", "Duyệt"),
        ("close", "Đóng đơn"), ("cancel", "Huỷ"), ("print", "In"), ("export", "Xuất Excel"),
    ]),
    ("purchase", "landed_cost", "Chi phí mua hàng (phân bổ vào giá vốn)", DOC),
    ("purchase", "return", "Trả hàng nhà cung cấp", DOC),
    // Sản phẩm
    ("product", "product", "Sản phẩm", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá"), ("view_cost", "Xem giá vốn"),
        ("import", "Nhập Excel"), ("export", "Xuất Excel"), ("print_label", "In tem / mã vạch"),
    ]),
    ("product", "category", "Danh mục sản phẩm", CRUD),
    // Kho
    ("inventory", "stock", "Tồn kho", &[("view", "Xem"), ("view_value", "Xem giá trị tồn"), ("export", "Xuất Excel")]),
    ("inventory", "receipt", "Phiếu nhập kho", DOC),
    ("inventory", "issue", "Phiếu xuất kho", DOC),
    ("inventory", "transfer", "Chuyển kho", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá nháp"), ("ship", "Xuất đi"),
        ("receive", "Nhận hàng"), ("cancel", "Huỷ"), ("print", "In"), ("export", "Xuất Excel"),
    ]),
    ("inventory", "damage", "Hàng lỗi / hỏng", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("delete", "Xoá nháp"), ("approve", "Duyệt"),
        ("post", "Xử lý"), ("cancel", "Huỷ"), ("print", "In"), ("export", "Xuất Excel"),
    ]),
    ("inventory", "count", "Kiểm kê", &[
        ("view", "Xem"), ("create", "Thêm"), ("update", "Nhập số đếm"), ("delete", "Xoá nháp"), ("approve", "Duyệt chênh lệch"),
        ("cancel", "Huỷ"), ("print", "In"), ("export", "Xuất Excel"),
    ]),
    ("inventory", "warehouse", "Kho & vị trí", CRUD),
    // Quỹ
    ("cash", "voucher", "Phiếu thu / chi / chuyển quỹ", DOC),
    ("cash", "book", "Sổ quỹ", VIEW_EXPORT),
    ("cash", "account", "Tài khoản quỹ", CRUD),
    // Chi phí
    ("expense", "expense", "Chi phí hoạt động", DOC),
    ("expense", "allocation", "Phân bổ chi phí", &[("view", "Xem"), ("create", "Thêm quy tắc"), ("update", "Sửa"), ("delete", "Xoá"), ("run", "Chạy phân bổ")]),
    ("expense", "payroll", "Bảng lương", DOC),
    // Công nợ
    ("debt", "receivable", "Công nợ phải thu", VIEW_EXPORT),
    ("debt", "payable", "Công nợ phải trả", VIEW_EXPORT),
    ("debt", "reconciliation", "Đối chiếu công nợ", DOC),
    ("debt", "opening", "Công nợ đầu kỳ", &[("view", "Xem"), ("create", "Nhập"), ("delete", "Xoá")]),
    ("debt", "offset", "Cấn trừ trả trước", &[("create", "Cấn trừ"), ("cancel", "Huỷ cấn trừ")]),
    // Kế toán quản trị
    ("accounting", "period", "Kỳ kế toán", &[("view", "Xem"), ("open", "Mở kỳ"), ("close", "Khoá kỳ"), ("reopen", "Mở lại kỳ")]),
    ("accounting", "account", "Hệ thống tài khoản", CRUD),
    ("accounting", "mapping", "Định khoản tự động", &[("view", "Xem"), ("update", "Sửa")]),
    ("accounting", "journal", "Sổ nhật ký chung & bút toán tay", &[
        ("view", "Xem"), ("create", "Bút toán tay: thêm / sửa / gửi duyệt"), ("approve", "Duyệt bút toán tay"),
        ("cancel", "Huỷ bút toán tay"), ("regenerate", "Sinh lại bút toán"), ("export", "Xuất Excel"),
    ]),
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
    ("admin", "user", "Người dùng", &[("view", "Xem"), ("create", "Thêm"), ("update", "Sửa"), ("lock", "Khoá / mở khoá"), ("reset_password", "Đặt lại mật khẩu"), ("logout", "Buộc đăng xuất")]),
    ("admin", "role", "Vai trò & phân quyền", CRUD),
    ("admin", "setting", "Cấu hình hệ thống", &[("view", "Xem"), ("update", "Sửa")]),
    ("admin", "print_template", "Mẫu in", CRUD),
    ("admin", "notification", "Thông báo & Zalo bot", CRUD),
    ("admin", "mcp", "Kết nối AI (MCP)", CRUD),
    // Giám sát
    ("monitor", "activity", "Nhật ký hoạt động", VIEW_EXPORT),
    ("monitor", "tech", "Nhật ký kỹ thuật", &[("view", "Xem")]),
    ("monitor", "backup", "Sao lưu", &[("view", "Xem"), ("run", "Chạy sao lưu"), ("restore", "Kiểm tra khôi phục"), ("download", "Tải bản sao lưu")]),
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

#[cfg(test)]
mod tests {
    #[test]
    fn codes_unique() {
        let all = super::all();
        let mut codes: Vec<_> = all.iter().map(|p| p.code.clone()).collect();
        codes.sort();
        codes.dedup();
        assert_eq!(codes.len(), all.len());
    }
}
