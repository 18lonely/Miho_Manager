-- Sổ chi tiết công nợ phân trang keyset (§3.5 đặc tả): lọc (partner_id, side), sắp (doc_date, id).
-- Index cũ (partner_id, side, open_amount, due_date) lọc được đối tác nhưng phải filesort theo ngày chứng từ.
-- Index phụ InnoDB đã kèm khoá chính nên (partner_id, side, doc_date) đủ cho ORDER BY doc_date, id.
ALTER TABLE debt_entries
    ADD KEY ix_debt_entries_ledger (partner_id, side, doc_date);
