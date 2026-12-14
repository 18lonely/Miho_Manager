-- Dời sao lưu hằng ngày từ 01:00 sang 02:00 (giờ VN). Chỉ đổi job còn để giờ mặc định cũ.
-- deploy.ps1 né khung giờ 02:xx tương ứng.
UPDATE backup_jobs SET cron = '0 2 * * *' WHERE cron = '0 1 * * *';
