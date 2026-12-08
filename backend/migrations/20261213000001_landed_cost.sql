-- Chi phí mua hàng (landed cost, §5.3.3) ------------------------------------

-- Ngày ghi sổ, kỳ, người / thời điểm ghi sổ và huỷ.
ALTER TABLE landed_costs ADD COLUMN period_id BIGINT UNSIGNED NULL AFTER status,
    ADD COLUMN posted_at DATETIME(3) NULL AFTER note,
    ADD COLUMN posted_by BIGINT UNSIGNED NULL AFTER posted_at,
    ADD COLUMN cancelled_at DATETIME(3) NULL AFTER posted_by,
    ADD COLUMN cancel_reason VARCHAR(512) NULL AFTER cancelled_at,
    ADD CONSTRAINT fk_lc_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id);

-- Lớp giá nhận phần chi phí còn tồn và SL còn lại của lớp lúc ghi sổ (huỷ chỉ khi lớp chưa biến động).
ALTER TABLE landed_cost_allocations ADD COLUMN layer_id BIGINT UNSIGNED NULL AFTER receipt_line_id,
    ADD COLUMN layer_qty_remaining DECIMAL(18,4) NOT NULL DEFAULT 0 AFTER layer_id,
    ADD CONSTRAINT fk_lca_layer FOREIGN KEY (layer_id) REFERENCES cost_layers (id);
