-- Danh sách thông báo phân trang keyset (§3.5 đặc tả): lọc user_id, sắp id DESC. Index cũ (user_id, read_at) chỉ sắp
-- được theo id khi lọc chưa đọc; index phụ InnoDB đã kèm khoá chính nên (user_id) đủ cho ORDER BY id.
ALTER TABLE notifications
    ADD KEY ix_notifications_user (user_id);
