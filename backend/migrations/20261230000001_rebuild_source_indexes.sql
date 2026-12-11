-- Dựng lại sổ (journal::rebuild_open_periods) chỉ đọc chứng từ nguồn từ đầu kỳ mở sớm nhất: index cho các cột thời
-- điểm lọc trên những bảng lớn để không quét toàn bộ lịch sử. Bảng nhỏ (chi phí mua hàng, đối soát COD, chi phí vận
-- hành) chưa cần.
ALTER TABLE sales_orders
    ADD KEY ix_so_delivered (delivered_at);
-- Phiếu huỷ: lọc status = 'CANCELLED' rồi theo cancelled_at (gồm cả phiếu cũ cancelled_at NULL).
ALTER TABLE cash_vouchers
    ADD KEY ix_cv_status_cancelled (status, cancelled_at);
ALTER TABLE return_orders
    ADD KEY ix_ro_completed (completed_at);
-- Chi phí đơn lọc created_at >= ? OR cancelled_at >= ? (index merge union).
ALTER TABLE sales_order_costs
    ADD KEY ix_soc_created (created_at),
    ADD KEY ix_soc_cancelled (cancelled_at);
