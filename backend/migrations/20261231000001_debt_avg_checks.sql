-- Lưới an toàn ở CSDL cho số dư đang chỉ được kiểm bằng code (debt.rs, stock.rs): phần còn mở của dòng công nợ nằm
-- trong [0, phát sinh], số lượng trong số dư giá trị SKU không âm. Vi phạm (lỗi 3819) trả 400 và giao dịch rollback.
-- Dữ liệu sẵn có vi phạm thì migration lỗi: kiểm trước bằng
--   SELECT id FROM debt_entries WHERE open_amount < 0 OR open_amount > debit + credit;
--   SELECT variant_id FROM avg_costs WHERE qty < 0;
ALTER TABLE debt_entries
    ADD CONSTRAINT ck_debt_entries_open CHECK (open_amount >= 0 AND open_amount <= debit + credit);
ALTER TABLE avg_costs
    ADD CONSTRAINT ck_avg_costs_qty CHECK (qty >= 0);
