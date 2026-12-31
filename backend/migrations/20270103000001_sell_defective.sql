-- Thanh lý hàng lỗi (§5.6): dòng đơn bán chọn lấy hàng Tốt hoặc Lỗi; giữ hàng theo đúng tình trạng.
ALTER TABLE sales_order_lines
    ADD COLUMN stock_status VARCHAR(16) NOT NULL DEFAULT 'GOOD' COMMENT 'GOOD DEFECTIVE' AFTER base_qty;

ALTER TABLE stock_reservations
    ADD COLUMN stock_status VARCHAR(16) NOT NULL DEFAULT 'GOOD' COMMENT 'GOOD DEFECTIVE' AFTER lot_id;
