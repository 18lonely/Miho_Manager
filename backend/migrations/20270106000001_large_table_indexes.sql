-- Đo trên 2 triệu phiếu xuất + 2 triệu phiếu thu (deploy/loadtest/seed-large.sql, 01/01/2027).
-- Lọc phiếu kho theo trạng thái (phiếu nháp rất ít nên trước đây phải đọc cả khoảng ngày).
ALTER TABLE stock_documents
    ADD KEY ix_sd_status_date (status, doc_date);
-- Sổ cái / CĐPS cộng Nợ, Có theo TK chỉ đọc index, không phải đọc từng dòng bút toán. Thay ix_jl_account (cùng cột đầu).
ALTER TABLE journal_lines
    ADD KEY ix_jl_account_amount (gl_account_id, entry_id, debit, credit),
    DROP KEY ix_jl_account;
