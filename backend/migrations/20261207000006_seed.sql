-- =====================================================================
-- 0006 DỮ LIỆU KHỞI TẠO
-- Quyền (permissions) được đồng bộ từ mã nguồn khi API khởi động.
-- Tài khoản admin được tạo khi API khởi động (mật khẩu từ biến môi trường).
-- =====================================================================

-- Danh mục nền ----------------------------------------------------------
INSERT INTO lookup_types (code, name, is_system, allow_custom_values) VALUES
 ('ORDER_STATUS',      'Trạng thái đơn hàng',        1, 0),
 ('PAYMENT_STATUS',    'Trạng thái thanh toán',      1, 0),
 ('COLLECTION_METHOD', 'Bên thu tiền',               1, 0),
 ('PO_STATUS',         'Trạng thái đơn mua hàng',    1, 0),
 ('STOCK_DOC_TYPE',    'Loại chứng từ kho',          1, 0),
 ('DOC_STATUS',        'Trạng thái chứng từ',        1, 0),
 ('RETURN_TYPE',       'Loại đổi/trả',               1, 0),
 ('CUSTOMER_TYPE',     'Loại khách hàng',            0, 1),
 ('SUPPLIER_GROUP',    'Nhóm nhà cung cấp',          0, 1),
 ('BRAND',             'Thương hiệu',                0, 1),
 ('PARTNER_TAG',       'Nhãn đối tác',               0, 1),
 ('ORDER_COST_TYPE',   'Loại chi phí đơn hàng',      0, 1),
 ('LANDED_COST_TYPE',  'Loại chi phí mua hàng',      0, 1),
 ('CASH_IN_TYPE',      'Loại thu',                   0, 1),
 ('CASH_OUT_TYPE',     'Loại chi',                   0, 1),
 ('CANCEL_REASON',     'Lý do huỷ đơn',              0, 1),
 ('RETURN_REASON',     'Lý do trả/đổi hàng',         0, 1),
 ('STOCK_IN_REASON',   'Lý do nhập khác',            0, 1),
 ('STOCK_OUT_REASON',  'Lý do xuất khác',            0, 1),
 ('DAMAGE_REASON',     'Lý do hàng lỗi',             0, 1),
 ('BANK',              'Ngân hàng',                  0, 1);

INSERT INTO lookup_values (type_id, code, name, text_color, bg_color, sort_order, is_system)
SELECT t.id, v.code, v.name, v.fg, v.bg, v.sort_order, 1
FROM lookup_types t
JOIN (
  SELECT 'ORDER_STATUS' tc, 'DRAFT' code, 'Nháp' name, '#595959' fg, '#f0f0f0' bg, 1 sort_order UNION ALL
  SELECT 'ORDER_STATUS', 'PENDING_APPROVAL', 'Chờ duyệt', '#ad6800', '#fffbe6', 2 UNION ALL
  SELECT 'ORDER_STATUS', 'CONFIRMED', 'Đã xác nhận', '#0958d9', '#e6f4ff', 3 UNION ALL
  SELECT 'ORDER_STATUS', 'SHIPPED', 'Đã xuất hàng', '#531dab', '#f9f0ff', 4 UNION ALL
  SELECT 'ORDER_STATUS', 'IN_TRANSIT', 'Đang vận chuyển', '#08979c', '#e6fffb', 5 UNION ALL
  SELECT 'ORDER_STATUS', 'DELIVERED', 'Đã giao', '#389e0d', '#f6ffed', 6 UNION ALL
  SELECT 'ORDER_STATUS', 'COMPLETED', 'Hoàn tất', '#ffffff', '#52c41a', 7 UNION ALL
  SELECT 'ORDER_STATUS', 'DELIVERY_FAILED', 'Giao thất bại / Hoàn về', '#d4380d', '#fff2e8', 8 UNION ALL
  SELECT 'ORDER_STATUS', 'CANCELLED', 'Đã huỷ', '#cf1322', '#fff1f0', 9 UNION ALL
  SELECT 'PAYMENT_STATUS', 'UNPAID', 'Chưa thanh toán', '#cf1322', '#fff1f0', 1 UNION ALL
  SELECT 'PAYMENT_STATUS', 'PARTIAL', 'Thanh toán một phần', '#ad6800', '#fffbe6', 2 UNION ALL
  SELECT 'PAYMENT_STATUS', 'PAID', 'Đã thanh toán', '#389e0d', '#f6ffed', 3 UNION ALL
  SELECT 'PAYMENT_STATUS', 'REFUNDED_PARTIAL', 'Hoàn tiền một phần', '#531dab', '#f9f0ff', 4 UNION ALL
  SELECT 'PAYMENT_STATUS', 'REFUNDED', 'Đã hoàn tiền', '#595959', '#f0f0f0', 5 UNION ALL
  SELECT 'COLLECTION_METHOD', 'DIRECT', 'Khách trả trực tiếp', '#0958d9', '#e6f4ff', 1 UNION ALL
  SELECT 'COLLECTION_METHOD', 'COD', 'ĐVVC thu hộ (COD)', '#d46b08', '#fff7e6', 2 UNION ALL
  SELECT 'COLLECTION_METHOD', 'MARKETPLACE', 'Sàn thu hộ', '#c41d7f', '#fff0f6', 3 UNION ALL
  SELECT 'PO_STATUS', 'DRAFT', 'Nháp', '#595959', '#f0f0f0', 1 UNION ALL
  SELECT 'PO_STATUS', 'PENDING_APPROVAL', 'Chờ duyệt', '#ad6800', '#fffbe6', 2 UNION ALL
  SELECT 'PO_STATUS', 'APPROVED', 'Đã duyệt', '#0958d9', '#e6f4ff', 3 UNION ALL
  SELECT 'PO_STATUS', 'PARTIAL', 'Nhận một phần', '#08979c', '#e6fffb', 4 UNION ALL
  SELECT 'PO_STATUS', 'RECEIVED', 'Đã nhận đủ', '#389e0d', '#f6ffed', 5 UNION ALL
  SELECT 'PO_STATUS', 'CLOSED', 'Đã đóng', '#ffffff', '#52c41a', 6 UNION ALL
  SELECT 'PO_STATUS', 'CANCELLED', 'Đã huỷ', '#cf1322', '#fff1f0', 7 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'RECEIPT', 'Nhập mua', NULL, NULL, 1 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'RETURN_IN', 'Nhập hoàn', NULL, NULL, 2 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'ISSUE', 'Xuất bán', NULL, NULL, 3 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'RETURN_OUT', 'Xuất trả NCC', NULL, NULL, 4 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'TRANSFER_OUT', 'Xuất chuyển kho', NULL, NULL, 5 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'TRANSFER_IN', 'Nhập chuyển kho', NULL, NULL, 6 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'ADJUST', 'Điều chỉnh kiểm kê', NULL, NULL, 7 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'DAMAGE', 'Xuất huỷ', NULL, NULL, 8 UNION ALL
  SELECT 'STOCK_DOC_TYPE', 'STATUS_CHANGE', 'Đổi tình trạng Tốt/Lỗi', NULL, NULL, 9 UNION ALL
  SELECT 'DOC_STATUS', 'DRAFT', 'Nháp', '#595959', '#f0f0f0', 1 UNION ALL
  SELECT 'DOC_STATUS', 'POSTED', 'Đã ghi sổ', '#389e0d', '#f6ffed', 2 UNION ALL
  SELECT 'DOC_STATUS', 'CANCELLED', 'Đã huỷ', '#cf1322', '#fff1f0', 3 UNION ALL
  SELECT 'RETURN_TYPE', 'CUSTOMER_RETURN', 'Khách trả hàng', NULL, NULL, 1 UNION ALL
  SELECT 'RETURN_TYPE', 'EXCHANGE', 'Khách đổi hàng', NULL, NULL, 2 UNION ALL
  SELECT 'RETURN_TYPE', 'SUPPLIER_RETURN', 'Trả hàng NCC', NULL, NULL, 3
) v ON v.tc = t.code;

-- Giá trị mặc định cho danh mục người dùng (sửa/xoá tự do)
INSERT INTO lookup_values (type_id, code, name, sort_order, is_system)
SELECT t.id, v.code, v.name, v.sort_order, 0
FROM lookup_types t
JOIN (
  SELECT 'ORDER_COST_TYPE' tc, 'SHIP_ACTUAL' code, 'Phí vận chuyển thực trả' name, 1 sort_order UNION ALL
  SELECT 'ORDER_COST_TYPE', 'SHIP_RETURN', 'Phí ship chiều về (giao thất bại)', 2 UNION ALL
  SELECT 'ORDER_COST_TYPE', 'COD_FEE', 'Phí thu hộ COD', 3 UNION ALL
  SELECT 'ORDER_COST_TYPE', 'MARKETPLACE_FEE', 'Phí sàn / hoa hồng sàn', 4 UNION ALL
  SELECT 'ORDER_COST_TYPE', 'PACKING', 'Đóng gói', 5 UNION ALL
  SELECT 'ORDER_COST_TYPE', 'COMMISSION', 'Hoa hồng bán hàng', 6 UNION ALL
  SELECT 'ORDER_COST_TYPE', 'OTHER', 'Chi phí khác', 9 UNION ALL
  SELECT 'LANDED_COST_TYPE', 'FREIGHT', 'Vận chuyển hàng mua', 1 UNION ALL
  SELECT 'LANDED_COST_TYPE', 'HANDLING', 'Bốc xếp', 2 UNION ALL
  SELECT 'LANDED_COST_TYPE', 'IMPORT_TAX', 'Thuế nhập khẩu', 3 UNION ALL
  SELECT 'LANDED_COST_TYPE', 'INSURANCE', 'Bảo hiểm hàng hoá', 4 UNION ALL
  SELECT 'LANDED_COST_TYPE', 'OTHER', 'Chi phí mua khác', 9 UNION ALL
  SELECT 'CASH_IN_TYPE', 'SALE', 'Thu tiền bán hàng', 1 UNION ALL
  SELECT 'CASH_IN_TYPE', 'DEBT_COLLECTION', 'Thu nợ khách hàng', 2 UNION ALL
  SELECT 'CASH_IN_TYPE', 'COD_SETTLEMENT', 'Thu tiền đối soát COD/sàn', 3 UNION ALL
  SELECT 'CASH_IN_TYPE', 'SUPPLIER_REFUND', 'NCC hoàn tiền', 4 UNION ALL
  SELECT 'CASH_IN_TYPE', 'OTHER', 'Thu khác', 9 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'SUPPLIER_PAYMENT', 'Chi trả nhà cung cấp', 1 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'EXPENSE', 'Chi phí vận hành', 2 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'PAYROLL', 'Chi lương', 3 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'CUSTOMER_REFUND', 'Hoàn tiền khách hàng', 4 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'ORDER_COST', 'Chi phí đơn hàng', 5 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'ADVANCE', 'Tạm ứng', 6 UNION ALL
  SELECT 'CASH_OUT_TYPE', 'OTHER', 'Chi khác', 9 UNION ALL
  SELECT 'CANCEL_REASON', 'CUSTOMER_CANCEL', 'Khách huỷ', 1 UNION ALL
  SELECT 'CANCEL_REASON', 'OUT_OF_STOCK', 'Hết hàng', 2 UNION ALL
  SELECT 'CANCEL_REASON', 'WRONG_INFO', 'Sai thông tin', 3 UNION ALL
  SELECT 'CANCEL_REASON', 'DELIVERY_FAILED', 'Giao thất bại', 4 UNION ALL
  SELECT 'CANCEL_REASON', 'OTHER', 'Lý do khác', 9 UNION ALL
  SELECT 'RETURN_REASON', 'DEFECT', 'Hàng lỗi', 1 UNION ALL
  SELECT 'RETURN_REASON', 'WRONG_ITEM', 'Giao sai hàng', 2 UNION ALL
  SELECT 'RETURN_REASON', 'CHANGE_MIND', 'Khách đổi ý', 3 UNION ALL
  SELECT 'RETURN_REASON', 'OTHER', 'Lý do khác', 9 UNION ALL
  SELECT 'STOCK_IN_REASON', 'FOUND', 'Hàng thừa', 1 UNION ALL
  SELECT 'STOCK_IN_REASON', 'OTHER', 'Nhập khác', 9 UNION ALL
  SELECT 'STOCK_OUT_REASON', 'GIFT', 'Biếu tặng', 1 UNION ALL
  SELECT 'STOCK_OUT_REASON', 'INTERNAL', 'Dùng nội bộ', 2 UNION ALL
  SELECT 'STOCK_OUT_REASON', 'SAMPLE', 'Hàng mẫu', 3 UNION ALL
  SELECT 'STOCK_OUT_REASON', 'OTHER', 'Xuất khác', 9 UNION ALL
  SELECT 'DAMAGE_REASON', 'BROKEN', 'Vỡ / hỏng', 1 UNION ALL
  SELECT 'DAMAGE_REASON', 'EXPIRED', 'Hết hạn', 2 UNION ALL
  SELECT 'DAMAGE_REASON', 'MANUFACTURER', 'Lỗi nhà sản xuất', 3 UNION ALL
  SELECT 'DAMAGE_REASON', 'OTHER', 'Khác', 9
) v ON v.tc = t.code;

-- ĐVT & thuế suất ---------------------------------------------------------
INSERT INTO units (code, name) VALUES
 ('CAI', 'Cái'), ('CHIEC', 'Chiếc'), ('HOP', 'Hộp'), ('THUNG', 'Thùng'), ('BO', 'Bộ'),
 ('KG', 'Kg'), ('GOI', 'Gói'), ('CHAI', 'Chai'), ('LO', 'Lọ'), ('DOI', 'Đôi');

INSERT INTO tax_rates (code, name, rate) VALUES
 ('KCT', 'Không chịu thuế', 0), ('VAT0', 'VAT 0%', 0), ('VAT5', 'VAT 5%', 0.05),
 ('VAT8', 'VAT 8%', 0.08), ('VAT10', 'VAT 10%', 0.10);

-- Hệ thống tài khoản (TT99/2025) — CẦN KẾ TOÁN ĐỐI CHIẾU (N8) -------------
INSERT INTO gl_accounts (code, name, level, nature, is_postable, track_partner, is_system) VALUES
 ('111',   'Tiền mặt', 1, 'DEBIT', 0, 0, 1),
 ('112',   'Tiền gửi không kỳ hạn', 1, 'DEBIT', 0, 0, 1),
 ('131',   'Phải thu của khách hàng', 1, 'BOTH', 1, 1, 1),
 ('133',   'Thuế GTGT được khấu trừ', 1, 'DEBIT', 0, 0, 1),
 ('138',   'Phải thu khác', 1, 'BOTH', 0, 0, 1),
 ('156',   'Hàng hóa', 1, 'DEBIT', 0, 0, 1),
 ('157',   'Hàng gửi đi bán', 1, 'DEBIT', 1, 0, 1),
 ('242',   'Chi phí chờ phân bổ', 1, 'DEBIT', 1, 0, 1),
 ('331',   'Phải trả cho người bán', 1, 'BOTH', 1, 1, 1),
 ('333',   'Thuế và các khoản phải nộp Nhà nước', 1, 'CREDIT', 0, 0, 1),
 ('334',   'Phải trả người lao động', 1, 'CREDIT', 1, 0, 1),
 ('338',   'Phải trả, phải nộp khác', 1, 'CREDIT', 0, 0, 1),
 ('411',   'Vốn đầu tư của chủ sở hữu', 1, 'CREDIT', 1, 0, 1),
 ('421',   'Lợi nhuận sau thuế chưa phân phối', 1, 'BOTH', 1, 0, 1),
 ('511',   'Doanh thu bán hàng và cung cấp dịch vụ', 1, 'CREDIT', 0, 0, 1),
 ('521',   'Các khoản giảm trừ doanh thu', 1, 'DEBIT', 0, 0, 1),
 ('632',   'Giá vốn hàng bán', 1, 'DEBIT', 1, 0, 1),
 ('635',   'Chi phí tài chính', 1, 'DEBIT', 1, 0, 1),
 ('641',   'Chi phí bán hàng', 1, 'DEBIT', 0, 0, 1),
 ('642',   'Chi phí quản lý doanh nghiệp', 1, 'DEBIT', 0, 0, 1),
 ('711',   'Thu nhập khác', 1, 'CREDIT', 1, 0, 1),
 ('811',   'Chi phí khác', 1, 'DEBIT', 1, 0, 1),
 ('821',   'Chi phí thuế thu nhập doanh nghiệp', 1, 'DEBIT', 1, 0, 1),
 ('911',   'Xác định kết quả kinh doanh', 1, 'BOTH', 1, 0, 1);

INSERT INTO gl_accounts (code, name, parent_id, level, nature, is_postable, track_partner, is_system)
SELECT v.code, v.name, p.id, 2, v.nature, 1, v.track_partner, 1
FROM (
  SELECT '1111' code, 'Tiền Việt Nam' name, '111' parent, 'DEBIT' nature, 0 track_partner UNION ALL
  SELECT '1121', 'Tiền Việt Nam', '112', 'DEBIT', 0 UNION ALL
  SELECT '1331', 'Thuế GTGT được khấu trừ của hàng hóa, dịch vụ', '133', 'DEBIT', 0 UNION ALL
  SELECT '1381', 'Tài sản thiếu chờ xử lý', '138', 'DEBIT', 0 UNION ALL
  SELECT '1561', 'Giá mua hàng hóa', '156', 'DEBIT', 0 UNION ALL
  SELECT '1562', 'Chi phí thu mua hàng hóa', '156', 'DEBIT', 0 UNION ALL
  SELECT '3331', 'Thuế giá trị gia tăng phải nộp', '333', 'CREDIT', 0 UNION ALL
  SELECT '3381', 'Tài sản thừa chờ giải quyết', '338', 'CREDIT', 0 UNION ALL
  SELECT '5111', 'Doanh thu bán hàng hóa', '511', 'CREDIT', 0 UNION ALL
  SELECT '5113', 'Doanh thu cung cấp dịch vụ', '511', 'CREDIT', 0 UNION ALL
  SELECT '5211', 'Chiết khấu thương mại', '521', 'DEBIT', 0 UNION ALL
  SELECT '5212', 'Hàng bán bị trả lại', '521', 'DEBIT', 0 UNION ALL
  SELECT '5213', 'Giảm giá hàng bán', '521', 'DEBIT', 0 UNION ALL
  SELECT '6411', 'Chi phí nhân viên bán hàng', '641', 'DEBIT', 0 UNION ALL
  SELECT '6417', 'Chi phí dịch vụ mua ngoài (bán hàng)', '641', 'DEBIT', 0 UNION ALL
  SELECT '6418', 'Chi phí bằng tiền khác (bán hàng)', '641', 'DEBIT', 0 UNION ALL
  SELECT '6421', 'Chi phí nhân viên quản lý', '642', 'DEBIT', 0 UNION ALL
  SELECT '6427', 'Chi phí dịch vụ mua ngoài (quản lý)', '642', 'DEBIT', 0 UNION ALL
  SELECT '6428', 'Chi phí bằng tiền khác (quản lý)', '642', 'DEBIT', 0
) v JOIN gl_accounts p ON p.code = v.parent;

UPDATE gl_accounts SET is_postable = 0 WHERE code IN ('3331');
INSERT INTO gl_accounts (code, name, parent_id, level, nature, is_postable, is_system)
SELECT '33311', 'Thuế GTGT đầu ra', id, 3, 'CREDIT', 1, 1 FROM gl_accounts WHERE code = '3331';

-- Ánh xạ tài khoản mặc định (§11 kế hoạch) --------------------------------
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT m.event_code, m.descr, d.id, c.id, 0
FROM (
  SELECT 'SALE_GOODS_OUT' event_code, 'Xuất hàng gửi đi bán (giá mua)' descr, '157' dr, '1561' cr UNION ALL
  SELECT 'SALE_GOODS_OUT_LANDED', 'Xuất hàng gửi đi bán (chi phí mua)', '157', '1562' UNION ALL
  SELECT 'SALE_GOODS_BACK', 'Giao thất bại, hàng về kho (giá mua)', '1561', '157' UNION ALL
  SELECT 'SALE_GOODS_BACK_LANDED', 'Giao thất bại, hàng về kho (chi phí mua)', '1562', '157' UNION ALL
  SELECT 'SALE_REVENUE', 'Doanh thu bán hàng khi đã giao', '131', '5111' UNION ALL
  SELECT 'SALE_VAT', 'Thuế GTGT đầu ra', '131', '33311' UNION ALL
  SELECT 'SALE_SHIPPING_FEE', 'Phí vận chuyển thu khách (không VAT)', '131', '5113' UNION ALL
  SELECT 'SALE_COGS', 'Giá vốn hàng bán khi đã giao', '632', '157' UNION ALL
  SELECT 'ORDER_DIRECT_COST', 'Chi phí đơn hàng', '6417', '331' UNION ALL
  SELECT 'COD_SETTLEMENT_FEES', 'Phí ĐVVC/sàn trừ khi đối soát', '6417', '131' UNION ALL
  SELECT 'CUSTOMER_RETURN', 'Hàng bán bị trả lại', '5212', '131' UNION ALL
  SELECT 'CUSTOMER_RETURN_VAT', 'Giảm thuế GTGT đầu ra do trả hàng', '33311', '131' UNION ALL
  SELECT 'CUSTOMER_RETURN_STOCK', 'Nhập lại kho hàng bị trả (giá mua)', '1561', '632' UNION ALL
  SELECT 'CUSTOMER_RETURN_STOCK_LANDED', 'Nhập lại kho hàng bị trả (chi phí mua)', '1562', '632' UNION ALL
  SELECT 'PURCHASE_RECEIPT', 'Nhập kho mua hàng', '1561', '331' UNION ALL
  SELECT 'PURCHASE_VAT', 'Thuế GTGT đầu vào', '1331', '331' UNION ALL
  SELECT 'LANDED_COST', 'Chi phí mua hàng', '1562', '331' UNION ALL
  SELECT 'LANDED_COST_VAT', 'Thuế GTGT chi phí mua hàng', '1331', '331' UNION ALL
  SELECT 'LANDED_COST_SOLD', 'Chi phí mua của hàng đã bán', '632', '1562' UNION ALL
  SELECT 'SUPPLIER_RETURN', 'Trả hàng NCC (giá mua)', '331', '1561' UNION ALL
  SELECT 'SUPPLIER_RETURN_VAT', 'Giảm thuế GTGT đầu vào do trả hàng', '331', '1331' UNION ALL
  SELECT 'CASH_RECEIPT_CUSTOMER', 'Thu tiền khách hàng', '1111', '131' UNION ALL
  SELECT 'CASH_PAYMENT_SUPPLIER', 'Trả tiền nhà cung cấp', '331', '1111' UNION ALL
  SELECT 'CASH_REFUND_CUSTOMER', 'Hoàn tiền khách hàng', '131', '1111' UNION ALL
  SELECT 'EXPENSE', 'Chi phí vận hành', '6428', '1111' UNION ALL
  SELECT 'EXPENSE_VAT', 'Thuế GTGT chi phí vận hành', '1331', '1111' UNION ALL
  SELECT 'PAYROLL', 'Ghi nhận lương', '6421', '334' UNION ALL
  SELECT 'PAYROLL_PAYMENT', 'Chi lương', '334', '1111' UNION ALL
  SELECT 'STOCK_ISSUE_OTHER', 'Xuất khác', '6418', '1561' UNION ALL
  SELECT 'STOCK_DAMAGE_DESTROY', 'Huỷ hàng lỗi', '632', '1561' UNION ALL
  SELECT 'STOCK_COUNT_SHORTAGE', 'Kiểm kê thiếu', '1381', '1561' UNION ALL
  SELECT 'STOCK_COUNT_SURPLUS', 'Kiểm kê thừa', '1561', '3381' UNION ALL
  SELECT 'TRANSFER_SHORTAGE', 'Chuyển kho thiếu', '1381', '1561'
) m
JOIN gl_accounts d ON d.code = m.dr
JOIN gl_accounts c ON c.code = m.cr;

-- Danh mục chi phí mặc định -------------------------------------------------
INSERT INTO expense_categories (code, name, gl_account_id, is_payroll)
SELECT v.code, v.name, g.id, v.is_payroll FROM (
  SELECT 'LUONG' code, 'Lương & phụ cấp' name, '6421' gl, 1 is_payroll UNION ALL
  SELECT 'THUE_MB', 'Thuê mặt bằng / kho', '6427', 0 UNION ALL
  SELECT 'DIEN_NUOC', 'Điện, nước, internet', '6427', 0 UNION ALL
  SELECT 'MARKETING', 'Marketing / quảng cáo', '6417', 0 UNION ALL
  SELECT 'PHAN_MEM', 'Phần mềm, dịch vụ online', '6427', 0 UNION ALL
  SELECT 'VAN_PHONG', 'Văn phòng phẩm', '6428', 0 UNION ALL
  SELECT 'VAN_CHUYEN', 'Vận chuyển nội bộ', '6417', 0 UNION ALL
  SELECT 'KHAC', 'Chi phí khác', '6428', 0
) v JOIN gl_accounts g ON g.code = v.gl;

-- Vai trò mặc định --------------------------------------------------------
INSERT INTO roles (code, name, data_scope, is_system) VALUES
 ('ADMIN',      'Quản trị hệ thống',     'ALL', 1),
 ('DIRECTOR',   'Giám đốc',              'ALL', 0),
 ('SALES_MGR',  'Quản lý bán hàng',      'ALL', 0),
 ('SALES',      'Nhân viên kinh doanh',  'OWN', 0),
 ('PURCHASER',  'Mua hàng',              'ALL', 0),
 ('WAREHOUSE',  'Thủ kho',               'WAREHOUSE', 0),
 ('CASHIER',    'Thủ quỹ',               'ALL', 0),
 ('ACCOUNTANT', 'Kế toán',               'ALL', 0);

-- Đánh số chứng từ -------------------------------------------------------
INSERT INTO number_sequences (doc_type, pattern, reset_cycle) VALUES
 ('CUSTOMER',        'KH{#####}',          'NEVER'),
 ('SUPPLIER',        'NCC{####}',          'NEVER'),
 ('PRODUCT',         'SP{#####}',          'NEVER'),
 ('SALES_ORDER',     'DH{YYMM}{#####}',    'MONTH'),
 ('PURCHASE_ORDER',  'DMH{YYMM}{####}',    'MONTH'),
 ('STOCK_RECEIPT',   'PN{YYMM}{####}',     'MONTH'),
 ('STOCK_ISSUE',     'PX{YYMM}{####}',     'MONTH'),
 ('STOCK_TRANSFER',  'CK{YYMM}{####}',     'MONTH'),
 ('STOCK_ADJUST',    'DC{YYMM}{####}',     'MONTH'),
 ('STOCK_COUNT',     'KK{YYMM}{###}',      'MONTH'),
 ('DAMAGE_REPORT',   'HL{YYMM}{###}',      'MONTH'),
 ('CUSTOMER_RETURN', 'TH{YYMM}{####}',     'MONTH'),
 ('EXCHANGE',        'DT{YYMM}{####}',     'MONTH'),
 ('SUPPLIER_RETURN', 'TN{YYMM}{####}',     'MONTH'),
 ('LANDED_COST',     'CPM{YYMM}{###}',     'MONTH'),
 ('CASH_RECEIPT',    'PT{YYMM}{####}',     'MONTH'),
 ('CASH_PAYMENT',    'PC{YYMM}{####}',     'MONTH'),
 ('CASH_TRANSFER',   'CQ{YYMM}{###}',      'MONTH'),
 ('EXPENSE',         'CP{YYMM}{####}',     'MONTH'),
 ('PAYROLL',         'BL{YYMM}{##}',       'MONTH'),
 ('COD_SETTLEMENT',  'DS{YYMM}{###}',      'MONTH'),
 ('DEBT_RECON',      'BBDC{YYMM}{###}',    'MONTH'),
 ('JOURNAL',         'BT{YYMM}{######}',   'MONTH');

-- Cấu hình hệ thống mặc định ---------------------------------------------
INSERT INTO system_settings (setting_key, setting_value) VALUES
 ('company', JSON_OBJECT('name', 'Miho', 'tax_code', '', 'address', '', 'phone', '', 'email', '', 'logo_file_id', NULL)),
 ('costing', JSON_OBJECT('method', 'FIFO', 'note', 'FIFO | AVG_MOVING | AVG_PERIOD; chỉ đổi khi sang kỳ chưa phát sinh chứng từ')),
 ('fiscal', JSON_OBJECT('year_start_month', 1)),
 -- Ngưỡng duyệt chưa được chốt (câu hỏi N1): NULL = quy tắc chưa áp dụng cho tới khi Admin nhập giá trị
 ('sales_approval', JSON_OBJECT('max_discount_percent', NULL, 'order_amount_threshold', NULL, 'check_credit_limit', TRUE, 'check_below_cost', TRUE, 'approver_role', 'SALES_MGR')),
 ('purchase', JSON_OBJECT('over_receipt_percent', 0)),
 ('aging_buckets', JSON_ARRAY(0, 30, 60, 90)),
 ('rate_limit', JSON_OBJECT('ip_per_min', 1500, 'user_per_min', 600, 'login_per_15min', 10, 'upload_per_min', 30, 'export_per_min', 10, 'lockout_after_failures', 5, 'lockout_minutes', 15)),
 ('upload', JSON_OBJECT('max_bytes', 10485760, 'allowed', JSON_ARRAY('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')));
