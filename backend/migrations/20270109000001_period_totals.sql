-- Số cộng sẵn của các kỳ đã đóng (`miho-core/src/totals.rs`): ghi khi đóng kỳ, xoá khi mở lại kỳ. Sổ cái, CĐPS, sổ quỹ,
-- tổng hợp công nợ, Tổng quan lấy số của kỳ đã đóng ở đây, chỉ cộng trực tiếp phần ngoài các kỳ đó.
-- Một kỳ gồm mọi dòng có ngày sau ngày cuối của kỳ đã đóng liền trước tới hết kỳ.
CREATE TABLE period_gl_totals (
    period_id     BIGINT UNSIGNED NOT NULL,
    gl_account_id BIGINT UNSIGNED NOT NULL,
    opening       DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Nợ − Có của bút toán số dư đầu kỳ (OPENING)',
    debit         DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Phát sinh, không gồm OPENING',
    credit        DECIMAL(19,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (period_id, gl_account_id),
    CONSTRAINT fk_pgt_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_pgt_account FOREIGN KEY (gl_account_id) REFERENCES gl_accounts (id)
) ENGINE=InnoDB;

CREATE TABLE period_cash_totals (
    period_id       BIGINT UNSIGNED NOT NULL,
    cash_account_id BIGINT UNSIGNED NOT NULL,
    receipt         DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Thu + chuyển đến',
    payment         DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Chi + chuyển đi',
    PRIMARY KEY (period_id, cash_account_id),
    CONSTRAINT fk_pct_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_pct_account FOREIGN KEY (cash_account_id) REFERENCES cash_accounts (id)
) ENGINE=InnoDB;

CREATE TABLE period_debt_totals (
    period_id  BIGINT UNSIGNED NOT NULL,
    side       VARCHAR(2)      NOT NULL COMMENT 'AR AP',
    partner_id BIGINT UNSIGNED NOT NULL,
    debit      DECIMAL(19,2) NOT NULL DEFAULT 0,
    credit     DECIMAL(19,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (period_id, side, partner_id),
    KEY ix_pdt_side_partner (side, partner_id, debit, credit),
    CONSTRAINT fk_pdt_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_pdt_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

-- Phần cộng trực tiếp lọc theo ngày: đọc dòng bút toán theo bút toán chỉ qua index; công nợ theo phía + ngày;
-- khoản công nợ còn mở (ít) theo phía.
ALTER TABLE journal_lines
    ADD KEY ix_jl_entry_amount (entry_id, gl_account_id, debit, credit),
    DROP KEY ix_jl_entry;
ALTER TABLE debt_entries
    ADD KEY ix_debt_entries_side_date (side, doc_date, partner_id, debit, credit),
    ADD KEY ix_debt_entries_side_open (side, open_amount);

-- Các kỳ đã đóng trước khi có bảng này.
INSERT INTO period_gl_totals (period_id, gl_account_id, opening, debit, credit)
SELECT p.id, l.gl_account_id,
       SUM(IF(e.source_type <=> 'OPENING', l.debit - l.credit, 0)),
       SUM(IF(e.source_type <=> 'OPENING', 0, l.debit)),
       SUM(IF(e.source_type <=> 'OPENING', 0, l.credit))
  FROM (SELECT id, end_date, COALESCE(LAG(end_date) OVER (ORDER BY end_date), '1000-01-01') AS after_date
          FROM fiscal_periods WHERE status <> 'OPEN') p
  JOIN journal_entries e ON e.entry_date > p.after_date AND e.entry_date <= p.end_date AND e.status <> 'DRAFT'
  JOIN journal_lines l ON l.entry_id = e.id
 GROUP BY p.id, l.gl_account_id;

INSERT INTO period_cash_totals (period_id, cash_account_id, receipt, payment)
SELECT p.id, t.account_id, SUM(t.receipt), SUM(t.payment)
  FROM (SELECT id, end_date, COALESCE(LAG(end_date) OVER (ORDER BY end_date), '1000-01-01') AS after_date
          FROM fiscal_periods WHERE status <> 'OPEN') p
  JOIN (SELECT posting_date, cash_account_id AS account_id,
               IF(voucher_type = 'RECEIPT', amount, 0) AS receipt, IF(voucher_type = 'RECEIPT', 0, amount) AS payment
          FROM cash_vouchers WHERE status = 'POSTED'
        UNION ALL
        SELECT posting_date, to_cash_account_id, amount, 0
          FROM cash_vouchers WHERE status = 'POSTED' AND voucher_type = 'TRANSFER') t
    ON t.posting_date > p.after_date AND t.posting_date <= p.end_date
 GROUP BY p.id, t.account_id;

INSERT INTO period_debt_totals (period_id, side, partner_id, debit, credit)
SELECT p.id, d.side, d.partner_id, SUM(d.debit), SUM(d.credit)
  FROM (SELECT id, end_date, COALESCE(LAG(end_date) OVER (ORDER BY end_date), '1000-01-01') AS after_date
          FROM fiscal_periods WHERE status <> 'OPEN') p
  JOIN debt_entries d ON d.doc_date > p.after_date AND d.doc_date <= p.end_date
 GROUP BY p.id, d.side, d.partner_id;
