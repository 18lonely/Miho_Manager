-- Chuyển kho (giai đoạn 3) -------------------------------------------------

-- Phiếu xuất ghi nhận hàng thiếu khi nhận chuyển kho (Nợ 1381 phần chi phí mua).
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT 'TRANSFER_SHORTAGE_LANDED', 'Chuyển kho thiếu (chi phí mua)', d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '1562'
WHERE d.code = '1381';

-- Phiếu xuất ghi nhận hàng thiếu của lần nhận.
ALTER TABLE stock_transfers ADD COLUMN shortage_document_id BIGINT UNSIGNED NULL AFTER in_document_id,
    ADD CONSTRAINT fk_stock_transfers_shortage FOREIGN KEY (shortage_document_id) REFERENCES stock_documents (id);
-- Serial chuyển đi (nhập ở phiếu nháp).
ALTER TABLE stock_transfer_lines ADD COLUMN serial_nos JSON NULL AFTER qty_received;
