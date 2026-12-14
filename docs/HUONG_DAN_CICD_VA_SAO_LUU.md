# Hướng dẫn CI/CD trên máy chủ và cập nhật sao lưu

Tài liệu cho người vận hành máy chủ Miho (Windows 11 + Docker Desktop WSL2, truy cập từ ngoài chỉ qua Cloudflare Tunnel). Nội dung bám theo cấu trúc hiện có: `deploy/docker-compose.yml`, service `backup` (`deploy/backup/backup.sh`, `restore.sh`), migration tự chạy khi API khởi động.

> Repo `18lonely/Miho_Manager` hiện đang **public**. Điều này quyết định cách làm CD ở mục 3, nên đọc mục 1 trước.

---

## 1. Tổng quan và quyết định chính

| Phần | Chạy ở đâu | Việc |
|---|---|---|
| **CI** | GitHub Actions, runner của GitHub (`ubuntu-latest`) | `cargo fmt --check`, `cargo clippy`, `cargo test`, `npm run build` (kiểm kiểu) trên mọi push / PR |
| **CD** | Chính máy chủ, Task Scheduler chạy `deploy/deploy.ps1` mỗi 5 phút | Thấy commit mới trên `main` **đã qua CI** → build `api`, `web` → chờ worker rảnh → đóng băng backend → sao lưu CSDL → hash dữ liệu → chạy bản mới → kiểm health, so hash → mở lại / rollback |

**Vì sao máy chủ tự kéo (pull) thay vì GitHub đẩy (push) xuống:**

- Máy chủ không publish cổng nào ra ngoài, chỉ có Cloudflare Tunnel; GitHub không SSH vào được, và cũng không nên mở.
- Cách "chuẩn" còn lại là cài **self-hosted runner** trên máy chủ. GitHub khuyến cáo **không dùng self-hosted runner cho repo public**: ai cũng mở PR từ fork được, và workflow viết sai một chút là code lạ chạy trên máy chủ chứa CSDL thật và `deploy/.env`.
- Pull-based chỉ cần máy chủ gọi ra ngoài (GitHub API + `git fetch`), không cần token khi repo public, không có gì từ ngoài chạy được trên máy chủ.

Nếu sau này chuyển repo sang **private**, có thể dùng self-hosted runner (mục 3.5).

---

## 2. CI: GitHub Actions

File [.github/workflows/ci.yml](../.github/workflows/ci.yml) có 3 job: `backend` (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), `frontend` (`npm ci`, `npm run build`), và `docker` (build thử 2 Dockerfile, chạy sau khi 2 job kia qua).

Ghi chú:

- Test backend hiện là unit test thuần, không cần MySQL nên chạy thẳng trên runner.
- Format và clippy **chặn**: code lệch format hoặc có một cảnh báo clippy là CI đỏ, máy chủ không deploy. Trước khi push, chạy trong `backend`: `cargo fmt` rồi `cargo clippy --all-targets -- -D warnings`. Cấu hình: `backend/rustfmt.toml` (dòng tối đa 120 ký tự) và `backend/clippy.toml` (nâng ngưỡng "very complex type" cho kiểu tuple cột của `sqlx::query_as`).
- Test giao diện Playwright (`npm run e2e`) cần stack `miho-e2e` riêng nên **không** đưa vào CI; vẫn chạy tay theo mục 17 của [KICH_BAN_KIEM_THU_E2E.md](KICH_BAN_KIEM_THU_E2E.md) trước các đợt phát hành lớn.

**Bảo vệ nhánh `main`** (không bắt buộc):

- Đang push thẳng lên `main` như hiện nay thì **không cần** bật gì: script CD (mục 3) chỉ deploy commit có lượt CI **thành công**, commit làm đỏ CI đơn giản là không được deploy.
- Khi chuyển sang làm qua pull request: GitHub → Settings → Branches → Add rule cho `main` → Require status checks to pass, chọn `backend`, `frontend`, `docker`. Rule này chặn luôn việc push thẳng lên `main`.

---

## 3. CD: máy chủ tự kéo và deploy

### 3.1 Chuẩn bị một lần trên máy chủ

1. Mã nguồn đã clone sẵn ở một thư mục cố định, ví dụ `D:\MihoManager` (đây là thư mục đang chứa `deploy\.env` và `deploy\backup\rclone\rclone.conf`; cả hai nằm trong `.gitignore` nên `git pull` không đụng tới).
2. Thư mục đó phải **sạch** (không sửa tay file nào được git theo dõi). Kiểm: `git -C D:\MihoManager status --porcelain` không ra gì. Sửa cấu hình thì sửa trong `deploy\.env`, không sửa `docker-compose.yml` trên máy chủ.
3. Tạo thư mục log: `New-Item -ItemType Directory -Force D:\MihoManager-logs`.

### 3.2 Script `deploy/deploy.ps1`

File [deploy/deploy.ps1](../deploy/deploy.ps1) nằm trong repo, nên máy chủ nhận bản mới của chính nó qua lần deploy. Tham số đầu file: `-Repo` (mặc định: thư mục repo chứa chính script, vd `D:\MihoManager`), `-LogDir` (mặc định: cạnh repo, thêm hậu tố `-logs`, vd `D:\MihoManager-logs`, tự tạo), `-Force`, `-OnHashMismatch` (`Ask` mặc định / `Continue` / `Rollback`), `-PromptMinutes` (15), `-WorkerWaitMinutes` (10), `-HashExclude` (bảng không tính hash).

File lưu UTF-8 **có BOM**: PowerShell 5.1 đọc file không BOM theo mã ANSI, làm hỏng chữ tiếng Việt trong log. Sửa file bằng editor thì giữ nguyên mã hoá này.

Những gì script làm và không làm:

- **Chỉ deploy `api` và `web`.** `mysql`, `redis`, `minio`, `clamav`, `backup` không bị khởi động lại; đổi chúng là việc làm tay (mục 3.4 và 4.2).
- **Build trước, đóng băng sau.** Image mới được build trong lúc bản cũ vẫn phục vụ; hệ thống chỉ ngừng từ lúc đóng băng tới lúc so hash xong (thường vài phút).
- **Chờ worker rảnh**: không đóng băng khi dịch vụ sao lưu còn lượt QUEUED / RUNNING (sao lưu hoặc kiểm tra khôi phục) hay còn giao dịch CSDL mở quá 2 giây (API đang ghi chứng từ, import). Quá 10 phút vẫn bận thì hoãn, lượt 5 phút sau thử lại.
- **Đóng băng backend**: dừng `web` (người dùng không vào được) rồi `api` (chờ request dở tối đa 60 giây). Từ đây tới khi mở lại không ai ghi được dữ liệu, nên bản sao lưu và hash đúng với trạng thái trước cập nhật.
- **Sao lưu trước mỗi lần deploy**, chờ tới khi xong mới đi tiếp, rồi kiểm sha256 của file sao lưu khớp với `backup_runs.sha256`. Lượt này hiện trên màn Sao lưu với loại "Chạy tay", không có người bấm. Sao lưu lỗi thì mở lại bản cũ và không deploy.
- **Hash dữ liệu**: mỗi bảng tính số dòng + hash các dòng trên những cột đang có, lưu vào `hash-YYYYMMDD-HHMMSS-<sha>.tsv` trong thư mục log. Bản mới chạy (web vẫn tắt, health check gọi thẳng vào container `api`), rồi tính lại hash trên đúng các cột cũ: migration chỉ thêm bảng / cột thì không lệch; sửa, xoá dữ liệu cũ, đổi kiểu cột, thêm dòng vào bảng cũ (vd quyền mới trong `permissions`) thì lệch. Bỏ qua `_sqlx_migrations`, `backup_runs`, `notifications`, `notification_deliveries`, `tech_logs`, `mcp_query_logs` vì hệ thống tự ghi trong lúc đóng băng.
- **Hash lệch thì hỏi**: log liệt kê bảng lệch, cửa sổ PowerShell hỏi `T` (tiếp tục dùng bản mới) hay `R` (rollback). Không ai trả lời trong 15 phút, hoặc script chạy không có console (task chạy ẩn, runner), thì **rollback**. Đã xem chỗ lệch và muốn nhận bản đó: `deploy.ps1 -Force -OnHashMismatch Continue`.
- **Rollback** (hash lệch và chọn rollback, hoặc health check không đạt): image + code về bản cũ; nếu migration đã chạy hoặc dữ liệu lệch thì khôi phục CSDL từ bản sao vừa tạo (tự trả lời 2 bước xác nhận của `restore.sh`), rồi so hash lần nữa, khớp thì mở lại. Khôi phục lỗi / bản cũ không lên / hash vẫn lệch thì **giữ đóng băng** và ghi `DỪNG` vào log, xử lý tay theo mục 4.3. Backend đóng băng từ trước lúc sao lưu nên khôi phục không làm mất dữ liệu người dùng.
- **Né khung giờ sao lưu**: không deploy lúc 02:xx (dump hằng ngày) và phút 28–35 (sao binlog), vì khởi động lại đúng lúc đó có thể làm lượt sao lưu thất bại.
- **Commit deploy hỏng không bị thử lại mỗi 5 phút**: SHA được ghi vào `failed-sha.txt` trong thư mục log; script bỏ qua commit đó cho tới khi có commit mới qua CI, hoặc chạy tay với `-Force`.
- Máy chủ ở trạng thái `detached HEAD` tại đúng commit đã deploy; đó là chủ ý. Xem đang chạy bản nào: `git -C D:\MihoManager log -1 --oneline`.

### 3.3 Lên lịch bằng Task Scheduler

Chạy PowerShell **với tài khoản Windows đang chạy Docker Desktop** (Docker Desktop chạy theo người dùng; tài khoản khác hoặc SYSTEM sẽ không gọi được `docker`):

```powershell
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument '-NoProfile -ExecutionPolicy Bypass -File D:\MihoManager\deploy\deploy.ps1'
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'Miho Deploy' -Action $action -Trigger $trigger -Settings $settings `
  -User $env:USERNAME -RunLevel Limited
```

- Một lượt có thể kéo dài: build + chờ worker (10 phút) + sao lưu + chờ trả lời (15 phút). Giới hạn 2 giờ để Task Scheduler không giết script khi đang đóng băng. Task đã đăng ký với 50 phút thì sửa: `$t = Get-ScheduledTask 'Miho Deploy'; $t.Settings.ExecutionTimeLimit = 'PT2H'; Set-ScheduledTask -InputObject $t`.
- Task chạy theo người dùng đang đăng nhập nên cửa sổ PowerShell hiện lên; câu hỏi tiếp tục / rollback hiện trong cửa sổ đó.
- Thử chạy ngay: `Start-ScheduledTask 'Miho Deploy'`, rồi xem `D:\MihoManager-logs\deploy-YYYYMMDD.log`.
- Tạm dừng CD (ví dụ trước kỳ khoá sổ): `Disable-ScheduledTask 'Miho Deploy'`; bật lại bằng `Enable-ScheduledTask`.
- Deploy lại bản hiện tại (sau khi sửa `.env`): `powershell -File D:\MihoManager\deploy\deploy.ps1 -Force`.
- Máy chủ phải tự đăng nhập tài khoản này sau khi khởi động lại và Docker Desktop bật "Start Docker Desktop when you sign in", nếu không cả hệ thống lẫn CD đều không chạy.

### 3.4 Thay đổi không đi qua CD

| Thay đổi | Cách làm |
|---|---|
| Sửa `deploy/.env` | Sửa trên máy chủ, rồi `docker compose up -d` (compose tự tạo lại service có biến đổi) |
| Sửa `deploy/nginx/default.conf` | Đi qua CD bình thường (file mount vào `web`), nhưng nginx chỉ đọc lại khi container tạo lại: thêm `docker compose up -d --force-recreate web` |
| Đổi image / tham số `mysql`, `redis`, `minio` trong compose | Làm tay ngoài giờ bán hàng, sao lưu trước, `docker compose up -d <service>` |
| Sửa `deploy/backup/*` | Mục 4.2 |
| Cập nhật image nền (bản vá bảo mật `mysql:8.4`, `redis:7-alpine`, `clamav`) | `docker compose pull mysql redis clamav` rồi `docker compose up -d`, mỗi tháng một lần, sau một lượt sao lưu |

### 3.5 Nếu chuyển repo sang private: self-hosted runner

Khi repo private, có thể thay Task Scheduler bằng runner để deploy chạy ngay khi CI xong và log nằm trên GitHub:

1. GitHub → Settings → Actions → Runners → New self-hosted runner (Windows x64), làm theo lệnh hiện ra; lúc `config.cmd` chọn chạy dạng service **dưới tài khoản đang chạy Docker Desktop**, gắn label `miho-prod`.
2. Thêm job vào cuối `ci.yml`:

```yaml
  deploy:
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    needs: [docker]
    runs-on: [self-hosted, miho-prod]
    environment: production   # Settings → Environments: bật Required reviewers nếu muốn bấm duyệt trước khi deploy
    concurrency: deploy-prod
    steps:
      - shell: powershell
        run: powershell -NoProfile -ExecutionPolicy Bypass -File D:\MihoManager\deploy\deploy.ps1
```

Job này không `checkout` vào thư mục runner mà gọi script trong `D:\MihoManager`, để giữ `deploy\.env`, `rclone.conf` và các volume ở chỗ cũ. Script vẫn tự lấy commit đã qua CI qua API; với repo private cần thêm header `Authorization: Bearer <token>` (fine-grained token chỉ quyền Actions: read, lưu trong biến môi trường của tài khoản chạy runner) hoặc sửa script nhận SHA từ `${{ github.sha }}`. Khi đó tắt task `Miho Deploy`.

---

## 4. Sao lưu: hiện trạng và cách cập nhật

### 4.1 Hiện trạng (đã chạy trên máy chủ từ 09/12)

| Nội dung | Chi tiết |
|---|---|
| Dump CSDL | Theo `backup_jobs.cron` (mặc định 02:00 giờ VN), `mysqldump --single-transaction` → gzip → AES-256, lưu volume `backups` ở `/backups/db`, giữ theo `retention_days` (mặc định 7) |
| Binlog | Phút 30 mỗi giờ: `FLUSH BINARY LOGS`, sao binlog đã đóng vào `/backups/binlog`, giữ 8 ngày → khôi phục theo thời điểm |
| Kiểm tra khôi phục | 03:00 Chủ nhật nạp bản mới nhất vào CSDL tạm `miho_restore_check`, so số bảng |
| Google Drive | **Chưa bật** (`BACKUP_REMOTE` trống): bản sao chỉ nằm trên chính máy chủ |
| Cảnh báo | Thông báo trong app khi sao lưu lỗi, quá 26 giờ không có bản sao, ổ đĩa trống < 20% |
| File MinIO (ảnh, đính kèm) | Chỉ được sao khi bật Google Drive (`rclone sync` bucket `miho` lên `$BACKUP_REMOTE/files`) |

Rủi ro lớn nhất hiện nay: hỏng ổ đĩa / mất máy chủ là mất cả CSDL lẫn bản sao, và ảnh sản phẩm chưa có bản sao nào. Việc 4.4 nên làm sớm nhất.

### 4.2 Cập nhật service `backup` khi sửa `backup.sh`, `restore.sh`, Dockerfile

CD không đụng tới service này. Sau khi code mới đã nằm trên máy chủ (CD đã chạy, hoặc `git pull`):

```powershell
cd D:\MihoManager\deploy

# 1. Không có lượt nào đang chạy (kết quả phải rỗng)
"SELECT id, status, restore_status FROM backup_runs WHERE status IN ('QUEUED','RUNNING') OR restore_status IN ('QUEUED','RUNNING')" |
  docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -N -B miho'

# 2. Build và tạo lại riêng service backup (tránh 02:xx và phút 28-35)
docker compose up -d --build backup

# 3. Xem log khởi động: phải có dòng "Dịch vụ sao lưu đã chạy. Drive: ..."
docker compose logs --tail 20 backup
```

Rồi vào màn **Sao lưu** bấm "Sao lưu ngay" và "Kiểm tra khôi phục" trên bản vừa tạo; cả hai phải ra Thành công.

Nếu tạo lại container lúc đang chạy, lượt dở dang bị đánh dấu FAILED kèm lý do "Dịch vụ sao lưu khởi động lại khi đang chạy"; không mất dữ liệu, chỉ cần chạy lại.

### 4.3 Sao lưu và khôi phục khi deploy có migration

- Script CD đã sao lưu ngay trước khi deploy; số lượt nằm trong log (`Đã sao lưu #123`) và trên màn Sao lưu.
- Script tự rollback và khôi phục CSDL (mục 3.2). Các bước dưới đây dùng khi script dừng mà vẫn giữ đóng băng (log có `DỪNG ... backend vẫn đóng băng`), hoặc khi cần quay lại bản cũ sau khi đã chọn tiếp tục:

```powershell
cd D:\MihoManager\deploy
docker compose stop api
# Lấy tên file của lượt sao lưu trước deploy (cột location), ví dụ #123
"SELECT location FROM backup_runs WHERE id = 123" |
  docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -N -B miho'
# Quay code và image về bản cũ
git -C D:\MihoManager checkout --detach <SHA_CŨ_TRONG_LOG>
docker tag miho-api:prev miho-api:latest
docker tag miho-web:prev miho-web:latest
# Khôi phục CSDL (hỏi xác nhận 2 bước: gõ "miho", rồi "KHOI PHUC")
docker compose exec -it backup restore.sh /backups/db/miho-YYYYMMDD-HHMMSS.sql.gz.enc
docker compose up -d api web
```

  Mọi chứng từ nhập sau thời điểm sao lưu sẽ mất. Nếu người dùng đã nhập dữ liệu trên bản mới, cân nhắc sửa tiến (commit bản vá, để CD deploy) thay vì khôi phục.
- Thử trước một bản sao vào CSDL khác cho chắc, không đụng `miho`: `restore.sh FILE --db miho_xem`.
- Khôi phục tới một thời điểm (bản dump + binlog): `restore.sh FILE --until '2026-12-13 15:30:00'` (giờ VN).

### 4.4 Bật đẩy lên Google Drive

1. Tạo cấu hình rclone (chạy trên máy chủ, cần trình duyệt để cấp quyền Google):

```powershell
cd D:\MihoManager\deploy
docker compose run --rm --entrypoint rclone backup config
#  n (new remote) → name: gdrive → storage: drive → client_id/secret: để trống
#  scope: 3 (drive.file: rclone chỉ thấy file do nó tạo) → root_folder_id: ID thư mục Drive (phần cuối link thư mục) hoặc để trống
#  Use web browser to automatically authenticate? → n, làm theo lệnh `rclone authorize "drive"` hiện ra
#  (chạy lệnh đó trên một máy có trình duyệt và rclone, dán token trả về) → y → q
```

   File được lưu ở `deploy\backup\rclone\rclone.conf` (đã nằm trong `.gitignore`, không commit).

2. Thêm vào `deploy\.env`: `BACKUP_REMOTE=gdrive:MihoBackup`
3. `docker compose up -d backup`, kiểm log có `Drive: gdrive:MihoBackup`.
4. Bấm "Sao lưu ngay"; trên màn Sao lưu, lượt này phải có đường dẫn Drive. Kiểm thêm: `docker compose exec backup rclone ls gdrive:MihoBackup/db`.

Trên Drive giữ bản 30 ngày gần nhất + bản đầu mỗi tháng trong 12 tháng (đổi bằng biến `REMOTE_KEEP_DAYS`, `REMOTE_KEEP_MONTHS` trong phần `environment` của service `backup` nếu cần). Token Google có thể hết hạn hoặc bị thu hồi: khi đó lượt sao lưu ghi FAILED kèm "Đẩy lên Google Drive lỗi" và có thông báo; chạy lại bước 1 (`rclone config reconnect gdrive:`).

### 4.5 Đổi lịch, số ngày giữ, có sao file hay không

Làm trên màn **Sao lưu** (bảng `backup_jobs`), không cần deploy:

- Lịch chỉ hỗ trợ dạng `M H * * *` (giờ VN), ví dụ `0 2 * * *` = 02:00 hằng ngày (mặc định), `0 * * * *` = đầu mỗi giờ. Nếu đổi giờ dump khác 02:00, sửa luôn điều kiện né giờ trong `deploy.ps1` (`$now.Hour -eq 2`).
- "Số ngày giữ" áp cho bản local; Drive dùng quy tắc ở 4.4.

### 4.6 Đổi `BACKUP_PASSPHRASE`

Bản sao cũ (local, Drive, binlog) **chỉ giải mã được bằng mật khẩu cũ**. Nếu buộc phải đổi:

1. Lưu mật khẩu cũ kèm ngày hết dùng vào trình quản lý mật khẩu.
2. Sửa `deploy\.env`, `docker compose up -d backup`, bấm "Sao lưu ngay" và "Kiểm tra khôi phục".
3. Muốn khôi phục bản cũ: chạy `restore.sh` với biến tạm: `docker compose exec -it -e BACKUP_PASSPHRASE='mật-khẩu-cũ' backup restore.sh FILE`.

### 4.7 Những thứ phải có bản sao ngoài máy chủ

Volume `backups` không chứa các file dưới đây. Mất chúng thì có bản sao CSDL cũng không dựng lại được hệ thống:

| File | Vì sao |
|---|---|
| `deploy\.env` | `BACKUP_PASSPHRASE` (không có thì không giải mã được bản sao nào), `JWT_SECRET`, mật khẩu MySQL / MinIO, `CF_TUNNEL_TOKEN` |
| `deploy\backup\rclone\rclone.conf` | Token Google Drive |

Chép cả hai vào trình quản lý mật khẩu (dạng ghi chú bảo mật), cập nhật mỗi khi sửa. Theo [KE_HOACH_TRIEN_KHAI.md](KE_HOACH_TRIEN_KHAI.md), việc chép `BACKUP_PASSPHRASE` ra ngoài máy chủ vẫn đang chờ chủ dự án.

---

## 5. Dựng lại toàn bộ trên máy mới

Khi máy chủ hỏng hẳn:

1. Cài Docker Desktop (WSL2), Git; clone repo vào `D:\MihoManager`.
2. Chép lại `deploy\.env` và `deploy\backup\rclone\rclone.conf` từ trình quản lý mật khẩu.
3. `cd deploy; docker compose up -d --build` (API tạo schema trống bằng migration).
4. Tải bản sao mới nhất từ Drive và khôi phục:

```powershell
docker compose exec backup rclone lsf gdrive:MihoBackup/db | Sort-Object | Select-Object -Last 3
docker compose exec backup rclone copy gdrive:MihoBackup/db/miho-YYYYMMDD-HHMMSS.sql.gz.enc /backups/db/
docker compose stop api
docker compose exec -it backup restore.sh /backups/db/miho-YYYYMMDD-HHMMSS.sql.gz.enc
docker compose exec backup rclone sync gdrive:MihoBackup/files minio:miho   # ảnh, đính kèm
docker compose up -d api
```

   Bản dump đã chứa bảng `users` nên mật khẩu admin là mật khẩu cũ, không phải `ADMIN_INITIAL_PASSWORD`.

5. `docker compose --profile tunnel up -d`, đăng ký lại task `Miho Deploy` (mục 3.3).

Diễn tập toàn bộ mục này mỗi quý trên một máy khác (hoặc stack tạm dùng `-p miho-drill` và `WEB_PORT` khác) để chắc bản sao dùng được.

---

## 6. Kiểm tra hằng tuần (5 phút)

- Màn **Sao lưu**: 7 lượt gần nhất đều Thành công, lượt kiểm tra khôi phục Chủ nhật Thành công, có đường dẫn Drive (khi đã bật).
- Dung lượng ổ đĩa trên màn Sao lưu > 20%.
- `D:\MihoManager-logs`: không có dòng `DỪNG` / `LỖI` chưa xử lý. Xoá log cũ hơn 90 ngày.
- `git -C D:\MihoManager log -1 --oneline` trùng commit mới nhất có CI xanh trên GitHub.

---

## 7. Đặt dữ liệu Docker và bản sao lưu trên ổ SSD khác

### 7.1 Dữ liệu đang nằm ở đâu

Docker Desktop (WSL2) gom **mọi thứ** vào một file đĩa ảo `.vhdx`, mặc định ở `C:\Users\<user>\AppData\Local\Docker\wsl\...`:

- named volume: `miho_mysql-data`, `miho_minio-data`, `miho_redis-data`, `miho_clamav-data`, `miho_backups`;
- image (`miho-api`, `miho-web`, `mysql:8.4`...) và build cache (cache cargo / npm khi `docker compose build`).

Thư mục mã nguồn (`D:\MihoManager`) chỉ chứa code, `deploy\.env` và `rclone.conf`; build đọc code từ đó nhưng sản phẩm build và cache nằm trong file `.vhdx`.

Tên volume có tiền tố `miho_` lấy từ `name: miho` trong compose, **không phụ thuộc thư mục**, nên dời thư mục mã nguồn hay dời file `.vhdx` đều không làm mất volume.

### 7.2 Cách bố trí đề xuất

| Ổ | Chứa | Lý do |
|---|---|---|
| SSD nhanh, nhiều chỗ (vd `E:`) | File `.vhdx` của Docker: MySQL, MinIO, image, build cache | MySQL cần IO nhanh; volume trong `.vhdx` là ext4 thật, nhanh hơn nhiều so với bind mount thư mục Windows |
| SSD **vật lý khác** (vd `F:`) | Bản sao lưu (`/backups`) | Hỏng ổ chứa CSDL thì bản sao vẫn còn |

**Không** bind mount `/var/lib/mysql` hay `/data` của MinIO ra thư mục Windows (`E:\mysql`): đi qua lớp chia sẻ file Windows ↔ WSL nên chậm, quyền file không đúng (cùng lý do MySQL bỏ qua file `.cnf` mount từ Windows), dễ hỏng dữ liệu khi mất điện. Muốn MySQL nằm trên SSD nào thì dời cả file `.vhdx` sang SSD đó.

### 7.3 Dời toàn bộ dữ liệu Docker sang ổ khác (hệ thống đang chạy)

Làm ngoài giờ bán hàng, mất khoảng thời gian chép file `.vhdx` (xem dung lượng file trước để ước lượng).

1. **Sao lưu trước:** màn Sao lưu → "Sao lưu ngay", chờ Thành công. Tải bản vừa tạo về máy khác (nút tải trên màn Sao lưu). Chép `deploy\.env`, `deploy\backup\rclone\rclone.conf` ra nơi khác.
2. **Tắt CD và dừng stack:**
   ```powershell
   Disable-ScheduledTask 'Miho Deploy'
   cd D:\MihoManager\deploy
   docker compose --profile tunnel stop
   ```
3. **Dời đĩa:** Docker Desktop → Settings → Resources → Advanced → **Disk image location** → Browse chọn thư mục trên ổ mới (vd `E:\DockerData`) → Apply & restart. Docker Desktop tự chép file `.vhdx` sang và xoá ở chỗ cũ. Ổ đích cần trống ít nhất bằng dung lượng file `.vhdx` hiện tại cộng chỗ để nó lớn thêm.
4. **Bật lại và kiểm tra:**
   ```powershell
   cd D:\MihoManager\deploy
   docker compose --profile tunnel up -d
   docker compose ps                  # mọi service Up / healthy
   docker volume ls                   # còn đủ miho_mysql-data, miho_minio-data, miho_backups...
   ```
   Đăng nhập, mở vài chứng từ mới nhất, mở một ảnh sản phẩm; màn Sao lưu còn đủ lịch sử. Rồi `Enable-ScheduledTask 'Miho Deploy'`.
5. **Sửa `HOST_DISK_DIR`** trong `deploy\.env` sang một thư mục trên ổ mới (vd `HOST_DISK_DIR=E:/miho-disk`, tạo thư mục trước), rồi `docker compose up -d api`. Đây là ổ mà cảnh báo "ổ đĩa trống < 20%" theo dõi; nó phải là ổ chứa file `.vhdx`, vì file này lớn dần và **không tự co lại** khi xoá dữ liệu.

Nếu bản Docker Desktop không có mục Disk image location: `wsl --shutdown`, rồi `wsl --export docker-desktop-data E:\docker-data.tar`, `wsl --unregister docker-desktop-data`, `wsl --import docker-desktop-data E:\DockerData E:\docker-data.tar --version 2` (bản Docker Desktop mới gộp vào một distro `docker-desktop`; xem tên bằng `wsl -l -v`). Cách này dễ sai hơn, nên ưu tiên cập nhật Docker Desktop rồi dùng giao diện.

### 7.4 Đặt bản sao lưu trên một SSD khác

`deploy/docker-compose.yml` lấy đường dẫn `/backups` từ biến `BACKUP_DIR` trong `deploy\.env`, mặc định vẫn là volume `backups` như cũ:

```yaml
  api:
    volumes:
      - ${BACKUP_DIR:-backups}:/backups:ro
      - ${HOST_DISK_DIR:-./backup}:/host-disk:ro
  backup:
    volumes:
      - ${BACKUP_DIR:-backups}:/backups
      - mysql-data:/mysql-data:ro
      - ./backup/rclone:/config
```

Không đặt `BACKUP_DIR` thì mọi thứ y như hiện nay. Đặt `BACKUP_DIR=F:/MihoBackups` thì `/backups` là thư mục đó trên Windows. Bản sao lưu chỉ là file ghi tuần tự nên bind mount ra thư mục Windows không ảnh hưởng tốc độ như với MySQL.

Chuyển đổi (máy chủ phải đang chạy bản compose có `BACKUP_DIR`):

```powershell
New-Item -ItemType Directory -Force F:\MihoBackups
cd D:\MihoManager\deploy
# 1. Không có lượt sao lưu nào đang chạy (xem mục 4.2), rồi dừng service backup
docker compose stop backup
# 2. Chép bản sao cũ từ volume sang thư mục mới
docker run --rm -v miho_backups:/from -v F:/MihoBackups:/to alpine cp -a /from/. /to/
# 3. Thêm vào deploy\.env:   BACKUP_DIR=F:/MihoBackups
docker compose up -d api backup
docker compose logs --tail 20 backup
```

Kiểm tra: màn Sao lưu tải được một bản cũ, "Sao lưu ngay" tạo file mới trong `F:\MihoBackups\db`, "Kiểm tra khôi phục" Thành công. Chạy ổn một tuần thì mới xoá volume cũ: `docker volume rm miho_backups`.

Cột `location` trong `backup_runs` lưu đường dẫn bên trong container (`/backups/db/...`), không đổi, nên lịch sử cũ vẫn tải và khôi phục được.

Trên màn Sao lưu, mục dung lượng "Ổ chứa bản sao lưu" là ổ của `BACKUP_DIR` (sau khi chuyển là ổ `F:`), còn "Ổ đĩa máy chủ" là ổ của `HOST_DISK_DIR` (ổ chứa đĩa Docker, mục 7.3 bước 5). Cả hai đều có cảnh báo trống < 20%.

### 7.5 Dời thư mục mã nguồn sang ổ khác (nếu cần)

Không cần thiết cho hiệu năng (build cache đã nằm trong `.vhdx`). Nếu vẫn muốn: dừng task `Miho Deploy`, chép nguyên thư mục (gồm `deploy\.env`, `deploy\backup\rclone\`) sang chỗ mới, `docker compose up -d` từ thư mục mới (volume giữ nguyên nhờ `name: miho`), sửa tham số `-Repo` của `deploy.ps1` và đường dẫn trong task (đăng ký lại task theo mục 3.3), rồi bật lại task.
