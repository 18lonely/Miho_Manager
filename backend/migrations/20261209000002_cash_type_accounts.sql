-- TK đối ứng mặc định của từng loại thu / chi (lookup_values.meta.gl_account): phiếu thu Nợ TK quỹ / Có TK này,
-- phiếu chi Nợ TK này / Có TK quỹ. Sửa được trên phiếu. Tạm ứng chưa có TK mặc định (chọn trên phiếu).
UPDATE lookup_values v JOIN lookup_types t ON t.id = v.type_id
   SET v.meta = JSON_SET(COALESCE(v.meta, JSON_OBJECT()), '$.gl_account',
       CASE CONCAT(t.code, ':', v.code)
         WHEN 'CASH_IN_TYPE:SALE' THEN '131'
         WHEN 'CASH_IN_TYPE:DEBT_COLLECTION' THEN '131'
         WHEN 'CASH_IN_TYPE:COD_SETTLEMENT' THEN '131'
         WHEN 'CASH_IN_TYPE:SUPPLIER_REFUND' THEN '331'
         WHEN 'CASH_IN_TYPE:OTHER' THEN '711'
         WHEN 'CASH_OUT_TYPE:SUPPLIER_PAYMENT' THEN '331'
         WHEN 'CASH_OUT_TYPE:EXPENSE' THEN '6428'
         WHEN 'CASH_OUT_TYPE:PAYROLL' THEN '334'
         WHEN 'CASH_OUT_TYPE:CUSTOMER_REFUND' THEN '131'
         WHEN 'CASH_OUT_TYPE:ORDER_COST' THEN '6417'
         WHEN 'CASH_OUT_TYPE:OTHER' THEN '811'
       END)
 WHERE t.code IN ('CASH_IN_TYPE', 'CASH_OUT_TYPE') AND v.code <> 'ADVANCE';
