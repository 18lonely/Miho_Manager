-- Bộ lọc đã lưu: tên không trùng trong một màn của một người, và chia sẻ theo vai trò (is_shared = có ít nhất một vai trò).
ALTER TABLE saved_views
    ADD UNIQUE KEY uk_saved_views_name (user_id, module, name),
    ADD KEY ix_saved_views_shared (module, is_shared);

CREATE TABLE saved_view_roles (
    view_id BIGINT UNSIGNED NOT NULL,
    role_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (view_id, role_id),
    CONSTRAINT fk_saved_view_roles_view FOREIGN KEY (view_id) REFERENCES saved_views (id) ON DELETE CASCADE,
    CONSTRAINT fk_saved_view_roles_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE
) ENGINE=InnoDB;
