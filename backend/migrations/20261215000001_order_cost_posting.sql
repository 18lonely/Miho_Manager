-- Hạch toán chi phí đơn hàng nhập tay (chủ dự án trả lời 08/12/2026) ----------
-- Có đối tượng nhận → công nợ phải trả (Nợ 6417, 1331 / Có 331); không có đối tượng → tự lập phiếu chi từ quỹ.
-- Chi phí đã hạch toán không xoá: huỷ (giữ dòng, bút toán đảo), sửa = huỷ + ghi mới.
ALTER TABLE sales_order_costs ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'POSTED' COMMENT 'POSTED CANCELLED' AFTER payment_status,
    ADD COLUMN cash_voucher_id BIGINT UNSIGNED NULL COMMENT 'Phiếu chi tự lập khi không có đối tượng nhận' AFTER cod_settlement_line_id,
    ADD COLUMN cancelled_at DATETIME(3) NULL AFTER created_by,
    ADD CONSTRAINT fk_soc_voucher FOREIGN KEY (cash_voucher_id) REFERENCES cash_vouchers (id);

-- Thuế GTGT đầu vào của chi phí đơn hàng (khấu trừ).
INSERT INTO account_mappings (event_code, description, debit_account_id, credit_account_id, priority)
SELECT 'ORDER_DIRECT_COST_VAT', 'Thuế GTGT chi phí đơn hàng', d.id, c.id, 0
FROM gl_accounts d JOIN gl_accounts c ON c.code = '331'
WHERE d.code = '1331';
