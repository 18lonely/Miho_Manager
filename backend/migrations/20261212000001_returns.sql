-- Trả hàng: khách trả hàng, trả hàng NCC (giai đoạn 6) ------------------------

-- Trả hàng NCC phần chi phí mua của lô hàng (Nợ 632 / Có 1562).
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT 'SUPPLIER_RETURN_LANDED', 'Trả hàng NCC (chi phí mua)', d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '1562'
WHERE d.code = '632';

-- Phiếu kho nhập hoàn / xuất trả, quỹ và phiếu chi hoàn tiền khách, thời điểm hoàn tất.
ALTER TABLE return_orders ADD COLUMN stock_document_id BIGINT UNSIGNED NULL AFTER exchange_order_id,
    ADD COLUMN refund_cash_account_id BIGINT UNSIGNED NULL AFTER settlement,
    ADD COLUMN refund_voucher_id BIGINT UNSIGNED NULL AFTER refund_cash_account_id,
    ADD COLUMN completed_at DATETIME(3) NULL AFTER note,
    ADD CONSTRAINT fk_ro_stock_doc FOREIGN KEY (stock_document_id) REFERENCES stock_documents (id),
    ADD CONSTRAINT fk_ro_refund_account FOREIGN KEY (refund_cash_account_id) REFERENCES cash_accounts (id),
    ADD CONSTRAINT fk_ro_refund_voucher FOREIGN KEY (refund_voucher_id) REFERENCES cash_vouchers (id);

-- Serial trả của dòng (hàng theo dõi serial).
ALTER TABLE return_order_lines ADD COLUMN serial_nos JSON NULL AFTER lot_id;
