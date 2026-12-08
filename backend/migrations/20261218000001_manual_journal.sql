-- Bút toán thủ công có duyệt (giai đoạn 9, P1) ----------------------------
-- Bút toán tay lưu ngay trong journal_entries (is_manual = 1, source_type = 'MANUAL').
-- status giữ 'DRAFT' tới khi được duyệt (mọi sổ / báo cáo đã bỏ bút toán DRAFT), duyệt xong thành 'POSTED';
-- huỷ bút toán đã ghi sổ = bút toán đảo (cũng là bút toán tay), bút toán gốc thành 'REVERSED'.
-- approval_status theo dõi bước duyệt: DRAFT (nháp) → PENDING (chờ duyệt) → APPROVED, từ chối thì REJECTED (sửa lại được).
ALTER TABLE journal_entries
    ADD COLUMN approval_status VARCHAR(16)     NULL COMMENT 'Bút toán tay: DRAFT PENDING REJECTED APPROVED' AFTER status,
    ADD COLUMN submitted_at    DATETIME(3)     NULL AFTER created_by,
    ADD COLUMN submitted_by    BIGINT UNSIGNED NULL AFTER submitted_at,
    ADD COLUMN approved_at     DATETIME(3)     NULL AFTER submitted_by,
    ADD COLUMN approved_by     BIGINT UNSIGNED NULL AFTER approved_at,
    ADD COLUMN reject_reason   VARCHAR(512)    NULL AFTER approved_by,
    ADD COLUMN cancelled_at    DATETIME(3)     NULL AFTER reject_reason,
    ADD COLUMN cancel_reason   VARCHAR(512)    NULL AFTER cancelled_at,
    ADD COLUMN version         INT UNSIGNED    NOT NULL DEFAULT 0 AFTER cancel_reason,
    ADD KEY ix_je_manual (is_manual, approval_status);
