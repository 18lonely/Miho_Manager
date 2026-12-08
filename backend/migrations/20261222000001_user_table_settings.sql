-- Cài đặt cột bảng dữ liệu theo người dùng (ẩn / thứ tự / ghim / độ rộng cột, mật độ hiển thị),
-- mỗi bảng một dòng theo khoá bảng của giao diện (vd `sales-orders`).
CREATE TABLE user_table_settings (
    user_id    BIGINT UNSIGNED NOT NULL,
    table_key  VARCHAR(64)     NOT NULL,
    config     JSON            NOT NULL,
    updated_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (user_id, table_key),
    CONSTRAINT fk_user_table_settings_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;
