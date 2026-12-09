-- Thẻ kho phân trang keyset (§3.5 đặc tả): lọc variant_id, sắp (move_date, id). Index cũ
-- (variant_id, warehouse_id, move_date) chỉ sắp được khi lọc một kho; xem tất cả kho thì phải filesort cả SKU.
-- Index phụ InnoDB đã kèm khoá chính nên (variant_id, move_date) đủ cho ORDER BY move_date, id.
ALTER TABLE stock_moves
    ADD KEY ix_stock_moves_variant_date (variant_id, move_date);
