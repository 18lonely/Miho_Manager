-- Giữ hàng theo lô: đơn bán giữ trên đúng dòng tồn (SKU × kho × lô) theo FEFO để tồn khả dụng của lô
-- (stock_balances.qty_reserved) khớp với giữ hàng; thủ kho vẫn được chọn lô khác khi xuất.
ALTER TABLE stock_reservations
    ADD COLUMN lot_id BIGINT UNSIGNED NULL AFTER warehouse_id,
    ADD CONSTRAINT fk_stock_reservations_lot FOREIGN KEY (lot_id) REFERENCES lots (id);
