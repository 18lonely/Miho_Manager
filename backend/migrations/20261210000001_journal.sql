-- Engine hạch toán (giai đoạn 9) -------------------------------------------

-- Ngày huỷ phiếu thu / chi: bút toán đảo ghi theo ngày huỷ, cần khi dựng lại sổ.
ALTER TABLE cash_vouchers ADD COLUMN cancelled_at DATETIME(3) NULL AFTER cancel_reason;

-- Ánh xạ bổ sung cho phiếu nhập khác / phần chi phí mua của phiếu xuất khác.
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT m.event_code, m.descr, d.id, c.id, 0
FROM (
  SELECT 'STOCK_RECEIPT_OTHER' event_code, 'Nhập kho khác (hàng thừa, nhập khác)' descr, '1561' dr, '3381' cr UNION ALL
  SELECT 'STOCK_ISSUE_OTHER_LANDED', 'Xuất khác (chi phí mua)', '6418', '1562'
) m
JOIN gl_accounts d ON d.code = m.dr
JOIN gl_accounts c ON c.code = m.cr;

-- Quy tắc có điều kiện: xuất dùng nội bộ hạch toán chi phí quản lý.
INSERT INTO account_mappings (event_code, description, conditions, debit_account_id, credit_account_id, priority)
SELECT 'STOCK_ISSUE_OTHER', 'Xuất dùng nội bộ', JSON_OBJECT('reason', 'INTERNAL'), d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '1561'
WHERE d.code = '6428';
