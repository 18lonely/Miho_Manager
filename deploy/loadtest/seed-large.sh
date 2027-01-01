#!/usr/bin/env bash
# Nạp dữ liệu lớn vào stack tạm (xem seed-large.sql). Chạy trong deploy/loadtest sau khi stack đã lên.
# COMPOSE: lệnh compose khác khi dùng project / file khác, vd "docker compose -p miho-perf -f a.yml -f b.yml".
set -euo pipefail
cd "$(dirname "$0")"
db() { ${COMPOSE:-docker compose} exec -T mysql mysql --default-character-set=utf8mb4 -uroot -ploadtest-root miho "$@" 2> >(grep -v 'Using a password' >&2); }
db -e "SET GLOBAL innodb_redo_log_capacity = 4294967296, GLOBAL innodb_flush_log_at_trx_commit = 2, GLOBAL sync_binlog = 0"
db < seed-large.sql
pids=()
fill() { { for c in "$@"; do db -e "CALL lt_fill($c)"; done; } & pids+=($!); }
fill "'stock_documents',0,2000000"
fill "'stock_document_lines',0,2000000" "'stock_moves',0,1000000"
fill "'cash_vouchers',0,2000000" "'stock_moves',1000000,2000000"
fill "'debt_entries',0,2000000"
fill "'journal_entries',0,2000000"
fill "'journal_lines',0,1000000"
fill "'journal_lines',1000000,2000000"
for p in "${pids[@]}"; do wait "$p"; done
db -e "DROP PROCEDURE lt_fill; DROP TABLE lt_n, lt_ids;
  ANALYZE TABLE stock_documents, stock_document_lines, stock_moves, cash_vouchers, debt_entries, journal_entries, journal_lines, partners;
  SET GLOBAL innodb_flush_log_at_trx_commit = 1, GLOBAL sync_binlog = 1;"
