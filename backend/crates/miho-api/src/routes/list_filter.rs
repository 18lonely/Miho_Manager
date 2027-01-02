//! Bộ lọc nâng cao của các màn danh sách: mỗi màn khai báo các trường lọc được (`module`), giao diện dựng ô nhập theo
//! `GET /list-filters/{màn}` và gửi điều kiện qua tham số `conditions` (JSON) của chính API danh sách / xuất Excel:
//! `[{"field":"total_amount","op":"between","value":[1000000,null]}]`. Các điều kiện nối bằng VÀ.
//! Tên cột SQL chỉ lấy từ khai báo trong code, giá trị luôn bind.

use std::str::FromStr;

use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Datelike, Days, Duration, Months, NaiveDate, Utc};
use miho_core::stock::vn_date;
use miho_core::AppError;
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{MySql, QueryBuilder};

use crate::auth::{AuthUser, DataScope};
use crate::common::like_pattern;
use crate::error::ApiResult;
use crate::routes::stock_documents::vn_day_start;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/{module}", get(fields))
}

#[derive(Clone, Copy)]
enum Kind {
    Text,
    Number,
    Date,
    DateTime,
    Bool,
    /// Mã của danh mục dùng chung (`lookup_types.code`), cột lưu mã.
    Code(&'static str),
    /// Danh mục dùng chung, cột lưu id.
    Lookup(&'static str),
    /// Danh sách (mã, tên) cố định trong code.
    Fixed(&'static [(&'static str, &'static str)]),
    /// Ô chọn lấy từ danh mục của giao diện (`RefSelect`), cột lưu id.
    Ref(&'static str),
    /// Đối tác theo loại (customer / supplier / receivable, rỗng = mọi loại).
    Partner(&'static str),
}

struct Field {
    key: &'static str,
    label: &'static str,
    /// Cột hoặc biểu thức SQL theo alias của câu danh sách.
    col: &'static str,
    kind: Kind,
    /// Cột được phép trống: có thêm phép lọc rỗng / không rỗng.
    nullable: bool,
    /// Quyền cần có ngoài quyền xem màn.
    perm: Option<&'static str>,
}

const fn f(key: &'static str, label: &'static str, col: &'static str, kind: Kind) -> Field {
    Field { key, label, col, kind, nullable: false, perm: None }
}

impl Field {
    const fn null(mut self) -> Self {
        self.nullable = true;
        self
    }
    const fn need(mut self, perm: &'static str) -> Self {
        self.perm = Some(perm);
        self
    }
    fn allowed(&self, user: &AuthUser) -> bool {
        self.perm.is_none_or(|p| user.can(p))
            // Ngày mua gần nhất tính trên đơn của mọi kho nên không mở cho người chỉ xem được kho mình.
            && (self.key != "last_order_date" || user.authz.data_scope != DataScope::Warehouse)
    }
}

use Kind::*;

const COUNT_STATUS: &[(&str, &str)] = &[
    ("DRAFT", "Nháp"),
    ("COUNTING", "Đang đếm"),
    ("REVIEW", "Chờ duyệt"),
    ("APPROVED", "Đã duyệt"),
    ("CANCELLED", "Đã huỷ"),
];
const TRANSFER_STATUS: &[(&str, &str)] =
    &[("DRAFT", "Nháp"), ("IN_TRANSIT", "Đang chuyển"), ("RECEIVED", "Đã nhận"), ("CANCELLED", "Đã huỷ")];
const DAMAGE_STATUS: &[(&str, &str)] = &[
    ("DRAFT", "Nháp"),
    ("PENDING_APPROVAL", "Chờ duyệt"),
    ("APPROVED", "Đã duyệt"),
    ("DONE", "Đã xử lý"),
    ("CANCELLED", "Đã huỷ"),
];
const RETURN_STATUS: &[(&str, &str)] =
    &[("DRAFT", "Nháp"), ("CONFIRMED", "Đã xác nhận"), ("COMPLETED", "Hoàn tất"), ("CANCELLED", "Đã huỷ")];
const COD_STATUS: &[(&str, &str)] =
    &[("DRAFT", "Nháp"), ("CONFIRMED", "Đã xác nhận"), ("RECEIVED", "Đã nhận tiền"), ("CANCELLED", "Đã huỷ")];

const SALES_ORDERS: &[Field] = &[
    f("code", "Mã đơn", "so.code", Text),
    f("order_date", "Ngày đặt", "so.order_date", DateTime),
    f("customer_id", "Khách hàng", "so.customer_id", Partner("customer")),
    f("status", "Trạng thái", "so.status", Code("ORDER_STATUS")),
    f("payment_status", "Thanh toán", "so.payment_status", Code("PAYMENT_STATUS")),
    f(
        "approval_status",
        "Duyệt",
        "so.approval_status",
        Fixed(&[
            ("NONE", "Không cần duyệt"),
            ("PENDING", "Chờ duyệt"),
            ("APPROVED", "Đã duyệt"),
            ("REJECTED", "Từ chối"),
        ]),
    ),
    f("collection_method", "Bên thu tiền", "so.collection_method", Code("COLLECTION_METHOD")),
    f("channel_id", "Kênh bán", "so.channel_id", Ref("sales-channels")),
    f("warehouse_id", "Kho xuất", "so.warehouse_id", Ref("warehouses")),
    f("carrier_id", "ĐVVC", "so.carrier_id", Ref("shipping-carriers")).null(),
    f("salesperson_id", "NV phụ trách", "so.salesperson_id", Ref("users")),
    f("total_amount", "Tổng tiền", "so.total_amount", Number),
    f("paid_amount", "Đã thu", "so.paid_amount", Number),
    f("remaining_amount", "Còn phải thu", "(so.total_amount - so.paid_amount - so.returned_amount)", Number),
    f("cod_amount", "Tiền COD", "so.cod_amount", Number),
    f("shipping_phone", "SĐT nhận", "so.shipping_phone", Text),
    f("receiver_name", "Người nhận", "so.receiver_name", Text),
    f("shipping_address", "Địa chỉ giao", "so.shipping_address", Text),
    f("tracking_no", "Mã vận đơn", "so.tracking_no", Text).null(),
    f("expected_delivery_date", "Ngày giao dự kiến", "so.expected_delivery_date", Date).null(),
    f("delivered_at", "Ngày giao xong", "so.delivered_at", DateTime).null(),
    f("due_date", "Hạn thanh toán", "so.due_date", Date).null(),
    f("note", "Ghi chú", "so.note", Text).null(),
];

const PURCHASE_ORDERS: &[Field] = &[
    f("code", "Số PO", "po.code", Text),
    f("order_date", "Ngày đặt", "po.order_date", Date),
    f("supplier_id", "Nhà cung cấp", "po.supplier_id", Partner("supplier")),
    f("status", "Trạng thái", "po.status", Code("PO_STATUS")),
    f("warehouse_id", "Kho nhận", "po.warehouse_id", Ref("warehouses")),
    f("buyer_user_id", "Người mua", "po.buyer_user_id", Ref("users")).null(),
    f("expected_date", "Ngày về dự kiến", "po.expected_date", Date).null(),
    f("total_amount", "Tổng tiền", "po.total_amount", Number),
    f("vat_amount", "Tiền thuế", "po.vat_amount", Number),
    f("payment_terms", "Điều khoản thanh toán", "po.payment_terms", Text).null(),
    f("note", "Ghi chú", "po.note", Text).null(),
];

const RETURNS: &[Field] = &[
    f("code", "Số phiếu", "r.code", Text),
    f("created_at", "Ngày lập", "r.created_at", DateTime),
    f("completed_at", "Ngày hoàn tất", "r.completed_at", DateTime).null(),
    f("partner_id", "Đối tác", "r.partner_id", Partner("")),
    f("status", "Trạng thái", "r.status", Fixed(RETURN_STATUS)),
    f("warehouse_id", "Kho", "r.warehouse_id", Ref("warehouses")),
    f("reason_id", "Lý do", "r.reason_id", Lookup("RETURN_REASON")).null(),
    f("return_amount", "Giá trị hàng trả", "r.return_amount", Number),
    f("note", "Ghi chú", "r.note", Text).null(),
];

const CUSTOMERS: &[Field] = &[
    f("code", "Mã KH", "p.code", Text),
    f("name", "Tên", "p.name", Text),
    f("phone", "SĐT", "p.phone", Text).null(),
    f("email", "Email", "p.email", Text).null(),
    f("tax_code", "Mã số thuế", "p.tax_code", Text).null(),
    f("address", "Địa chỉ", "p.address", Text).null(),
    f("status", "Trạng thái", "p.status", Fixed(&[("ACTIVE", "Hoạt động"), ("INACTIVE", "Ngưng")])),
    f("customer_type_id", "Loại khách hàng", "p.customer_type_id", Lookup("CUSTOMER_TYPE")).null(),
    f("owner_user_id", "NV phụ trách", "p.owner_user_id", Ref("users")).null(),
    f("credit_limit", "Hạn mức công nợ", "p.credit_limit", Number).null(),
    f("payment_term_days", "Số ngày nợ", "p.payment_term_days", Number),
    f(
        "receivable",
        "Dư nợ phải thu",
        "(SELECT COALESCE(SUM(de.debit - de.credit), 0) FROM debt_entries de WHERE de.partner_id = p.id AND de.side = 'AR')",
        Number,
    )
    .need("debt.receivable.view"),
    f(
        "last_order_date",
        "Ngày mua gần nhất",
        "(SELECT MAX(lo.order_date) FROM sales_orders lo WHERE lo.customer_id = p.id AND lo.status NOT IN ('DRAFT', 'CANCELLED'))",
        DateTime,
    )
    .null()
    .need("sales.order.view"),
    f("created_at", "Ngày tạo", "p.created_at", DateTime),
    f("note", "Ghi chú", "p.note", Text).null(),
];

const SUPPLIERS: &[Field] = &[
    f("code", "Mã NCC", "p.code", Text),
    f("name", "Tên", "p.name", Text),
    f("phone", "SĐT", "p.phone", Text).null(),
    f("email", "Email", "p.email", Text).null(),
    f("tax_code", "Mã số thuế", "p.tax_code", Text).null(),
    f("address", "Địa chỉ", "p.address", Text).null(),
    f("status", "Trạng thái", "p.status", Fixed(&[("ACTIVE", "Hoạt động"), ("INACTIVE", "Ngưng")])),
    f("supplier_group_id", "Nhóm NCC", "p.supplier_group_id", Lookup("SUPPLIER_GROUP")).null(),
    f("supplier_payment_term_days", "Số ngày nợ", "p.supplier_payment_term_days", Number),
    f(
        "payable",
        "Dư nợ phải trả",
        "(SELECT COALESCE(SUM(de.credit - de.debit), 0) FROM debt_entries de WHERE de.partner_id = p.id AND de.side = 'AP')",
        Number,
    )
    .need("debt.payable.view"),
    f("created_at", "Ngày tạo", "p.created_at", DateTime),
    f("note", "Ghi chú", "p.note", Text).null(),
];

const COLLECTORS: &[Field] = &[
    f("code", "Mã", "p.code", Text),
    f("name", "Tên", "p.name", Text),
    f("phone", "SĐT", "p.phone", Text).null(),
    f("status", "Trạng thái", "p.status", Fixed(&[("ACTIVE", "Hoạt động"), ("INACTIVE", "Ngưng")])),
    f("created_at", "Ngày tạo", "p.created_at", DateTime),
    f("note", "Ghi chú", "p.note", Text).null(),
];

const PRODUCTS: &[Field] = &[
    f("code", "Mã sản phẩm", "p.code", Text),
    f("name", "Tên sản phẩm", "p.name", Text),
    f("category_id", "Danh mục", "p.category_id", Ref("product-categories")).null(),
    f("brand_id", "Thương hiệu", "p.brand_id", Lookup("BRAND")).null(),
    f(
        "tracking_type",
        "Theo dõi tồn",
        "p.tracking_type",
        Fixed(&[("NONE", "Không theo dõi"), ("LOT", "Lô + hạn dùng"), ("SERIAL", "Serial / IMEI")]),
    ),
    f("is_active", "Đang bán", "p.is_active", Bool),
    f("has_image", "Có ảnh", "EXISTS (SELECT 1 FROM product_images fi WHERE fi.product_id = p.id)", Bool),
    f(
        "min_price",
        "Giá niêm yết thấp nhất",
        "(SELECT MIN(fv.list_price) FROM product_variants fv WHERE fv.product_id = p.id)",
        Number,
    )
    .null(),
    f("created_at", "Ngày tạo", "p.created_at", DateTime),
    f("description", "Mô tả", "p.description", Text).null(),
];

const RECEIPTS: &[Field] = &[
    f("code", "Số phiếu", "d.code", Text),
    f("doc_date", "Ngày chứng từ", "d.doc_date", DateTime),
    f("doc_type", "Loại", "d.doc_type", Code("STOCK_DOC_TYPE")),
    f("status", "Trạng thái", "d.status", Code("DOC_STATUS")),
    f("warehouse_id", "Kho", "d.warehouse_id", Ref("warehouses")),
    f("partner_id", "Đối tác", "d.partner_id", Partner("")).null(),
    f("reason_id", "Lý do", "d.reason_id", Lookup("STOCK_IN_REASON")).null(),
    f("total_value", "Giá trị", "d.total_value", Number),
    f("supplier_invoice_no", "Số hoá đơn NCC", "d.supplier_invoice_no", Text).null(),
    f("created_by", "Người lập", "d.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "d.note", Text).null(),
];

const ISSUES: &[Field] = &[
    f("code", "Số phiếu", "d.code", Text),
    f("doc_date", "Ngày chứng từ", "d.doc_date", DateTime),
    f("doc_type", "Loại", "d.doc_type", Code("STOCK_DOC_TYPE")),
    f("status", "Trạng thái", "d.status", Code("DOC_STATUS")),
    f("warehouse_id", "Kho", "d.warehouse_id", Ref("warehouses")),
    f("partner_id", "Đối tác", "d.partner_id", Partner("")).null(),
    f("reason_id", "Lý do", "d.reason_id", Lookup("STOCK_OUT_REASON")).null(),
    f("total_value", "Giá trị", "d.total_value", Number).need("inventory.stock.view_value"),
    f("created_by", "Người lập", "d.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "d.note", Text).null(),
];

const BALANCES: &[Field] = &[
    f("sku", "SKU", "v.sku", Text),
    f("variant_name", "Tên hàng", "v.name", Text),
    f("warehouse_id", "Kho", "b.warehouse_id", Ref("warehouses")),
    f("category_id", "Danh mục", "p.category_id", Ref("product-categories")).null(),
    f("brand_id", "Thương hiệu", "p.brand_id", Lookup("BRAND")).null(),
    f(
        "stock_status",
        "Tình trạng",
        "b.stock_status",
        Fixed(&[("GOOD", "Tốt"), ("DEFECTIVE", "Lỗi"), ("IN_TRANSIT", "Đang chuyển")]),
    ),
    f("qty_on_hand", "Tồn", "b.qty_on_hand", Number),
    f("qty_reserved", "Đang giữ", "b.qty_reserved", Number),
    f("qty_available", "Khả dụng", "(b.qty_on_hand - b.qty_reserved)", Number),
    f("min_qty", "Tồn tối thiểu", "ms.min_qty", Number).null(),
    f("location_code", "Vị trí", "loc.code", Text).null(),
    f("lot_no", "Số lô", "lo.lot_no", Text).null(),
    f("exp_date", "Hạn dùng", "lo.exp_date", Date).null(),
];

const TRANSFERS: &[Field] = &[
    f("code", "Số phiếu", "t.code", Text),
    f("created_at", "Ngày lập", "t.created_at", DateTime),
    f("status", "Trạng thái", "t.status", Fixed(TRANSFER_STATUS)),
    f("from_warehouse_id", "Kho xuất", "t.from_warehouse_id", Ref("warehouses")),
    f("to_warehouse_id", "Kho nhận", "t.to_warehouse_id", Ref("warehouses")),
    f("shipped_at", "Ngày xuất đi", "t.shipped_at", DateTime).null(),
    f("received_at", "Ngày nhận", "t.received_at", DateTime).null(),
    f("created_by", "Người lập", "t.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "t.note", Text).null(),
];

const COUNTS: &[Field] = &[
    f("code", "Số phiếu", "c.code", Text),
    f("created_at", "Ngày lập", "c.created_at", DateTime),
    f("status", "Trạng thái", "c.status", Fixed(COUNT_STATUS)),
    f("warehouse_id", "Kho", "c.warehouse_id", Ref("warehouses")),
    f(
        "scope_type",
        "Phạm vi",
        "c.scope_type",
        Fixed(&[("ALL", "Toàn kho"), ("CATEGORY", "Theo danh mục"), ("LOCATION", "Theo vị trí")]),
    ),
    f("approved_at", "Ngày duyệt", "c.approved_at", DateTime).null(),
    f("created_by", "Người lập", "c.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "c.note", Text).null(),
];

const DAMAGES: &[Field] = &[
    f("code", "Số phiếu", "r.code", Text),
    f("created_at", "Ngày lập", "r.created_at", DateTime),
    f("status", "Trạng thái", "r.status", Fixed(DAMAGE_STATUS)),
    f(
        "disposition",
        "Hướng xử lý",
        "r.disposition",
        Fixed(&[("MARK_DEFECTIVE", "Ghi nhận lỗi"), ("REPAIR", "Sửa xong"), ("DESTROY", "Huỷ hàng")]),
    ),
    f("warehouse_id", "Kho", "r.warehouse_id", Ref("warehouses")),
    f("done_at", "Ngày xử lý", "r.done_at", DateTime).null(),
    f("created_by", "Người lập", "r.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "r.note", Text).null(),
];

const CASH_VOUCHERS: &[Field] = &[
    f("code", "Số phiếu", "v.code", Text),
    f("posting_date", "Ngày hạch toán", "v.posting_date", Date),
    f("doc_date", "Ngày chứng từ", "v.doc_date", Date),
    f(
        "voucher_type",
        "Loại phiếu",
        "v.voucher_type",
        Fixed(&[("RECEIPT", "Phiếu thu"), ("PAYMENT", "Phiếu chi"), ("TRANSFER", "Chuyển quỹ")]),
    ),
    f("status", "Trạng thái", "v.status", Code("DOC_STATUS")),
    f("cash_account_id", "Quỹ", "v.cash_account_id", Ref("cash-accounts")),
    f("to_cash_account_id", "Quỹ nhận", "v.to_cash_account_id", Ref("cash-accounts")).null(),
    f("partner_id", "Đối tác", "v.partner_id", Partner("")).null(),
    f("amount", "Số tiền", "v.amount", Number),
    f("payment_method", "Hình thức", "v.payment_method", Fixed(&[("CASH", "Tiền mặt"), ("TRANSFER", "Chuyển khoản")])),
    f("payer_receiver_name", "Người nộp / nhận", "v.payer_receiver_name", Text).null(),
    f("reason", "Lý do", "v.reason", Text),
    f("bank_reference", "Mã giao dịch ngân hàng", "v.bank_reference", Text).null(),
    f("created_by", "Người lập", "v.created_by", Ref("users")).null(),
];

const EXPENSES: &[Field] = &[
    f("code", "Số phiếu", "x.code", Text),
    f("expense_date", "Ngày chi phí", "x.expense_date", Date),
    f("status", "Trạng thái", "x.status", Code("DOC_STATUS")),
    f("settle_mode", "Thanh toán", "x.settle_mode", Fixed(&[("PAY_NOW", "Chi ngay"), ("PAYABLE", "Ghi nợ phải trả")])),
    f("category_id", "Danh mục", "x.category_id", Ref("expense-categories")),
    f("department_id", "Phòng ban", "x.department_id", Ref("departments")).null(),
    f("employee_id", "Nhân viên", "x.employee_id", Ref("users")).null(),
    f("partner_id", "Nhà cung cấp", "x.partner_id", Partner("")).null(),
    f("total_amount", "Tổng tiền", "x.total_amount", Number),
    f("vat_amount", "Tiền thuế", "x.vat_amount", Number),
    f("description", "Nội dung", "x.description", Text),
    f("invoice_no", "Số hoá đơn", "x.invoice_no", Text).null(),
];

const LANDED_COSTS: &[Field] = &[
    f("code", "Số phiếu", "c.code", Text),
    f("cost_date", "Ngày chi phí", "c.cost_date", Date),
    f("status", "Trạng thái", "c.status", Code("DOC_STATUS")),
    f("basis", "Cách phân bổ", "c.basis", Fixed(&[("VALUE", "Theo giá trị"), ("QTY", "Theo số lượng")])),
    f("total_amount", "Tổng chi phí", "c.total_amount", Number),
    f("created_by", "Người lập", "c.created_by", Ref("users")).null(),
    f("note", "Ghi chú", "c.note", Text).null(),
];

const COD: &[Field] = &[
    f("code", "Số phiếu", "s.code", Text),
    f("doc_date", "Ngày đối soát", "s.doc_date", Date).null(),
    f("partner_id", "ĐVVC / sàn", "s.partner_id", Partner("receivable")),
    f("status", "Trạng thái", "s.status", Fixed(COD_STATUS)),
    f("partner_statement_no", "Số bảng kê", "s.partner_statement_no", Text).null(),
    f("total_collected", "Tiền thu hộ", "s.total_collected", Number),
    f("total_fees", "Tổng phí", "s.total_fees", Number),
    f("total_net", "Thực nhận", "s.total_net", Number),
    f("received_amount", "Đã nhận", "s.received_amount", Number),
    f("note", "Ghi chú", "s.note", Text).null(),
];

/// Khoá màn → (quyền xem màn, các trường lọc). Khoá trùng `tableKey` của bảng; màn đổi trả tách theo loại phiếu.
fn module(key: &str) -> Option<(&'static str, &'static [Field])> {
    Some(match key {
        "sales-orders" => ("sales.order.view", SALES_ORDERS),
        "purchase-orders" => ("purchase.order.view", PURCHASE_ORDERS),
        "returns-customer" | "returns-exchange" => ("sales.return.view", RETURNS),
        "returns-supplier" => ("purchase.return.view", RETURNS),
        "partners-customer" => ("partner.customer.view", CUSTOMERS),
        "partners-supplier" => ("partner.supplier.view", SUPPLIERS),
        "partners-collector" => ("partner.collector.view", COLLECTORS),
        "products" => ("product.product.view", PRODUCTS),
        "stock-documents-receipt" => ("inventory.receipt.view", RECEIPTS),
        "stock-documents-issue" => ("inventory.issue.view", ISSUES),
        "stock-balances" => ("inventory.stock.view", BALANCES),
        "stock-transfers" => ("inventory.transfer.view", TRANSFERS),
        "stock-counts" => ("inventory.count.view", COUNTS),
        "damage-reports" => ("inventory.damage.view", DAMAGES),
        "cash-vouchers" => ("cash.voucher.view", CASH_VOUCHERS),
        "expenses" => ("expense.expense.view", EXPENSES),
        "landed-costs" => ("purchase.landed_cost.view", LANDED_COSTS),
        "cod-settlements" => ("sales.cod.view", COD),
        _ => return None,
    })
}

// Cột chỉ để sắp xếp (khoá = mã cột trên bảng): tên lấy từ bảng khác, hoặc cột không có trong bộ lọc.
const SALES_ORDERS_SORTS: &[Field] = &[
    f("customer_name", "Khách hàng", "(SELECT sn.name FROM partners sn WHERE sn.id = so.customer_id)", Text),
    f("channel_name", "Kênh", "(SELECT sn.name FROM sales_channels sn WHERE sn.id = so.channel_id)", Text),
    f("warehouse_name", "Kho", "(SELECT sn.name FROM warehouses sn WHERE sn.id = so.warehouse_id)", Text),
    f("salesperson_name", "NV phụ trách", "(SELECT sn.full_name FROM users sn WHERE sn.id = so.salesperson_id)", Text)
        .null(),
];
const PURCHASE_ORDERS_SORTS: &[Field] = &[
    f("supplier_name", "Nhà cung cấp", "s.name", Text),
    f("warehouse_name", "Kho nhận", "w.name", Text),
    f("buyer_name", "NV mua hàng", "u.full_name", Text).null(),
];
const RETURNS_CUSTOMER_SORTS: &[Field] = &[
    f("partner_name", "Đối tác", "p.name", Text),
    f("warehouse_name", "Kho", "w.name", Text),
    f("return_date", "Ngày", "r.return_date", Date),
    f("new_goods_amount", "Hàng mới", "r.new_goods_amount", Number),
    f("difference_amount", "Chênh lệch", "r.difference_amount", Number),
    f("created_by_name", "Người lập", "u.full_name", Text).null(),
];
const PARTNERS_CUSTOMER_SORTS: &[Field] =
    &[f("owner_name", "NV phụ trách", "(SELECT sn.full_name FROM users sn WHERE sn.id = p.owner_user_id)", Text)
        .null()];
const PRODUCTS_SORTS: &[Field] = &[
    f("category_name", "Danh mục", "pc.name", Text).null(),
    f(
        "price",
        "Giá niêm yết",
        "(SELECT MIN(sv.list_price) FROM product_variants sv WHERE sv.product_id = p.id)",
        Number,
    )
    .null(),
];
const STOCK_DOCUMENTS_RECEIPT_SORTS: &[Field] = &[
    f("warehouse_name", "Kho", "(SELECT sn.name FROM warehouses sn WHERE sn.id = d.warehouse_id)", Text),
    f("partner_name", "Đối tác", "(SELECT sn.name FROM partners sn WHERE sn.id = d.partner_id)", Text).null(),
    f("created_by_name", "Người lập", "(SELECT sn.full_name FROM users sn WHERE sn.id = d.created_by)", Text).null(),
];
const STOCK_BALANCES_SORTS: &[Field] =
    &[f("product", "Sản phẩm / SKU", "v.sku", Text), f("warehouse_name", "Kho", "w.name", Text)];
const STOCK_TRANSFERS_SORTS: &[Field] = &[
    f("from_warehouse_name", "Kho nguồn", "fw.name", Text),
    f("to_warehouse_name", "Kho đích", "tw.name", Text),
    f("created_by_name", "Người lập", "u.full_name", Text).null(),
];
const STOCK_COUNTS_SORTS: &[Field] = &[
    f("warehouse_name", "Kho", "w.name", Text),
    f("snapshot_at", "Chụp sổ", "c.snapshot_at", DateTime).null(),
    f("created_by_name", "Người lập", "u.full_name", Text).null(),
];
const DAMAGE_REPORTS_SORTS: &[Field] = &[
    f("warehouse_name", "Kho", "w.name", Text),
    f("approved_by_name", "Người duyệt", "a.full_name", Text).null(),
    f("created_by_name", "Người lập", "u.full_name", Text).null(),
];
const CASH_VOUCHERS_SORTS: &[Field] =
    &[f("created_by_name", "Người lập", "(SELECT sn.full_name FROM users sn WHERE sn.id = v.created_by)", Text).null()];
const EXPENSES_SORTS: &[Field] = &[
    f("category_name", "Danh mục", "c.name", Text),
    f("department_name", "Bộ phận", "d.name", Text).null(),
    f("amount", "Chưa VAT", "x.amount", Number),
];
const COD_SETTLEMENTS_SORTS: &[Field] = &[f("partner_name", "Đối tác", "pt.name", Text)];

fn extra_sorts(key: &str) -> &'static [Field] {
    match key {
        "sales-orders" => SALES_ORDERS_SORTS,
        "purchase-orders" => PURCHASE_ORDERS_SORTS,
        "returns-customer" | "returns-exchange" | "returns-supplier" => RETURNS_CUSTOMER_SORTS,
        "partners-customer" => PARTNERS_CUSTOMER_SORTS,
        "products" => PRODUCTS_SORTS,
        "stock-documents-receipt" | "stock-documents-issue" => STOCK_DOCUMENTS_RECEIPT_SORTS,
        "stock-balances" => STOCK_BALANCES_SORTS,
        "stock-transfers" => STOCK_TRANSFERS_SORTS,
        "stock-counts" => STOCK_COUNTS_SORTS,
        "damage-reports" => DAMAGE_REPORTS_SORTS,
        "cash-vouchers" => CASH_VOUCHERS_SORTS,
        "expenses" => EXPENSES_SORTS,
        "cod-settlements" => COD_SETTLEMENTS_SORTS,
        _ => &[],
    }
}

/// Các cột sắp xếp được của màn: trường chữ, số, ngày của bộ lọc và `extra_sorts`.
fn sort_fields(key: &str) -> impl Iterator<Item = &'static Field> {
    let fields = module(key).map_or(&[][..], |m| m.1);
    fields.iter().chain(extra_sorts(key)).filter(|f| matches!(f.kind, Text | Number | Date | DateTime))
}

/// ` ORDER BY ...` của danh sách. `sort`: `cột` tăng dần, `-cột` giảm dần, trống thì theo `default`. Ô trống luôn nằm cuối;
/// `id` (cột khoá của bảng chính) giữ thứ tự cố định giữa các trang khi giá trị bằng nhau.
pub fn order_by(key: &str, sort: Option<&str>, user: &AuthUser, id: &str, default: &str) -> Result<String, AppError> {
    build_order(key, sort, id, default, |f| f.allowed(user))
}

fn build_order(
    key: &str,
    sort: Option<&str>,
    id: &str,
    default: &str,
    allowed: impl Fn(&Field) -> bool,
) -> Result<String, AppError> {
    let Some(sort) = sort.filter(|s| !s.is_empty()) else { return Ok(format!(" ORDER BY {default}")) };
    let (name, dir) = sort.strip_prefix('-').map_or((sort, "ASC"), |n| (n, "DESC"));
    let field = sort_fields(key)
        .find(|f| f.key == name && allowed(f))
        .ok_or_else(|| AppError::field("sort", "Không sắp xếp được theo cột này"))?;
    let col = field.col;
    let blank = if field.nullable { format!("{col} IS NULL, ") } else { String::new() };
    Ok(format!(" ORDER BY {blank}{col} {dir}, {id} {dir}"))
}

/// Kiểm màn có bộ lọc và người dùng xem được màn đó.
pub fn require_module(user: &AuthUser, key: &str) -> ApiResult<()> {
    let (perm, _) = module(key).ok_or_else(|| AppError::NotFound("Không có bộ lọc cho màn hình này".into()))?;
    user.require(perm)
}

/// Mô tả các trường để giao diện dựng ô nhập; danh mục dùng chung trả luôn các giá trị.
async fn fields(State(state): State<AppState>, user: AuthUser, Path(key): Path<String>) -> ApiResult<Json<Value>> {
    require_module(&user, &key)?;
    let (_, list) = module(&key).expect("đã kiểm ở require_module");
    let lookups: Vec<(String, u64, String, String)> = sqlx::query_as(
        "SELECT t.code, v.id, v.code, v.name FROM lookup_values v JOIN lookup_types t ON t.id = v.type_id
          WHERE v.deleted_at IS NULL ORDER BY t.code, v.sort_order, v.id",
    )
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = list
        .iter()
        .filter(|f| f.allowed(&user))
        .map(|f| {
            let base = json!({ "key": f.key, "label": f.label, "nullable": f.nullable });
            let extra = match f.kind {
                Text => json!({ "kind": "text" }),
                Number => json!({ "kind": "number" }),
                Date | DateTime => json!({ "kind": "date" }),
                Bool => json!({ "kind": "bool" }),
                Code(t) => json!({ "kind": "option", "options": lookups.iter().filter(|l| l.0 == t)
                    .map(|l| json!({ "value": l.2, "label": l.3 })).collect::<Vec<_>>() }),
                Lookup(t) => json!({ "kind": "option", "options": lookups.iter().filter(|l| l.0 == t)
                    .map(|l| json!({ "value": l.1, "label": l.3 })).collect::<Vec<_>>() }),
                Fixed(o) => json!({ "kind": "option", "options": o.iter()
                    .map(|(v, l)| json!({ "value": v, "label": l })).collect::<Vec<_>>() }),
                Ref(c) => json!({ "kind": "ref", "catalog": c }),
                Partner("") => json!({ "kind": "ref", "catalog": "partners" }),
                Partner(k) => json!({ "kind": "ref", "catalog": "partners", "params": { "kind": k } }),
            };
            merge(base, extra)
        })
        .collect();
    let sorts: Vec<&str> = sort_fields(&key).filter(|f| f.allowed(&user)).map(|f| f.key).collect();
    Ok(Json(json!({ "fields": items, "sorts": sorts })))
}

fn merge(mut a: Value, b: Value) -> Value {
    if let (Some(a), Value::Object(b)) = (a.as_object_mut(), b) {
        a.extend(b);
    }
    a
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Condition {
    field: String,
    op: String,
    #[serde(default)]
    value: Value,
}

const MAX_CONDITIONS: usize = 20;
const MAX_VALUES: usize = 50;
/// Điều kiện đi trên URL nên phải nằm trong giới hạn 8 KB mỗi dòng header của nginx, kể cả sau khi mã hoá %XX.
const MAX_LEN: usize = 2_000;

fn bad(msg: impl Into<String>) -> AppError {
    AppError::field("conditions", msg)
}

/// Ghép điều kiện lọc nâng cao (` AND ...`) vào câu danh sách đã có `WHERE`.
pub fn push(qb: &mut QueryBuilder<'_, MySql>, key: &str, raw: Option<&str>, user: &AuthUser) -> Result<(), AppError> {
    let Some(raw) = raw.filter(|s| !s.trim().is_empty()) else { return Ok(()) };
    let (_, fields) = module(key).ok_or_else(|| bad("Màn hình này không có bộ lọc nâng cao"))?;
    build(qb, fields, raw, vn_date(Utc::now()), |f| f.allowed(user))
}

fn build(
    qb: &mut QueryBuilder<'_, MySql>,
    fields: &[Field],
    raw: &str,
    today: NaiveDate,
    allowed: impl Fn(&Field) -> bool,
) -> Result<(), AppError> {
    if raw.len() > MAX_LEN {
        return Err(bad("Bộ lọc quá dài, vui lòng bớt điều kiện hoặc giá trị"));
    }
    let list: Vec<Condition> = serde_json::from_str(raw).map_err(|_| bad("Bộ lọc nâng cao không hợp lệ"))?;
    if list.len() > MAX_CONDITIONS {
        return Err(bad(format!("Tối đa {MAX_CONDITIONS} điều kiện")));
    }
    for c in &list {
        let field = fields
            .iter()
            .find(|f| f.key == c.field)
            .ok_or_else(|| bad(format!("Không lọc được theo trường \"{}\"", c.field)))?;
        if !allowed(field) {
            return Err(bad(format!("Bạn không có quyền lọc theo \"{}\"", field.label)));
        }
        push_one(qb, field, c, today)?;
    }
    Ok(())
}

fn push_one(qb: &mut QueryBuilder<'_, MySql>, field: &Field, c: &Condition, today: NaiveDate) -> Result<(), AppError> {
    let col = field.col;
    let wrong = || bad(format!("Giá trị lọc của \"{}\" không hợp lệ", field.label));
    match (field.kind, c.op.as_str()) {
        (_, "empty" | "not_empty") if field.nullable => {
            let text = matches!(field.kind, Text);
            qb.push(match (c.op == "empty", text) {
                (true, true) => format!(" AND ({col} IS NULL OR {col} = '')"),
                (true, false) => format!(" AND {col} IS NULL"),
                (false, true) => format!(" AND {col} <> ''"),
                (false, false) => format!(" AND {col} IS NOT NULL"),
            });
        }
        (Text, "contains" | "eq") => {
            let s = c.value.as_str().map(str::trim).filter(|s| !s.is_empty()).ok_or_else(wrong)?;
            if c.op == "eq" {
                qb.push(format!(" AND {col} = ")).push_bind(s.to_string());
            } else {
                qb.push(format!(" AND {col} LIKE ")).push_bind(like_pattern(s));
            }
        }
        (Number, "eq") => {
            let n = number(&c.value).ok_or_else(wrong)?;
            qb.push(format!(" AND {col} = ")).push_bind(n);
        }
        (Number, "between") => {
            let (a, b) = pair(&c.value, number).ok_or_else(wrong)?;
            ordered(&a, &b, field)?;
            if let Some(a) = a {
                qb.push(format!(" AND {col} >= ")).push_bind(a);
            }
            if let Some(b) = b {
                qb.push(format!(" AND {col} <= ")).push_bind(b);
            }
        }
        (Date | DateTime, "between" | "preset") => {
            let (a, b) = if c.op == "preset" {
                c.value.as_str().and_then(|p| preset(p, today))
            } else {
                pair(&c.value, |v| v.as_str()?.parse::<NaiveDate>().ok())
            }
            .ok_or_else(wrong)?;
            ordered(&a, &b, field)?;
            let exact = matches!(field.kind, Date);
            if let Some(a) = a {
                qb.push(format!(" AND {col} >= "));
                if exact {
                    qb.push_bind(a);
                } else {
                    qb.push_bind(vn_day_start(a));
                }
            }
            if let Some(b) = b {
                if exact {
                    qb.push(format!(" AND {col} <= ")).push_bind(b);
                } else {
                    qb.push(format!(" AND {col} < ")).push_bind(vn_day_start(b) + Duration::days(1));
                }
            }
        }
        (Bool, "eq") => {
            let b = c.value.as_bool().ok_or_else(wrong)?;
            qb.push(format!(" AND {col} = ")).push_bind(b);
        }
        (Code(_) | Lookup(_) | Fixed(_) | Ref(_) | Partner(_), "in" | "not_in") => {
            let values = c.value.as_array().filter(|a| !a.is_empty()).ok_or_else(wrong)?;
            if values.len() > MAX_VALUES {
                return Err(bad(format!("\"{}\": chọn tối đa {MAX_VALUES} giá trị", field.label)));
            }
            let by_id = matches!(field.kind, Lookup(_) | Ref(_) | Partner(_));
            let not = c.op == "not_in";
            // Dòng để trống cũng là "không thuộc" danh sách; `NOT IN` của SQL thì bỏ qua NULL.
            qb.push(if not { format!(" AND ({col} IS NULL OR {col} NOT IN (") } else { format!(" AND ({col} IN (") });
            let mut sep = qb.separated(", ");
            for v in values {
                if by_id {
                    sep.push_bind(v.as_u64().ok_or_else(wrong)?);
                } else {
                    sep.push_bind(v.as_str().ok_or_else(wrong)?.to_string());
                }
            }
            qb.push("))");
        }
        _ => return Err(bad(format!("Phép lọc không dùng được cho \"{}\"", field.label))),
    }
    Ok(())
}

fn number(v: &Value) -> Option<Decimal> {
    match v {
        Value::Number(n) => Decimal::from_str(&n.to_string()).ok(),
        Value::String(s) => Decimal::from_str(s.trim()).ok(),
        _ => None,
    }
}

/// `[từ, đến]`, một đầu có thể để trống (`null`); cả hai đầu trống hoặc có đầu sai kiểu thì không hợp lệ.
fn pair<T>(v: &Value, parse: impl Fn(&Value) -> Option<T>) -> Option<(Option<T>, Option<T>)> {
    let [a, b] = v.as_array()?.as_slice() else { return None };
    let one = |v: &Value| if v.is_null() { Some(None) } else { parse(v).map(Some) };
    let (a, b) = (one(a)?, one(b)?);
    (a.is_some() || b.is_some()).then_some((a, b))
}

fn ordered<T: PartialOrd>(a: &Option<T>, b: &Option<T>, field: &Field) -> Result<(), AppError> {
    match (a, b) {
        (Some(a), Some(b)) if a > b => Err(bad(format!("\"{}\": giá trị từ phải nhỏ hơn giá trị đến", field.label))),
        _ => Ok(()),
    }
}

/// Mốc ngày tính theo hôm nay (giờ VN), để bộ lọc đã lưu luôn chạy theo thời gian.
fn preset(key: &str, today: NaiveDate) -> Option<(Option<NaiveDate>, Option<NaiveDate>)> {
    let back = |n: u64| today - Days::new(n);
    let month = today.with_day(1)?;
    let quarter = NaiveDate::from_ymd_opt(today.year(), today.month0() / 3 * 3 + 1, 1)?;
    let week = back(today.weekday().num_days_from_monday().into());
    let (a, b) = match key {
        "today" => (today, today),
        "yesterday" => (back(1), back(1)),
        "last_7" => (back(6), today),
        "last_30" => (back(29), today),
        "last_90" => (back(89), today),
        "next_7" => (today, today + Days::new(6)),
        "this_week" => (week, week + Days::new(6)),
        "this_month" => (month, month + Months::new(1) - Days::new(1)),
        "last_month" => (month - Months::new(1), month - Days::new(1)),
        "this_quarter" => (quarter, quarter + Months::new(3) - Days::new(1)),
        "this_year" => (NaiveDate::from_ymd_opt(today.year(), 1, 1)?, NaiveDate::from_ymd_opt(today.year(), 12, 31)?),
        "before_today" => return Some((None, Some(back(1)))),
        _ => return None,
    };
    Some((Some(a), Some(b)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn sql(fields: &[Field], conds: Value) -> Result<String, AppError> {
        let mut qb = QueryBuilder::<MySql>::new("");
        build(&mut qb, fields, &conds.to_string(), d("2027-02-10"), |f| f.perm.is_none())?;
        Ok(qb.sql().to_string())
    }

    fn one(field: &str, op: &str, value: Value) -> Result<String, AppError> {
        sql(SALES_ORDERS, json!([{ "field": field, "op": op, "value": value }]))
    }

    #[test]
    fn builds_bound_sql() {
        assert_eq!(one("code", "contains", json!("DH")).unwrap(), " AND so.code LIKE ?");
        assert_eq!(one("total_amount", "between", json!([1, null])).unwrap(), " AND so.total_amount >= ?");
        assert_eq!(
            one("total_amount", "between", json!(["1.5", 2])).unwrap(),
            " AND so.total_amount >= ? AND so.total_amount <= ?"
        );
        assert_eq!(one("status", "in", json!(["DRAFT", "SHIPPED"])).unwrap(), " AND (so.status IN (?, ?))");
        assert_eq!(
            one("carrier_id", "not_in", json!([3])).unwrap(),
            " AND (so.carrier_id IS NULL OR so.carrier_id NOT IN (?))"
        );
        assert_eq!(
            one("tracking_no", "empty", Value::Null).unwrap(),
            " AND (so.tracking_no IS NULL OR so.tracking_no = '')"
        );
        assert_eq!(one("due_date", "not_empty", Value::Null).unwrap(), " AND so.due_date IS NOT NULL");
        assert_eq!(
            one("order_date", "preset", json!("today")).unwrap(),
            " AND so.order_date >= ? AND so.order_date < ?"
        );
        assert_eq!(one("due_date", "preset", json!("before_today")).unwrap(), " AND so.due_date <= ?");
    }

    #[test]
    fn order_by_known_columns_only() {
        let order = |key, sort| build_order(key, sort, "so.id", "so.id DESC", |f| f.perm.is_none());
        assert_eq!(order("sales-orders", None).unwrap(), " ORDER BY so.id DESC");
        assert_eq!(order("sales-orders", Some("")).unwrap(), " ORDER BY so.id DESC");
        assert_eq!(order("sales-orders", Some("-total_amount")).unwrap(), " ORDER BY so.total_amount DESC, so.id DESC");
        assert_eq!(
            order("sales-orders", Some("tracking_no")).unwrap(),
            " ORDER BY so.tracking_no IS NULL, so.tracking_no ASC, so.id ASC"
        );
        for bad in ["khong_co", "status", "--code", "code DESC", "code; DROP TABLE x", "-"] {
            assert!(order("sales-orders", Some(bad)).is_err(), "{bad}");
        }
        // Cột cần quyền riêng thì không sắp xếp được khi thiếu quyền (thứ tự làm lộ giá trị).
        assert!(order("stock-documents-issue", Some("total_value")).is_err());
        assert!(order("khong-co-man", Some("code")).is_err());
    }

    #[test]
    fn rejects_bad_input() {
        for (field, op, value) in [
            ("khong_co", "eq", json!(1)),
            ("code; DROP TABLE x", "eq", json!("a")),
            ("code", "between", json!([1, 2])),
            ("code", "contains", json!("  ")),
            ("code", "empty", Value::Null),
            ("total_amount", "eq", json!("abc")),
            ("total_amount", "between", json!([null, null])),
            ("total_amount", "between", json!([5, 1])),
            ("total_amount", "between", json!([5])),
            ("order_date", "between", json!(["2027-13-01", null])),
            ("order_date", "preset", json!("someday")),
            ("status", "in", json!([])),
            ("warehouse_id", "in", json!(["1 OR 1=1"])),
        ] {
            assert!(one(field, op, value.clone()).is_err(), "{field} {op} {value}");
        }
        assert!(sql(SALES_ORDERS, json!({})).is_err());
        assert!(
            sql(SALES_ORDERS, Value::Array(vec![json!({ "field": "code", "op": "eq", "value": "a" }); 21])).is_err()
        );
        // Trường cần thêm quyền
        assert!(sql(ISSUES, json!([{ "field": "total_value", "op": "eq", "value": 1 }])).is_err());
    }

    #[test]
    fn presets() {
        let t = d("2027-02-10"); // thứ Tư
        let r = |k| preset(k, t).unwrap();
        assert_eq!(r("this_week"), (Some(d("2027-02-08")), Some(d("2027-02-14"))));
        assert_eq!(r("this_month"), (Some(d("2027-02-01")), Some(d("2027-02-28"))));
        assert_eq!(r("last_month"), (Some(d("2027-01-01")), Some(d("2027-01-31"))));
        assert_eq!(r("this_quarter"), (Some(d("2027-01-01")), Some(d("2027-03-31"))));
        assert_eq!(r("last_30"), (Some(d("2027-01-12")), Some(t)));
        assert_eq!(r("before_today"), (None, Some(d("2027-02-09"))));
    }

    #[test]
    fn field_keys_unique() {
        for key in [
            "sales-orders",
            "purchase-orders",
            "returns-customer",
            "partners-customer",
            "partners-supplier",
            "partners-collector",
            "products",
            "stock-documents-receipt",
            "stock-documents-issue",
            "stock-balances",
            "stock-transfers",
            "stock-counts",
            "damage-reports",
            "cash-vouchers",
            "expenses",
            "landed-costs",
            "cod-settlements",
        ] {
            let (_, fields) = module(key).unwrap();
            let mut keys: Vec<_> = fields.iter().map(|f| f.key).collect();
            keys.sort_unstable();
            keys.dedup();
            assert_eq!(keys.len(), fields.len(), "{key}");
        }
    }
}
