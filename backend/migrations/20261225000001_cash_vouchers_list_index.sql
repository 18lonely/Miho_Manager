-- Danh sách phiếu thu / chi cho bảng lớn (§3.5 đặc tả; mỗi lần thu tiền đơn bán sinh một phiếu): sắp theo ngày ghi sổ
-- mới nhất. Index phụ InnoDB đã kèm khoá chính nên (posting_date) đủ cho ORDER BY posting_date, id.
ALTER TABLE cash_vouchers
    ADD KEY ix_cv_date (posting_date);
