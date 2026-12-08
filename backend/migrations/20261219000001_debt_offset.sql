-- Cấn trừ tiền trả trước vào công nợ (giai đoạn 7, P0) ----------------------
-- Khoản trả trước / trả thừa còn mở của một đối tác (phải thu: bên Có; phải trả: bên Nợ) cấn trừ vào các khoản nợ còn mở
-- của cùng đối tác, cùng phía, không lập phiếu thu / chi mới và không sinh bút toán (cùng TK 131 / 331 của một đối tượng).
-- Mỗi dòng phiếu là một lần cấn trừ (debt_settlements); huỷ phiếu bỏ đúng các lần cấn trừ đó.
CREATE TABLE debt_offsets (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code          VARCHAR(32)     NOT NULL,
    partner_id    BIGINT UNSIGNED NOT NULL,
    side          VARCHAR(2)      NOT NULL COMMENT 'AR AP',
    offset_date   DATE            NOT NULL,
    amount        DECIMAL(19,2)   NOT NULL,
    note          VARCHAR(512)    NULL,
    status        VARCHAR(16)     NOT NULL DEFAULT 'POSTED' COMMENT 'POSTED CANCELLED',
    created_by    BIGINT UNSIGNED NULL,
    created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    cancelled_by  BIGINT UNSIGNED NULL,
    cancelled_at  DATETIME(3)     NULL,
    cancel_reason VARCHAR(512)    NULL,
    UNIQUE KEY uq_debt_offsets_code (code),
    KEY ix_debt_offsets_partner (partner_id, side),
    CONSTRAINT fk_debt_offsets_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

CREATE TABLE debt_offset_lines (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    offset_id       BIGINT UNSIGNED NOT NULL,
    source_entry_id BIGINT UNSIGNED NOT NULL COMMENT 'Khoản trả trước',
    target_entry_id BIGINT UNSIGNED NOT NULL COMMENT 'Khoản nợ',
    settlement_id   BIGINT UNSIGNED NULL COMMENT 'debt_settlements; bị xoá khi huỷ phiếu',
    amount          DECIMAL(19,2)   NOT NULL,
    KEY ix_dol_source (source_entry_id),
    KEY ix_dol_target (target_entry_id),
    CONSTRAINT fk_dol_offset FOREIGN KEY (offset_id) REFERENCES debt_offsets (id),
    CONSTRAINT fk_dol_source FOREIGN KEY (source_entry_id) REFERENCES debt_entries (id),
    CONSTRAINT fk_dol_target FOREIGN KEY (target_entry_id) REFERENCES debt_entries (id)
) ENGINE=InnoDB;

INSERT INTO number_sequences (doc_type, pattern, reset_cycle) VALUES ('DEBT_OFFSET', 'CTCN{YYMM}{###}', 'MONTH');
