-- =====================================================================
-- 0001 HỆ THỐNG: danh mục nền, file, người dùng, phân quyền, giám sát
-- Quy ước: tiền DECIMAL(19,2), đơn giá vốn DECIMAL(19,4), số lượng DECIMAL(18,4)
-- Thời gian lưu UTC.
-- =====================================================================

-- Danh mục nền dùng chung (gồm cả danh mục hệ thống cố định) -------------
CREATE TABLE lookup_types (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                VARCHAR(64)  NOT NULL,
    name                VARCHAR(255) NOT NULL,
    is_system           TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Hệ thống: chỉ sửa tên & màu, không thêm/xoá giá trị',
    allow_custom_values TINYINT(1)   NOT NULL DEFAULT 1,
    created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_lookup_types_code (code)
) ENGINE=InnoDB;

CREATE TABLE lookup_values (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    type_id     BIGINT UNSIGNED NOT NULL,
    code        VARCHAR(64)  NOT NULL,
    name        VARCHAR(255) NOT NULL,
    text_color  VARCHAR(16)  NULL,
    bg_color    VARCHAR(16)  NULL,
    sort_order  INT          NOT NULL DEFAULT 0,
    is_system   TINYINT(1)   NOT NULL DEFAULT 0,
    is_active   TINYINT(1)   NOT NULL DEFAULT 1,
    meta        JSON         NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    deleted_at  DATETIME(3)  NULL,
    UNIQUE KEY uk_lookup_values_type_code (type_id, code),
    CONSTRAINT fk_lookup_values_type FOREIGN KEY (type_id) REFERENCES lookup_types (id)
) ENGINE=InnoDB;

CREATE TABLE system_settings (
    setting_key   VARCHAR(128) NOT NULL PRIMARY KEY,
    setting_value JSON         NOT NULL,
    updated_by    BIGINT UNSIGNED NULL,
    updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE number_sequences (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    doc_type       VARCHAR(64)  NOT NULL,
    pattern        VARCHAR(64)  NOT NULL COMMENT 'vd DH{YYMM}{#####}',
    reset_cycle    VARCHAR(16)  NOT NULL DEFAULT 'MONTH' COMMENT 'NEVER YEAR MONTH',
    current_period VARCHAR(16)  NULL,
    current_value  BIGINT UNSIGNED NOT NULL DEFAULT 0,
    updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_number_sequences_doc_type (doc_type)
) ENGINE=InnoDB;

-- Tổ chức & người dùng --------------------------------------------------
CREATE TABLE departments (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(64)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    parent_id       BIGINT UNSIGNED NULL,
    manager_user_id BIGINT UNSIGNED NULL,
    is_active       TINYINT(1)   NOT NULL DEFAULT 1,
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    deleted_at      DATETIME(3)  NULL,
    UNIQUE KEY uk_departments_code (code),
    CONSTRAINT fk_departments_parent FOREIGN KEY (parent_id) REFERENCES departments (id)
) ENGINE=InnoDB;

CREATE TABLE files (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bucket        VARCHAR(64)  NOT NULL,
    object_key    VARCHAR(512) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime_type     VARCHAR(128) NOT NULL,
    size_bytes    BIGINT UNSIGNED NOT NULL,
    sha256        CHAR(64)     NOT NULL,
    uploaded_by   BIGINT UNSIGNED NULL,
    created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_files_object_key (object_key)
) ENGINE=InnoDB;

CREATE TABLE users (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username           VARCHAR(64)  NOT NULL,
    full_name          VARCHAR(255) NOT NULL,
    email              VARCHAR(255) NULL,
    phone              VARCHAR(32)  NULL,
    password_hash      VARCHAR(255) NOT NULL,
    department_id      BIGINT UNSIGNED NULL,
    avatar_file_id     BIGINT UNSIGNED NULL,
    status             VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE LOCKED',
    must_change_password TINYINT(1) NOT NULL DEFAULT 0,
    failed_login_count INT          NOT NULL DEFAULT 0,
    locked_until       DATETIME(3)  NULL,
    last_login_at      DATETIME(3)  NULL,
    created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by         BIGINT UNSIGNED NULL,
    updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by         BIGINT UNSIGNED NULL,
    version            INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uk_users_username (username),
    UNIQUE KEY uk_users_email (email),
    CONSTRAINT fk_users_department FOREIGN KEY (department_id) REFERENCES departments (id),
    CONSTRAINT fk_users_avatar FOREIGN KEY (avatar_file_id) REFERENCES files (id)
) ENGINE=InnoDB;

ALTER TABLE departments ADD CONSTRAINT fk_departments_manager FOREIGN KEY (manager_user_id) REFERENCES users (id);
ALTER TABLE files ADD CONSTRAINT fk_files_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users (id);

CREATE TABLE roles (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code        VARCHAR(64)  NOT NULL,
    name        VARCHAR(255) NOT NULL,
    description TEXT         NULL,
    data_scope  VARCHAR(16)  NOT NULL DEFAULT 'ALL' COMMENT 'ALL WAREHOUSE OWN',
    is_system   TINYINT(1)   NOT NULL DEFAULT 0,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_roles_code (code)
) ENGINE=InnoDB;

CREATE TABLE permissions (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code       VARCHAR(128) NOT NULL COMMENT 'module.feature.action',
    module     VARCHAR(64)  NOT NULL,
    feature    VARCHAR(64)  NOT NULL,
    action     VARCHAR(64)  NOT NULL,
    name       VARCHAR(255) NOT NULL,
    sort_order INT          NOT NULL DEFAULT 0,
    UNIQUE KEY uk_permissions_code (code)
) ENGINE=InnoDB;

CREATE TABLE role_permissions (
    role_id       BIGINT UNSIGNED NOT NULL,
    permission_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (role_id, permission_id),
    CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
    CONSTRAINT fk_role_permissions_perm FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE user_roles (
    user_id BIGINT UNSIGNED NOT NULL,
    role_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (user_id, role_id),
    CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE refresh_tokens (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64)     NOT NULL,
    ip         VARCHAR(64)  NULL,
    user_agent VARCHAR(512) NULL,
    expires_at DATETIME(3)  NOT NULL,
    revoked_at DATETIME(3)  NULL,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_refresh_tokens_hash (token_hash),
    KEY ix_refresh_tokens_user (user_id),
    CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE saved_views (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    BIGINT UNSIGNED NOT NULL,
    module     VARCHAR(64)  NOT NULL,
    name       VARCHAR(255) NOT NULL,
    filters    JSON         NULL,
    columns_cfg JSON        NULL,
    sort_cfg   JSON         NULL,
    is_shared  TINYINT(1)   NOT NULL DEFAULT 0,
    is_default TINYINT(1)   NOT NULL DEFAULT 0,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY ix_saved_views_user_module (user_id, module),
    CONSTRAINT fk_saved_views_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE notifications (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    BIGINT UNSIGNED NOT NULL,
    type       VARCHAR(64)  NOT NULL,
    title      VARCHAR(255) NOT NULL,
    body       TEXT         NULL,
    link       VARCHAR(512) NULL,
    read_at    DATETIME(3)  NULL,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_notifications_user_read (user_id, read_at),
    CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE attachments (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    entity_type VARCHAR(64) NOT NULL,
    entity_id   BIGINT UNSIGNED NOT NULL,
    file_id     BIGINT UNSIGNED NOT NULL,
    created_by  BIGINT UNSIGNED NULL,
    created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_attachments_entity (entity_type, entity_id),
    CONSTRAINT fk_attachments_file FOREIGN KEY (file_id) REFERENCES files (id)
) ENGINE=InnoDB;

-- Giám sát --------------------------------------------------------------
CREATE TABLE activity_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT UNSIGNED NULL,
    action      VARCHAR(32)  NOT NULL,
    module      VARCHAR(64)  NOT NULL,
    entity_type VARCHAR(64)  NULL,
    entity_id   BIGINT UNSIGNED NULL,
    entity_code VARCHAR(64)  NULL,
    before_data JSON         NULL,
    after_data  JSON         NULL,
    ip          VARCHAR(64)  NULL,
    user_agent  VARCHAR(512) NULL,
    request_id  VARCHAR(64)  NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_activity_entity (entity_type, entity_id),
    KEY ix_activity_user_time (user_id, created_at),
    KEY ix_activity_time (created_at)
) ENGINE=InnoDB;

CREATE TABLE tech_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ts          DATETIME(3)  NOT NULL,
    level       VARCHAR(8)   NOT NULL,
    service     VARCHAR(32)  NOT NULL,
    request_id  VARCHAR(64)  NULL,
    method      VARCHAR(8)   NULL,
    path        VARCHAR(512) NULL,
    status_code INT          NULL,
    duration_ms INT          NULL,
    message     TEXT         NOT NULL,
    stack       TEXT         NULL,
    KEY ix_tech_logs_ts (ts),
    KEY ix_tech_logs_request (request_id)
) ENGINE=InnoDB;

CREATE TABLE ip_rules (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    cidr       VARCHAR(64)  NOT NULL,
    rule_type  VARCHAR(16)  NOT NULL COMMENT 'WHITELIST TRUSTED BLACKLIST',
    rate_limit_per_min INT  NULL,
    note       VARCHAR(255) NULL,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE backup_jobs (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name           VARCHAR(128) NOT NULL,
    cron           VARCHAR(64)  NOT NULL,
    target         VARCHAR(16)  NOT NULL COMMENT 'LOCAL REMOTE',
    include_db     TINYINT(1)   NOT NULL DEFAULT 1,
    include_files  TINYINT(1)   NOT NULL DEFAULT 1,
    retention_days INT          NOT NULL,
    is_active      TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE backup_runs (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    job_id           BIGINT UNSIGNED NULL,
    started_at       DATETIME(3)  NOT NULL,
    finished_at      DATETIME(3)  NULL,
    status           VARCHAR(16)  NOT NULL COMMENT 'RUNNING SUCCESS FAILED',
    size_bytes       BIGINT UNSIGNED NULL,
    location         VARCHAR(512) NULL,
    sha256           CHAR(64)     NULL,
    restore_verified TINYINT(1)   NOT NULL DEFAULT 0,
    error            TEXT         NULL,
    CONSTRAINT fk_backup_runs_job FOREIGN KEY (job_id) REFERENCES backup_jobs (id)
) ENGINE=InnoDB;

-- Mẫu in kéo thả & thông báo Zalo ----------------------------------------
CREATE TABLE print_templates (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    doc_type   VARCHAR(32)  NOT NULL,
    name       VARCHAR(255) NOT NULL,
    paper_size VARCHAR(16)  NOT NULL DEFAULT 'A4',
    layout     JSON         NOT NULL COMMENT 'schema pdfme',
    is_default TINYINT(1)   NOT NULL DEFAULT 0,
    is_system  TINYINT(1)   NOT NULL DEFAULT 0,
    version    INT UNSIGNED NOT NULL DEFAULT 1,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY ix_print_templates_doc_type (doc_type)
) ENGINE=InnoDB;

CREATE TABLE zalo_groups (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name         VARCHAR(255) NOT NULL,
    zalo_chat_id VARCHAR(128) NOT NULL,
    is_active    TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE notification_rules (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    event_code       VARCHAR(64)  NOT NULL,
    zalo_group_id    BIGINT UNSIGNED NOT NULL,
    message_template TEXT         NULL,
    is_active        TINYINT(1)   NOT NULL DEFAULT 1,
    KEY ix_notification_rules_event (event_code),
    CONSTRAINT fk_notification_rules_group FOREIGN KEY (zalo_group_id) REFERENCES zalo_groups (id)
) ENGINE=InnoDB;

CREATE TABLE notification_deliveries (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    rule_id    BIGINT UNSIGNED NOT NULL,
    ref_type   VARCHAR(64)  NULL,
    ref_id     BIGINT UNSIGNED NULL,
    status     VARCHAR(16)  NOT NULL COMMENT 'QUEUED SENT FAILED',
    attempts   INT          NOT NULL DEFAULT 0,
    error      TEXT         NULL,
    sent_at    DATETIME(3)  NULL,
    created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_notification_deliveries_rule FOREIGN KEY (rule_id) REFERENCES notification_rules (id)
) ENGINE=InnoDB;

-- MCP ------------------------------------------------------------------
CREATE TABLE mcp_clients (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name               VARCHAR(128) NOT NULL,
    token_hash         CHAR(64)     NOT NULL,
    allowed_datasets   JSON         NULL,
    rate_limit_per_min INT          NOT NULL DEFAULT 60,
    expires_at         DATETIME(3)  NULL,
    is_active          TINYINT(1)   NOT NULL DEFAULT 1,
    created_by         BIGINT UNSIGNED NULL,
    created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_mcp_clients_token (token_hash)
) ENGINE=InnoDB;

CREATE TABLE mcp_query_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id   BIGINT UNSIGNED NOT NULL,
    tool        VARCHAR(64)  NOT NULL,
    query_text  TEXT         NULL,
    row_count   INT          NULL,
    duration_ms INT          NULL,
    status      VARCHAR(16)  NOT NULL,
    error       TEXT         NULL,
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_mcp_query_logs_client_time (client_id, created_at),
    CONSTRAINT fk_mcp_query_logs_client FOREIGN KEY (client_id) REFERENCES mcp_clients (id)
) ENGINE=InnoDB;
