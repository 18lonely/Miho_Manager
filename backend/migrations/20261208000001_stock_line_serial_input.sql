-- Số serial nhập trên phiếu kho nháp. Khi ghi sổ, engine tạo / tìm bản ghi `serials`
-- và nối vào `stock_line_serials`; cột này giữ lại danh sách đã nhập trên phiếu.
ALTER TABLE stock_document_lines
    ADD COLUMN serial_nos JSON NULL COMMENT 'Danh sách số serial nhập trên phiếu' AFTER lot_id;
