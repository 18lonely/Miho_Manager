-- Hàng lỗi / hỏng (giai đoạn 3) ---------------------------------------------

-- Huỷ hàng lỗi phần chi phí mua (Nợ 632 / Có 1562); phần giá mua đã có STOCK_DAMAGE_DESTROY (Nợ 632 / Có 1561).
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT 'STOCK_DAMAGE_DESTROY_LANDED', 'Huỷ hàng lỗi (chi phí mua)', d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '1562'
WHERE d.code = '632';

-- Serial của dòng (hàng theo dõi serial); số lượng dòng theo ĐVT cơ sở.
ALTER TABLE damage_report_lines ADD COLUMN serial_nos JSON NULL AFTER qty;

-- Thời điểm xử lý xong.
ALTER TABLE damage_reports ADD COLUMN done_at DATETIME(3) NULL AFTER document_id;
