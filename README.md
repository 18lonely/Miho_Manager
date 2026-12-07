# Miho Manager

Hệ thống quản lý bán hàng, kho, tài chính & kế toán quản trị cho Miho.

- Tài liệu kế hoạch: [docs/KE_HOACH_DU_AN.md](docs/KE_HOACH_DU_AN.md)
- Backend: Rust (axum, sqlx) — `backend/`
- Frontend: React + Vite + Ant Design — `frontend/`
- Triển khai: Docker Compose + Cloudflare Tunnel — `deploy/`

## Chạy môi trường

Yêu cầu: Docker Desktop (WSL2). Không cần cài Rust/Node trên máy chủ — mọi thứ build trong container.

```powershell
cd deploy
copy .env.example .env   # rồi sửa mật khẩu, token tunnel
docker compose up -d --build                    # app nội bộ
docker compose --profile tunnel up -d           # thêm Cloudflare Tunnel (cần CF_TUNNEL_TOKEN)
```

- App: `https://app.onlyforme.site` (qua Cloudflare Tunnel) hoặc `http://localhost:${WEB_PORT}` trên máy chủ (mặc định 8080, đặt trong `deploy/.env`)
- Lần chạy đầu, API tự chạy migration, đồng bộ danh mục quyền và tạo tài khoản `admin` với mật khẩu lấy từ `ADMIN_INITIAL_PASSWORD` trong `.env`; lần đăng nhập đầu bắt buộc đổi mật khẩu. Đã có `admin` thì không bao giờ ghi đè mật khẩu.
- Kiểm tra: `GET /api/v1/health`.

## Phát triển

- Frontend: `cd frontend; npm install; npm run dev` (cổng 5173, proxy `/api` sang `MIHO_WEB_URL`, mặc định `http://localhost:8080`).
- Backend không cần Rust cài sẵn — kiểm tra/test trong container:

```powershell
docker run --rm -v "${PWD}\backend:/src" -v miho-cargo-registry:/usr/local/cargo/registry -v miho-cargo-target:/src/target -w /src rust:1-bookworm cargo test
```

- MinIO: image chính thức đã ngừng phát hành nên `deploy/minio/Dockerfile` build từ mã nguồn tag `RELEASE.2025-10-15T17-29-55Z`.

## Cấu trúc

```
backend/
  crates/miho-core   # domain, truy cập DB, engine tồn kho/giá vốn/hạch toán
  crates/miho-api    # REST API (axum)
  migrations/        # SQL migration (sqlx), chạy tự động khi API khởi động
frontend/            # React SPA
deploy/              # docker-compose, nginx, minio, sao lưu
docs/                # kế hoạch, câu hỏi
```
