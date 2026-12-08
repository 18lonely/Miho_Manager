-- Ảnh tải lên được chuyển WebP (xoá EXIF) và có bản thu nhỏ 200px / 600px trên MinIO
-- với khoá `{object_key}_200`, `{object_key}_600`. File cũ không có bản thu nhỏ thì phục vụ bản gốc.
ALTER TABLE files ADD COLUMN has_thumbs TINYINT(1) NOT NULL DEFAULT 0 AFTER sha256;
