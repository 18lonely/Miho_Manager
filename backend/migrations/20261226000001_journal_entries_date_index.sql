-- Sổ nhật ký chung cho bảng lớn (§3.5 đặc tả; mỗi lần giao đơn / thu tiền / xuất kho sinh bút toán): lọc và sắp theo
-- ngày bút toán. Index cũ (period_id, entry_date) không dùng được khi lọc theo ngày; index phụ InnoDB đã kèm khoá chính
-- nên (entry_date) đủ cho ORDER BY entry_date, id.
ALTER TABLE journal_entries
    ADD KEY ix_je_date (entry_date);
