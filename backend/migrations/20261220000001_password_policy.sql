-- Chính sách mật khẩu cấu hình được trên màn Cấu hình hệ thống (mặc định giữ quy tắc cũ: ≥ 8 ký tự, có chữ và số).
INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
 ('password_policy', JSON_OBJECT('min_length', 8, 'require_letter', TRUE, 'require_upper', FALSE, 'require_digit', TRUE, 'require_special', FALSE));
