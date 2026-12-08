#!/usr/bin/env bash
# Dịch vụ sao lưu Miho (§3.8). Chạy liên tục trong container `backup`, mỗi 20 giây:
#   - job đến giờ (cột `backup_jobs.cron`, chỉ hỗ trợ dạng "M H * * *", giờ VN) → thêm lượt chạy QUEUED;
#   - nhận lượt QUEUED (lịch hoặc "Sao lưu ngay" trên màn hình) → mysqldump --single-transaction | gzip | AES-256,
#     lưu /backups/db, giữ theo `retention_days`; có BACKUP_REMOTE thì đẩy bản sao lên Google Drive (rclone),
#     đồng bộ file MinIO, giữ trên Drive REMOTE_KEEP_DAYS bản ngày + REMOTE_KEEP_MONTHS bản đầu tháng;
#   - phút 30 mỗi giờ: FLUSH BINARY LOGS, sao các binlog đã đóng (nén + mã hoá) vào /backups/binlog (khôi phục theo thời điểm);
#   - 03:00 Chủ nhật: kiểm tra khôi phục bản mới nhất vào CSDL tạm; màn hình đặt restore_status = QUEUED để chạy ngay.
# Khôi phục thật làm thủ công bằng restore.sh (xác nhận 2 bước).
set -uo pipefail

export TZ=UTC-7 # giờ Việt Nam (POSIX: UTC-7 = UTC+7), dùng cho lịch chạy và tên file
DB=${MYSQL_DATABASE:-miho}
ROOT=/backups
CHECK_DB=miho_restore_check
KEEP_DAYS=${REMOTE_KEEP_DAYS:-30}
KEEP_MONTHS=${REMOTE_KEEP_MONTHS:-12}
BINLOG_KEEP_DAYS=${BINLOG_KEEP_DAYS:-8}
CNF=/tmp/my.cnf

# utf8mb4: client mặc định theo locale (POSIX → latin1) làm hỏng chuỗi tiếng Việt ghi vào backup_runs.
printf '[client]\nhost=%s\nuser=root\npassword="%s"\ndefault-character-set=utf8mb4\n' "${MYSQL_HOST:-mysql}" "${MYSQL_ROOT_PASSWORD:?Thiếu MYSQL_ROOT_PASSWORD}" > "$CNF"
chmod 600 "$CNF"
mkdir -p "$ROOT/db" "$ROOT/binlog"
chmod 755 "$ROOT" "$ROOT/db" "$ROOT/binlog"

log() { echo "[$(date '+%F %T')] $*"; }
# Câu SQL trên CSDL nghiệp vụ, kết quả dạng tab, không tiêu đề.
sql() { mysql --defaults-extra-file="$CNF" -N -B "$DB" -e "$1"; }
# Chuỗi an toàn trong '...' của SQL, cắt 2.000 ký tự.
q() { local s=${1:0:2000}; s=${s//\\/\\\\}; printf "'%s'" "${s//\'/\'\'}"; }
encrypt() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE "$@"; }
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE "$@"; }
remote_on() { [[ -n ${BACKUP_REMOTE:-} ]]; }

cron_due() { # $1 = "M H * * *", $2 = phút, $3 = giờ
    local m h rest
    read -r m h rest <<<"$1"
    [[ $rest == '* * *' ]] && [[ $m == '*' || $m == "$2" ]] && [[ $h == '*' || $h == "$3" ]]
}

# Giữ trên Drive: bản trong KEEP_DAYS ngày + bản đầu tiên của mỗi tháng trong KEEP_MONTHS tháng.
prune_remote() {
    local today seen=" " f d m age
    today=$(( $(date +%s) / 86400 ))
    rclone lsf --files-only "$BACKUP_REMOTE/db/" | sort | while read -r f; do
        d=${f#"$DB"-}
        d=${d:0:8}
        [[ $d =~ ^[0-9]{8}$ ]] || continue
        age=$(( today - $(date -d "$d" +%s) / 86400 ))
        m=${d:0:6}
        if (( age < KEEP_DAYS )) || { [[ $seen != *" $m "* ]] && (( age < KEEP_MONTHS * 31 )); }; then
            :
        else
            rclone deletefile "$BACKUP_REMOTE/db/$f" && log "Xoá bản cũ trên Drive: $f"
        fi
        seen+="$m "
    done
}

run_backup() { # $1 = id lượt chạy, $2 = sao lưu file MinIO (1/0), $3 = số ngày giữ bản local
    local id=$1 files=$2 keep=$3 name out size="NULL" sha="NULL" loc="NULL" rloc="NULL" errors=()
    sql "UPDATE backup_runs SET status='RUNNING', started_at=UTC_TIMESTAMP(3) WHERE id=$id" || return
    log "Bắt đầu sao lưu #$id"
    if [[ -z ${BACKUP_PASSPHRASE:-} ]]; then
        errors+=("Chưa cấu hình BACKUP_PASSPHRASE cho dịch vụ sao lưu")
    else
        name="$DB-$(date +%Y%m%d-%H%M%S).sql.gz.enc"
        out="$ROOT/db/$name"
        if mysqldump --defaults-extra-file="$CNF" --single-transaction --quick --routines --triggers --events \
                --source-data=2 --set-gtid-purged=OFF --no-tablespaces "$DB" 2>/tmp/dump.err \
                | gzip -6 | encrypt -out "$out.part" 2>>/tmp/dump.err; then
            mv "$out.part" "$out"
            chmod 644 "$out"
            size=$(stat -c %s "$out")
            sha=$(q "$(sha256sum "$out" | cut -d' ' -f1)")
            loc=$(q "$out")
            # Giữ `keep` bản ngày: xoá bản đã quá `keep` ngày (bản chạy tay cũng tính theo ngày tạo).
            find "$ROOT/db" -name "$DB-*.sql.gz.enc" -mtime +$(( keep - 1 )) -print -delete | sed 's/^/Xoá bản local cũ: /'
            if remote_on; then
                if rclone copy "$out" "$BACKUP_REMOTE/db/" 2>/tmp/rclone.err; then
                    rloc=$(q "$BACKUP_REMOTE/db/$name")
                    prune_remote 2>>/tmp/rclone.err || errors+=("Dọn bản cũ trên Drive lỗi: $(tail -c 500 /tmp/rclone.err)")
                else
                    errors+=("Đẩy lên Google Drive lỗi: $(tail -c 800 /tmp/rclone.err)")
                fi
                if [[ $files == 1 ]] && ! rclone sync "minio:${S3_BUCKET:-miho}" "$BACKUP_REMOTE/files" 2>/tmp/rclone.err; then
                    errors+=("Đồng bộ file MinIO lên Drive lỗi: $(tail -c 800 /tmp/rclone.err)")
                fi
            fi
        else
            rm -f "$out.part"
            errors+=("mysqldump lỗi: $(tail -c 1500 /tmp/dump.err)")
        fi
    fi
    local status=SUCCESS err="NULL"
    if (( ${#errors[@]} )); then
        status=FAILED
        err=$(q "$(printf '%s\n' "${errors[@]}")")
    fi
    sql "UPDATE backup_runs SET status='$status', finished_at=UTC_TIMESTAMP(3), size_bytes=$size, sha256=$sha,
             location=$loc, remote_location=$rloc, error=$err WHERE id=$id"
    log "Sao lưu #$id: $status ${errors[*]:-}"
}

# Sao các binlog đã đóng; binlog trong MySQL hết hạn sau 7 ngày nên bản local giữ BINLOG_KEEP_DAYS (8) ngày là đủ.
copy_binlogs() {
    [[ -n ${BACKUP_PASSPHRASE:-} ]] || return
    sql "FLUSH BINARY LOGS" || return
    local cur f out
    cur=$(sql "SHOW BINARY LOG STATUS" | cut -f1)
    for f in $(sql "SHOW BINARY LOGS" | cut -f1); do
        [[ $f == "$cur" ]] && continue
        out="$ROOT/binlog/$f.gz.enc"
        [[ -e $out || ! -r /mysql-data/$f ]] && continue
        if gzip -c "/mysql-data/$f" | encrypt -out "$out.part"; then
            mv "$out.part" "$out"
            chmod 644 "$out"
        else
            rm -f "$out.part"
            log "Sao binlog $f lỗi"
        fi
    done
    find "$ROOT/binlog" -name '*.gz.enc' -mtime +"$BINLOG_KEEP_DAYS" -delete
    if remote_on; then
        rclone copy "$ROOT/binlog" "$BACKUP_REMOTE/binlog" --include '*.gz.enc' \
            && rclone delete --min-age "${KEEP_DAYS}d" "$BACKUP_REMOTE/binlog" \
            || log "Đẩy binlog lên Drive lỗi"
    fi
}

# Kiểm tra khôi phục: đúng SHA-256, giải mã + nạp vào CSDL tạm thành công, số bảng khớp số CREATE TABLE trong bản sao.
restore_check() { # $1 = id lượt sao lưu
    local id=$1 file sha want got migs status=FAILED note
    sql "UPDATE backup_runs SET restore_status='RUNNING' WHERE id=$id" || return
    log "Kiểm tra khôi phục #$id"
    IFS=$'\t' read -r file sha < <(sql "SELECT location, sha256 FROM backup_runs WHERE id=$id")
    if [[ ! -f $file ]]; then
        note="Không còn file local $file"
    elif [[ $(sha256sum "$file" | cut -d' ' -f1) != "$sha" ]]; then
        note="SHA-256 của file không khớp lúc sao lưu"
    elif ! want=$({ decrypt -in "$file" | gunzip | grep -c '^CREATE TABLE'; } 2>/tmp/restore.err); then
        note="Giải mã / giải nén lỗi (sai BACKUP_PASSPHRASE?): $(tail -c 800 /tmp/restore.err)"
    else
        mysql --defaults-extra-file="$CNF" -e "DROP DATABASE IF EXISTS $CHECK_DB; CREATE DATABASE $CHECK_DB"
        if decrypt -in "$file" | gunzip | mysql --defaults-extra-file="$CNF" --init-command="SET SESSION sql_log_bin = 0" \
                "$CHECK_DB" 2>/tmp/restore.err; then
            got=$(mysql --defaults-extra-file="$CNF" -N -B -e "SELECT COUNT(*) FROM information_schema.tables
                     WHERE table_schema = '$CHECK_DB' AND table_type = 'BASE TABLE'")
            migs=$(mysql --defaults-extra-file="$CNF" -N -B "$CHECK_DB" -e "SELECT COUNT(*) FROM _sqlx_migrations" 2>/dev/null || echo 0)
            if [[ $got == "$want" ]]; then
                status=SUCCESS
                note="Khôi phục vào CSDL tạm: $got bảng, $migs migration"
            else
                note="Số bảng sau khôi phục ($got) khác bản sao ($want)"
            fi
        else
            note="Nạp vào CSDL tạm lỗi: $(tail -c 800 /tmp/restore.err)"
        fi
        mysql --defaults-extra-file="$CNF" -e "DROP DATABASE IF EXISTS $CHECK_DB"
    fi
    sql "UPDATE backup_runs SET restore_status='$status', restore_verified=$([[ $status == SUCCESS ]] && echo 1 || echo 0),
             restore_checked_at=UTC_TIMESTAMP(3), restore_note=$(q "$note") WHERE id=$id"
    log "Kiểm tra khôi phục #$id: $status - $note"
}

# Lượt chạy dở do container dừng giữa chừng → lỗi.
until sql "UPDATE backup_runs SET status='FAILED', finished_at=UTC_TIMESTAMP(3),
               error='Dịch vụ sao lưu khởi động lại khi đang chạy' WHERE status='RUNNING';
           UPDATE backup_runs SET restore_status='FAILED', restore_checked_at=UTC_TIMESTAMP(3),
               restore_note='Dịch vụ sao lưu khởi động lại khi đang kiểm tra' WHERE restore_status='RUNNING'" 2>/dev/null; do
    log "Chờ CSDL (bảng backup_runs)..."
    sleep 10
done
log "Dịch vụ sao lưu đã chạy. Drive: ${BACKUP_REMOTE:-chưa cấu hình}"

last_min=""
while true; do
    now=$(date +%Y%m%d%H%M)
    if [[ $now != "$last_min" ]]; then
        last_min=$now
        M=$(date +%-M) H=$(date +%-H) DOW=$(date +%u)
        while IFS=$'\t' read -r jid cron; do
            [[ -n $jid ]] && cron_due "$cron" "$M" "$H" \
                && sql "INSERT INTO backup_runs (job_id, trigger_type, started_at, status) VALUES ($jid, 'SCHEDULE', UTC_TIMESTAMP(3), 'QUEUED')"
        done < <(sql "SELECT id, cron FROM backup_jobs WHERE is_active = 1")
        (( M == 30 )) && copy_binlogs
        if (( DOW == 7 && H == 3 && M == 0 )); then
            latest=$(sql "SELECT id FROM backup_runs WHERE status = 'SUCCESS' AND location IS NOT NULL ORDER BY id DESC LIMIT 1")
            [[ -n $latest ]] && sql "UPDATE backup_runs SET restore_status = 'QUEUED' WHERE id = $latest AND COALESCE(restore_status, '') <> 'RUNNING'"
        fi
    fi
    id="" files="" keep=""
    IFS=$'\t' read -r id files keep < <(sql "SELECT r.id, COALESCE(j.include_files, 1), COALESCE(j.retention_days, 7)
        FROM backup_runs r LEFT JOIN backup_jobs j ON j.id = r.job_id WHERE r.status = 'QUEUED' ORDER BY r.id LIMIT 1")
    [[ -n $id ]] && run_backup "$id" "$files" "$keep"
    id=$(sql "SELECT id FROM backup_runs WHERE restore_status = 'QUEUED' ORDER BY id LIMIT 1")
    [[ -n $id ]] && restore_check "$id"
    sleep 20
done
