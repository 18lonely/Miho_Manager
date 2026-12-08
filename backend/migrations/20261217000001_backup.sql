-- Sao lưu (§3.8, màn hình Sao lưu §8): dịch vụ `backup` (deploy/backup/backup.sh) đọc job, ghi lịch sử chạy;
-- API cho chạy ngay / kiểm tra khôi phục bằng cách đặt trạng thái QUEUED để dịch vụ nhận.
ALTER TABLE backup_runs
    MODIFY COLUMN status VARCHAR(16) NOT NULL COMMENT 'QUEUED RUNNING SUCCESS FAILED',
    ADD COLUMN trigger_type VARCHAR(16) NOT NULL DEFAULT 'SCHEDULE' COMMENT 'SCHEDULE MANUAL' AFTER job_id,
    ADD COLUMN created_by BIGINT UNSIGNED NULL COMMENT 'Người bấm chạy ngay' AFTER trigger_type,
    ADD COLUMN remote_location VARCHAR(512) NULL COMMENT 'Đường dẫn bản sao trên Google Drive (rclone)' AFTER location,
    ADD COLUMN restore_status VARCHAR(16) NULL COMMENT 'QUEUED RUNNING SUCCESS FAILED' AFTER restore_verified,
    ADD COLUMN restore_checked_at DATETIME(3) NULL AFTER restore_status,
    ADD COLUMN restore_note TEXT NULL COMMENT 'Kết quả / lỗi kiểm tra khôi phục' AFTER restore_checked_at,
    ADD COLUMN alerted TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Đã gửi thông báo lỗi' AFTER error,
    ADD KEY ix_backup_runs_started (started_at),
    ADD CONSTRAINT fk_backup_runs_user FOREIGN KEY (created_by) REFERENCES users (id);

-- Job mặc định: 01:00 hằng ngày (giờ VN), CSDL + file MinIO, giữ bản local 7 ngày, đẩy lên Google Drive khi đã cấu hình rclone.
INSERT INTO backup_jobs (name, cron, target, include_db, include_files, retention_days, is_active)
SELECT 'Sao lưu hằng ngày', '0 1 * * *', 'REMOTE', 1, 1, 7, 1
 WHERE NOT EXISTS (SELECT 1 FROM backup_jobs);
