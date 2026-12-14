# Deploy Miho trên máy chủ: lấy commit mới nhất của main đã qua CI, build api + web, chờ worker rảnh, đóng băng backend,
# sao lưu CSDL, chụp hash dữ liệu, chạy bản mới rồi so lại hash; lệch thì hỏi tiếp tục hay rollback.
# Task Scheduler chạy mỗi 5 phút; không có gì mới thì thoát ngay. Hướng dẫn: docs/HUONG_DAN_CICD_VA_SAO_LUU.md mục 3.
#   powershell -NoProfile -ExecutionPolicy Bypass -File D:\MihoManager\deploy\deploy.ps1
#   ... deploy.ps1 -Force    # deploy lại dù không có commit mới, kể cả commit từng deploy hỏng
#   ... deploy.ps1 -Force -OnHashMismatch Continue   # chấp nhận bản mới dù hash dữ liệu lệch (đã xem log)
# Mặc định repo là thư mục cha của thư mục chứa script, log nằm cạnh repo (vd G:\MihoManager → G:\MihoManager-logs).
param(
    [string]$Repo = (Split-Path -Parent $PSScriptRoot),
    [string]$LogDir = "$Repo-logs",
    [string]$GithubRepo = '18lonely/Miho_Manager',
    [switch]$Force,
    # Hash lệch: Ask = hỏi (không ai trả lời trong $PromptMinutes phút hoặc không có console thì rollback).
    [ValidateSet('Ask', 'Continue', 'Rollback')][string]$OnHashMismatch = 'Ask',
    [int]$PromptMinutes = 15,
    # Còn worker chạy quá ngần này phút thì hoãn, lượt sau thử lại.
    [int]$WorkerWaitMinutes = 10,
    # Bảng không tính hash: bảng migration và bảng hệ thống tự ghi khi backend đóng băng (dịch vụ sao lưu, cảnh báo).
    [string[]]$HashExclude = @('_sqlx_migrations', 'backup_runs', 'notifications', 'notification_deliveries', 'tech_logs', 'mcp_query_logs')
)
# Không đặt ErrorActionPreference = Stop: PowerShell 5.1 coi stderr của docker / git là lỗi khi đầu ra bị chuyển hướng
# (vd chạy dưới runner). Lệnh ngoài kiểm bằng $LASTEXITCODE.
New-Item -ItemType Directory -Force $LogDir | Out-Null
$lock = Join-Path $LogDir 'deploy.lock'
$failedFile = Join-Path $LogDir 'failed-sha.txt'
$log = Join-Path $LogDir ("deploy-{0:yyyyMMdd}.log" -f (Get-Date))

# Write-Host (không phải Write-Output) để log không lẫn vào giá trị trả về của hàm.
function Write-Log($m) {
    $line = "[{0:yyyy-MM-dd HH:mm:ss}] {1}" -f (Get-Date), $m
    Add-Content -Path $log -Value $line -Encoding UTF8
    Write-Host $line
}
# SQL truyền qua stdin (PowerShell 5.1 làm hỏng dấu " lồng trong tham số của chương trình ngoài). Chỉ dùng ký tự ASCII trong SQL.
function Invoke-Sql($q) { $q | docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -N -B miho' }
function Stop-Deploy($m) { Write-Log "DỪNG: $m"; exit 1 }

# Worker đang làm việc: lượt sao lưu / kiểm tra khôi phục chưa xong, giao dịch CSDL mở quá 2 giây (API đang ghi chứng từ, import...).
function Get-Workers {
    Invoke-Sql "SELECT 'backup', id, status, COALESCE(restore_status, '-') FROM backup_runs
                 WHERE status IN ('QUEUED', 'RUNNING') OR restore_status IN ('QUEUED', 'RUNNING');
                SELECT 'trx', p.USER, TIMESTAMPDIFF(SECOND, t.trx_started, NOW()) FROM information_schema.INNODB_TRX t
                  JOIN performance_schema.processlist p ON p.ID = t.trx_mysql_thread_id
                 WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND t.trx_started < NOW() - INTERVAL 2 SECOND" | ForEach-Object {
        $f = $_ -split "`t"
        if ($f[0] -eq 'backup') { "sao lưu #$($f[1]): $($f[2]), kiểm tra khôi phục $($f[3])" }
        else { "giao dịch CSDL của $($f[1]) đã mở $($f[2]) giây" }
    }
}

function Get-MigrationCount { [int]"$(Invoke-Sql 'SELECT COUNT(*) FROM _sqlx_migrations WHERE success = 1')".Trim() }

# Hash dữ liệu từng bảng: số dòng + XOR của SHA-256 (64 bit đầu) từng dòng, chỉ trên các cột có trong $Cols.
# Lần sau truyền lại $Cols của lần trước: migration thêm bảng / cột không làm lệch hash, còn sửa / xoá dữ liệu cũ thì có.
function Get-DataSnapshot($Cols) {
    if (-not $Cols) {
        $Cols = [ordered]@{}
        Invoke-Sql "SET SESSION group_concat_max_len = 1000000;
            SELECT c.TABLE_NAME, GROUP_CONCAT(c.COLUMN_NAME ORDER BY c.ORDINAL_POSITION) FROM information_schema.COLUMNS c
              JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
             WHERE c.TABLE_SCHEMA = 'miho' AND t.TABLE_TYPE = 'BASE TABLE' GROUP BY c.TABLE_NAME ORDER BY c.TABLE_NAME" |
            ForEach-Object { $t, $c = $_ -split "`t"; if ($t -notin $HashExclude) { $Cols[$t] = $c -split ',' } }
    }
    $have = @{}
    Invoke-Sql "SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'miho'" |
        ForEach-Object { $have[$_] = $true }
    $rows = [ordered]@{}
    $sql = foreach ($t in $Cols.Keys) {
        if ($Cols[$t] | Where-Object { -not $have["$t.$_"] }) { $rows[$t] = 'mất bảng / cột'; continue }
        $expr = ($Cols[$t] | ForEach-Object { "COALESCE(HEX(CAST(``$_`` AS BINARY)), 'N')" }) -join ', '
        "SELECT '$t', COUNT(*), COALESCE(BIT_XOR(CAST(CONV(LEFT(SHA2(CONCAT_WS('|', $expr), 256), 16), 16, 10) AS UNSIGNED)), 0) FROM ``$t``;"
    }
    if ($sql) {
        Invoke-Sql ($sql -join "`n") | ForEach-Object { $t, $n, $h = $_ -split "`t"; $rows[$t] = "$n dòng #$h" }
    }
    foreach ($t in $Cols.Keys) { if (-not $rows.Contains($t)) { $rows[$t] = 'không đọc được' } }
    [pscustomobject]@{ Cols = $Cols; Rows = $rows; Migrations = Get-MigrationCount }
}

function Compare-Snapshot($a, $b) {
    foreach ($t in $a.Rows.Keys) {
        if ($a.Rows[$t] -ne $b.Rows[$t]) { "${t}: trước $($a.Rows[$t]), sau $($b.Rows[$t])" }
    }
}

# Health check thẳng vào container api (web còn tắt nên người dùng chưa vào được). API chạy migration khi khởi động: chờ tối đa 3 phút.
function Test-ApiHealth {
    for ($i = 0; $i -lt 36; $i++) {
        Start-Sleep -Seconds 5
        docker compose exec -T api curl -fs http://127.0.0.1:8000/api/v1/health *> $null
        if ($LASTEXITCODE -eq 0) { return $true }
    }
    $false
}

# Bỏ bản vừa build: code và image về bản đang chạy trước khi deploy.
function Undo-Build {
    git -C $Repo checkout --quiet --detach $current
    docker tag miho-api:prev miho-api:latest
    docker tag miho-web:prev miho-web:latest
}

function Open-Backend {
    docker compose up -d api web | Out-Host
    $script:frozen = $false
    Write-Log 'Đã mở lại backend'
}

# Hỏi tiếp tục hay rollback, có hạn giờ; không có console (Task Scheduler chạy ẩn, runner) thì rollback.
function Read-Choice {
    if ($OnHashMismatch -ne 'Ask') { return $OnHashMismatch }
    try {
        if (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) { throw 'không có console' }
        Write-Host "Hash dữ liệu lệch (xem các bảng ở trên). Backend đang đóng băng."
        Write-Host "Nhấn T để TIẾP TỤC dùng bản mới, R để ROLLBACK về $current (tự rollback sau $PromptMinutes phút):"
        $deadline = (Get-Date).AddMinutes($PromptMinutes)
        while ((Get-Date) -lt $deadline) {
            if ([Console]::KeyAvailable) {
                switch ([Console]::ReadKey($true).KeyChar.ToString().ToUpper()) {
                    'T' { return 'Continue' }
                    'R' { return 'Rollback' }
                }
            }
            Start-Sleep -Milliseconds 200
        }
        Write-Log "Không có trả lời sau $PromptMinutes phút"
    } catch {
        Write-Log "Không hỏi được người vận hành ($_)"
    }
    'Rollback'
}

# Rollback: image + code cũ; CSDL khôi phục từ bản sao trước deploy nếu migration đã chạy hoặc dữ liệu lệch.
# Backend đóng băng từ trước lúc sao lưu nên khôi phục không làm mất dữ liệu người dùng.
function Restore-Previous {
    Write-Log "Rollback về $current"
    docker compose stop -t 60 api | Out-Host
    Undo-Build
    $now = Get-DataSnapshot $before.Cols
    if ($now.Migrations -ne $before.Migrations -or @(Compare-Snapshot $before $now).Count) {
        Write-Log "Khôi phục CSDL từ bản sao #$runId ($backupFile)"
        "miho`nKHOI PHUC`n" | docker compose exec -T backup restore.sh $backupFile | Out-Host
        if ($LASTEXITCODE -ne 0) {
            $script:keepFrozen = $true
            Stop-Deploy "khôi phục CSDL lỗi; backend vẫn đóng băng. Làm tay theo mục 4.3 của docs/HUONG_DAN_CICD_VA_SAO_LUU.md (bản sao #$runId)"
        }
        # Bản dump chụp lúc lượt sao lưu còn RUNNING: ghi lại kết quả cho lượt đó.
        Invoke-Sql "UPDATE backup_runs SET status = 'SUCCESS', finished_at = UTC_TIMESTAMP(3), sha256 = '$backupSha',
                    location = '$backupFile' WHERE id = $runId" | Out-Null
    }
    docker compose up -d api | Out-Host
    if (-not (Test-ApiHealth)) {
        $script:keepFrozen = $true
        Stop-Deploy "bản cũ $current không qua health check sau rollback; backend vẫn đóng băng, cần xử lý tay"
    }
    $diff = @(Compare-Snapshot $before (Get-DataSnapshot $before.Cols))
    if ($diff.Count) {
        $diff | ForEach-Object { Write-Log "  $_" }
        $script:keepFrozen = $true
        Stop-Deploy 'hash dữ liệu sau rollback vẫn lệch bản trước deploy; backend vẫn đóng băng, cần xử lý tay'
    }
    Write-Log "Hash dữ liệu sau rollback khớp bản trước deploy"
    Open-Backend
}

$frozen = $false
$keepFrozen = $false

# Một lượt tại một thời điểm; khoá bỏ lại quá 2 giờ (máy tắt giữa chừng) thì bỏ qua.
if ((Test-Path $lock) -and (Get-Item $lock).LastWriteTime -gt (Get-Date).AddHours(-2)) { exit 0 }
New-Item -ItemType File -Force $lock | Out-Null
try {
    Set-Location $Repo

    # 1. Commit mới nhất trên main có lượt CI thành công
    $api = "https://api.github.com/repos/$GithubRepo/actions/workflows/ci.yml/runs?branch=main&status=success&event=push&per_page=1"
    try {
        $runs = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'miho-deploy' } -TimeoutSec 30 -ErrorAction Stop
    } catch {
        exit 0 # mất mạng / GitHub lỗi: thử lại lượt sau
    }
    if (-not $runs.workflow_runs) { exit 0 }
    $target = $runs.workflow_runs[0].head_sha
    $current = (git rev-parse HEAD).Trim()
    if (-not $Force) {
        if ($target -eq $current) { exit 0 }
        # Commit đã deploy hỏng thì không thử lại mỗi 5 phút; chờ commit mới hoặc -Force.
        if ((Test-Path $failedFile) -and (Get-Content $failedFile -TotalCount 1) -eq $target) { exit 0 }
        # Tránh khung giờ sao lưu: 02:xx dump hằng ngày, phút 28-35 sao binlog.
        $now = Get-Date
        if ($now.Hour -eq 2 -or $now.Minute -in 28..35) { exit 0 }
    }
    if (git status --porcelain --untracked-files=no) { Stop-Deploy 'thư mục mã nguồn có sửa tay (git status)' }

    Write-Log "Deploy $current -> $target"
    git fetch --quiet origin main
    if ($LASTEXITCODE -ne 0) { Stop-Deploy 'git fetch lỗi' }
    Set-Location "$Repo\deploy"

    # 2. Build bản mới trong lúc bản cũ vẫn phục vụ; giữ image đang chạy để quay lại
    docker tag miho-api:latest miho-api:prev
    docker tag miho-web:latest miho-web:prev
    git -C $Repo checkout --quiet --detach $target
    if ($LASTEXITCODE -ne 0) { Stop-Deploy "git checkout $target lỗi" }
    docker compose build api web
    if ($LASTEXITCODE -ne 0) {
        Undo-Build
        Set-Content -Path $failedFile -Value $target
        Stop-Deploy "build $target lỗi, vẫn chạy bản cũ $current"
    }

    # 3. Chờ worker xong việc; quá $WorkerWaitMinutes phút thì hoãn sang lượt sau
    $deadline = (Get-Date).AddMinutes($WorkerWaitMinutes)
    $logged = $false
    while ($busy = @(Get-Workers)) {
        if ((Get-Date) -gt $deadline) {
            Undo-Build
            Write-Log "Hoãn deploy, worker vẫn chạy sau $WorkerWaitMinutes phút: $($busy -join '; ')"
            exit 0
        }
        if (-not $logged) { Write-Log "Chờ worker: $($busy -join '; ')"; $logged = $true }
        Start-Sleep -Seconds 15
    }

    # 4. Đóng băng backend: tắt web (chặn người dùng) rồi api (chờ request dở tối đa 60 giây)
    $frozen = $true
    docker compose stop -t 60 web api | Out-Host
    Write-Log 'Đã đóng băng backend (dừng web, api)'
    if ($busy = @(Get-Workers)) {
        Undo-Build
        Open-Backend
        Stop-Deploy "còn worker sau khi dừng api: $($busy -join '; ')"
    }

    # 5. Sao lưu CSDL (qua dịch vụ backup, giống nút "Sao lưu ngay") và kiểm sha256 của file sao lưu
    $runId = "$(Invoke-Sql "INSERT INTO backup_runs (trigger_type, started_at, status) VALUES ('MANUAL', UTC_TIMESTAMP(3), 'QUEUED'); SELECT LAST_INSERT_ID();" | Select-Object -Last 1)".Trim()
    if ($runId -notmatch '^\d+$') { Undo-Build; Open-Backend; Stop-Deploy 'không tạo được lượt sao lưu (MySQL có chạy không?)' }
    $status = 'QUEUED'
    for ($i = 0; $i -lt 120 -and $status -in 'QUEUED', 'RUNNING'; $i++) {
        Start-Sleep -Seconds 10
        $status = "$(Invoke-Sql "SELECT status FROM backup_runs WHERE id = $runId")".Trim()
    }
    if ($status -ne 'SUCCESS') { Undo-Build; Open-Backend; Stop-Deploy "sao lưu trước deploy #$runId = $status" }
    $backupSha, $backupFile = "$(Invoke-Sql "SELECT sha256, location FROM backup_runs WHERE id = $runId")".Trim() -split "`t"
    $fileSha = "$(docker compose exec -T backup sha256sum $backupFile)".Trim() -split '\s+' | Select-Object -First 1
    if (-not $backupSha -or $fileSha -ne $backupSha) {
        Undo-Build; Open-Backend
        Stop-Deploy "sha256 file sao lưu #$runId ($backupFile) không khớp: ghi nhận $backupSha, thực tế $fileSha"
    }
    Write-Log "Đã sao lưu #$runId ($backupFile, sha256 $backupSha)"

    # 6. Hash dữ liệu trước khi cập nhật
    $before = Get-DataSnapshot
    $unread = @($before.Rows.Keys | Where-Object { $before.Rows[$_] -notmatch ' dòng #' })
    if ($unread.Count) { Undo-Build; Open-Backend; Stop-Deploy "không tính được hash bảng: $($unread -join ', ')" }
    $hashFile = Join-Path $LogDir ("hash-{0:yyyyMMdd-HHmmss}-{1}.tsv" -f (Get-Date), $target.Substring(0, 7))
    $before.Rows.GetEnumerator() | ForEach-Object { "$($_.Key)`t$($_.Value)" } | Set-Content -Path $hashFile -Encoding UTF8
    Write-Log "Hash dữ liệu trước cập nhật: $((Get-FileHash $hashFile -Algorithm SHA256).Hash) ($($before.Rows.Count) bảng, $($before.Migrations) migration, $hashFile)"

    # 7. Chạy bản mới, web vẫn tắt
    docker compose up -d api | Out-Host
    if (-not (Test-ApiHealth)) {
        Set-Content -Path $failedFile -Value $target
        Write-Log "LỖI: health check không đạt sau deploy $target"
        Restore-Previous
        exit 1
    }

    # 8. So hash dữ liệu sau cập nhật
    $after = Get-DataSnapshot $before.Cols
    $diff = @(Compare-Snapshot $before $after)
    Write-Log "Bản mới chạy $($after.Migrations - $before.Migrations) migration mới"
    if (-not $diff.Count) {
        Write-Log 'Hash dữ liệu sau cập nhật khớp bản trước'
    } else {
        Write-Log "Hash dữ liệu lệch ở $($diff.Count) bảng:"
        $diff | ForEach-Object { Write-Log "  $_" }
        $choice = Read-Choice
        if ($choice -eq 'Rollback') {
            Set-Content -Path $failedFile -Value $target
            Restore-Previous
            Write-Log "Đã rollback. Chấp nhận bản $target sau khi xem lệch: deploy.ps1 -Force -OnHashMismatch Continue"
            exit 1
        }
        Write-Log 'Người vận hành chọn tiếp tục dùng bản mới dù hash lệch'
    }
    Open-Backend
    Remove-Item $failedFile -ErrorAction SilentlyContinue
    Write-Log "OK: đang chạy $target"
    exit 0
} finally {
    # Thoát giữa chừng (lỗi bất ngờ, Ctrl+C) khi đang đóng băng: mở lại để không bỏ hệ thống tắt, trừ khi đã cố ý giữ đóng băng.
    if ($frozen -and -not $keepFrozen) {
        Set-Location "$Repo\deploy"
        Write-Log 'CẢNH BÁO: thoát khi backend đang đóng băng, mở lại api + web'
        docker compose up -d api web | Out-Host
    }
    Remove-Item $lock -ErrorAction SilentlyContinue
}
