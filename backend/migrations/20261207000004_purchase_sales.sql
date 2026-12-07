-- =====================================================================
-- 0004 MUA HÀNG, BÁN HÀNG, DUYỆT, ĐỔI TRẢ
-- =====================================================================

-- Đơn mua hàng ----------------------------------------------------------
CREATE TABLE purchase_orders (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(64)  NOT NULL,
    supplier_id     BIGINT UNSIGNED NOT NULL,
    warehouse_id    BIGINT UNSIGNED NOT NULL,
    order_date      DATE         NOT NULL,
    expected_date   DATE         NULL,
    buyer_user_id   BIGINT UNSIGNED NULL,
    status          VARCHAR(24)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT PENDING_APPROVAL APPROVED PARTIAL RECEIVED CLOSED CANCELLED',
    payment_status  VARCHAR(16)  NOT NULL DEFAULT 'UNPAID',
    subtotal        DECIMAL(19,2) NOT NULL DEFAULT 0,
    discount_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    vat_amount      DECIMAL(19,2) NOT NULL DEFAULT 0,
    total_amount    DECIMAL(19,2) NOT NULL DEFAULT 0,
    payment_terms   VARCHAR(512) NULL,
    note            TEXT         NULL,
    approved_by     BIGINT UNSIGNED NULL,
    approved_at     DATETIME(3)  NULL,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by      BIGINT UNSIGNED NULL,
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by      BIGINT UNSIGNED NULL,
    version         INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_purchase_orders_code (code),
    KEY ix_purchase_orders_supplier (supplier_id, order_date),
    KEY ix_purchase_orders_status (status, order_date),
    CONSTRAINT fk_po_supplier FOREIGN KEY (supplier_id) REFERENCES partners (id),
    CONSTRAINT fk_po_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_po_buyer FOREIGN KEY (buyer_user_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE purchase_order_lines (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    po_id           BIGINT UNSIGNED NOT NULL,
    line_no         INT          NOT NULL,
    variant_id      BIGINT UNSIGNED NOT NULL,
    unit_id         BIGINT UNSIGNED NOT NULL,
    factor          DECIMAL(18,4) NOT NULL DEFAULT 1,
    qty             DECIMAL(18,4) NOT NULL,
    received_qty    DECIMAL(18,4) NOT NULL DEFAULT 0,
    returned_qty    DECIMAL(18,4) NOT NULL DEFAULT 0,
    unit_price      DECIMAL(19,4) NOT NULL,
    discount_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    tax_rate_id     BIGINT UNSIGNED NULL,
    tax_rate        DECIMAL(9,6) NOT NULL DEFAULT 0,
    tax_amount      DECIMAL(19,2) NOT NULL DEFAULT 0,
    line_total      DECIMAL(19,2) NOT NULL DEFAULT 0,
    note            VARCHAR(512) NULL,
    KEY ix_pol_po (po_id),
    CONSTRAINT fk_pol_po FOREIGN KEY (po_id) REFERENCES purchase_orders (id) ON DELETE CASCADE,
    CONSTRAINT fk_pol_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_pol_unit FOREIGN KEY (unit_id) REFERENCES units (id),
    CONSTRAINT fk_pol_tax FOREIGN KEY (tax_rate_id) REFERENCES tax_rates (id),
    CONSTRAINT ck_pol_qty CHECK (qty > 0)
) ENGINE=InnoDB;

-- Chi phí mua hàng (landed cost) — hạch toán tách TK 1562 (Q26) ----------
CREATE TABLE landed_costs (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code         VARCHAR(64)  NOT NULL,
    cost_date    DATE         NOT NULL,
    basis        VARCHAR(8)   NOT NULL COMMENT 'VALUE QTY',
    total_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    status       VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT POSTED CANCELLED',
    note         TEXT         NULL,
    created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by   BIGINT UNSIGNED NULL,
    version      INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_landed_costs_code (code)
) ENGINE=InnoDB;

CREATE TABLE landed_cost_items (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    landed_cost_id BIGINT UNSIGNED NOT NULL,
    cost_type_id   BIGINT UNSIGNED NULL,
    partner_id     BIGINT UNSIGNED NULL,
    amount         DECIMAL(19,2) NOT NULL,
    vat_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
    invoice_no     VARCHAR(64)  NULL,
    CONSTRAINT fk_lci_lc FOREIGN KEY (landed_cost_id) REFERENCES landed_costs (id) ON DELETE CASCADE,
    CONSTRAINT fk_lci_type FOREIGN KEY (cost_type_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_lci_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

CREATE TABLE landed_cost_receipts (
    landed_cost_id    BIGINT UNSIGNED NOT NULL,
    stock_document_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (landed_cost_id, stock_document_id),
    CONSTRAINT fk_lcr_lc FOREIGN KEY (landed_cost_id) REFERENCES landed_costs (id) ON DELETE CASCADE,
    CONSTRAINT fk_lcr_doc FOREIGN KEY (stock_document_id) REFERENCES stock_documents (id)
) ENGINE=InnoDB;

CREATE TABLE landed_cost_allocations (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    landed_cost_id      BIGINT UNSIGNED NOT NULL,
    receipt_line_id     BIGINT UNSIGNED NOT NULL,
    basis_value         DECIMAL(19,4) NOT NULL,
    allocated_amount    DECIMAL(19,2) NOT NULL,
    amount_to_inventory DECIMAL(19,2) NOT NULL DEFAULT 0,
    amount_to_cogs      DECIMAL(19,2) NOT NULL DEFAULT 0 COMMENT 'Phần của hàng đã bán',
    CONSTRAINT fk_lca_lc FOREIGN KEY (landed_cost_id) REFERENCES landed_costs (id) ON DELETE CASCADE,
    CONSTRAINT fk_lca_line FOREIGN KEY (receipt_line_id) REFERENCES stock_document_lines (id)
) ENGINE=InnoDB;

-- Duyệt (1 cấp — Q15) ----------------------------------------------------
CREATE TABLE approval_rules (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    doc_type         VARCHAR(16)  NOT NULL COMMENT 'SO PO DAMAGE',
    rule_type        VARCHAR(24)  NOT NULL COMMENT 'DISCOUNT_PERCENT CREDIT_LIMIT BELOW_COST ORDER_AMOUNT ALWAYS',
    threshold_value  DECIMAL(19,4) NULL,
    approver_role_id BIGINT UNSIGNED NOT NULL,
    is_active        TINYINT(1)   NOT NULL DEFAULT 1,
    CONSTRAINT fk_approval_rules_role FOREIGN KEY (approver_role_id) REFERENCES roles (id)
) ENGINE=InnoDB;

CREATE TABLE approval_requests (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    doc_type     VARCHAR(16)  NOT NULL,
    doc_id       BIGINT UNSIGNED NOT NULL,
    reasons      JSON         NOT NULL COMMENT 'Danh sách quy tắc bị vi phạm',
    status       VARCHAR(16)  NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING APPROVED REJECTED CANCELLED',
    requested_by BIGINT UNSIGNED NULL,
    requested_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    decided_by   BIGINT UNSIGNED NULL,
    decided_at   DATETIME(3)  NULL,
    comment      TEXT         NULL,
    KEY ix_approval_requests_doc (doc_type, doc_id),
    KEY ix_approval_requests_status (status)
) ENGINE=InnoDB;

-- Đơn hàng bán ----------------------------------------------------------
CREATE TABLE sales_orders (
    id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                   VARCHAR(64)  NOT NULL,
    customer_id            BIGINT UNSIGNED NOT NULL,
    channel_id             BIGINT UNSIGNED NOT NULL,
    carrier_id             BIGINT UNSIGNED NULL,
    warehouse_id           BIGINT UNSIGNED NOT NULL,
    salesperson_id         BIGINT UNSIGNED NOT NULL,
    price_list_id          BIGINT UNSIGNED NULL,
    order_date             DATETIME(3)  NOT NULL,
    expected_delivery_date DATE         NULL,
    receiver_name          VARCHAR(255) NOT NULL,
    shipping_phone         VARCHAR(32)  NOT NULL,
    shipping_address       VARCHAR(1024) NOT NULL,
    collection_method      VARCHAR(16)  NOT NULL DEFAULT 'DIRECT' COMMENT 'DIRECT COD MARKETPLACE',
    receivable_partner_id  BIGINT UNSIGNED NOT NULL COMMENT 'KH hoặc ĐVVC/sàn',
    cod_amount             DECIMAL(19,2) NOT NULL DEFAULT 0,
    tracking_no            VARCHAR(64)  NULL,
    note                   TEXT         NULL,
    internal_note          TEXT         NULL,
    status                 VARCHAR(24)  NOT NULL DEFAULT 'DRAFT',
    payment_status         VARCHAR(24)  NOT NULL DEFAULT 'UNPAID' COMMENT 'UNPAID PARTIAL PAID REFUNDED_PARTIAL REFUNDED',
    approval_status        VARCHAR(16)  NOT NULL DEFAULT 'NONE' COMMENT 'NONE PENDING APPROVED REJECTED',
    subtotal               DECIMAL(19,2) NOT NULL DEFAULT 0,
    order_discount_type    VARCHAR(8)   NULL COMMENT 'PERCENT AMOUNT',
    order_discount_value   DECIMAL(19,4) NOT NULL DEFAULT 0,
    order_discount_amount  DECIMAL(19,2) NOT NULL DEFAULT 0,
    shipping_fee           DECIMAL(19,2) NOT NULL DEFAULT 0,
    vat_amount             DECIMAL(19,2) NOT NULL DEFAULT 0,
    total_amount           DECIMAL(19,2) NOT NULL DEFAULT 0,
    paid_amount            DECIMAL(19,2) NOT NULL DEFAULT 0,
    returned_amount        DECIMAL(19,2) NOT NULL DEFAULT 0,
    cogs_amount            DECIMAL(19,2) NOT NULL DEFAULT 0,
    direct_cost_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
    due_date               DATE         NULL,
    confirmed_at           DATETIME(3)  NULL,
    shipped_at             DATETIME(3)  NULL,
    delivered_at           DATETIME(3)  NULL,
    completed_at           DATETIME(3)  NULL,
    cancelled_at           DATETIME(3)  NULL,
    cancel_reason_id       BIGINT UNSIGNED NULL,
    cancel_note            VARCHAR(512) NULL,
    source_return_id       BIGINT UNSIGNED NULL COMMENT 'Đơn giao hàng đổi (Q27)',
    created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by             BIGINT UNSIGNED NULL,
    updated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by             BIGINT UNSIGNED NULL,
    version                INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_sales_orders_code (code),
    KEY ix_so_status_date (status, order_date),
    KEY ix_so_customer_date (customer_id, order_date),
    KEY ix_so_salesperson_date (salesperson_id, order_date),
    KEY ix_so_channel_date (channel_id, order_date),
    KEY ix_so_warehouse_status (warehouse_id, status),
    KEY ix_so_receivable (receivable_partner_id, status),
    KEY ix_so_tracking (tracking_no),
    CONSTRAINT fk_so_customer FOREIGN KEY (customer_id) REFERENCES partners (id),
    CONSTRAINT fk_so_channel FOREIGN KEY (channel_id) REFERENCES sales_channels (id),
    CONSTRAINT fk_so_carrier FOREIGN KEY (carrier_id) REFERENCES shipping_carriers (id),
    CONSTRAINT fk_so_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_so_salesperson FOREIGN KEY (salesperson_id) REFERENCES users (id),
    CONSTRAINT fk_so_price_list FOREIGN KEY (price_list_id) REFERENCES price_lists (id),
    CONSTRAINT fk_so_receivable FOREIGN KEY (receivable_partner_id) REFERENCES partners (id),
    CONSTRAINT fk_so_cancel_reason FOREIGN KEY (cancel_reason_id) REFERENCES lookup_values (id)
) ENGINE=InnoDB;

CREATE TABLE sales_order_lines (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_id             BIGINT UNSIGNED NOT NULL,
    line_no              INT          NOT NULL,
    variant_id           BIGINT UNSIGNED NOT NULL,
    unit_id              BIGINT UNSIGNED NOT NULL,
    factor               DECIMAL(18,4) NOT NULL DEFAULT 1,
    qty                  DECIMAL(18,4) NOT NULL,
    base_qty             DECIMAL(18,4) NOT NULL,
    list_price           DECIMAL(19,2) NOT NULL DEFAULT 0,
    unit_price           DECIMAL(19,2) NOT NULL,
    discount_type        VARCHAR(8)   NULL COMMENT 'PERCENT AMOUNT',
    discount_value       DECIMAL(19,4) NOT NULL DEFAULT 0,
    discount_amount      DECIMAL(19,2) NOT NULL DEFAULT 0,
    order_discount_alloc DECIMAL(19,2) NOT NULL DEFAULT 0,
    taxable_amount       DECIMAL(19,2) NOT NULL DEFAULT 0,
    tax_rate_id          BIGINT UNSIGNED NULL,
    tax_rate             DECIMAL(9,6) NOT NULL DEFAULT 0,
    tax_amount           DECIMAL(19,2) NOT NULL DEFAULT 0,
    line_total           DECIMAL(19,2) NOT NULL DEFAULT 0,
    shipped_qty          DECIMAL(18,4) NOT NULL DEFAULT 0,
    returned_qty         DECIMAL(18,4) NOT NULL DEFAULT 0,
    cogs_amount          DECIMAL(19,2) NOT NULL DEFAULT 0,
    note                 VARCHAR(512) NULL,
    KEY ix_sol_order (order_id),
    KEY ix_sol_variant (variant_id),
    CONSTRAINT fk_sol_order FOREIGN KEY (order_id) REFERENCES sales_orders (id) ON DELETE CASCADE,
    CONSTRAINT fk_sol_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_sol_unit FOREIGN KEY (unit_id) REFERENCES units (id),
    CONSTRAINT fk_sol_tax FOREIGN KEY (tax_rate_id) REFERENCES tax_rates (id),
    CONSTRAINT ck_sol_qty CHECK (qty > 0)
) ENGINE=InnoDB;

CREATE TABLE sales_order_costs (
    id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_id               BIGINT UNSIGNED NOT NULL,
    cost_type_id           BIGINT UNSIGNED NOT NULL,
    partner_id             BIGINT UNSIGNED NULL,
    amount                 DECIMAL(19,2) NOT NULL,
    vat_amount             DECIMAL(19,2) NOT NULL DEFAULT 0,
    payment_status         VARCHAR(16)  NOT NULL DEFAULT 'UNPAID',
    cod_settlement_line_id BIGINT UNSIGNED NULL,
    note                   VARCHAR(512) NULL,
    created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by             BIGINT UNSIGNED NULL,
    KEY ix_soc_order (order_id),
    CONSTRAINT fk_soc_order FOREIGN KEY (order_id) REFERENCES sales_orders (id) ON DELETE CASCADE,
    CONSTRAINT fk_soc_type FOREIGN KEY (cost_type_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_soc_partner FOREIGN KEY (partner_id) REFERENCES partners (id)
) ENGINE=InnoDB;

CREATE TABLE sales_order_events (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_id    BIGINT UNSIGNED NOT NULL,
    event_type  VARCHAR(32)  NOT NULL,
    from_status VARCHAR(24)  NULL,
    to_status   VARCHAR(24)  NULL,
    changes     JSON         NULL,
    user_id     BIGINT UNSIGNED NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_soe_order (order_id, created_at),
    CONSTRAINT fk_soe_order FOREIGN KEY (order_id) REFERENCES sales_orders (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Đổi trả: KH trả, KH đổi, trả NCC ---------------------------------------
CREATE TABLE return_orders (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code              VARCHAR(64)  NOT NULL,
    return_type       VARCHAR(24)  NOT NULL COMMENT 'CUSTOMER_RETURN EXCHANGE SUPPLIER_RETURN',
    partner_id        BIGINT UNSIGNED NOT NULL,
    origin_type       VARCHAR(8)   NOT NULL COMMENT 'SO RECEIPT (bắt buộc có chứng từ gốc — Q28, Q29)',
    origin_id         BIGINT UNSIGNED NOT NULL,
    warehouse_id      BIGINT UNSIGNED NOT NULL,
    return_date       DATE         NOT NULL,
    reason_id         BIGINT UNSIGNED NULL,
    status            VARCHAR(16)  NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT CONFIRMED STOCKED COMPLETED CANCELLED',
    settlement        VARCHAR(16)  NULL COMMENT 'REFUND DEBT_OFFSET',
    return_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
    new_goods_amount  DECIMAL(19,2) NOT NULL DEFAULT 0,
    difference_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    exchange_order_id BIGINT UNSIGNED NULL COMMENT 'Đơn giao hàng mới khi đổi (đi qua giao vận)',
    note              TEXT         NULL,
    created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by        BIGINT UNSIGNED NULL,
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    version           INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_return_orders_code (code),
    KEY ix_return_orders_origin (origin_type, origin_id),
    CONSTRAINT fk_ro_partner FOREIGN KEY (partner_id) REFERENCES partners (id),
    CONSTRAINT fk_ro_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
    CONSTRAINT fk_ro_reason FOREIGN KEY (reason_id) REFERENCES lookup_values (id),
    CONSTRAINT fk_ro_exchange_order FOREIGN KEY (exchange_order_id) REFERENCES sales_orders (id)
) ENGINE=InnoDB;

ALTER TABLE sales_orders ADD CONSTRAINT fk_so_source_return FOREIGN KEY (source_return_id) REFERENCES return_orders (id);

CREATE TABLE return_order_lines (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    return_id      BIGINT UNSIGNED NOT NULL,
    direction      VARCHAR(4)   NOT NULL COMMENT 'IN OUT',
    origin_line_id BIGINT UNSIGNED NULL,
    variant_id     BIGINT UNSIGNED NOT NULL,
    unit_id        BIGINT UNSIGNED NOT NULL,
    factor         DECIMAL(18,4) NOT NULL DEFAULT 1,
    qty            DECIMAL(18,4) NOT NULL,
    lot_id         BIGINT UNSIGNED NULL,
    unit_price     DECIMAL(19,2) NOT NULL DEFAULT 0,
    discount_alloc DECIMAL(19,2) NOT NULL DEFAULT 0,
    tax_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
    line_total     DECIMAL(19,2) NOT NULL DEFAULT 0,
    item_condition VARCHAR(16)  NOT NULL DEFAULT 'GOOD' COMMENT 'GOOD DEFECTIVE',
    unit_cost      DECIMAL(19,4) NOT NULL DEFAULT 0,
    KEY ix_rol_return (return_id),
    CONSTRAINT fk_rol_return FOREIGN KEY (return_id) REFERENCES return_orders (id) ON DELETE CASCADE,
    CONSTRAINT fk_rol_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id),
    CONSTRAINT fk_rol_unit FOREIGN KEY (unit_id) REFERENCES units (id),
    CONSTRAINT fk_rol_lot FOREIGN KEY (lot_id) REFERENCES lots (id),
    CONSTRAINT ck_rol_qty CHECK (qty > 0)
) ENGINE=InnoDB;
