-- =====================================================================
-- 0003 SẢN PHẨM & KHO: SP, biến thể (SKU), ĐVT quy đổi, ảnh, vị trí,
-- tồn tối thiểu, lô, serial, chứng từ kho, sổ kho, giá vốn
-- Giá vốn tính CHUNG TOÀN CÔNG TY (Q36). 1 SKU = 1 vị trí / kho (Q31).
-- =====================================================================

CREATE TABLE products (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                 VARCHAR(64)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    category_id          BIGINT UNSIGNED NULL,
    brand_id             BIGINT UNSIGNED NULL COMMENT 'lookup BRAND',
    base_unit_id         BIGINT UNSIGNED NOT NULL,
    tracking_type        VARCHAR(8)   NOT NULL DEFAULT 'NONE' COMMENT 'NONE LOT SERIAL',
    expiry_warning_days  INT          NULL,
    sale_tax_rate_id     BIGINT UNSIGNED NULL,
    purchase_tax_rate_id BIGINT UNSIGNED NULL,
    description          TEXT         NULL,
    is_active            TINYINT(1)   NOT NULL DEFAULT 1,
    created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by           BIGINT UNSIGNED NULL,
    updated_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by           BIGINT UNSIGNED NULL,
    version              INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_products_code (code),
    KEY ix_products_category (category_id),
    CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES product_categories (id),
    CONSTRAINT fk_products_brand FOREIGN KEY (brand_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_products_base_unit FOREIGN KEY (base_unit_id) REFERENCES units (id),
    CONSTRAINT fk_products_sale_tax FOREIGN KEY (sale_tax_rate_id) REFERENCES tax_rates (id),
    CONSTRAINT fk_products_purchase_tax FOREIGN KEY (purchase_tax_rate_id) REFERENCES tax_rates (id)
) ENGINE=InnoDB;

CREATE TABLE product_attributes (
    id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    UNIQUE KEY uk_product_attributes_name (name)
) ENGINE=InnoDB;

CREATE TABLE product_attribute_values (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    attribute_id BIGINT UNSIGNED NOT NULL,
    value        VARCHAR(128) NOT NULL,
    UNIQUE KEY uk_product_attribute_values (attribute_id, value),
    CONSTRAINT fk_pav_attribute FOREIGN KEY (attribute_id) REFERENCES product_attributes (id)
) ENGINE=InnoDB;

CREATE TABLE product_variants (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    product_id  BIGINT UNSIGNED NOT NULL,
    sku         VARCHAR(64)  NOT NULL,
    barcode     VARCHAR(64)  NULL,
    name        VARCHAR(255) NOT NULL,
    list_price  DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Chưa VAT, theo ĐVT cơ sở',
    is_active   TINYINT(1)   NOT NULL DEFAULT 1,
    search_text VARCHAR(1024) NOT NULL DEFAULT '',
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version     INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_product_variants_sku (sku),
    KEY ix_product_variants_barcode (barcode),
    KEY ix_product_variants_product (product_id),
    FULLTEXT KEY ft_product_variants_search (search_text) WITH PARSER ngram,
    CONSTRAINT fk_product_variants_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB;

CREATE TABLE variant_attribute_values (
    variant_id         BIGINT UNSIGNED NOT NULL,
    attribute_value_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (variant_id, attribute_value_id),
    CONSTRAINT fk_vav_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE CASCADE,
    CONSTRAINT fk_vav_value FOREIGN KEY (attribute_value_id) REFERENCES product_attribute_values (id)
) ENGINE=InnoDB;

CREATE TABLE product_units (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    product_id          BIGINT UNSIGNED NOT NULL,
    unit_id             BIGINT UNSIGNED NOT NULL,
    factor              DECIMAL(18,4) NOT NULL COMMENT 'So với ĐVT cơ sở',
    is_base             TINYINT(1)   NOT NULL DEFAULT 0,
    barcode             VARCHAR(64)  NULL,
    list_price          DECIMAL(19,2) NULL,
    is_default_sale     TINYINT(1)   NOT NULL DEFAULT 0,
    is_default_purchase TINYINT(1)   NOT NULL DEFAULT 0,
    UNIQUE KEY uk_product_units (product_id, unit_id),
    CONSTRAINT fk_product_units_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
    CONSTRAINT fk_product_units_unit FOREIGN KEY (unit_id) REFERENCES units (id),
    CONSTRAINT ck_product_units_factor CHECK (factor > 0)
) ENGINE=InnoDB;

CREATE TABLE product_images (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    product_id BIGINT UNSIGNED NOT NULL,
    variant_id BIGINT UNSIGNED NULL,
    file_id    BIGINT UNSIGNED NOT NULL,
    sort_order INT        NOT NULL DEFAULT 0,
    is_primary TINYINT(1) NOT NULL DEFAULT 0,
    CONSTRAINT fk_product_images_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
    CONSTRAINT fk_product_images_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE CASCADE,
    CONSTRAINT fk_product_images_file FOREIGN KEY (file_id) REFERENCES files (id)
) ENGINE=InnoDB;

CREATE TABLE variant_locations (
    variant_id   BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    location_id  BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (variant_id, warehouse_id),
    CONSTRAINT fk_variant_locations_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE CASCADE,
    CONSTRAINT fk_variant_locations_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_variant_locations_loc FOREIGN KEY (location_id) REFERENCES warehouse_locations (id)
) ENGINE=InnoDB;

CREATE TABLE variant_min_stocks (
    variant_id   BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    min_qty      DECIMAL(18,4) NOT NULL DEFAULT 0,
    PRIMARY KEY (variant_id, warehouse_id),
    CONSTRAINT fk_variant_min_stocks_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE CASCADE,
    CONSTRAINT fk_variant_min_stocks_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id)
) ENGINE=InnoDB;

CREATE TABLE price_list_items (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    price_list_id BIGINT UNSIGNED NOT NULL,
    variant_id    BIGINT UNSIGNED NOT NULL,
    unit_id       BIGINT UNSIGNED NOT NULL,
    price         DECIMAL(19,2) NOT NULL,
    UNIQUE KEY uk_price_list_items (price_list_id, variant_id, unit_id),
    CONSTRAINT fk_price_list_items_list FOREIGN KEY (price_list_id) REFERENCES price_lists (id) ON DELETE CASCADE,
    CONSTRAINT fk_price_list_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_price_list_items_unit FOREIGN KEY (unit_id) REFERENCES units (id)
) ENGINE=InnoDB;

-- Chứng từ kho ---------------------------------------------------------
CREATE TABLE stock_documents (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                  VARCHAR(64)  NOT NULL,
    doc_type              VARCHAR(24)  NOT NULL COMMENT 'RECEIPT ISSUE TRANSFER_OUT TRANSFER_IN ADJUST DAMAGE RETURN_IN RETURN_OUT STATUS_CHANGE',
    reason_id             BIGINT UNSIGNED NULL,
    warehouse_id          BIGINT UNSIGNED NOT NULL,
    partner_id            BIGINT UNSIGNED NULL,
    source_type           VARCHAR(24)  NULL COMMENT 'SO PO RETURN COUNT TRANSFER DAMAGE MANUAL',
    source_id             BIGINT UNSIGNED NULL,
    doc_date              DATETIME(3)  NOT NULL,
    posting_date          DATE         NOT NULL,
    period_id             BIGINT UNSIGNED NULL,
    supplier_invoice_no   VARCHAR(64)  NULL,
    supplier_invoice_date DATE         NULL,
    status                VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT POSTED CANCELLED',
    total_value           DECIMAL(19,2) NOT NULL DEFAULT 0,
    note                  TEXT         NULL,
    reversal_of_id        BIGINT UNSIGNED NULL,
    created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by            BIGINT UNSIGNED NULL,
    posted_at             DATETIME(3)  NULL,
    posted_by             BIGINT UNSIGNED NULL,
    updated_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version               INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_stock_documents_code (code),
    KEY ix_stock_documents_source (source_type, source_id),
    KEY ix_stock_documents_wh_date (warehouse_id, posting_date),
    CONSTRAINT fk_stock_documents_reason FOREIGN KEY (reason_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_stock_documents_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_documents_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_stock_documents_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_stock_documents_reversal FOREIGN KEY (reversal_of_id) REFERENCES stock_documents (id)
) ENGINE=InnoDB;

CREATE TABLE stock_document_lines (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    document_id        BIGINT UNSIGNED NOT NULL,
    line_no            INT          NOT NULL,
    variant_id         BIGINT UNSIGNED NOT NULL,
    unit_id            BIGINT UNSIGNED NOT NULL,
    factor             DECIMAL(18,4) NOT NULL DEFAULT 1,
    qty                DECIMAL(18,4) NOT NULL,
    base_qty           DECIMAL(18,4) NOT NULL,
    lot_id             BIGINT UNSIGNED NULL,
    stock_status       VARCHAR(16)  NOT NULL DEFAULT 'GOOD' COMMENT 'GOOD DEFECTIVE',
    to_stock_status    VARCHAR(16)  NULL COMMENT 'Dùng cho STATUS_CHANGE (Tốt <-> Lỗi)',
    unit_price         DECIMAL(19,4) NULL COMMENT 'Giá mua (phiếu nhập)',
    landed_cost_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    unit_cost          DECIMAL(19,4) NOT NULL DEFAULT 0,
    unit_purchase_cost DECIMAL(19,4) NOT NULL DEFAULT 0 COMMENT 'Phần 1561',
    unit_landed_cost   DECIMAL(19,4) NOT NULL DEFAULT 0 COMMENT 'Phần 1562',
    total_cost         DECIMAL(19,2) NOT NULL DEFAULT 0,
    source_line_id     BIGINT UNSIGNED NULL COMMENT 'Dòng đơn / PO / phiếu trả',
    note               VARCHAR(512) NULL,
    KEY ix_sdl_document (document_id),
    KEY ix_sdl_variant (variant_id),
    KEY ix_sdl_source_line (source_line_id),
    CONSTRAINT fk_sdl_document FOREIGN KEY (document_id) REFERENCES stock_documents (id) ON DELETE CASCADE,
    CONSTRAINT fk_sdl_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_sdl_unit FOREIGN KEY (unit_id) REFERENCES units (id),
    CONSTRAINT ck_sdl_qty CHECK (qty > 0)
) ENGINE=InnoDB;

CREATE TABLE lots (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id      BIGINT UNSIGNED NOT NULL,
    lot_no          VARCHAR(64)  NOT NULL,
    mfg_date        DATE         NULL,
    exp_date        DATE         NULL,
    receipt_line_id BIGINT UNSIGNED NULL,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_lots (variant_id, lot_no),
    KEY ix_lots_exp (exp_date),
    CONSTRAINT fk_lots_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_lots_receipt_line FOREIGN KEY (receipt_line_id) REFERENCES stock_document_lines (id)
) ENGINE=InnoDB;

ALTER TABLE stock_document_lines ADD CONSTRAINT fk_sdl_lot FOREIGN KEY (lot_id) REFERENCES lots (id);

-- Lớp giá vốn FIFO (chung toàn công ty) ----------------------------------
CREATE TABLE cost_layers (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id         BIGINT UNSIGNED NOT NULL,
    lot_id             BIGINT UNSIGNED NULL,
    receipt_line_id    BIGINT UNSIGNED NOT NULL,
    layer_date         DATETIME(3)  NOT NULL,
    qty_in             DECIMAL(18,4) NOT NULL,
    qty_remaining      DECIMAL(18,4) NOT NULL,
    unit_purchase_cost DECIMAL(19,4) NOT NULL,
    unit_landed_cost   DECIMAL(19,4) NOT NULL DEFAULT 0,
    unit_cost          DECIMAL(19,4) NOT NULL,
    KEY ix_cost_layers_fifo (variant_id, qty_remaining, layer_date),
    KEY ix_cost_layers_lot (lot_id),
    CONSTRAINT fk_cost_layers_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_cost_layers_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT fk_cost_layers_receipt_line FOREIGN KEY (receipt_line_id) REFERENCES stock_document_lines (id),
    CONSTRAINT ck_cost_layers_remaining CHECK (qty_remaining >= 0)
) ENGINE=InnoDB;

CREATE TABLE cost_consumptions (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    layer_id           BIGINT UNSIGNED NOT NULL,
    issue_line_id      BIGINT UNSIGNED NOT NULL,
    qty                DECIMAL(18,4) NOT NULL,
    unit_purchase_cost DECIMAL(19,4) NOT NULL,
    unit_landed_cost   DECIMAL(19,4) NOT NULL DEFAULT 0,
    KEY ix_cost_consumptions_issue (issue_line_id),
    CONSTRAINT fk_cost_consumptions_layer FOREIGN KEY (layer_id) REFERENCES cost_layers (id),
    CONSTRAINT fk_cost_consumptions_issue FOREIGN KEY (issue_line_id) REFERENCES stock_document_lines (id)
) ENGINE=InnoDB;

CREATE TABLE avg_costs (
    variant_id     BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    qty            DECIMAL(18,4) NOT NULL DEFAULT 0,
    purchase_value DECIMAL(19,4) NOT NULL DEFAULT 0 COMMENT 'Phần 1561',
    landed_value   DECIMAL(19,4) NOT NULL DEFAULT 0 COMMENT 'Phần 1562',
    unit_cost      DECIMAL(19,4) NOT NULL DEFAULT 0,
    updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_avg_costs_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id)
) ENGINE=InnoDB;

CREATE TABLE period_avg_costs (
    period_id     BIGINT UNSIGNED NOT NULL,
    variant_id    BIGINT UNSIGNED NOT NULL,
    opening_qty   DECIMAL(18,4) NOT NULL DEFAULT 0,
    opening_value DECIMAL(19,4) NOT NULL DEFAULT 0,
    in_qty        DECIMAL(18,4) NOT NULL DEFAULT 0,
    in_value      DECIMAL(19,4) NOT NULL DEFAULT 0,
    unit_cost     DECIMAL(19,4) NOT NULL DEFAULT 0,
    PRIMARY KEY (period_id, variant_id),
    CONSTRAINT fk_period_avg_costs_period FOREIGN KEY (period_id) REFERENCES fiscal_periods (id),
    CONSTRAINT fk_period_avg_costs_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id)
) ENGINE=InnoDB;

CREATE TABLE serials (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id    BIGINT UNSIGNED NOT NULL,
    serial_no     VARCHAR(128) NOT NULL,
    lot_id        BIGINT UNSIGNED NULL,
    status        VARCHAR(16)  NOT NULL DEFAULT 'IN_STOCK' COMMENT 'IN_STOCK RESERVED SOLD RETURNED DEFECTIVE IN_TRANSIT',
    warehouse_id  BIGINT UNSIGNED NULL,
    cost_layer_id BIGINT UNSIGNED NULL COMMENT 'Giá vốn đích danh khi FIFO (Q37)',
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_serials_no (variant_id, serial_no),
    KEY ix_serials_wh_status (warehouse_id, status),
    CONSTRAINT fk_serials_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_serials_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT fk_serials_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_serials_layer FOREIGN KEY (cost_layer_id) REFERENCES cost_layers (id)
) ENGINE=InnoDB;

CREATE TABLE stock_line_serials (
    line_id   BIGINT UNSIGNED NOT NULL,
    serial_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (line_id, serial_id),
    CONSTRAINT fk_stock_line_serials_line FOREIGN KEY (line_id) REFERENCES stock_document_lines (id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_line_serials_serial FOREIGN KEY (serial_id) REFERENCES serials (id)
) ENGINE=InnoDB;

-- Tồn kho hiện tại: SKU × kho × lô × tình trạng (lot_key = 0 khi không có lô
-- để UNIQUE hoạt động, vì MySQL cho nhiều NULL trong UNIQUE) --------------
CREATE TABLE stock_balances (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id   BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    lot_id       BIGINT UNSIGNED NULL,
    lot_key      BIGINT UNSIGNED AS (IFNULL(lot_id, 0)) STORED,
    stock_status VARCHAR(16)  NOT NULL DEFAULT 'GOOD' COMMENT 'GOOD DEFECTIVE IN_TRANSIT',
    qty_on_hand  DECIMAL(18,4) NOT NULL DEFAULT 0,
    qty_reserved DECIMAL(18,4) NOT NULL DEFAULT 0,
    updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_stock_balances (variant_id, warehouse_id, lot_key, stock_status),
    KEY ix_stock_balances_wh (warehouse_id),
    CONSTRAINT fk_stock_balances_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_stock_balances_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_balances_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT ck_stock_balances_on_hand CHECK (qty_on_hand >= 0),
    CONSTRAINT ck_stock_balances_reserved CHECK (qty_reserved >= 0 AND qty_reserved <= qty_on_hand)
) ENGINE=InnoDB;

-- Sổ kho / thẻ kho (bất biến) -------------------------------------------
CREATE TABLE stock_moves (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id       BIGINT UNSIGNED NOT NULL,
    warehouse_id     BIGINT UNSIGNED NOT NULL,
    lot_id           BIGINT UNSIGNED NULL,
    stock_status     VARCHAR(16)  NOT NULL,
    move_date        DATETIME(3)  NOT NULL,
    document_line_id BIGINT UNSIGNED NOT NULL,
    qty_in           DECIMAL(18,4) NOT NULL DEFAULT 0,
    qty_out          DECIMAL(18,4) NOT NULL DEFAULT 0,
    unit_cost        DECIMAL(19,4) NOT NULL DEFAULT 0,
    value_in         DECIMAL(19,2) NOT NULL DEFAULT 0,
    value_out        DECIMAL(19,2) NOT NULL DEFAULT 0,
    created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_stock_moves_card (variant_id, warehouse_id, move_date),
    KEY ix_stock_moves_line (document_line_id),
    CONSTRAINT fk_stock_moves_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_stock_moves_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_moves_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT fk_stock_moves_line FOREIGN KEY (document_line_id) REFERENCES stock_document_lines (id)
) ENGINE=InnoDB;

CREATE TABLE stock_reservations (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    variant_id     BIGINT UNSIGNED NOT NULL,
    warehouse_id   BIGINT UNSIGNED NOT NULL,
    source_type    VARCHAR(16)  NOT NULL COMMENT 'SO EXCHANGE TRANSFER',
    source_id      BIGINT UNSIGNED NOT NULL,
    source_line_id BIGINT UNSIGNED NOT NULL,
    qty            DECIMAL(18,4) NOT NULL,
    status         VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE RELEASED CONSUMED',
    created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY ix_stock_reservations_source (source_type, source_id),
    KEY ix_stock_reservations_variant (variant_id, warehouse_id, status),
    CONSTRAINT fk_stock_reservations_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_stock_reservations_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id)
) ENGINE=InnoDB;

-- Chuyển kho 2 bước -------------------------------------------------------
CREATE TABLE stock_transfers (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code              VARCHAR(64)  NOT NULL,
    from_warehouse_id BIGINT UNSIGNED NOT NULL,
    to_warehouse_id   BIGINT UNSIGNED NOT NULL,
    status            VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT IN_TRANSIT RECEIVED CANCELLED',
    out_document_id   BIGINT UNSIGNED NULL,
    in_document_id    BIGINT UNSIGNED NULL,
    shipped_at        DATETIME(3)  NULL,
    received_at       DATETIME(3)  NULL,
    note              TEXT         NULL,
    created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by        BIGINT UNSIGNED NULL,
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version           INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_stock_transfers_code (code),
    CONSTRAINT fk_stock_transfers_from FOREIGN KEY (from_warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_transfers_to FOREIGN KEY (to_warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_transfers_out FOREIGN KEY (out_document_id) REFERENCES stock_documents (id),
    CONSTRAINT fk_stock_transfers_in FOREIGN KEY (in_document_id) REFERENCES stock_documents (id)
) ENGINE=InnoDB;

CREATE TABLE stock_transfer_lines (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    transfer_id  BIGINT UNSIGNED NOT NULL,
    variant_id   BIGINT UNSIGNED NOT NULL,
    lot_id       BIGINT UNSIGNED NULL,
    unit_id      BIGINT UNSIGNED NOT NULL,
    factor       DECIMAL(18,4) NOT NULL DEFAULT 1,
    qty_sent     DECIMAL(18,4) NOT NULL,
    qty_received DECIMAL(18,4) NULL,
    CONSTRAINT fk_stl_transfer FOREIGN KEY (transfer_id) REFERENCES stock_transfers (id) ON DELETE CASCADE,
    CONSTRAINT fk_stl_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_stl_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT fk_stl_unit FOREIGN KEY (unit_id) REFERENCES units (id)
) ENGINE=InnoDB;

-- Kiểm kê (không khoá kho — Q34) ----------------------------------------
CREATE TABLE stock_counts (
    id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                   VARCHAR(64)  NOT NULL,
    warehouse_id           BIGINT UNSIGNED NOT NULL,
    scope_type             VARCHAR(16)  NOT NULL DEFAULT 'ALL' COMMENT 'ALL CATEGORY LOCATION',
    scope_ids              JSON         NULL,
    status                 VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT COUNTING REVIEW APPROVED CANCELLED',
    snapshot_at            DATETIME(3)  NULL,
    approved_by            BIGINT UNSIGNED NULL,
    approved_at            DATETIME(3)  NULL,
    adjustment_document_id BIGINT UNSIGNED NULL,
    note                   TEXT         NULL,
    created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by             BIGINT UNSIGNED NULL,
    version                INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_stock_counts_code (code),
    CONSTRAINT fk_stock_counts_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_stock_counts_adj FOREIGN KEY (adjustment_document_id) REFERENCES stock_documents (id)
) ENGINE=InnoDB;

CREATE TABLE stock_count_lines (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    count_id             BIGINT UNSIGNED NOT NULL,
    variant_id           BIGINT UNSIGNED NOT NULL,
    lot_id               BIGINT UNSIGNED NULL,
    stock_status         VARCHAR(16)  NOT NULL DEFAULT 'GOOD',
    system_qty           DECIMAL(18,4) NOT NULL DEFAULT 0,
    moves_after_snapshot DECIMAL(18,4) NOT NULL DEFAULT 0,
    counted_qty          DECIMAL(18,4) NULL,
    diff_qty             DECIMAL(18,4) NULL,
    unit_cost            DECIMAL(19,4) NULL,
    diff_value           DECIMAL(19,2) NULL,
    reason               VARCHAR(512) NULL,
    counted_by           BIGINT UNSIGNED NULL,
    counted_at           DATETIME(3)  NULL,
    KEY ix_stock_count_lines_count (count_id),
    CONSTRAINT fk_scl_count FOREIGN KEY (count_id) REFERENCES stock_counts (id) ON DELETE CASCADE,
    CONSTRAINT fk_scl_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_scl_lot FOREIGN KEY (lot_id) REFERENCES lots (id)
) ENGINE=InnoDB;

-- Hàng lỗi/hỏng: tình trạng trong cùng kho, xử lý cần duyệt (Q33) --------
CREATE TABLE damage_reports (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code         VARCHAR(64)  NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    disposition  VARCHAR(24)  NOT NULL COMMENT 'MARK_DEFECTIVE RETURN_SUPPLIER REPAIR LIQUIDATE DESTROY',
    status       VARCHAR(24)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT PENDING_APPROVAL APPROVED DONE CANCELLED',
    approved_by  BIGINT UNSIGNED NULL,
    approved_at  DATETIME(3)  NULL,
    document_id  BIGINT UNSIGNED NULL,
    note         TEXT         NULL,
    created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by   BIGINT UNSIGNED NULL,
    version      INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_damage_reports_code (code),
    CONSTRAINT fk_damage_reports_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_damage_reports_doc FOREIGN KEY (document_id) REFERENCES stock_documents (id)
) ENGINE=InnoDB;

CREATE TABLE damage_report_lines (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    report_id  BIGINT UNSIGNED NOT NULL,
    variant_id BIGINT UNSIGNED NOT NULL,
    lot_id     BIGINT UNSIGNED NULL,
    qty        DECIMAL(18,4) NOT NULL,
    reason_id  BIGINT UNSIGNED NULL,
    file_id    BIGINT UNSIGNED NULL,
    CONSTRAINT fk_drl_report FOREIGN KEY (report_id) REFERENCES damage_reports (id) ON DELETE CASCADE,
    CONSTRAINT fk_drl_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_drl_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT fk_drl_reason FOREIGN KEY (reason_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_drl_file FOREIGN KEY (file_id) REFERENCES files (id)
) ENGINE=InnoDB;
