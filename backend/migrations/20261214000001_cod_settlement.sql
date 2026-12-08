-- Đối soát COD / tiền sàn (§5.11.1) -----------------------------------------

-- Ngày đối soát (ngày ghi công nợ / bút toán phí), kỳ, người / thời điểm xác nhận và huỷ.
ALTER TABLE cod_settlements ADD COLUMN doc_date DATE NULL AFTER partner_id,
    ADD COLUMN period_id BIGINT UNSIGNED NULL AFTER status,
    ADD COLUMN confirmed_at DATETIME(3) NULL AFTER note,
    ADD COLUMN confirmed_by BIGINT UNSIGNED NULL AFTER confirmed_at,
    ADD COLUMN cancelled_at DATETIME(3) NULL AFTER confirmed_by,
    ADD COLUMN cancel_reason VARCHAR(512) NULL AFTER cancelled_at,
    ADD CONSTRAINT fk_cs_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id);

-- Cấu hình do chủ dự án chốt 08/12/2026 ---------------------------------------
-- Ngưỡng duyệt đơn bán: chiết khấu trên 10%, tổng đơn trên 20.000.000 đồng.
UPDATE system_settings
   SET setting_value = JSON_SET(setting_value, '$.max_discount_percent', 10, '$.order_amount_threshold', 20000000)
 WHERE setting_key = 'sales_approval';
-- Nhập kho theo PO: không giới hạn nhận vượt số lượng đặt (null = không giới hạn).
UPDATE system_settings
   SET setting_value = JSON_SET(setting_value, '$.over_receipt_percent', CAST('null' AS JSON))
 WHERE setting_key = 'purchase';
