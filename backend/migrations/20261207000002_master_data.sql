-- =====================================================================
-- 0002 DỮ LIỆU NỀN: tài khoản kế toán, kỳ kế toán, kho, kênh, đối tác,
-- danh mục SP, ĐVT, thuế suất, danh mục chi phí
-- =====================================================================

CREATE TABLE gl_accounts (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code          VARCHAR(32)  NOT NULL,
    name          VARCHAR(255) NOT NULL,
    parent_id     BIGINT UNSIGNED NULL,
    level         TINYINT      NOT NULL DEFAULT 1,
    nature        VARCHAR(8)   NOT NULL COMMENT 'DEBIT CREDIT BOTH',
    is_postable   TINYINT(1)   NOT NULL DEFAULT 1,
    track_partner TINYINT(1)   NOT NULL DEFAULT 0,
    is_system     TINYINT(1)   NOT NULL DEFAULT 0,
    is_active     TINYINT(1)   NOT NULL DEFAULT 1,
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_gl_accounts_code (code),
    CONSTRAINT fk_gl_accounts_parent FOREIGN KEY (parent_id) REFERENCES gl_accounts (id)
) ENGINE=InnoDB;

CREATE TABLE fiscal_periods (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code        VARCHAR(16)  NOT NULL COMMENT '2026-12',
    fiscal_year SMALLINT     NOT NULL,
    start_date  DATE         NOT NULL,
    end_date    DATE         NOT NULL,
    status      VARCHAR(16)  NOT NULL DEFAULT 'OPEN' COMMENT 'OPEN CLOSED LOCKED',
    cost_method VARCHAR(16)  NOT NULL COMMENT 'FIFO AVG_MOVING AVG_PERIOD',
    closed_by   BIGINT UNSIGNED NULL,
    closed_at   DATETIME(3)  NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_fiscal_periods_code (code),
    KEY ix_fiscal_periods_dates (start_date, end_date),
    CONSTRAINT fk_fiscal_periods_closed_by FOREIGN KEY (closed_by) REFERENCES users (id)
) ENGINE=InnoDB;

-- Kho & vị trí (1 cấp) ---------------------------------------------------
CREATE TABLE warehouses (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(64)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    address         VARCHAR(512) NULL,
    manager_user_id BIGINT UNSIGNED NULL,
    is_active       TINYINT(1)   NOT NULL DEFAULT 1,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    deleted_at      DATETIME(3)  NULL,
    UNIQUE KEY uk_warehouses_code (code),
    CONSTRAINT fk_warehouses_manager FOREIGN KEY (manager_user_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE warehouse_locations (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    code         VARCHAR(64)  NOT NULL,
    name         VARCHAR(255) NULL,
    is_active    TINYINT(1)   NOT NULL DEFAULT 1,
    created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_warehouse_locations_code (warehouse_id, code),
    CONSTRAINT fk_warehouse_locations_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id)
) ENGINE=InnoDB;

CREATE TABLE user_warehouses (
    user_id      BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (user_id, warehouse_id),
    CONSTRAINT fk_user_warehouses_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_user_warehouses_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Thuế suất, ĐVT, danh mục SP -------------------------------------------
CREATE TABLE tax_rates (
    id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code      VARCHAR(32)  NOT NULL COMMENT 'VAT0 VAT5 VAT8 VAT10 KCT',
    name      VARCHAR(128) NOT NULL,
    rate      DECIMAL(9,6) NOT NULL DEFAULT 0,
    is_active TINYINT(1)   NOT NULL DEFAULT 1,
    UNIQUE KEY uk_tax_rates_code (code)
) ENGINE=InnoDB;

CREATE TABLE units (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code       VARCHAR(32)  NOT NULL,
    name       VARCHAR(128) NOT NULL,
    is_active  TINYINT(1)   NOT NULL DEFAULT 1,
    deleted_at DATETIME(3)  NULL,
    UNIQUE KEY uk_units_code (code)
) ENGINE=InnoDB;

CREATE TABLE product_categories (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    parent_id  BIGINT UNSIGNED NULL,
    code       VARCHAR(64)  NOT NULL,
    name       VARCHAR(255) NOT NULL,
    sort_order INT          NOT NULL DEFAULT 0,
    is_active  TINYINT(1)   NOT NULL DEFAULT 1,
    deleted_at DATETIME(3)  NULL,
    UNIQUE KEY uk_product_categories_code (code),
    CONSTRAINT fk_product_categories_parent FOREIGN KEY (parent_id) REFERENCES product_categories (id)
) ENGINE=InnoDB;

CREATE TABLE expense_categories (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    parent_id     BIGINT UNSIGNED NULL,
    code          VARCHAR(64)  NOT NULL,
    name          VARCHAR(255) NOT NULL,
    gl_account_id BIGINT UNSIGNED NULL,
    is_payroll    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Danh mục lương: bắt buộc nhân viên',
    text_color    VARCHAR(16)  NULL,
    bg_color      VARCHAR(16)  NULL,
    is_active     TINYINT(1)   NOT NULL DEFAULT 1,
    deleted_at    DATETIME(3)  NULL,
    UNIQUE KEY uk_expense_categories_code (code),
    CONSTRAINT fk_expense_categories_parent FOREIGN KEY (parent_id) REFERENCES expense_categories (id),
    CONSTRAINT fk_expense_categories_gl FOREIGN KEY (gl_account_id) REFERENCES gl_accounts (id)
) ENGINE=InnoDB;

-- Bảng giá (dòng giá ở file sản phẩm) ------------------------------------
CREATE TABLE price_lists (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code             VARCHAR(64)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    customer_type_id BIGINT UNSIGNED NULL COMMENT 'lookup CUSTOMER_TYPE',
    valid_from       DATE         NULL,
    valid_to         DATE         NULL,
    is_active        TINYINT(1)   NOT NULL DEFAULT 1,
    created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_price_lists_code (code),
    CONSTRAINT fk_price_lists_customer_type FOREIGN KEY (customer_type_id) REFERENCES lookup_values (id)
) ENGINE=InnoDB;

-- Đối tác: KH, NCC, ĐVVC, sàn dùng chung bảng ---------------------------
CREATE TABLE partners (
    id                         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                       VARCHAR(64)  NOT NULL,
    name                       VARCHAR(255) NOT NULL,
    is_customer                TINYINT(1)   NOT NULL DEFAULT 0,
    is_supplier                TINYINT(1)   NOT NULL DEFAULT 0,
    is_carrier                 TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'ĐVVC thu hộ COD',
    is_marketplace             TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Sàn thu hộ',
    customer_type_id           BIGINT UNSIGNED NULL,
    supplier_group_id          BIGINT UNSIGNED NULL,
    phone                      VARCHAR(32)  NULL COMMENT 'Chuẩn hoá 0xxxxxxxxx, duy nhất',
    email                      VARCHAR(255) NULL,
    tax_code                   VARCHAR(32)  NULL,
    address                    VARCHAR(1024) NULL COMMENT 'Nhập tự do',
    owner_user_id              BIGINT UNSIGNED NULL,
    price_list_id              BIGINT UNSIGNED NULL,
    credit_limit               DECIMAL(19,2) NULL,
    payment_term_days          INT          NOT NULL DEFAULT 0,
    supplier_payment_term_days INT          NOT NULL DEFAULT 0,
    bank_account_no            VARCHAR(64)  NULL,
    bank_name                  VARCHAR(255) NULL,
    note                       TEXT         NULL,
    status                     VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE INACTIVE',
    search_text                VARCHAR(2048) NOT NULL DEFAULT '' COMMENT 'thường, bỏ dấu, đ->d',
    created_at                 DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by                 BIGINT UNSIGNED NULL,
    updated_at                 DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by                 BIGINT UNSIGNED NULL,
    version                    INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_partners_code (code),
    UNIQUE KEY uk_partners_phone (phone),
    KEY ix_partners_customer (is_customer, status),
    KEY ix_partners_supplier (is_supplier, status),
    KEY ix_partners_owner (owner_user_id),
    KEY ix_partners_tax_code (tax_code),
    FULLTEXT KEY ft_partners_search (search_text) WITH PARSER ngram,
    CONSTRAINT fk_partners_customer_type FOREIGN KEY (customer_type_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_partners_supplier_group FOREIGN KEY (supplier_group_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_partners_owner FOREIGN KEY (owner_user_id) REFERENCES users (id),
    CONSTRAINT fk_partners_price_list FOREIGN KEY (price_list_id) REFERENCES price_lists (id)
) ENGINE=InnoDB;

CREATE TABLE partner_tags (
    partner_id BIGINT UNSIGNED NOT NULL,
    tag_id     BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (partner_id, tag_id),
    CONSTRAINT fk_partner_tags_partner FOREIGN KEY (partner_id) REFERENCES partners (id) ON DELETE CASCADE,
    CONSTRAINT fk_partner_tags_tag FOREIGN KEY (tag_id) REFERENCES lookup_values (id)
) ENGINE=InnoDB;

-- Kênh bán, đơn vị vận chuyển ---------------------------------------------
CREATE TABLE sales_channels (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code       VARCHAR(64)  NOT NULL,
    name       VARCHAR(255) NOT NULL,
    partner_id BIGINT UNSIGNED NULL COMMENT 'Sàn thu hộ (nếu có)',
    text_color VARCHAR(16)  NULL,
    bg_color   VARCHAR(16)  NULL,
    is_active  TINYINT(1)   NOT NULL DEFAULT 1,
    deleted_at DATETIME(3)  NULL,
    UNIQUE KEY uk_sales_channels_code (code),
    CONSTRAINT fk_sales_channels_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

CREATE TABLE shipping_carriers (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                  VARCHAR(64)  NOT NULL,
    name                  VARCHAR(255) NOT NULL,
    partner_id            BIGINT UNSIGNED NULL COMMENT 'Đối tác công nợ COD',
    phone                 VARCHAR(32)  NULL,
    tracking_url_template VARCHAR(512) NULL,
    text_color            VARCHAR(16)  NULL,
    bg_color              VARCHAR(16)  NULL,
    is_active             TINYINT(1)   NOT NULL DEFAULT 1,
    deleted_at            DATETIME(3)  NULL,
    UNIQUE KEY uk_shipping_carriers_code (code),
    CONSTRAINT fk_shipping_carriers_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;
