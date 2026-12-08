<div align="center">

# Miho Manager

**Hệ thống quản lý bán hàng, kho, mua hàng, thu chi, công nợ và kế toán quản trị (TT99/2025)**

![Rust](https://img.shields.io/badge/Rust-axum%200.8-000000?logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)
![Ant Design](https://img.shields.io/badge/Ant%20Design-5-1677FF?logo=antdesign&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8.4-4479A1?logo=mysql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Tunnel-F38020?logo=cloudflare&logoColor=white)

</div>

---

Miho Manager là ứng dụng web nội bộ gom toàn bộ vòng đời kinh doanh vào một hệ thống: từ đơn mua, nhập kho, bán hàng, giao vận, thu tiền đến sổ sách kế toán. Mọi chứng từ nghiệp vụ được **tự động hạch toán** vào Sổ nhật ký chung theo bảng ánh xạ tài khoản, nên báo cáo quản trị luôn khớp với sổ chi tiết.

## Mục lục

- [Tính năng](#tính-năng)
- [Công nghệ](#công-nghệ)
- [Kiến trúc](#kiến-trúc)
- [Bắt đầu nhanh](#bắt-đầu-nhanh)
- [Phát triển](#phát-triển)
- [Cấu trúc mã nguồn](#cấu-trúc-mã-nguồn)
- [Bảo mật](#bảo-mật)
- [Sao lưu & khôi phục](#sao-lưu--khôi-phục)
- [Tài liệu](#tài-liệu)

## Tính năng

### Bán hàng
- Đơn bán với quy trình duyệt (dưới giá vốn, vượt hạn mức…), giữ hàng, xuất kho, giao hàng, giao thất bại.
- Bảng giá, chiết khấu, thuế theo dòng; chi phí theo đơn và **lãi ròng từng đơn**.
- Đổi trả: khách trả hàng (nhập lại đúng lớp giá đã xuất), đổi hàng qua đơn giao đổi.
- Đối soát COD và tiền sàn thương mại điện tử.

### Mua hàng
- Đơn mua (PO), nhập kho nhiều lần theo PO, trả hàng nhà cung cấp.
- Chi phí mua hàng (landed cost) phân bổ vào giá vốn của phần hàng còn tồn.

### Kho
- Engine ghi sổ kho trong giao dịch: **FIFO / bình quân**, hàng theo **lô (FEFO)** và **serial**.
- Phiếu nhập / xuất khác, chuyển kho 2 bước, hàng lỗi / hỏng, kiểm kê và xử lý chênh lệch.
- Tồn kho theo kho, thẻ kho; chặn âm tồn khi xuất đồng thời.

### Tài chính & công nợ
- Tài khoản quỹ, phiếu thu / chi / chuyển quỹ có **cấn trừ công nợ**, sổ quỹ.
- Công nợ phải thu / phải trả dạng open item, tuổi nợ, công nợ đầu kỳ.
- Chi phí hoạt động: chi ngay (sinh phiếu chi) hoặc ghi nợ phải trả.

### Kế toán quản trị (TT99/2025)
- Hệ thống tài khoản, ánh xạ định khoản tự động theo sự kiện / kho / kênh / lý do.
- Sổ nhật ký chung, Sổ cái, Bảng cân đối phát sinh, số dư đầu kỳ.
- Bút toán thủ công có duyệt; huỷ chứng từ sinh bút toán đảo.
- Kỳ kế toán: checklist, đóng kỳ kèm kết chuyển 911, mở lại kỳ, dựng lại sổ các kỳ đang mở.

### Báo cáo
- Tổng quan, Lãi lỗ theo tháng.
- Đối chiếu sổ chi tiết (kho, quỹ, công nợ) với sổ cái.

### Nền tảng & quản trị
- Người dùng, vai trò, phân quyền chi tiết `module.feature.action` với phạm vi dữ liệu **Cá nhân / Kho / Toàn bộ**; 7 vai trò dựng sẵn.
- Nhật ký hoạt động (before / after) cho mọi thao tác ghi.
- Thông báo trong app **realtime qua SSE**, cảnh báo hằng ngày.
- Upload file có quét virus, ảnh tự chuyển WebP kèm thumbnail.
- Bảng dữ liệu tuỳ biến cột (ẩn, thứ tự, ghim, độ rộng) lưu theo người dùng, dòng tổng.
- Cấu hình hệ thống lúc chạy, quy tắc IP (chặn / bỏ giới hạn / tin cậy), sao lưu và cảnh báo ổ đĩa.

> Lộ trình và trạng thái từng giai đoạn: [docs/KE_HOACH_TRIEN_KHAI.md](docs/KE_HOACH_TRIEN_KHAI.md).

## Công nghệ

| Tầng | Công nghệ |
| --- | --- |
| Backend | Rust 2021, **axum 0.8**, tokio, sqlx 0.8 (MySQL), rust_decimal, argon2, JWT |
| Frontend | **React 18**, TypeScript 5.6, Vite 6, Ant Design 5, TanStack Query 5, React Router 6 |
| Cơ sở dữ liệu | **MySQL 8.4** (lưu UTC, nghiệp vụ theo UTC+7) |
| Cache / realtime | **Redis 7**: cache phân quyền, rate limit, idempotency, pub/sub cho SSE |
| Lưu trữ file | **MinIO** (S3-compatible), URL tải về ký HMAC |
| Quét virus | ClamAV |
| Hạ tầng | Docker Compose, nginx, **Cloudflare Tunnel** (không mở cổng ra Internet) |
| Sao lưu | mysqldump + binlog, mã hoá, đồng bộ Google Drive qua rclone |
| Load test | k6 (1.000 VU, p95 < 100 ms) |

## Kiến trúc

```
Người dùng ──HTTPS──▶ Cloudflare Tunnel ──▶ web (nginx: SPA + proxy /api)
                                                  │
                                                  ▼
                                         api (Rust / axum)
                                    ┌─────────┼──────────┬─────────┐
                                    ▼         ▼          ▼         ▼
                                  MySQL     Redis      MinIO     ClamAV
                                    ▲
                                    └── backup (dump, binlog, rclone → Google Drive)
```

- **Request:** nginx chỉ lấy IP thật từ `CF-Connecting-IP` khi kết nối đến từ mạng Docker nội bộ; API chỉ tin header IP từ `TRUSTED_PROXY_CIDR`. Rate limit theo IP gốc và theo người dùng (header `X-RateLimit-*`).
- **Nghiệp vụ:** crate `miho-core` chứa engine kho / giá vốn, công nợ và hạch toán, không phụ thuộc HTTP; `miho-api` là lớp REST `/api/v1`.
- **Hạch toán:** chứng từ → sự kiện định khoản → tài khoản theo `account_mappings` → `journal_entries` / `journal_lines`, chạy trong cùng giao dịch với chứng từ.
- **Hiệu năng:** danh sách chứng từ dùng index theo bộ lọc + deferred join, sổ và nhật ký dùng phân trang keyset.

Sơ đồ chi tiết: [docs/diagrams/](docs/diagrams/).

## Bắt đầu nhanh

**Yêu cầu:** Docker Desktop (WSL2). Không cần cài Rust hay Node trên máy chủ, mọi thứ build trong container.

```powershell
cd deploy
copy .env.example .env                    # sửa mật khẩu, JWT_SECRET (≥ 32 ký tự), token tunnel
docker compose up -d --build              # MySQL, Redis, MinIO, ClamAV, api, web
docker compose --profile tunnel up -d     # thêm Cloudflare Tunnel (cần CF_TUNNEL_TOKEN)
```

- Truy cập: `http://localhost:${WEB_PORT}` trên máy chủ (mặc định `8080`) hoặc qua tên miền của Cloudflare Tunnel.
- Lần chạy đầu, API tự chạy migration, đồng bộ danh mục quyền và tạo tài khoản `admin` với mật khẩu `ADMIN_INITIAL_PASSWORD`; lần đăng nhập đầu bắt buộc đổi mật khẩu. Nếu `admin` đã tồn tại thì không ghi đè mật khẩu.
- Kiểm tra sức khoẻ: `GET /api/v1/health`.

## Phát triển

**Frontend**

```powershell
cd frontend
npm install
npm run dev      # cổng 5173, proxy /api sang MIHO_WEB_URL (mặc định http://localhost:8080)
npm run build    # tsc -b + vite build (kiểm tra kiểu)
```

**Backend** (chạy trong container, cache cargo qua named volume)

```powershell
docker run --rm -v "${PWD}\backend:/src" -v miho-cargo-registry:/usr/local/cargo/registry `
  -v miho-cargo-target:/src/target -w /src rust:1-bookworm cargo test

# Lint:  thay `cargo test` bằng `cargo clippy --all-targets` hoặc `cargo fmt --check`
# Rebuild API sau khi sửa backend:
cd deploy; docker compose up -d --build api
```

**Quy ước chính**

- Migration đặt trong `backend/migrations/` (`YYYYMMDDNNNNNN_*.sql`), tự chạy khi API khởi động; không sửa migration đã áp dụng.
- Quyền mới khai báo trong `miho-core/src/permissions.rs` (`FEATURES`), tự đồng bộ vào CSDL.
- Lỗi trả theo RFC 7807 kèm `code` máy đọc được; POST chống tạo trùng bằng header `Idempotency-Key`; sửa chứng từ dùng khoá lạc quan qua trường `version`.
- Giao diện, thông báo lỗi và comment viết bằng tiếng Việt.

## Cấu trúc mã nguồn

```
backend/
├── crates/
│   ├── miho-core/     # domain: giá vốn, engine kho, công nợ, hạch toán, báo cáo, phân quyền
│   └── miho-api/      # REST API (axum), middleware, xác thực, thông báo SSE
└── migrations/        # SQL migration (sqlx)
frontend/
└── src/               # React SPA: pages, components (DataTable…), api client, layouts
deploy/
├── docker-compose.yml
├── nginx/             # reverse proxy + phục vụ SPA
├── minio/             # build MinIO từ mã nguồn
├── backup/            # dịch vụ sao lưu / khôi phục
└── loadtest/          # stack tạm + kịch bản k6
docs/                  # đặc tả, kế hoạch triển khai, sơ đồ
```

## Bảo mật

- Mật khẩu băm **argon2**; access token JWT chỉ giữ trong bộ nhớ, refresh token trong cookie `HttpOnly` kèm chống CSRF.
- Tăng `users.version` để vô hiệu token cũ khi đổi quyền, vai trò hoặc kho.
- Rate limit theo IP và theo người dùng, cấu hình được lúc chạy.
- File tải lên: giới hạn 10 MB, nhận dạng MIME theo nội dung, quét ClamAV, xoá EXIF ảnh.
- Không cổng nào publish ra ngoài; mọi truy cập đi qua Cloudflare Tunnel.

## Sao lưu & khôi phục

Dịch vụ `backup` dump CSDL theo lịch, sao binlog mỗi giờ, mã hoá bằng `BACKUP_PASSPHRASE` và đẩy lên Google Drive khi có `BACKUP_REMOTE`. Khôi phục, kể cả tới một thời điểm cụ thể:

```powershell
docker compose exec -it backup restore.sh FILE [--db TÊN] [--until 'YYYY-MM-DD HH:MM:SS']
```

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/KE_HOACH_DU_AN.md](docs/KE_HOACH_DU_AN.md) | Đặc tả nghiệp vụ, nguyên tắc cốt lõi, use case, user flow |
| [docs/KE_HOACH_TRIEN_KHAI.md](docs/KE_HOACH_TRIEN_KHAI.md) | Tiến độ, việc còn lại, tiêu chí go-live |
| [docs/diagrams/](docs/diagrams/) | Sơ đồ công nghệ, triển khai, luồng request |

---

<div align="center">
<sub>Phần mềm nội bộ. Bản quyền thuộc chủ dự án Miho.</sub>
</div>
