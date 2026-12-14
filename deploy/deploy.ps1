# Deploy Miho trên máy chủ: lấy commit mới nhất của main đã qua CI, sao lưu CSDL, build lại api + web, kiểm health.
# Task Scheduler chạy mỗi 5 phút; không có gì mới thì thoát ngay. Hướng dẫn: docs/HUONG_DAN_CICD_VA_SAO_LUU.md mục 3.
#   powershell -NoProfile -ExecutionPolicy Bypass -File D:\MihoManager\deploy\deploy.ps1
#   ... deploy.ps1 -Force    # deploy lại dù không có commit mới, kể cả commit từng deploy hỏng
# Mặc định repo là thư mục cha của thư mục chứa script, log nằm cạnh repo (vd G:\MihoManager → G:\MihoManager-logs).
param(
    [string]$Repo = (Split-Path -Parent $PSScriptRoot),
    [string]$LogDir = "$Repo-logs",
    [string]$GithubRepo = '18lonely/Miho_Manager',
    [switch]$Force
)
# Không đặt ErrorActionPreference = Stop: PowerShell 5.1 coi stderr của docker / git là lỗi khi đầu ra bị chuyển hướng
# (vd chạy dưới runner). Lệnh ngoài kiểm bằng $LASTEXITCODE.
New-Item -ItemType Directory -Force $LogDir | Out-Null
$lock = Join-Path $LogDir 'deploy.lock'
$failedFile = Join-Path $LogDir 'failed-sha.txt'
$log = Join-Path $LogDir ("deploy-{0:yyyyMMdd}.log" -f (Get-Date))

function Write-Log($m) {
    $line = "[{0:yyyy-MM-dd HH:mm:ss}] {1}" -f (Get-Date), $m
    Add-Content -Path $log -Value $line -Encoding UTF8
    Write-Output $line
}
# SQL truyền qua stdin (PowerShell 5.1 làm hỏng dấu " lồng trong tham số của chương trình ngoài).
function Invoke-Sql($q) { $q | docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -N -B miho' }
function Stop-Deploy($m) { Write-Log "DỪNG: $m"; exit 1 }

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
        # Tránh khung giờ sao lưu: 01:xx dump hằng ngày, phút 28-35 sao binlog.
        $now = Get-Date
        if ($now.Hour -eq 1 -or $now.Minute -in 28..35) { exit 0 }
    }
    if (git status --porcelain --untracked-files=no) { Stop-Deploy 'thư mục mã nguồn có sửa tay (git status)' }

    Write-Log "Deploy $current -> $target"
    git fetch --quiet origin main
    if ($LASTEXITCODE -ne 0) { Stop-Deploy 'git fetch lỗi' }
    $migrationsChanged = [bool](git diff --name-only $current $target -- backend/migrations)

    # 2. Sao lưu CSDL trước khi deploy (qua dịch vụ backup, giống nút "Sao lưu ngay")
    Set-Location "$Repo\deploy"
    $runId = "$(Invoke-Sql "INSERT INTO backup_runs (trigger_type, started_at, status) VALUES ('MANUAL', UTC_TIMESTAMP(3), 'QUEUED'); SELECT LAST_INSERT_ID();" | Select-Object -Last 1)".Trim()
    if ($runId -notmatch '^\d+$') { Stop-Deploy 'không tạo được lượt sao lưu (MySQL có chạy không?)' }
    $status = 'QUEUED'
    for ($i = 0; $i -lt 120 -and $status -in 'QUEUED', 'RUNNING'; $i++) {
        Start-Sleep -Seconds 10
        $status = "$(Invoke-Sql "SELECT status FROM backup_runs WHERE id = $runId")".Trim()
    }
    if ($status -ne 'SUCCESS') { Stop-Deploy "sao lưu trước deploy #$runId = $status" }
    Write-Log "Đã sao lưu #$runId"

    # 3. Giữ image đang chạy để quay lại nhanh, rồi lấy code mới và build
    docker tag miho-api:latest miho-api:prev
    docker tag miho-web:latest miho-web:prev
    git -C $Repo checkout --quiet --detach $target
    if ($LASTEXITCODE -ne 0) { Stop-Deploy "git checkout $target lỗi" }
    docker compose build api web
    if ($LASTEXITCODE -ne 0) {
        git -C $Repo checkout --quiet --detach $current
        Set-Content -Path $failedFile -Value $target
        Stop-Deploy "build $target lỗi, vẫn chạy bản cũ $current"
    }
    docker compose up -d api web

    # 4. Health check (API tự chạy migration khi khởi động nên chờ tối đa 3 phút)
    $port = (Select-String -Path .env -Pattern '^WEB_PORT=(\d+)').Matches | ForEach-Object { $_.Groups[1].Value }
    if (-not $port) { $port = 8080 }
    $ok = $false
    for ($i = 0; $i -lt 36 -and -not $ok; $i++) {
        Start-Sleep -Seconds 5
        try { $ok = (Invoke-WebRequest "http://127.0.0.1:$port/api/v1/health" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch {}
    }
    if ($ok) {
        Remove-Item $failedFile -ErrorAction SilentlyContinue
        Write-Log "OK: đang chạy $target"
        exit 0
    }

    # 5. Hỏng: quay lại image cũ nếu bản mới không có migration
    Set-Content -Path $failedFile -Value $target
    Write-Log "LỖI: health check không đạt sau deploy $target"
    if (-not $migrationsChanged) {
        docker tag miho-api:prev miho-api:latest
        docker tag miho-web:prev miho-web:latest
        git -C $Repo checkout --quiet --detach $current
        docker compose up -d api web
        Write-Log "Đã quay lại $current"
    } else {
        Write-Log "Bản mới có migration: KHÔNG tự quay lại. Xem mục 4.3 của docs/HUONG_DAN_CICD_VA_SAO_LUU.md (khôi phục từ bản sao #$runId)."
    }
    exit 1
} finally {
    Remove-Item $lock -ErrorAction SilentlyContinue
}
