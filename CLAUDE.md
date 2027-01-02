# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Tổng quan

Miho Manager: web app nội bộ quản lý bán hàng, kho, mua hàng, thu chi, công nợ và kế toán quản trị (TT99/2025). Đặc tả nghiệp vụ và nguyên tắc nghiệp vụ cốt lõi (§2) nằm trong [docs/KE_HOACH_DU_AN.md](docs/KE_HOACH_DU_AN.md); tiến độ, việc còn lại và thông tin còn chờ chủ dự án nằm trong [docs/KE_HOACH_TRIEN_KHAI.md](docs/KE_HOACH_TRIEN_KHAI.md). Đọc phần liên quan trước khi làm một module mới. Toàn bộ chuỗi giao diện, thông báo lỗi và comment đều bằng tiếng Việt; giữ nguyên quy ước đó. Luôn trả lời người dùng bằng tiếng Việt.

Hiện đã xong phần nền (đăng nhập, người dùng, vai trò, phân quyền, danh mục, lookup, upload file, nhật ký hoạt động), giai đoạn 2 (sản phẩm, đối tác, bảng giá, import Excel SP / KH / NCC ở `routes/imports.rs`, cùng import tồn kho tạo và ghi sổ phiếu nhập khác để nhập tồn đầu, import số dư công nợ đầu kỳ phải thu / phải trả qua `debts::insert_opening`, import dòng giá vào một bảng giá qua `price_lists::import_items`) phần lõi giai đoạn 3 (engine ghi sổ kho & giá vốn, phiếu nhập/xuất khác, tồn kho & thẻ kho, chuyển kho 2 bước, hàng lỗi / hỏng, kiểm kê), đổi trả (giai đoạn 6: khách trả hàng, khách đổi hàng qua đơn giao đổi, trả hàng NCC) phần P0 giai đoạn 4 (đơn mua hàng, nhập kho theo PO, công nợ phải trả, chi phí mua hàng) và phần lõi giai đoạn 5 (đơn bán: duyệt, giữ hàng, xuất kho, giao, giao thất bại, công nợ phải thu, thu tiền, chi phí đơn & lãi ròng) phần P0 giai đoạn 7 (tài khoản quỹ, phiếu thu/chi/chuyển quỹ có cấn trừ, sổ quỹ, công nợ phải thu/trả & tuổi nợ, công nợ đầu kỳ) và phần P0 giai đoạn 9 (engine hạch toán theo ánh xạ, Sổ nhật ký chung, dựng lại sổ, Hệ thống TK, Định khoản tự động) cùng Sổ cái & Bảng cân đối phát sinh, đối soát COD / tiền sàn, báo cáo Tổng quan, Lãi lỗ theo tháng và Đối chiếu sổ chi tiết với sổ cái (giai đoạn 10) và chi phí hoạt động (giai đoạn 8: chi ngay sinh phiếu chi / ghi nợ phải trả), thông báo trong app realtime qua SSE, kỳ kế toán (checklist, đóng kỳ kèm kết chuyển 911, mở lại), bút toán thủ công có duyệt (`routes/manual_journal.rs`), số dư đầu kỳ tài khoản (`routes/opening_balances.rs`), sao lưu (dịch vụ `backup`, màn hình Sao lưu, cảnh báo ổ đĩa), màn hình Cấu hình hệ thống (`routes/settings.rs`), quy tắc IP chặn / bỏ giới hạn / tin cậy kèm header `X-RateLimit-*` (`routes/ip_rules.rs`, áp trong `middleware.rs`), quên mật khẩu báo quản trị qua thông báo trong app (`/auth/forgot-password`, không gửi email). Bảng lương tháng (`routes/payrolls.rs`) và 5 báo cáo dạng bảng Bán hàng, Xuất nhập tồn, Công nợ (`routes/report_tables.rs`), Dòng tiền, Chi phí (`routes/report_finance.rs`) đã xong, cùng chỉ số ABC, vòng quay tồn, DSO / DPO (`routes/report_metrics.rs`, phần tính thuần ở `miho-core/metrics.rs`) và so sánh kỳ trước / cùng kỳ năm trước (tham số `compare`, `reports::compare_range`), chỉ số xử lý đơn / giao hàng và hiệu suất nhân viên (`routes/report_operations.rs`). Biên bản đối chiếu công nợ (`routes/debt_reconciliations.rs`) lưu bản chụp số liệu, không ghi sổ. Phân bổ chi phí quản trị cho kênh bán và SKU (`routes/allocations.rs`, phần tính thuần ở `miho-core/allocation.rs`) cùng báo cáo lãi lỗ sau phân bổ, không sinh bút toán. Tìm kiếm Ctrl+K (`routes/search.rs`): loại chứng từ mới thì thêm vào `docs()`. Mẫu in xếp theo khối: phần thuần và mẫu gốc ở `frontend/src/print/` (`printDocument(loại, dữ liệu)`), mẫu tự chỉnh ở `routes/print_templates.rs`; đổi cấu trúc `Layout` thì sửa cả hai nơi. Nhật ký kỹ thuật (`miho-api/src/tech_log.rs`, `routes/tech_logs.rs`): mọi `tracing::warn!` / `error!` tự vào bảng `tech_logs` và hiện ở màn `/monitor/tech`, nên không đưa mật khẩu, token hay dữ liệu cá nhân vào trường log. Schema của các module sau (kho, mua/bán, tài chính) đã có sẵn trong migrations.

## Lệnh thường dùng

Máy dev đã cài Rust (toolchain `stable-x86_64-pc-windows-msvc`, kèm Visual Studio C++ Build Tools) và Node, nên test / lint backend và build frontend chạy thẳng trên máy; hệ thống đầy đủ vẫn chạy bằng docker. Chạy từ thư mục gốc repo (PowerShell):

```powershell
# Toàn bộ hệ thống (MySQL, Redis, MinIO, ClamAV, api, web)
cd deploy; copy .env.example .env; docker compose up -d --build
docker compose --profile tunnel up -d          # thêm Cloudflare Tunnel

# Rebuild riêng API sau khi sửa backend
docker compose up -d --build api

# Test backend trên máy
cd backend; cargo test

# Hoặc test trong container (cache cargo qua named volume), dùng khi máy không có Rust
docker run --rm -v "${PWD}\backend:/src" -v miho-cargo-registry:/usr/local/cargo/registry -v miho-cargo-target:/src/target -w /src rust:1-bookworm cargo test
```

- Chạy một test: thay `cargo test` bằng `cargo test -p miho-core sequence` (lọc theo tên/đường dẫn test).
- Lint backend: CI (`.github/workflows/ci.yml`) chặn khi lệch format hoặc có bất kỳ cảnh báo clippy nào, và máy chủ chỉ deploy commit qua CI. Sau khi sửa code Rust, chạy trong `backend/`: `cargo fmt` rồi `cargo clippy --all-targets -- -D warnings`. Cấu hình ở `backend/rustfmt.toml` (`max_width = 120`, `use_small_heuristics = "Max"`) và `backend/clippy.toml` (`type-complexity-threshold = 450` để dòng kết quả `sqlx::query_as` viết bằng tuple cột không bị báo "very complex type"); sửa cảnh báo trong code thay vì thêm `#[allow]` hay nâng ngưỡng.
- Test hiện chỉ là unit test thuần (`#[cfg(test)]` trong `allocation.rs`, `allocations.rs`, `list_export.rs`, `list_filter.rs`, `saved_views.rs`, `cod.rs`, `count.rs`, `recost.rs`, `stock.rs`, `returns.rs`, `damage.rs`, `inventory.rs`, `pricing.rs`, `purchase.rs`, `report.rs`, `sales.rs`, `debt.rs`, `journal.rs`, `metrics.rs`, `report_metrics.rs`, `permissions.rs`, `photo.rs`, `product.rs`, `security.rs`, `sequence.rs`, `text.rs`, `totals.rs`, `storage.rs`, `notify.rs`, `backups.rs`, `middleware.rs`, `table_settings.rs`, `tech_log.rs`, `imports.rs`), không cần CSDL.
- Frontend: `cd frontend; npm install; npm run dev` (cổng 5173, proxy `/api` sang `MIHO_WEB_URL`, mặc định `http://localhost:8080`, tức là stack docker phải đang chạy). `npm run build` chạy `tsc -b` nên đó là cách kiểm tra kiểu. Không có ESLint hay unit test frontend; có test giao diện Playwright `npm run e2e` (chỉ chạy trên stack riêng `miho-e2e`, xem mục 17 của [docs/KICH_BAN_KIEM_THU_E2E.md](docs/KICH_BAN_KIEM_THU_E2E.md)).
- Health check: `GET /api/v1/health`.
- Agent soát code trong `.claude/agents/` (chuyển thể từ affaan-m/ECC, MIT): `rust-reviewer`, `database-reviewer`, `react-reviewer`, `silent-failure-hunter`. Chỉ báo phát hiện, không sửa code.
- Khi chạy `sed`, ghi kết quả ra file (vd `sed -n '1,200p' a.md > /tmp/out.txt`) rồi chỉ hiện những dòng cần xem (`grep -n`, `head`, `sed -n` theo khoảng dòng), không in thẳng toàn bộ kết quả ra màn hình.

## Kiến trúc

**Luồng request:** Cloudflare Tunnel → `web` (nginx, phục vụ SPA và proxy `/api/` sang `api:8000`) → `api` (axum). nginx lấy IP thật từ `CF-Connecting-IP` chỉ khi kết nối đến từ mạng docker `172.28.0.0/16`. API cũng chỉ tin header IP từ `TRUSTED_PROXY_CIDR`. Rate limit theo IP gốc dựa vào điều này, nên đừng đổi subnet ở một nơi mà quên nơi kia. Không cổng nào được publish ra ngoài, chỉ bind `127.0.0.1`.

**Backend (Cargo workspace `backend/`):**
- `miho-core`: phần không phụ thuộc HTTP: `Config::from_env`, `AppError`, mật khẩu/JWT, danh mục quyền, đánh số chứng từ, chuẩn hoá văn bản, ghi audit. Giá vốn thuần (FIFO, bình quân) ở `inventory.rs`; bảng tính tiền chứng từ mua/bán (§5.1.3) ở `pricing.rs`; engine ghi sổ kho chạy trong giao dịch ở `stock.rs` (`post_document`, `reverse_document`, giữ / nhả giữ hàng `reserve` / `release` theo tình trạng từng dòng (dòng đơn bán lấy hàng Lỗi để thanh lý thì đơn luôn phải duyệt), chuyển kho `post_transfer_out` / `post_transfer_in` / `reverse_transfer_out` và đổi tình trạng Tốt ↔ Lỗi `post_status_change` chỉ dời tồn, không đụng giá vốn; chi phí mua hàng `apply_landed` / `remove_landed` cộng / gỡ phần còn tồn trên lớp giá và `avg_costs.landed_value`; ghi lùi ngày thì `post_document` tính lại giá vốn các phát sinh sau ngày chứng từ của từng SKU: tua / phát lại thuần ở `recost.rs`, nối CSDL ở `recost_variant`, rồi dựng lại sổ các kỳ mở; `post_document_recost` trả các dòng đổi giá vốn để xem trước); xử lý ảnh tải lên (xoay theo EXIF, chuyển WebP, thumbnail 200 / 600px) ở `photo.rs`; quy tắc trạng thái phiếu hàng lỗi ở `damage.rs`, phiếu kiểm kê và cách tính chênh lệch ở `count.rs`, phiếu trả hàng ở `returns.rs`; nhập hoàn hàng khách trả `post_return_in` trả về đúng lớp giá đã xuất, các module mua/bán/đổi trả gọi lại engine này; quy tắc duyệt đơn bán ở `sales.rs`; công nợ open item (ghi dòng `debt_entries`, cấn trừ / bỏ cấn trừ `debt_settlements`) ở `debt.rs`, mọi chứng từ ghi hoặc trả công nợ đi qua đây; số liệu dòng đối soát COD / sàn (thực nhận, chênh lệch, trạng thái nhận tiền) ở `cod.rs`; báo cáo Lãi lỗ dựng từ bút toán theo nhóm TK ở `report.rs` (`build_pnl`, dùng chung cho Tổng quan), cùng dòng đối chiếu sổ chi tiết ↔ sổ cái (`ReconLine`, `recon_by_key`). Engine hạch toán ở `journal.rs`: chứng từ → định khoản (sự kiện, số tiền, đối tượng) → TK theo `account_mappings` (điều kiện kho / kênh / lý do) → `journal_entries` / `journal_lines`; engine kho tự gọi `post_stock_document` khi ghi sổ / đảo, giao đơn bán và phiếu thu chi gọi hàm riêng; huỷ = bút toán đảo; `rebuild_open_periods` sinh lại sổ các kỳ đang mở; đóng kỳ ghi bút toán kết chuyển 911 (`post_period_close`, không qua ánh xạ), mở lại kỳ xoá chúng (`remove_period_close`); số dư đầu kỳ TK là một bút toán `source_type` OPENING mà Sổ cái / CĐPS tính vào số dư đầu kỳ và dựng lại sổ giữ nguyên; kỳ không phải OPEN chặn mọi ghi sổ qua `stock::open_period`. Số cộng sẵn của kỳ đã đóng ở `totals.rs` (`period_*_totals`, ghi khi đóng kỳ, xoá khi mở lại): Sổ cái, CĐPS, sổ quỹ, tổng hợp công nợ, Tổng quan đọc qua đây trong một giao dịch; code mới làm đổi số liệu của kỳ đã đóng thì phải cập nhật bảng này như `cancel_cash`. Loại chứng từ mới phải thêm định khoản ở đây (và vào `EVENTS`, `rebuild_open_periods`). Cấu trúc nhiều crate trong §3.9 của tài liệu kế hoạch chỉ là đề xuất; cấu trúc thật là 2 crate này.
- `miho-api`: axum. Khi khởi động, `main.rs` chạy lần lượt: migration (`sqlx::migrate!("../../migrations")`) → `permissions::sync` → `bootstrap::ensure_admin` → kết nối MinIO/Redis → nạp `system_settings` (tải lại mỗi 60 giây). Route gom trong `routes/mod.rs` dưới `/api/v1`.
- SQL dùng `sqlx::query`/`query_as` lúc runtime, không dùng macro `query!`, nên build không cần CSDL. MySQL 8.4, lưu thời gian UTC; múi giờ nghiệp vụ là UTC+7 (`sequence::vn_offset`).
- Migration nằm trong `backend/migrations/` (đặt tên `YYYYMMDDNNNNNN_*.sql`) và tự chạy khi API khởi động. Không sửa migration đã áp dụng; thêm file mới. `miho-api/src/migrations.rs` bỏ qua khác biệt LF / CRLF khi đối chiếu checksum (build từ clone mới trên Windows vẫn chạy với CSDL cũ); đừng gọi thẳng `sqlx::migrate!(..).run`.

**Phân quyền:**
- Mã quyền dạng `module.feature.action` được khai báo trong code ở `miho-core/src/permissions.rs` (`FEATURES`) và đồng bộ vào bảng `permissions` mỗi lần khởi động. Vai trò `ADMIN` tự nhận mọi quyền. Muốn thêm quyền thì thêm vào `FEATURES`, không thêm bằng SQL.
- Handler nhận extractor `AuthUser` (`miho-api/src/auth.rs`) rồi gọi `user.require("catalog.unit.create")?`. Extractor kiểm JWT, `users.version` (tăng version để vô hiệu token cũ khi đổi quyền/vai trò/kho), chặn mọi route ngoài `/auth/` khi `must_change_password`, áp rate limit theo user, và cache `Authz` trong Redis theo key `authz:{user}:{ver}`.
- Phạm vi dữ liệu `DataScope` gồm `Own` < `Warehouse` < `All`; người có nhiều vai trò lấy phạm vi rộng nhất. Danh sách cần lọc theo `warehouse_ids` khi phạm vi là `Warehouse`.

**Quy ước API:**
- Lỗi đi qua `AppError` (core) → `ApiError` (api), trả theo RFC 7807 kèm `code` máy đọc được. Lỗi nghiệp vụ dùng `AppError::business("STOCK_NOT_ENOUGH", "...")` (HTTP 422); lỗi theo trường dùng `AppError::field(...)`. Lỗi tạm thời mà gửi lại là chạy được (deadlock / chờ khoá MySQL 1213 / 1205, yêu cầu cùng `Idempotency-Key` đang xử lý) dùng `AppError::Retry` (HTTP 409, mã `RETRY`): `api/client.ts` tự gửi lại tối đa 2 lần với cùng khoá; 409 khác (`Conflict`: trùng dữ liệu, lệch `version`, sai trạng thái) không tự thử lại.
- Phân trang dùng `PageQuery`/`Page<T>` trong `common.rs`. Thao tác ghi gọi `common::log_change` (before/after JSON) trong cùng giao dịch.
- Chống tạo trùng: middleware `idempotency.rs` nhận header `Idempotency-Key` trên mọi POST (lưu phản hồi 2xx trên Redis 24 giờ, trả lại khi trùng khoá); `api/client.ts` tự gắn khoá cho POST JSON. Khoá lạc quan khi sửa chứng từ dùng trường `version` trong body (lệch → 409), không dùng `If-Match`.
- CSRF: chỉ `/auth/refresh` và `/auth/logout` dựa vào cookie nên phải gửi header `X-CSRF-Token` khớp cookie `miho_csrf` (HMAC của refresh token, `security::csrf_token`); route khác dùng `Authorization: Bearer` nên không cần.
- Số chứng từ cấp bằng `sequence::next_number(tx, doc_type)` bên trong giao dịch của chứng từ (khoá `FOR UPDATE` trên `number_sequences`). Mẫu số được seed trong migration.
- Danh mục đơn giản (ĐVT, thuế suất, kho, phòng ban, danh mục SP, kênh bán, ĐVVC...) không viết handler riêng. Chúng được khai báo trong mảng `CATALOGS` ở `routes/catalogs.rs` (bảng, trường, quyền, cây, phạm vi kho) và dùng chung một bộ CRUD `/catalogs/{key}`. Danh mục chỉ có mã/tên/màu nằm ở `lookups`.
- Upload: kiểm giới hạn 10 MB ở nginx và ở API, đoán MIME từ nội dung, quét ClamAV, ảnh sản phẩm (`?purpose=product`) thì chuyển WebP, xoá EXIF + bản thu nhỏ 200 / 600px (`?size=`), lưu MinIO, tải về qua URL ký HMAC (`storage.rs`).
- Xuất Excel màn danh sách: tách câu lấy dòng thành `list_rows(..., limit, offset)` dùng chung cho `list` và `export`, dựng file bằng `routes/list_export.rs` (`begin` kiểm quyền `.view` + `.export` và hạn mức, `finish` chặn quá 20.000 dòng); giao diện dùng `ReportExportButton`.
- Bộ lọc nâng cao (`routes/list_filter.rs`): trường lọc của mỗi màn khai báo trong code (khoá, nhãn, cột SQL, kiểu, quyền), áp qua `list_filter::push` ở cuối hàm dựng `WHERE` của danh sách nên danh sách và xuất Excel dùng chung; thêm màn mới thì thêm vào `module()` và gắn `ListFilterTools`. Sắp xếp theo cột (`sort=cột` / `-cột`) đi qua `list_filter::order_by`: trường chữ / số / ngày của bộ lọc tự sắp được, cột tên lấy từ bảng khác khai báo ở các mảng `*_SORTS` với khoá trùng mã cột của `DataTable`. Bộ lọc đã lưu ở `routes/saved_views.rs`.
- File đính kèm chứng từ (`routes/attachments.rs`): thêm loại chứng từ mới thì thêm vào `Entity` (bảng, quyền, `ensure_view` của module) và gắn `AttachmentsPanel` vào popup chi tiết.
- Thông báo trong app (`miho-api/src/notify.rs`): trong giao dịch của chứng từ gọi `notify::to_permission(tx, quyền, Scope::Warehouse(kho) | Scope::Company, gửi ADMIN?, Some(user.id), &Note)` hoặc `notify::send`, giữ danh sách người nhận; sau `tx.commit()` gọi `notify::publish(&state, &ids)` (Redis pub/sub → luồng SSE `/notifications/stream`). Cảnh báo hằng ngày nằm trong `daily_alerts`.
- Cấu hình chỉnh được lúc chạy (ví dụ ngưỡng rate limit) nằm trong bảng `system_settings` (JSON), không nằm trong biến môi trường.

**Frontend (`frontend/src`, React 18 + Vite + Ant Design 5 + TanStack Query, alias `@` = `src`):**
- `api/client.ts`: access token chỉ giữ trong bộ nhớ, refresh token nằm trong cookie HttpOnly. Khi gặp 401, client gọi `/auth/refresh` đúng một lần dùng chung rồi thử lại request.
- `App.tsx`: `RequireAuth` ép đổi mật khẩu. `CATALOG_ROUTES` ánh xạ đường dẫn sang khoá danh mục API, và `CatalogPage` dùng chung cho mọi danh mục đó (tự dựng form theo metadata từ API).
- `layouts/menu.tsx`: cây menu theo các phân hệ trong kế hoạch, mỗi mục gắn mã quyền `*.view` để ẩn hoặc hiện.
- `api/hooks.ts`: `useLookups`, `useOptions(key)` cho ô chọn.
- `components/DataTable.tsx`: dùng thay `Table` cho bảng danh sách chính (prop `tableKey` dạng `a-z0-9-`); thêm cài đặt cột (ẩn / thứ tự / ghim / độ rộng / mật độ) lưu theo người dùng qua `/me/table-settings`. Mã cột lấy từ `key` hoặc `dataIndex`, nên đổi chúng sẽ làm mất cài đặt đã lưu của cột đó. Dòng tổng truyền qua prop `totals` (giá trị theo mã cột), không dùng `summary` đặt ô theo vị trí.
- **Bộ quy tắc giao diện & tối ưu hoá Frontend** ([docs/QUY_TAC_GIAO_DIEN.md](docs/QUY_TAC_GIAO_DIEN.md)): bắt buộc tuân thủ cho mọi thay đổi trong `frontend/src/` — **cấm viết inline CSS (`style={{ ... }}`)**, chỉ gắn `className` (tiền tố `.miho-*`, ngoại lệ duy nhất là giá trị runtime-dynamic truyền qua CSS custom property); **100% màu sắc, khoảng cách, margin, padding, gap, bo góc, bóng đổ, typography phải đồng bộ qua token trong `frontend/src/styles/tokens.css`** (thang nhịp 4px: `4/8/12/16/20/24/32`, cấm tự đặt giá trị tự do mỗi nơi một kiểu); và áp dụng đầy đủ các phương án tối ưu render, TanStack Query, lazy loading, ảnh WebP, DOM/virtualization, animation 60fps & Core Web Vitals.

## Triển khai

- Docker Desktop (WSL2) trên Windows 11. Cấu hình MySQL truyền bằng tham số `command` vì file `.cnf` mount từ Windows bị MySQL bỏ qua.
- Image MinIO được build từ mã nguồn (`deploy/minio/Dockerfile`, tag `RELEASE.2025-10-15T17-29-55Z`) vì image chính thức đã ngừng phát hành.
- Lần chạy đầu tạo tài khoản `admin` với mật khẩu `ADMIN_INITIAL_PASSWORD`. Nếu `admin` đã tồn tại thì không bao giờ ghi đè mật khẩu. `JWT_SECRET` phải dài ít nhất 32 ký tự.
- `deploy/.env` chứa secret và đã có trong `.gitignore`.
- Sao lưu: service `backup` (`deploy/backup/backup.sh`, bash) dump CSDL theo `backup_jobs`, sao binlog mỗi giờ, mã hoá bằng `BACKUP_PASSPHRASE`, đẩy Google Drive khi có `BACKUP_REMOTE` (cấu hình rclone ở `deploy/backup/rclone/`, không commit). API (`routes/backups.rs`) chỉ đặt lượt chạy / kiểm tra khôi phục ở trạng thái QUEUED, đọc volume `backups` chỉ đọc để tải về. Khôi phục: `docker compose exec -it backup restore.sh FILE [--db TÊN] [--until 'YYYY-MM-DD HH:MM:SS']`.

## Nguyên tắc khi viết code

Theo [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) (bản đầy đủ: skill `karpathy-guidelines` trong `.claude/skills/`). Các nguyên tắc này thiên về thận trọng hơn tốc độ; việc nhỏ thì tự cân nhắc.

**1. Nghĩ trước khi code: không tự giả định, không giấu chỗ chưa rõ, nêu đánh đổi.**
- Nói rõ giả định. Chưa chắc thì hỏi.
- Có nhiều cách hiểu thì trình bày ra, không lặng lẽ chọn một.
- Có cách đơn giản hơn thì nói. Phản biện khi cần.
- Có gì chưa rõ thì dừng lại, chỉ ra chỗ chưa rõ và hỏi.

**2. Đơn giản trước: code tối thiểu để giải quyết vấn đề, không viết phòng xa.**
- Không thêm tính năng ngoài yêu cầu.
- Không tạo abstraction cho code chỉ dùng một lần.
- Không thêm "linh hoạt" hay "cấu hình được" khi không ai yêu cầu.
- Không xử lý lỗi cho tình huống không thể xảy ra.
- Viết 200 dòng mà 50 dòng là đủ thì viết lại.

Tự hỏi: "Một kỹ sư senior có thấy cái này phức tạp quá không?" Nếu có thì đơn giản hoá.

**3. Sửa đúng chỗ: chỉ động vào những gì phải động, chỉ dọn rác do mình tạo ra.**
- Không "cải thiện" code, comment hay định dạng bên cạnh.
- Không refactor thứ đang chạy tốt.
- Theo đúng style hiện có, kể cả khi mình thích cách khác.
- Thấy code chết không liên quan thì báo, không tự xoá.
- Xoá import/biến/hàm mà chính thay đổi của mình làm thừa; không xoá code chết có sẵn nếu không được yêu cầu.

Phép thử: mọi dòng thay đổi phải truy được về yêu cầu của người dùng.

**4. Làm theo mục tiêu: đặt tiêu chí thành công, lặp đến khi kiểm chứng được.**
- "Thêm validate" → "Viết test cho đầu vào sai rồi làm cho test qua".
- "Sửa bug" → "Viết test tái hiện bug rồi làm cho test qua".
- "Refactor X" → "Đảm bảo test qua trước và sau".

Việc nhiều bước thì nêu kế hoạch ngắn, mỗi bước kèm cách kiểm tra (`1. [Bước] → kiểm tra: [cách]`).

## Skills UI/UX & Frontend đã cài

Các skill thiết kế và giao diện đã được cài trong `.claude/skills/`:

- `ui-ux-pro-max` ([SKILL.md](.claude/skills/ui-ux-pro-max/SKILL.md)): Hệ thống tri thức UI/UX (bảng màu, typography, layout, UX guidelines, biểu đồ, stack-specific). Dùng khi thiết kế, xây dựng, rà soát hoặc sửa giao diện, chọn màu/font/layout hoặc tạo design system (`scripts/search.py`).
- `impeccable` ([SKILL.md](.claude/skills/impeccable/SKILL.md)): Chuẩn mực thiết kế frontend chuyên sâu (hỗ trợ các lệnh như audit, critique, polish, animate, harden, clarify, distill...). Dùng khi hoàn thiện chất lượng thẩm mỹ, tương tác, khả năng truy cập và tinh chỉnh UI.
- `hallmark` ([SKILL.md](.claude/skills/hallmark/SKILL.md)): Thiết kế trang web/page mới có dấu ấn riêng, tránh mẫu mặc định chung chung (hỗ trợ redesign, audit). Chỉ dùng khi tạo trang/giao diện mới hoặc khi được chỉ định rõ trên giao diện sẵn có.
- `astryx` ([SKILL.md](.claude/skills/astryx/SKILL.md)): Hệ thống thiết kế & thư viện UI Astryx qua CLI `astryx` (cần cài `@astryxdesign/cli` nếu chưa có; giữ nguyên stack Ant Design hiện tại của dự án trừ khi có yêu cầu dùng Astryx).
- `animate-ui` ([SKILL.md](.claude/skills/animate-ui/SKILL.md)): Chuyển động và animation cho React/Vue (Motion primitives, quy tắc spring/easing, audit animation, animated icons). Dùng khi thêm hoặc tối ưu hiệu ứng chuyển động UI.
- `gsap-skills` (từ [greensock/gsap-skills](https://github.com/greensock/gsap-skills), gồm 8 skill: [`gsap-core`](.claude/skills/gsap-core/SKILL.md), [`gsap-timeline`](.claude/skills/gsap-timeline/SKILL.md), [`gsap-scrolltrigger`](.claude/skills/gsap-scrolltrigger/SKILL.md), [`gsap-plugins`](.claude/skills/gsap-plugins/SKILL.md), [`gsap-utils`](.claude/skills/gsap-utils/SKILL.md), [`gsap-react`](.claude/skills/gsap-react/SKILL.md), [`gsap-performance`](.claude/skills/gsap-performance/SKILL.md), [`gsap-frameworks`](.claude/skills/gsap-frameworks/SKILL.md)): Bộ skill chính thức cho GSAP (tweens, timeline, ScrollTrigger, plugin, `useGSAP` trong React và tối ưu 60fps). Dùng khi cần animation phức tạp, timeline nhiều bước hoặc chuyển động theo cuộn trang.
- `unslop` (từ [heydamir/unslop](https://github.com/heydamir/unslop), [SKILL.md](.claude/skills/unslop/SKILL.md)): Rà soát và loại bỏ dấu hiệu giao diện AI/vibecoded ("slop" như gradient loè loẹt, glow, emoji làm icon, nhãn in hoa giãn chữ, câu chữ phô trương, khoảng cách lệch nhịp) theo 9 lượt redline (spacing, color, icons, copy, type, layout, details, visuals, motion) và định hướng thẩm mỹ riêng theo sản phẩm. Dùng khi đánh giá, tinh chỉnh hoặc thiết kế lại màn hình để thoát cảm giác mẫu AI.
