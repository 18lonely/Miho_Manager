#!/usr/bin/env bash
# Khôi phục CSDL từ bản sao lưu (thủ công, xác nhận 2 bước). Chạy trong container backup:
#   docker compose exec -it backup restore.sh /backups/db/miho-20261208-010000.sql.gz.enc
#   docker compose exec -it backup restore.sh FILE --db miho_khoi_phuc                     # nạp vào CSDL khác để xem
#   docker compose exec -it backup restore.sh FILE --until '2026-12-08 15:30:00'           # + binlog tới thời điểm (giờ VN)
# Khôi phục vào CSDL đang chạy (miho): dừng API trước (docker compose stop api), chạy xong thì bật lại.
# Bản sao trên Google Drive: tải về /backups/db trước (rclone copy "$BACKUP_REMOTE/db/TÊN_FILE" /backups/db/).
set -euo pipefail
export TZ=UTC-7 # --until hiểu theo giờ Việt Nam

FILE=${1:-}
shift || true
TARGET=${MYSQL_DATABASE:-miho}
UNTIL=""
while (( $# )); do
    case $1 in
        --db) TARGET=$2; shift 2 ;;
        --until) UNTIL=$2; shift 2 ;;
        *) echo "Tham số không hợp lệ: $1"; exit 2 ;;
    esac
done
[[ -f $FILE ]] || { echo "Cách dùng: restore.sh FILE.sql.gz.enc [--db TÊN_CSDL] [--until 'YYYY-MM-DD HH:MM:SS']"; exit 2; }
[[ $TARGET =~ ^[A-Za-z0-9_]+$ ]] || { echo "Tên CSDL không hợp lệ: $TARGET"; exit 2; }
: "${BACKUP_PASSPHRASE:?Thiếu BACKUP_PASSPHRASE}"

CNF=/tmp/my-restore.cnf
# Phiên khôi phục không ghi binlog: dữ liệu nạp lại không bị ghi lặp vào binlog (và bản sao binlog).
printf '[client]\nhost=%s\nuser=root\npassword="%s"\ndefault-character-set=utf8mb4\n[mysql]\ninit-command="SET SESSION sql_log_bin = 0"\n' \
    "${MYSQL_HOST:-mysql}" "$MYSQL_ROOT_PASSWORD" > "$CNF"
chmod 600 "$CNF"
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE "$@"; }
SRC=${MYSQL_DATABASE:-miho}

# Vị trí binlog lúc sao lưu (mysqldump --source-data=2 ghi dạng comment ở đầu file).
POS_LINE=$(decrypt -in "$FILE" | gunzip | head -n 60 | grep -m1 'CHANGE REPLICATION SOURCE TO' || true)
BIN_FILE=$(sed -n "s/.*SOURCE_LOG_FILE='\([^']*\)'.*/\1/p" <<<"$POS_LINE")
BIN_POS=$(sed -n "s/.*SOURCE_LOG_POS=\([0-9]*\).*/\1/p" <<<"$POS_LINE")

echo "Bản sao lưu : $FILE"
echo "Nạp vào CSDL: $TARGET (xoá và tạo lại)"
if [[ -n $UNTIL ]]; then
    [[ -n $BIN_FILE ]] || { echo "Bản sao không ghi vị trí binlog, không khôi phục theo thời điểm được"; exit 1; }
    echo "Áp binlog  : từ $BIN_FILE vị trí $BIN_POS tới $UNTIL (giờ VN)"
fi
[[ $TARGET == "$SRC" ]] && echo "CẢNH BÁO: ghi đè CSDL đang chạy. Đã dừng API chưa (docker compose stop api)?"
read -r -p "Bước 1 - gõ tên CSDL đích để xác nhận: " a
[[ $a == "$TARGET" ]] || { echo "Không khớp, dừng."; exit 1; }
read -r -p "Bước 2 - gõ KHOI PHUC để bắt đầu: " b
[[ $b == "KHOI PHUC" ]] || { echo "Không khớp, dừng."; exit 1; }

mysql --defaults-extra-file="$CNF" -e "DROP DATABASE IF EXISTS \`$TARGET\`; CREATE DATABASE \`$TARGET\`"
echo "Đang nạp bản sao..."
decrypt -in "$FILE" | gunzip | mysql --defaults-extra-file="$CNF" "$TARGET"

if [[ -n $UNTIL ]]; then
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    # Binlog từ file lúc sao lưu trở đi: ưu tiên bản sao trong /backups/binlog, chưa sao (file đang ghi) thì đọc thẳng của MySQL.
    names=$( { ls /backups/binlog 2>/dev/null | sed 's/\.gz\.enc$//'; ls /mysql-data 2>/dev/null | grep -E '^binlog\.[0-9]+$'; } | sort -u)
    files=()
    for n in $names; do
        [[ $n < "$BIN_FILE" ]] && continue
        if [[ -f /backups/binlog/$n.gz.enc ]]; then
            decrypt -in "/backups/binlog/$n.gz.enc" | gunzip > "$TMP/$n"
        else
            cp "/mysql-data/$n" "$TMP/$n"
        fi
        files+=("$TMP/$n")
    done
    (( ${#files[@]} )) || { echo "Không tìm thấy binlog từ $BIN_FILE"; exit 1; }
    echo "Áp ${#files[@]} file binlog..."
    rewrite=()
    [[ $TARGET != "$SRC" ]] && rewrite=(--rewrite-db="$SRC->$TARGET")
    # --database lọc theo tên sau khi --rewrite-db đổi.
    mysqlbinlog --start-position="$BIN_POS" --stop-datetime="$UNTIL" --database="$TARGET" "${rewrite[@]}" "${files[@]}" \
        | mysql --defaults-extra-file="$CNF"
fi
echo "Đã khôi phục xong vào CSDL $TARGET."
