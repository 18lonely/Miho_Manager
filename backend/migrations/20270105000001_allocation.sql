-- Phân bổ chi phí quản trị (§5.10): khoá lạc quan cho quy tắc; lượt phân bổ giữ bản chụp nguồn và thông tin đảo.
ALTER TABLE allocation_rules
    ADD COLUMN created_by BIGINT UNSIGNED NULL,
    ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1;

ALTER TABLE allocation_runs
    ADD COLUMN snapshot JSON NOT NULL COMMENT 'Loại đích, tiêu thức và chi phí nguồn lúc xác nhận' AFTER basis_total,
    ADD COLUMN reversed_by BIGINT UNSIGNED NULL,
    ADD COLUMN reversed_at DATETIME(3) NULL,
    ADD COLUMN reverse_reason VARCHAR(512) NULL,
    ADD KEY ix_allocation_runs_period (period_id, status);
