-- Danh sách đơn bán cho bảng lớn (§3.5 đặc tả): sắp theo ngày đặt mới nhất, lọc theo kho kèm ngày,
-- tìm SĐT theo tiền tố. Index phụ InnoDB đã kèm khoá chính nên (order_date) đủ cho ORDER BY order_date, id.
ALTER TABLE sales_orders
    ADD KEY ix_so_date (order_date),
    ADD KEY ix_so_warehouse_date (warehouse_id, order_date),
    ADD KEY ix_so_phone (shipping_phone);
