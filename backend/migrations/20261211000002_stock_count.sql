-- Kiểm kê (giai đoạn 3) -----------------------------------------------------

-- Kiểm kê thiếu phần chi phí mua (Nợ 1381 / Có 1562); phần giá mua đã có STOCK_COUNT_SHORTAGE (Nợ 1381 / Có 1561).
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT 'STOCK_COUNT_SHORTAGE_LANDED', 'Kiểm kê thiếu (chi phí mua)', d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '1562'
WHERE d.code = '1381';

-- Mốc chụp sổ: biến động sau chụp = các dòng sổ kho có id lớn hơn mốc này.
-- adjustment_document_id: phiếu xuất hàng thiếu; surplus_document_id: phiếu nhập hàng thừa.
ALTER TABLE stock_counts ADD COLUMN snapshot_move_id BIGINT UNSIGNED NULL AFTER snapshot_at,
    ADD COLUMN surplus_document_id BIGINT UNSIGNED NULL AFTER adjustment_document_id,
    ADD CONSTRAINT fk_stock_counts_surplus FOREIGN KEY (surplus_document_id) REFERENCES stock_documents (id);
