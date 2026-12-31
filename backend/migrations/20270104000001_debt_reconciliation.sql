-- Biên bản đối chiếu công nợ (§5.11): số liệu là bản chụp lúc lập, giữ nguyên sau khi gửi dù sổ công nợ có thay đổi.
ALTER TABLE debt_reconciliations
    ADD COLUMN line_items JSON NOT NULL COMMENT 'Bản chụp các dòng phát sinh trong kỳ' AFTER closing_balance,
    ADD COLUMN partner_balance DECIMAL(19,2) NULL COMMENT 'Số dư cuối kỳ theo đối tác khi báo chênh lệch' AFTER line_items,
    ADD COLUMN response_note VARCHAR(1024) NULL COMMENT 'Ý kiến của đối tác / lý do mở lại' AFTER note,
    ADD COLUMN sent_at DATETIME(3) NULL AFTER status,
    ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1,
    ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD KEY ix_debt_reconciliations_partner (partner_id, side, to_date);
