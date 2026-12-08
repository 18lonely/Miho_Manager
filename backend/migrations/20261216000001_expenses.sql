-- Chi phí vận hành (§5.9): Nháp → Đã ghi sổ → Đã huỷ.
-- Chi ngay → tự lập phiếu chi đã ghi sổ từ quỹ chọn; ghi nợ phải trả → công nợ phải trả NCC (Có 331).
ALTER TABLE expenses
    ADD COLUMN cash_account_id BIGINT UNSIGNED NULL COMMENT 'Quỹ chi khi chi ngay' AFTER settle_mode,
    ADD COLUMN cash_voucher_id BIGINT UNSIGNED NULL COMMENT 'Phiếu chi tự lập khi chi ngay' AFTER cash_account_id,
    ADD COLUMN posted_at DATETIME(3) NULL AFTER created_by,
    ADD COLUMN posted_by BIGINT UNSIGNED NULL AFTER posted_at,
    ADD COLUMN cancelled_at DATETIME(3) NULL AFTER posted_by,
    ADD COLUMN cancel_reason VARCHAR(512) NULL AFTER cancelled_at,
    ADD KEY ix_expenses_date (expense_date),
    ADD CONSTRAINT fk_exp_cash_account FOREIGN KEY (cash_account_id) REFERENCES cash_accounts (id),
    ADD CONSTRAINT fk_exp_voucher FOREIGN KEY (cash_voucher_id) REFERENCES cash_vouchers (id),
    ADD CONSTRAINT fk_exp_posted_by FOREIGN KEY (posted_by) REFERENCES users (id);

-- Ánh xạ EXPENSE / EXPENSE_VAT chỉ dùng cho chi phí ghi nợ phải trả (chi ngay đi qua phiếu chi, TK Có là quỹ trên phiếu):
-- đổi TK Có mẫu 1111 thành 331. Chỉ đổi quy tắc mặc định còn giữ giá trị mẫu.
UPDATE account_mappings m
  JOIN gl_accounts old_cr ON old_cr.id = m.credit_account_id AND old_cr.code = '1111'
  JOIN gl_accounts ap ON ap.code = '331'
   SET m.credit_account_id = ap.id
 WHERE m.event_code IN ('EXPENSE', 'EXPENSE_VAT') AND m.conditions IS NULL;
