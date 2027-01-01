-- Dữ liệu lớn để đo danh sách / sổ sách (§3.5 đặc tả), chạy trên CSDL MỚI của stack tạm deploy/loadtest:
--   bash seed-large.sh        (file này tạo danh mục và thủ tục lt_fill; script gọi lt_fill song song theo bảng)
-- 2.000.000 phiếu xuất + 2.000.000 phiếu thu rải đều 01/2024 – 12/2026, kèm sổ kho, công nợ, bút toán
-- (4 triệu bút toán, 8 triệu dòng). 2.000 KH, 200 SKU (SKU đầu chiếm 10%), 2 kho, 2 quỹ. KHÔNG chạy vào CSDL thật.
SET SESSION foreign_key_checks = 0, unique_checks = 0, cte_max_recursion_depth = 3000000;

INSERT INTO warehouses (code, name) VALUES ('LT1', 'Kho đo 1'), ('LT2', 'Kho đo 2');
SET @w = (SELECT id FROM warehouses WHERE code = 'LT1');
SET @unit = (SELECT MIN(id) FROM units), @admin = (SELECT id FROM users WHERE username = 'admin');
SET @g111 = (SELECT id FROM gl_accounts WHERE code = '1111'), @g131 = (SELECT id FROM gl_accounts WHERE code = '131'),
    @g156 = (SELECT id FROM gl_accounts WHERE code = '1561'), @g632 = (SELECT id FROM gl_accounts WHERE code = '632');
INSERT INTO cash_accounts (code, name, account_type, gl_account_id) VALUES ('LT1', 'Quỹ đo 1', 'CASH', @g111), ('LT2', 'Quỹ đo 2', 'CASH', @g111);
SET @c = (SELECT id FROM cash_accounts WHERE code = 'LT1');

CREATE TABLE lt_n (n INT UNSIGNED PRIMARY KEY, d DATE NOT NULL, qty INT NOT NULL);
INSERT INTO lt_n WITH RECURSIVE s AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM s WHERE n < 1999999)
  SELECT n, DATE_ADD('2024-01-01', INTERVAL FLOOR(n * 1096 / 2000000) DAY), 1 + n % 5 FROM s;

INSERT IGNORE INTO fiscal_periods (code, fiscal_year, start_date, end_date, cost_method)
  SELECT DATE_FORMAT(d, '%Y-%m'), YEAR(d), d, LAST_DAY(d), 'FIFO'
    FROM (SELECT DATE_ADD('2024-01-01', INTERVAL n MONTH) AS d FROM lt_n WHERE n < 36) t;

INSERT INTO partners (code, name, is_customer, phone, search_text)
  SELECT CONCAT('LTKH', LPAD(n, 5, '0')), CONCAT('Khách đo ', LPAD(n, 5, '0')), 1, CONCAT('09', LPAD(n, 8, '0')), CONCAT('khach do ', n) FROM lt_n WHERE n < 2000;
SET @p = (SELECT MIN(id) FROM partners WHERE code LIKE 'LTKH%');
INSERT INTO products (code, name, base_unit_id) VALUES ('LTSP', 'Sản phẩm đo', @unit);
SET @prod = LAST_INSERT_ID();
INSERT INTO product_variants (product_id, sku, name, search_text)
  SELECT @prod, CONCAT('LT', LPAD(n, 4, '0')), CONCAT('SKU đo ', n), CONCAT('sku do ', n) FROM lt_n WHERE n < 200;
SET @v = (SELECT MIN(id) FROM product_variants WHERE product_id = @prod);

CREATE TABLE lt_ids (k VARCHAR(8) PRIMARY KEY, val BIGINT UNSIGNED NOT NULL);
INSERT INTO lt_ids VALUES ('w', @w), ('c', @c), ('p', @p), ('v', @v), ('unit', @unit), ('admin', @admin), ('g111', @g111), ('g131', @g131), ('g156', @g156), ('g632', @g632);

DELIMITER //
-- Nạp một bảng cho các chứng từ n trong [a, b).
CREATE PROCEDURE lt_fill(part VARCHAR(32), a INT, b INT)
BEGIN
  DECLARE v_w BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'w');
  DECLARE v_c BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'c');
  DECLARE v_p BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'p');
  DECLARE v_v BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'v');
  DECLARE v_unit BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'unit');
  DECLARE v_admin BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'admin');
  DECLARE v_g111 BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'g111');
  DECLARE v_g131 BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'g131');
  DECLARE v_g156 BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'g156');
  DECLARE v_g632 BIGINT UNSIGNED DEFAULT (SELECT val FROM lt_ids WHERE k = 'g632');
  SET SESSION foreign_key_checks = 0, unique_checks = 0, sql_log_bin = 0;
  WHILE a < b DO
    IF part = 'stock_documents' THEN
    INSERT INTO stock_documents (id, code, doc_type, warehouse_id, partner_id, source_type, source_id, doc_date, posting_date, period_id, status, total_value, note, created_by)
      SELECT 1000000 + n, CONCAT('LTPX', LPAD(n, 8, '0')), 'ISSUE', v_w + n % 2, v_p + n % 2000, 'SO', n + 1,
             DATE_ADD(d, INTERVAL n % 600 MINUTE), d, fp.id, 'POSTED', qty * 100000, CONCAT('Xuất kho theo đơn bán LTDH', LPAD(n, 8, '0')), v_admin
        FROM lt_n JOIN fiscal_periods fp ON fp.code = DATE_FORMAT(d, '%Y-%m') WHERE n >= a AND n < a + 100000;
    END IF;
    IF part = 'stock_document_lines' THEN
    INSERT INTO stock_document_lines (id, document_id, line_no, variant_id, unit_id, qty, base_qty, unit_cost, unit_purchase_cost, total_cost)
      SELECT 1000000 + n, 1000000 + n, 1, v_v + IF(n % 10 = 0, 0, n % 200), v_unit, qty, qty, 100000, 100000, qty * 100000 FROM lt_n WHERE n >= a AND n < a + 100000;
    END IF;
    IF part = 'stock_moves' THEN
    INSERT INTO stock_moves (id, variant_id, warehouse_id, stock_status, move_date, document_line_id, qty_out, unit_cost, value_out)
      SELECT 1000000 + n, v_v + IF(n % 10 = 0, 0, n % 200), v_w + n % 2, 'GOOD', DATE_ADD(d, INTERVAL n % 600 MINUTE), 1000000 + n, qty, 100000, qty * 100000
        FROM lt_n WHERE n >= a AND n < a + 100000;
    END IF;
    IF part = 'cash_vouchers' THEN
    INSERT INTO cash_vouchers (id, code, voucher_type, cash_account_id, doc_date, posting_date, period_id, object_type, partner_id, payer_receiver_name, reason, amount, status, created_by)
      SELECT 1000000 + n, CONCAT('LTPT', LPAD(n, 8, '0')), 'RECEIPT', v_c + n % 2, d, d, fp.id, 'CUSTOMER', v_p + n % 2000, CONCAT('Khách đo ', n % 2000),
             CONCAT('Thu tiền đơn bán LTDH', LPAD(n, 8, '0')), qty * 150000, 'POSTED', v_admin
        FROM lt_n JOIN fiscal_periods fp ON fp.code = DATE_FORMAT(d, '%Y-%m') WHERE n >= a AND n < a + 100000;
    END IF;
    IF part = 'debt_entries' THEN
    -- Cứ 100 đơn thì 1 đơn còn nợ.
    INSERT INTO debt_entries (partner_id, side, doc_type, doc_id, doc_code, doc_date, due_date, debit, credit, open_amount)
      SELECT v_p + n % 2000, 'AR', 'SALES_ORDER', n + 1, CONCAT('LTDH', LPAD(n, 8, '0')), d, d, qty * 150000, 0, IF(n DIV 2000 % 100 = 0, qty * 150000, 0) FROM lt_n WHERE n >= a AND n < a + 100000
      UNION ALL
      SELECT v_p + n % 2000, 'AR', 'CASH_VOUCHER', 1000000 + n, CONCAT('LTPT', LPAD(n, 8, '0')), d, NULL, 0, qty * 150000, 0 FROM lt_n WHERE n >= a AND n < a + 100000 AND n DIV 2000 % 100 <> 0;
    END IF;
    IF part = 'journal_entries' THEN
    INSERT INTO journal_entries (id, code, entry_date, period_id, source_type, source_id, source_code, event_code, description)
      SELECT 1000000 + 2 * n, CONCAT('LTBT', LPAD(2 * n, 9, '0')), d, fp.id, 'STOCK_DOC', 1000000 + n, CONCAT('LTPX', LPAD(n, 8, '0')), 'LT', CONCAT('Giá vốn đơn LTDH', LPAD(n, 8, '0'))
        FROM lt_n JOIN fiscal_periods fp ON fp.code = DATE_FORMAT(d, '%Y-%m') WHERE n >= a AND n < a + 100000
      UNION ALL
      SELECT 1000001 + 2 * n, CONCAT('LTBT', LPAD(2 * n + 1, 9, '0')), d, fp.id, 'CASH_VOUCHER', 1000000 + n, CONCAT('LTPT', LPAD(n, 8, '0')), 'LT', CONCAT('Thu tiền đơn LTDH', LPAD(n, 8, '0'))
        FROM lt_n JOIN fiscal_periods fp ON fp.code = DATE_FORMAT(d, '%Y-%m') WHERE n >= a AND n < a + 100000;
    END IF;
    IF part = 'journal_lines' THEN
    INSERT INTO journal_lines (entry_id, gl_account_id, debit, credit, partner_id)
      SELECT 1000000 + 2 * n, v_g632, qty * 100000, 0, NULL FROM lt_n WHERE n >= a AND n < a + 100000
      UNION ALL SELECT 1000000 + 2 * n, v_g156, 0, qty * 100000, NULL FROM lt_n WHERE n >= a AND n < a + 100000
      UNION ALL SELECT 1000001 + 2 * n, v_g111, qty * 150000, 0, NULL FROM lt_n WHERE n >= a AND n < a + 100000
      UNION ALL SELECT 1000001 + 2 * n, v_g131, 0, qty * 150000, v_p + n % 2000 FROM lt_n WHERE n >= a AND n < a + 100000;
    END IF;
    SET a = a + 100000;
  END WHILE;
END //
DELIMITER ;
