-- Báo cáo xử lý đơn & giao hàng: đếm lượt giao thất bại theo khoảng ngày mà không quét cả lịch sử đơn.
ALTER TABLE sales_order_events ADD KEY ix_soe_type_date (event_type, created_at);
