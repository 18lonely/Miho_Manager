-- =====================================================================
-- 0005 TÀI CHÍNH & KẾ TOÁN: quỹ, phiếu thu/chi, công nợ (open item),
-- đối chiếu, đối soát COD/sàn, chi phí vận hành, bảng lương, phân bổ,
-- ánh xạ TK, bút toán
-- =====================================================================

CREATE TABLE cash_accounts (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(64)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    account_type    VARCHAR(16)  NOT NULL COMMENT 'CASH BANK EWALLET',
    gl_account_id   BIGINT UNSIGNED NOT NULL,
    bank_name       VARCHAR(255) NULL,
    bank_branch     VARCHAR(255) NULL,
    account_no      VARCHAR(64)  NULL,
    account_holder  VARCHAR(255) NULL,
    opening_balance DECIMAL(19,2) NOT NULL DEFAULT 0,
    opening_date    DATE         NULL,
    current_balance DECIMAL(19,2) NOT NULL DEFAULT 0,
    keeper_user_id  BIGINT UNSIGNED NULL,
    is_default      TINYINT(1)   NOT NULL DEFAULT 0,
    is_active       TINYINT(1)   NOT NULL DEFAULT 1,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version         INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_cash_accounts_code (code),
    CONSTRAINT fk_cash_accounts_gl FOREIGN KEY (gl_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_cash_accounts_keeper FOREIGN KEY (keeper_user_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE cash_vouchers (
    id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                   VARCHAR(64)  NOT NULL,
    voucher_type           VARCHAR(16)  NOT NULL COMMENT 'RECEIPT PAYMENT TRANSFER',
    book_no                VARCHAR(32)  NULL,
    category_id            BIGINT UNSIGNED NULL COMMENT 'lookup CASH_IN_TYPE / CASH_OUT_TYPE',
    cash_account_id        BIGINT UNSIGNED NOT NULL,
    to_cash_account_id     BIGINT UNSIGNED NULL,
    doc_date               DATE         NOT NULL,
    posting_date           DATE         NOT NULL,
    period_id              BIGINT UNSIGNED NULL,
    object_type            VARCHAR(16)  NULL COMMENT 'CUSTOMER SUPPLIER CARRIER MARKETPLACE EMPLOYEE OTHER',
    partner_id             BIGINT UNSIGNED NULL,
    employee_id            BIGINT UNSIGNED NULL,
    payer_receiver_name    VARCHAR(255) NULL,
    payer_receiver_address VARCHAR(512) NULL,
    reason                 VARCHAR(512) NOT NULL,
    amount                 DECIMAL(19,2) NOT NULL,
    amount_in_words        VARCHAR(512) NULL,
    payment_method         VARCHAR(16)  NOT NULL DEFAULT 'CASH' COMMENT 'CASH TRANSFER',
    bank_reference         VARCHAR(128) NULL,
    attached_doc_count     INT          NOT NULL DEFAULT 0,
    debit_account_id       BIGINT UNSIGNED NULL,
    credit_account_id      BIGINT UNSIGNED NULL,
    department_id          BIGINT UNSIGNED NULL,
    expense_category_id    BIGINT UNSIGNED NULL,
    status                 VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT POSTED CANCELLED',
    cashier_id             BIGINT UNSIGNED NULL,
    cancel_reason          VARCHAR(512) NULL,
    created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by             BIGINT UNSIGNED NULL,
    posted_at              DATETIME(3)  NULL,
    updated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version                INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_cash_vouchers_code (code),
    KEY ix_cash_vouchers_account_date (cash_account_id, posting_date),
    KEY ix_cash_vouchers_partner (partner_id),
    CONSTRAINT ck_cash_vouchers_amount CHECK (amount > 0),
    CONSTRAINT fk_cv_category FOREIGN KEY (category_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_cv_account FOREIGN KEY (cash_account_id) REFERENCES cash_accounts (id),
    CONSTRAINT fk_cv_to_account FOREIGN KEY (to_cash_account_id) REFERENCES cash_accounts (id),
    CONSTRAINT fk_cv_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_cv_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_cv_employee FOREIGN KEY (employee_id) REFERENCES users (id),
    CONSTRAINT fk_cv_debit FOREIGN KEY (debit_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_cv_credit FOREIGN KEY (credit_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_cv_department FOREIGN KEY (department_id) REFERENCES departments (id),
    CONSTRAINT fk_cv_expense_category FOREIGN KEY (expense_category_id) REFERENCES expense_categories (id)
) ENGINE=InnoDB;

CREATE TABLE cash_voucher_allocations (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    voucher_id BIGINT UNSIGNED NOT NULL,
    doc_type   VARCHAR(24)  NOT NULL COMMENT 'SO RECEIPT EXPENSE RETURN LANDED_COST ORDER_COST COD_SETTLEMENT PAYROLL',
    doc_id     BIGINT UNSIGNED NOT NULL,
    amount     DECIMAL(19,2) NOT NULL,
    KEY ix_cva_voucher (voucher_id),
    KEY ix_cva_doc (doc_type, doc_id),
    CONSTRAINT fk_cva_voucher FOREIGN KEY (voucher_id) REFERENCES cash_vouchers (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Công nợ theo chứng từ (open item) để tính tuổi nợ ----------------------
CREATE TABLE debt_entries (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    partner_id  BIGINT UNSIGNED NOT NULL,
    side        VARCHAR(2)   NOT NULL COMMENT 'AR AP',
    doc_type    VARCHAR(24)  NOT NULL,
    doc_id      BIGINT UNSIGNED NOT NULL,
    doc_code    VARCHAR(64)  NOT NULL,
    doc_date    DATE         NOT NULL,
    due_date    DATE         NULL,
    debit       DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Tăng phải thu / giảm phải trả',
    credit      DECIMAL(19,2) NOT NULL DEFAULT 0,
    open_amount DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Phần chưa cấn trừ',
    description VARCHAR(512) NULL,
    period_id   BIGINT UNSIGNED NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_debt_entries_open (partner_id, side, open_amount, due_date),
    KEY ix_debt_entries_doc (doc_type, doc_id),
    CONSTRAINT fk_debt_entries_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_debt_entries_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id)
) ENGINE=InnoDB;

CREATE TABLE debt_settlements (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    debit_entry_id  BIGINT UNSIGNED NOT NULL,
    credit_entry_id BIGINT UNSIGNED NOT NULL,
    amount          DECIMAL(19,2) NOT NULL,
    settled_date    DATE         NOT NULL,
    CONSTRAINT fk_ds_debit FOREIGN KEY (debit_entry_id) REFERENCES debt_entries (id),
    CONSTRAINT fk_ds_credit FOREIGN KEY (credit_entry_id) REFERENCES debt_entries (id)
) ENGINE=InnoDB;

CREATE TABLE debt_reconciliations (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(64)  NOT NULL,
    partner_id      BIGINT UNSIGNED NOT NULL,
    side            VARCHAR(2)   NOT NULL,
    from_date       DATE         NOT NULL,
    to_date         DATE         NOT NULL,
    opening_balance DECIMAL(19,2) NOT NULL DEFAULT 0,
    increase_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    decrease_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    closing_balance DECIMAL(19,2) NOT NULL DEFAULT 0,
    status          VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT SENT CONFIRMED DISPUTED',
    confirmed_at    DATETIME(3)  NULL,
    file_id         BIGINT UNSIGNED NULL,
    note            TEXT         NULL,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by      BIGINT UNSIGNED NULL,
    UNIQUE KEY uk_debt_reconciliations_code (code),
    CONSTRAINT fk_dr_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_dr_file FOREIGN KEY (file_id) REFERENCES files (id)
) ENGINE=InnoDB;

-- Đối soát COD / tiền sàn (Q60) ------------------------------------------
CREATE TABLE cod_settlements (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                 VARCHAR(64)  NOT NULL,
    partner_id           BIGINT UNSIGNED NOT NULL,
    from_date            DATE         NULL,
    to_date              DATE         NULL,
    partner_statement_no VARCHAR(64)  NULL,
    total_collected      DECIMAL(19,2) NOT NULL DEFAULT 0,
    total_fees           DECIMAL(19,2) NOT NULL DEFAULT 0,
    total_net            DECIMAL(19,2) NOT NULL DEFAULT 0,
    received_amount      DECIMAL(19,2) NOT NULL DEFAULT 0,
    status               VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT CONFIRMED RECEIVED CANCELLED',
    file_id              BIGINT UNSIGNED NULL,
    note                 TEXT         NULL,
    created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by           BIGINT UNSIGNED NULL,
    version              INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_cod_settlements_code (code),
    CONSTRAINT fk_cs_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_cs_file FOREIGN KEY (file_id) REFERENCES files (id)
) ENGINE=InnoDB;

CREATE TABLE cod_settlement_lines (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    settlement_id    BIGINT UNSIGNED NOT NULL,
    order_id         BIGINT UNSIGNED NOT NULL,
    tracking_no      VARCHAR(64)  NULL,
    expected_amount  DECIMAL(19,2) NOT NULL DEFAULT 0,
    collected_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    shipping_fee     DECIMAL(19,2) NOT NULL DEFAULT 0,
    cod_fee          DECIMAL(19,2) NOT NULL DEFAULT 0,
    marketplace_fee  DECIMAL(19,2) NOT NULL DEFAULT 0,
    other_fee        DECIMAL(19,2) NOT NULL DEFAULT 0,
    net_amount       DECIMAL(19,2) NOT NULL DEFAULT 0,
    difference       DECIMAL(19,2) NOT NULL DEFAULT 0,
    note             VARCHAR(512) NULL,
    KEY ix_csl_settlement (settlement_id),
    KEY ix_csl_order (order_id),
    CONSTRAINT fk_csl_settlement FOREIGN KEY (settlement_id) REFERENCES cod_settlements (id) ON DELETE CASCADE,
    CONSTRAINT fk_csl_order FOREIGN KEY (order_id) REFERENCES sales_orders (id)
) ENGINE=InnoDB;

ALTER TABLE sales_order_costs ADD CONSTRAINT fk_soc_cod_line FOREIGN KEY (cod_settlement_line_id) REFERENCES cod_settlement_lines (id);

-- Chi phí vận hành, bảng lương ------------------------------------------
CREATE TABLE expenses (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code           VARCHAR(64)  NOT NULL,
    expense_date   DATE         NOT NULL,
    period_id      BIGINT UNSIGNED NULL,
    category_id    BIGINT UNSIGNED NOT NULL,
    department_id  BIGINT UNSIGNED NULL,
    employee_id    BIGINT UNSIGNED NULL,
    partner_id     BIGINT UNSIGNED NULL,
    description    VARCHAR(512) NOT NULL,
    amount         DECIMAL(19,2) NOT NULL,
    vat_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
    total_amount   DECIMAL(19,2) NOT NULL,
    invoice_no     VARCHAR(64)  NULL,
    invoice_series VARCHAR(32)  NULL,
    invoice_date   DATE         NULL,
    settle_mode    VARCHAR(16)  NOT NULL DEFAULT 'PAY_NOW' COMMENT 'PAY_NOW PAYABLE',
    payment_status VARCHAR(16)  NOT NULL DEFAULT 'UNPAID',
    status         VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT POSTED CANCELLED',
    payroll_line_id BIGINT UNSIGNED NULL,
    created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by     BIGINT UNSIGNED NULL,
    updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version        INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_expenses_code (code),
    KEY ix_expenses_period_category (period_id, category_id),
    CONSTRAINT fk_exp_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_exp_category FOREIGN KEY (category_id) REFERENCES expense_categories (id),
    CONSTRAINT fk_exp_department FOREIGN KEY (department_id) REFERENCES departments (id),
    CONSTRAINT fk_exp_employee FOREIGN KEY (employee_id) REFERENCES users (id),
    CONSTRAINT fk_exp_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

CREATE TABLE payrolls (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code           VARCHAR(64)  NOT NULL,
    period_id      BIGINT UNSIGNED NOT NULL,
    total_net      DECIMAL(19,2) NOT NULL DEFAULT 0,
    status         VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT POSTED CANCELLED',
    payment_status VARCHAR(16)  NOT NULL DEFAULT 'UNPAID',
    created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by     BIGINT UNSIGNED NULL,
    UNIQUE KEY uk_payrolls_code (code),
    CONSTRAINT fk_payrolls_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id)
) ENGINE=InnoDB;

CREATE TABLE payroll_lines (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    payroll_id    BIGINT UNSIGNED NOT NULL,
    employee_id   BIGINT UNSIGNED NOT NULL,
    department_id BIGINT UNSIGNED NULL,
    base_salary   DECIMAL(19,2) NOT NULL DEFAULT 0,
    allowance     DECIMAL(19,2) NOT NULL DEFAULT 0,
    bonus         DECIMAL(19,2) NOT NULL DEFAULT 0,
    deduction     DECIMAL(19,2) NOT NULL DEFAULT 0,
    net_amount    DECIMAL(19,2) NOT NULL DEFAULT 0,
    note          VARCHAR(512) NULL,
    CONSTRAINT fk_pl_payroll FOREIGN KEY (payroll_id) REFERENCES payrolls (id) ON DELETE CASCADE,
    CONSTRAINT fk_pl_employee FOREIGN KEY (employee_id) REFERENCES users (id),
    CONSTRAINT fk_pl_department FOREIGN KEY (department_id) REFERENCES departments (id)
) ENGINE=InnoDB;

ALTER TABLE expenses ADD CONSTRAINT fk_exp_payroll_line FOREIGN KEY (payroll_line_id) REFERENCES payroll_lines (id);

-- Phân bổ chi phí quản trị (không sinh bút toán — Q47) -------------------
CREATE TABLE allocation_rules (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code          VARCHAR(64)  NOT NULL,
    name          VARCHAR(255) NOT NULL,
    target_type   VARCHAR(16)  NOT NULL COMMENT 'CHANNEL ORDER PRODUCT DEPARTMENT EMPLOYEE',
    basis         VARCHAR(8)   NOT NULL COMMENT 'REVENUE QTY',
    target_filter JSON         NULL,
    priority      INT          NOT NULL DEFAULT 0,
    is_active     TINYINT(1)   NOT NULL DEFAULT 1,
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_allocation_rules_code (code)
) ENGINE=InnoDB;

CREATE TABLE allocation_rule_sources (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    rule_id     BIGINT UNSIGNED NOT NULL,
    source_type VARCHAR(24)  NOT NULL COMMENT 'EXPENSE_CATEGORY DEPARTMENT',
    source_id   BIGINT UNSIGNED NOT NULL,
    CONSTRAINT fk_ars_rule FOREIGN KEY (rule_id) REFERENCES allocation_rules (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE allocation_runs (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    period_id    BIGINT UNSIGNED NOT NULL,
    rule_id      BIGINT UNSIGNED NOT NULL,
    pool_amount  DECIMAL(19,2) NOT NULL DEFAULT 0,
    basis_total  DECIMAL(19,4) NOT NULL DEFAULT 0,
    status       VARCHAR(16)  NOT NULL DEFAULT 'PREVIEW' COMMENT 'PREVIEW CONFIRMED REVERSED',
    run_by       BIGINT UNSIGNED NULL,
    run_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_arun_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_arun_rule FOREIGN KEY (rule_id) REFERENCES allocation_rules (id)
) ENGINE=InnoDB;

CREATE TABLE allocation_results (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    run_id      BIGINT UNSIGNED NOT NULL,
    target_type VARCHAR(16)  NOT NULL,
    target_id   BIGINT UNSIGNED NOT NULL,
    basis_value DECIMAL(19,4) NOT NULL,
    ratio       DECIMAL(9,6)  NOT NULL,
    amount      DECIMAL(19,2) NOT NULL,
    KEY ix_ares_run (run_id),
    KEY ix_ares_target (target_type, target_id),
    CONSTRAINT fk_ares_run FOREIGN KEY (run_id) REFERENCES allocation_runs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Kế toán: ánh xạ TK, bút toán, số dư đầu --------------------------------
CREATE TABLE account_mappings (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    event_code        VARCHAR(64)  NOT NULL,
    description       VARCHAR(255) NULL,
    conditions        JSON         NULL COMMENT 'kênh, danh mục, kho, quỹ, loại thu chi...',
    debit_account_id  BIGINT UNSIGNED NOT NULL,
    credit_account_id BIGINT UNSIGNED NOT NULL,
    priority          INT          NOT NULL DEFAULT 0,
    is_active         TINYINT(1)   NOT NULL DEFAULT 1,
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY ix_account_mappings_event (event_code, is_active, priority),
    CONSTRAINT fk_am_debit FOREIGN KEY (debit_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_am_credit FOREIGN KEY (credit_account_id) REFERENCES gl_accounts (id)
) ENGINE=InnoDB;

CREATE TABLE journal_entries (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code           VARCHAR(64)  NOT NULL,
    entry_date     DATE         NOT NULL,
    period_id      BIGINT UNSIGNED NOT NULL,
    source_type    VARCHAR(24)  NULL,
    source_id      BIGINT UNSIGNED NULL,
    source_code    VARCHAR(64)  NULL,
    event_code     VARCHAR(64)  NULL,
    description    VARCHAR(512) NOT NULL,
    is_manual      TINYINT(1)   NOT NULL DEFAULT 0,
    status         VARCHAR(16)  NOT NULL DEFAULT 'POSTED' COMMENT 'DRAFT POSTED REVERSED',
    reversal_of_id BIGINT UNSIGNED NULL,
    created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by     BIGINT UNSIGNED NULL,
    UNIQUE KEY uk_journal_entries_code (code),
    KEY ix_je_period_date (period_id, entry_date),
    KEY ix_je_source (source_type, source_id),
    CONSTRAINT fk_je_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_je_reversal FOREIGN KEY (reversal_of_id) REFERENCES journal_entries (id)
) ENGINE=InnoDB;

CREATE TABLE journal_lines (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    entry_id      BIGINT UNSIGNED NOT NULL,
    gl_account_id BIGINT UNSIGNED NOT NULL,
    debit         DECIMAL(19,2) NOT NULL DEFAULT 0,
    credit        DECIMAL(19,2) NOT NULL DEFAULT 0,
    partner_id    BIGINT UNSIGNED NULL,
    department_id BIGINT UNSIGNED NULL,
    channel_id    BIGINT UNSIGNED NULL,
    variant_id    BIGINT UNSIGNED NULL,
    employee_id   BIGINT UNSIGNED NULL,
    description   VARCHAR(512) NULL,
    KEY ix_jl_entry (entry_id),
    KEY ix_jl_account (gl_account_id, entry_id),
    KEY ix_jl_partner (partner_id),
    CONSTRAINT ck_jl_one_side CHECK ((debit = 0 AND credit >= 0) OR (credit = 0 AND debit >= 0)),
    CONSTRAINT fk_jl_entry FOREIGN KEY (entry_id) REFERENCES journal_entries (id) ON DELETE CASCADE,
    CONSTRAINT fk_jl_account FOREIGN KEY (gl_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_jl_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_jl_department FOREIGN KEY (department_id) REFERENCES departments (id),
    CONSTRAINT fk_jl_channel FOREIGN KEY (channel_id) REFERENCES sales_channels (id),
    CONSTRAINT fk_jl_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_jl_employee FOREIGN KEY (employee_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE opening_balances (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    period_id     BIGINT UNSIGNED NOT NULL,
    gl_account_id BIGINT UNSIGNED NOT NULL,
    partner_id    BIGINT UNSIGNED NULL,
    debit         DECIMAL(19,2) NOT NULL DEFAULT 0,
    credit        DECIMAL(19,2) NOT NULL DEFAULT 0,
    CONSTRAINT fk_ob_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_ob_account FOREIGN KEY (gl_account_id) REFERENCES gl_accounts (id),
    CONSTRAINT fk_ob_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;
