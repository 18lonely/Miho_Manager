-- Bảng lương tháng (§5.9): Nháp → Đã ghi sổ (Nợ TK chi phí của danh mục lương / Có 334) → chi lương bằng phiếu chi (Nợ 334).
ALTER TABLE payrolls
    ADD COLUMN posting_date DATE NOT NULL COMMENT 'Ngày hạch toán = ngày cuối tháng lương' AFTER period_id,
    ADD COLUMN note VARCHAR(512) NULL AFTER payment_status,
    ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD COLUMN posted_at DATETIME(3) NULL,
    ADD COLUMN posted_by BIGINT UNSIGNED NULL,
    ADD COLUMN cancelled_at DATETIME(3) NULL,
    ADD COLUMN cancel_date DATE NULL COMMENT 'Ngày hạch toán của bút toán đảo',
    ADD COLUMN cancel_reason VARCHAR(512) NULL,
    ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1,
    ADD KEY ix_payrolls_posting_date (posting_date),
    ADD CONSTRAINT fk_payrolls_posted_by FOREIGN KEY (posted_by) REFERENCES users (id);

ALTER TABLE payroll_lines
    ADD COLUMN category_id BIGINT UNSIGNED NOT NULL COMMENT 'Danh mục chi phí lương (quyết định TK Nợ)' AFTER department_id,
    ADD COLUMN cash_voucher_id BIGINT UNSIGNED NULL COMMENT 'Phiếu chi đã trả lương dòng này' AFTER net_amount,
    ADD UNIQUE KEY uk_pl_employee (payroll_id, employee_id),
    ADD CONSTRAINT fk_pl_category FOREIGN KEY (category_id) REFERENCES expense_categories (id),
    ADD CONSTRAINT fk_pl_voucher FOREIGN KEY (cash_voucher_id) REFERENCES cash_vouchers (id);

-- Lương bộ phận bán hàng vào 6411; danh mục LUONG có sẵn vào 6421.
INSERT INTO expense_categories (code, name, gl_account_id, is_payroll)
SELECT 'LUONG_BH', 'Lương bộ phận bán hàng', g.id, 1 FROM gl_accounts g
 WHERE g.code = '6411' AND NOT EXISTS (SELECT 1 FROM expense_categories c WHERE c.code = 'LUONG_BH');
