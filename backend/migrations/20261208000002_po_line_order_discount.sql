-- Phần chiết khấu toàn đơn phân bổ xuống dòng PO (giữ riêng với chiết khấu dòng nhập tay
-- để sửa lại được đơn nháp). Giá tính thuế dòng = SL × đơn giá − CK dòng − CK toàn đơn phân bổ.
ALTER TABLE purchase_order_lines
    ADD COLUMN order_discount_amount DECIMAL(19,2) NOT NULL DEFAULT 0 AFTER discount_amount;
