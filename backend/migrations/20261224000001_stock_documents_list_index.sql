-- Danh sách phiếu nhập / xuất kho cho bảng lớn (§3.5 đặc tả; mỗi đơn bán xuất kho sinh một phiếu): sắp theo ngày
-- chứng từ mới nhất, lọc theo kho kèm ngày. Index phụ InnoDB đã kèm khoá chính nên (doc_date) đủ cho ORDER BY doc_date, id.
ALTER TABLE stock_documents
    ADD KEY ix_sd_date (doc_date),
    ADD KEY ix_sd_warehouse_date (warehouse_id, doc_date);
