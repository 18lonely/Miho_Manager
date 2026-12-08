# KẾ HOẠCH DỰ ÁN — MIHO MANAGER
### Hệ thống quản lý bán hàng, kho, tài chính & kế toán quản trị

| Mục | Nội dung |
|---|---|
| Ngày | 07/12/2026 |
| Tên miền | `onlyforme.site` |
| Phạm vi tài liệu | Phạm vi, nguyên tắc nghiệp vụ, kiến trúc, đặc tả chức năng, use case, user flow, ERD, API, hạch toán, yêu cầu phi chức năng, rủi ro |
| Kế hoạch triển khai & tiến độ | [KE_HOACH_TRIEN_KHAI.md](KE_HOACH_TRIEN_KHAI.md) |

GĐ1 / GĐ2: giai đoạn triển khai. Các sơ đồ kiến trúc nằm trong thư mục [`diagrams/`](diagrams/).

---

## Mục lục
1. [Tổng quan dự án](#1-tổng-quan-dự-án)
2. [Nguyên tắc nghiệp vụ cốt lõi](#2-nguyên-tắc-nghiệp-vụ-cốt-lõi)
3. [Kiến trúc kỹ thuật & hạ tầng](#3-kiến-trúc-kỹ-thuật--hạ-tầng)
4. [Tác nhân & vai trò](#4-tác-nhân--vai-trò)
5. [Đặc tả chức năng theo module](#5-đặc-tả-chức-năng-theo-module)
6. [Tính năng dùng chung](#6-tính-năng-dùng-chung)
7. [Use case](#7-use-case)
8. [User flow](#8-user-flow)
9. [Thiết kế CSDL — ERD](#9-thiết-kế-csdl--erd)
10. [Thiết kế REST API](#10-thiết-kế-rest-api)
11. [Hạch toán tự động & ánh xạ tài khoản](#11-hạch-toán-tự-động--ánh-xạ-tài-khoản)
12. [Yêu cầu phi chức năng](#12-yêu-cầu-phi-chức-năng)
13. [Phân mức ưu tiên](#13-phân-mức-ưu-tiên)
14. [Rủi ro & giải pháp](#14-rủi-ro--giải-pháp)

---

## 1. Tổng quan dự án

### 1.1 Mục tiêu
Xây dựng web app nội bộ cho Miho quản lý xuyên suốt: **bán hàng → kho → mua hàng → thu chi → công nợ → chi phí → kế toán quản trị → báo cáo**, phân quyền chi tiết tới từng nút bấm, và cung cấp **MCP server** để AI agent đọc dữ liệu phục vụ thống kê, báo cáo.

### 1.2 Phạm vi Giai đoạn 1 (GĐ1)
| Nhóm | Module |
|---|---|
| Bán hàng | Đơn hàng bán, Khách hàng, Trả hàng / Đổi hàng, Bảng giá |
| Mua hàng | Nhà cung cấp, Đơn mua hàng (PO), Nhập theo PO, Chi phí mua hàng (landed cost), Trả hàng NCC |
| Kho | Tồn kho & vị trí, Nhập kho, Xuất kho, Chuyển kho, Hàng lỗi/hỏng, Kiểm kê |
| Sản phẩm | Sản phẩm, biến thể, lô & hạn dùng, serial/IMEI, đơn vị quy đổi, ảnh, vị trí lưu kho |
| Tài chính | Sổ quỹ (nhật ký thu chi, phiếu thu, phiếu chi, tài khoản quỹ), Công nợ phải thu/phải trả, tuổi nợ, đối chiếu công nợ, **đối soát COD / tiền sàn** |
| Chi phí | Chi phí vận hành (theo danh mục + bộ phận + nhân viên), Phân bổ chi phí |
| Kế toán | Kỳ kế toán, Hệ thống tài khoản (TT99/2025) & ánh xạ, Sổ nhật ký chung (tự động hạch toán), **Sổ cái, Bảng cân đối phát sinh**, kết chuyển 911 tự động |
| Báo cáo | Tổng quan, Lãi lỗ, Sản phẩm, Kho vận, Dòng tiền, Công nợ, Hiệu suất, Kênh bán |
| Nền tảng | Danh mục nền (màu nhãn), Người dùng, Vai trò & phân quyền, Nhật ký hoạt động, Log kỹ thuật, Sao lưu, **Thiết kế mẫu in kéo thả**, **Thông báo Zalo bot** |
| AI | MCP server read-only |

### 1.3 Ngoài phạm vi GĐ1
- Tích hợp sàn TMĐT (Shopee/TikTok/Lazada), API đơn vị vận chuyển, hoá đơn điện tử → nhập tay ở GĐ1, thiết kế sẵn điểm mở rộng. *Ngoại lệ:* Zalo bot (thông báo) và Google Drive (sao lưu).
- Khuyến mãi / voucher.
- Chi phí định kỳ tự sinh, ngân sách vs thực tế, chi phí trả trước phân bổ nhiều kỳ.
- Đa chi nhánh / đa công ty (hệ thống phục vụ **1 công ty, nhiều kho**).
- Ứng dụng mobile native / PWA — chỉ web responsive.
- Xác thực 2 lớp (2FA), đa ngôn ngữ (chỉ tiếng Việt), ngoại tệ (chỉ VND).
- Chuyển dữ liệu cũ — hệ thống **bắt đầu trắng** (chỉ nhập danh mục & số dư đầu bằng tay/Excel nếu cần).

### 1.4 Thuật ngữ
| Thuật ngữ | Giải thích |
|---|---|
| SKU / Biến thể | Đơn vị hàng hoá nhỏ nhất được quản lý tồn (vd: Áo A – Đỏ – M) |
| ĐVT cơ sở | Đơn vị dùng để lưu tồn kho; các ĐVT khác quy đổi theo hệ số |
| Landed cost | Chi phí mua hàng (vận chuyển, bốc xếp, thuế NK…) cộng vào giá vốn hàng nhập |
| Cost layer | Lớp giá vốn FIFO, mỗi lần nhập sinh 1 lớp |
| Giữ hàng (reserve) | Số lượng đã cam kết cho đơn đã xác nhận nhưng chưa xuất |
| Tồn khả dụng | Tồn thực tế − Đang giữ |
| Open item | Chứng từ công nợ còn dư nợ, dùng tính tuổi nợ |
| PII | Dữ liệu cá nhân (SĐT, email, MST, địa chỉ) |

---

## 2. Nguyên tắc nghiệp vụ cốt lõi

| Nhóm | Nguyên tắc |
|---|---|
| Tổ chức | 1 công ty, nhiều kho (hiện 2 kho). Người dùng nội bộ, khoảng 200 đơn/ngày, 200 SKU. Chỉ VND, chỉ tiếng Việt, chỉ web responsive (không app native/PWA), không xác thực 2 lớp. Hệ thống bắt đầu với dữ liệu trắng; danh mục và số dư đầu nhập tay hoặc import Excel |
| Quy mô kỹ thuật | Chịu tải 1.000 người dùng đồng thời; rate limit theo IP gốc; file upload ≤ 10 MB |
| Sản phẩm | Có biến thể, lô & hạn dùng, serial/IMEI, đơn vị quy đổi (không BOM). Tồn tối thiểu đặt theo SKU × kho. Mỗi SKU có đúng 1 vị trí (mã 1 cấp) trong mỗi kho |
| Giá vốn | Một phương pháp cho toàn hệ thống: FIFO, bình quân di động hoặc bình quân cuối kỳ; chỉ đổi khi sang kỳ kế toán chưa phát sinh chứng từ. Giá vốn tính chung toàn công ty, không theo kho. Với FIFO, hàng theo lô/serial lấy giá nhập của chính lô/serial được xuất |
| Kho | Tuyệt đối cấm tồn âm. Chuyển kho 2 bước (xuất → đang chuyển → nhận). Hàng lỗi là tình trạng "Lỗi" trong cùng kho; huỷ ghi 632, huỷ và thanh lý phải được duyệt. Kiểm kê không khoá kho, tự tính biến động sau thời điểm chụp sổ. Lô hết hạn bị chặn bán và xuất, trừ xuất huỷ và trả NCC; ngưỡng cảnh báo cận date đặt theo sản phẩm |
| Đối tác | Khách hàng, nhà cung cấp, ĐVVC và sàn dùng chung bảng `partners`, giao diện và công nợ tách riêng. Mỗi khách hàng 1 SĐT, SĐT là duy nhất. Địa chỉ nhập tự do trong 1 ô. Loại khách hàng do người dùng tự thiết lập. Không bù trừ công nợ phải thu với phải trả của cùng đối tác |
| Chính sách giá & nợ | Bảng giá theo loại khách hàng, chiết khấu từng dòng, hạn mức nợ và số ngày được nợ cho từng khách hàng. Hạn thanh toán tính từ ngày giao |
| Bán hàng | VAT tính theo từng dòng, giá niêm yết chưa gồm VAT. Phí ship thu khách không chịu VAT, hạch toán doanh thu dịch vụ 5113. Làm tròn đến đồng ở từng dòng, tổng bằng cộng các dòng. Duyệt đơn 1 cấp theo quy tắc (chiết khấu vượt %, vượt hạn mức nợ, giá dưới giá vốn, tổng đơn lớn), ngưỡng và vai trò duyệt cấu hình được. "Đã xác nhận" giữ hàng, thiếu tồn thì chặn xác nhận. "Đã xuất hàng" tự sinh phiếu xuất, trừ tồn, chốt giá vốn, ghi qua TK 157. Doanh thu ghi nhận khi "Đã giao". Đơn tự hoàn tất khi đã giao và thanh toán đủ. Thủ kho chọn lô/serial khi xuất, hệ thống gợi ý FEFO |
| Giao hàng | Giao thất bại: phí ship chiều về do công ty chịu (ghi chi phí đơn hàng), được giao lại trên cùng đơn. Huỷ đơn đã thu tiền: người dùng chọn hoàn tiền hoặc giữ làm tiền khách trả trước |
| Mua hàng | Đơn mua (PO): tạo → duyệt → nhập kho theo PO nhiều lần → công nợ NCC. Cho nhận vượt số lượng đặt tối đa % cấu hình. Công nợ NCC ghi khi nhập kho. Chi phí mua hàng (landed cost) hạch toán tách TK 1562; phần thuộc hàng đã bán đưa vào giá vốn kỳ hiện tại |
| Đổi trả | Khách trả hàng, khách đổi hàng, trả hàng NCC. Hàng đổi mới tính theo giá hiện hành và đi qua giao vận như đơn thường. Trả NCC bắt buộc gắn phiếu nhập gốc. Không cho trả hàng không có đơn gốc |
| Thu chi & công nợ | Phiếu thu/chi không qua duyệt, ghi sổ ngay. Tiền COD và tiền sàn quản lý như công nợ phải thu với ĐVVC/sàn, đối soát bằng phiếu nhập tay |
| Chi phí | Chi phí vận hành ghi theo danh mục chi phí + bộ phận, liên kết phiếu chi hoặc ghi nợ phải trả. Lương ghi chi tiết từng nhân viên. Chi phí đơn hàng (ship thực trả, phí sàn, hoa hồng, đóng gói, phí COD…) nhập tay trên đơn để tính lãi ròng đơn |
| Phân bổ chi phí | Đích: giá vốn hàng nhập, kênh bán, đơn hàng/sản phẩm, bộ phận/nhân viên. Tiêu thức: doanh thu/giá trị hoặc số lượng. Phân bổ quản trị chỉ phục vụ báo cáo, không sinh bút toán; mỗi quy tắc chạy độc lập; bộ phận/nhân viên phân bổ theo doanh thu do nhân viên phụ trách |
| Kế toán | Chế độ TT99/2025, hạch toán tự động từ chứng từ qua bảng ánh xạ tài khoản. Kỳ kế toán theo tháng, năm tài chính mặc định bắt đầu tháng 1. Sổ nhật ký chung, Sổ cái, Bảng cân đối phát sinh. Kết chuyển 911 tự động khi đóng kỳ |
| Phân quyền | Quyền chi tiết tới từng nút bấm. Phạm vi dữ liệu: Sales chỉ thấy khách hàng và đơn mình phụ trách, Thủ kho chỉ thấy kho được gán, vai trò khác thấy tất cả |
| Nhật ký | Nhật ký hoạt động lưu vĩnh viễn; log kỹ thuật lưu 30 ngày |
| Thông báo | Trong app và Zalo bot gửi vào nhóm Zalo nội bộ |
| Sao lưu | Tự động hằng ngày, giữ bản local và đẩy 1 bản ra Google Drive |
| Tích hợp | GĐ1 không tích hợp sàn TMĐT, API ĐVVC hay hoá đơn điện tử; ngoại lệ là Zalo bot và Google Drive. MCP server chỉ đọc cho Claude Desktop / Claude Code qua Internet (tunnel + token); agent được xem giá vốn và lãi, dữ liệu cá nhân bị che |

---

## 3. Kiến trúc kỹ thuật & hạ tầng

### 3.1 Công nghệ

![Công nghệ sử dụng](diagrams/cong-nghe.svg)

| Lớp | Công nghệ | Trạng thái |
|---|---|---|
| Backend API | Rust (stable), **axum** + tokio + tower | Đang dùng |
| Truy cập DB | **sqlx** (MySQL), truy vấn lúc chạy bằng `query`/`query_as`, build không cần CSDL | Đang dùng |
| Tiền tệ / số lượng | `rust_decimal`, không dùng float cho tiền | Đang dùng |
| CSDL | **MySQL 8.4 LTS**, InnoDB, `utf8mb4` | Đang dùng |
| Cache / rate limit | **Redis 7** | Đang dùng |
| Lưu file | **MinIO** (S3 compatible), build từ mã nguồn tag `RELEASE.2025-10-15T17-29-55Z` | Đang dùng |
| Quét virus | **ClamAV** (container `clamav`, giao tiếp clamd) | Đang dùng |
| Auth | Access token JWT ngắn hạn + refresh token cookie HttpOnly, mật khẩu Argon2id | Đang dùng |
| Log | `tracing` + `tracing-subscriber` (JSON) | Đang dùng; ghi bảng `tech_logs` (WARN trở lên) dự kiến |
| Frontend | React 18 + Vite + TypeScript, **Ant Design 5**, TanStack Query, React Router | Đang dùng |
| Form phức tạp | React Hook Form + Zod | Dự kiến (hiện dùng Form của Ant Design) |
| Tài liệu API | OpenAPI 3 (utoipa) + Swagger UI, chỉ truy cập nội bộ | Dự kiến |
| Job nền | Worker Rust riêng, hàng đợi trên Redis Streams: xuất Excel, tính giá vốn, phân bổ, sao lưu, gửi thông báo | Dự kiến |
| Thiết kế mẫu in | **pdfme** (designer kéo thả mã nguồn mở, có bảng, barcode/QR, xuất PDF) nhúng vào React | Dự kiến |
| Thông báo Zalo | Worker gửi qua API Zalo Bot vào nhóm nội bộ | Dự kiến |
| Sao lưu ngoài | `rclone` → Google Drive | Dự kiến |
| Biểu đồ | Apache ECharts | Dự kiến |
| Excel | `rust_xlsxwriter` (xuất), `calamine` (nhập) | Dự kiến |
| MCP | Rust, SDK chính thức `rmcp`, transport Streamable HTTP | Dự kiến |
| Hạ tầng | Docker Desktop (WSL2) trên Windows 11, Cloudflare Tunnel | Đang dùng |

### 3.2 Sơ đồ triển khai

![Sơ đồ triển khai](diagrams/trien-khai.svg)

**Docker services:**
- Đang chạy: `mysql`, `redis`, `minio`, `clamav`, `api`, `web`; `cloudflared` bật bằng `docker compose --profile tunnel up -d`.
- Dự kiến: `worker`, `mcp`, `backup`; `api` chạy 2 replica khi cần tăng tải.
- Không publish cổng nào ra Internet, các cổng chỉ bind `127.0.0.1`; mọi truy cập từ ngoài đi qua tunnel.

**Hostname (Cloudflare Tunnel):** `app.onlyforme.site` → web/api · `mcp.onlyforme.site` → mcp · `files.onlyforme.site` (tuỳ chọn, presigned URL MinIO). Nameserver của `onlyforme.site` đặt tại Cloudflare.

### 3.3 Rate limit theo IP gốc
- **Xác định IP gốc**: lấy header `CF-Connecting-IP` **chỉ khi** kết nối đến từ container `cloudflared` (mạng Docker nội bộ); ngược lại dùng IP socket. Không tin `X-Forwarded-For` từ client.
- **Thuật toán**: GCRA / sliding window bằng Lua script trên Redis (atomic), hoạt động đúng khi chạy nhiều replica API.
- **Tầng giới hạn** (giá trị cấu hình được trong Quản trị hệ thống):

| Nhóm | Khoá | Mặc định |
|---|---|---|
| Toàn cục | IP | 1.500 req/phút (đủ cho ~10 người chung IP văn phòng) |
| Đăng nhập | IP + username | 10 lần/15 phút; sai 5 lần liên tiếp → khoá tài khoản 15 phút |
| Upload | IP + user | 30 file/phút |
| Xuất file / báo cáo nặng | user | 10 lần/phút |
| Người dùng đã đăng nhập | user_id | 600 req/phút |
| MCP | token | 60 truy vấn/phút |

- Trả `429 Too Many Requests` + `Retry-After`, `X-RateLimit-Limit/Remaining/Reset`.
- Danh sách IP whitelist/blacklist quản lý trên giao diện. Văn phòng ~10 người chung 1 IP: hạn mức toàn cục theo IP đã nâng; có thể khai báo IP văn phòng vào nhóm "tin cậy" với hạn mức riêng. Giới hạn theo `user_id` vẫn áp dụng nên 1 người không làm nghẽn cả văn phòng.
- Tuỳ chọn thêm lớp Cloudflare WAF Rate Limiting Rules ở edge.

### 3.4 Upload file (≤ 10 MB)
- Chặn 3 lớp: Nginx `client_max_body_size 10m`, axum `DefaultBodyLimit`, kiểm tra lại khi stream vào MinIO.
- Whitelist định dạng: ảnh `jpg/png/webp`, tài liệu `pdf/xlsx/docx`, kiểm tra **magic bytes** (không tin đuôi file/Content-Type).
- Ảnh sản phẩm: tự tạo thumbnail (200px, 600px) bằng worker, chuyển `webp`, xoá EXIF.
- File lưu MinIO theo key `yyyy/mm/<uuid>.<ext>`; metadata trong bảng `files`. Tải xuống qua API (kiểm quyền) hoặc presigned URL hết hạn 5 phút.
- Quét virus bằng ClamAV trước khi lưu MinIO (file nhiễm → từ chối, ghi log cảnh báo).

### 3.5 Đáp ứng 1.000 người dùng đồng thời
- 1.000 CCU ≈ 50–200 req/s giờ cao điểm (ước tính, mỗi user 1 thao tác / 5–20 giây). axum xử lý dễ dàng; nút thắt là MySQL.
- Biện pháp: connection pool (sqlx, 50–100 kết nối), index theo các bộ lọc chính, phân trang server-side, cache Redis cho danh mục/quyền/cấu hình (invalidate theo sự kiện), báo cáo nặng đọc từ bảng tổng hợp (`report_daily_*`) cập nhật bởi worker, xuất Excel chạy nền.
- **Chiến lược phân trang** (chọn 09/12, mục tiêu vẫn nhanh khi bảng ~2 triệu dòng):
  - Điều kiện chung: mỗi bộ lọc hay dùng có index dạng (cột lọc bằng, cột sắp xếp) để MySQL đọc đúng số dòng của trang, không quét rồi sắp xếp cả bảng.
  - **Danh sách chứng từ** (đơn bán, đơn mua, phiếu kho, phiếu thu chi, đối tác, sản phẩm…): giữ phân trang theo số trang (OFFSET) cho người dùng quen, nhưng:
    - mặc định lọc theo khoảng ngày gần đây (vd 90 ngày), người dùng tự nới ra;
    - lấy trang theo kiểu *deferred join*: lấy `id` của trang trên bảng chính trước (theo index), rồi mới join các bảng tên (khách hàng, kho, kênh…) cho đúng các dòng đó;
    - không đếm chính xác mỗi lần: đếm có trần (`COUNT` trên câu con `LIMIT 10001`, quá thì hiện "hơn 10.000"), câu đếm chỉ join bảng khi bộ lọc cần;
    - tìm nhanh theo mã / SĐT / mã vận đơn dùng tiền tố (`LIKE 'x%'`), tìm theo một phần tên dùng FULLTEXT ngram (không dùng `LIKE '%x%'` trên bảng lớn).
  - **Sổ và nhật ký đọc tuần tự** (nhật ký hoạt động, thông báo, thẻ kho, Sổ cái, sổ quỹ, sổ chi tiết công nợ): phân trang **keyset**:
    - điều kiện `(ngày, id)` nhỏ hơn / lớn hơn con trỏ của dòng cuối trang trước, `LIMIT n + 1` để biết còn trang sau, không đếm tổng;
    - giao diện Trước / Sau hoặc "Tải thêm", không nhảy tới trang N;
    - sổ có số dư luỹ kế thì số dư đầu trang = số dư đầu kỳ + tổng phát sinh trước con trỏ;
    - không còn trả về toàn bộ dòng trong khoảng ngày rồi chia trang trên trình duyệt.
- Bảng lớn (`activity_logs`, `stock_moves`, `journal_lines`) dùng **partition theo tháng**.
- Kiểm thử tải bằng k6 với kịch bản 1.000 VU trước go-live.
- **Khối lượng dữ liệu thực tế nhỏ** (~200 đơn/ngày ≈ 73.000 đơn/năm, 200 SKU, 2 kho) → CSDL sau 1 năm chỉ vài GB; nút thắt chính là RAM của VPS.

**Phân bổ tài nguyên trên VPS (i7 thế hệ 6, 4C/8T, 16 GB RAM, SSD 256 GB)**

| Thành phần | RAM | Ghi chú |
|---|---|---|
| Windows 11 + Docker Desktop | ~4 GB | Giữ tối thiểu, tắt ứng dụng nền |
| WSL2 (`.wslconfig memory=11GB, processors=6`) | 11 GB | Chứa toàn bộ container |
| ├ MySQL | 3 GB | `innodb_buffer_pool_size=2G`, `max_connections=200` |
| ├ ClamAV | 1,5 GB | Tốn RAM nhất sau MySQL; có thể chỉ bật khi upload (on-demand) nếu thiếu RAM |
| ├ MinIO | 0,5 GB | |
| ├ Redis | 0,3 GB | `maxmemory 256mb`, `allkeys-lru` cho cache |
| ├ api ×2, worker, mcp | ~0,6 GB | Rust rất nhẹ |
| ├ web (Nginx), cloudflared, backup | ~0,2 GB | |
| └ Dự phòng | ~4,9 GB | |

| Ổ đĩa (256 GB) | Dung lượng dự kiến |
|---|---|
| Windows + Docker Desktop + image | ~80–100 GB |
| MySQL (năm đầu) + binlog 7 ngày | ~5–15 GB |
| MinIO (ảnh SP, chứng từ) | ~10–30 GB |
| Bản sao lưu local (giữ 7 ngày) | ~10–20 GB |
| **Cảnh báo** khi ổ trống < 20% | job giám sát gửi Zalo |

> Phần cứng này đủ cho tải thực tế của Miho (người dùng nội bộ, 200 đơn/ngày). Mục tiêu 1.000 người đồng thời sẽ được kiểm chứng bằng k6; nếu không đạt thì nâng RAM lên 32 GB là bước đầu tiên.

### 3.6 Lưu ý vận hành Docker trên Windows 11
- Dùng **named volume trong WSL2** cho MySQL/MinIO (không bind-mount thư mục NTFS — I/O chậm, dễ lỗi quyền).
- Cấu hình `.wslconfig` cấp RAM/CPU cố định cho WSL2.
- Docker Desktop cần phiên đăng nhập Windows để tự khởi động → cấu hình auto-login hoặc chạy dưới dạng service; đặt `restart: unless-stopped` cho mọi container.
- Kiểm soát Windows Update (active hours) để tránh khởi động lại giờ làm việc.
- Giấy phép Docker Desktop: miễn phí với doanh nghiệp nhỏ (< 250 nhân viên **và** < 10 triệu USD doanh thu/năm) — cần tự xác nhận.

### 3.7 Bảo mật
- HTTPS end-to-end qua Cloudflare; cookie `Secure; HttpOnly; SameSite=Strict`; CSRF token cho thao tác ghi.
- Mật khẩu Argon2id; chính sách độ mạnh mật khẩu cấu hình được.
- Kiểm quyền ở **backend** cho mọi endpoint (frontend chỉ ẩn/hiện nút).
- Optimistic locking (`version`) chống ghi đè khi 2 người cùng sửa.
- Mọi thao tác ghi đều ghi `activity_logs` (trước/sau).
- Secret qua biến môi trường / Docker secrets, không commit.
- Truy cập MinIO console, Swagger, Adminer… chỉ qua Cloudflare Access (Zero Trust).

### 3.8 Sao lưu
| Đối tượng | Cách | Tần suất | Lưu giữ |
|---|---|---|---|
| MySQL | `mysqldump --single-transaction` + nén + mã hoá AES | Hằng ngày 01:00 + binlog để khôi phục theo thời điểm | Local: 7 bản ngày (ổ 256 GB). Google Drive: 30 bản ngày, 12 bản tháng |
| MinIO | `rclone sync` sang Google Drive | Hằng ngày | Bản sao mới nhất + thùng rác Drive |
| Cấu hình | `.env`, `docker-compose`, cert tunnel | Mỗi lần thay đổi | — |

- Kiểm tra khôi phục tự động hằng tuần vào DB tạm, báo kết quả trên màn hình Sao lưu; lỗi sao lưu → gửi Zalo.
- Đích ngoài VPS: **Google Drive** qua `rclone`. Bản sao luôn được mã hoá trước khi đẩy lên.

### 3.9 Cấu trúc mã nguồn
```
MihoManager/
├─ backend/                  # Cargo workspace
│  ├─ crates/miho-core/      # phần không phụ thuộc HTTP: cấu hình, lỗi, mật khẩu/JWT, danh mục quyền,
│  │                         # đánh số chứng từ, chuẩn hoá văn bản, ghi audit; engine tồn kho, giá vốn, hạch toán
│  ├─ crates/miho-api/       # axum: route /api/v1, extractor AuthUser, rate limit, upload/MinIO/ClamAV
│  └─ migrations/            # sqlx migrate, tự chạy khi API khởi động
├─ frontend/                 # React + Vite + Ant Design
├─ deploy/                   # docker-compose, nginx, Dockerfile MinIO, .env.example
└─ docs/                     # tài liệu dự án, sơ đồ
```
Worker và MCP server dự kiến là các crate binary bổ sung trong cùng workspace, dùng chung `miho-core`.

---

## 4. Tác nhân & vai trò

### 4.1 Tác nhân
| Tác nhân | Mô tả |
|---|---|
| Quản trị hệ thống (Admin) | Cấu hình hệ thống, người dùng, vai trò, sao lưu, MCP |
| Giám đốc / Quản lý | Duyệt đơn/PO, xem toàn bộ báo cáo |
| Nhân viên kinh doanh (Sales) | Tạo & theo dõi đơn, khách hàng, thu tiền |
| Nhân viên mua hàng | NCC, PO, theo dõi nhập |
| Thủ kho | Nhập/xuất/chuyển kho, kiểm kê, hàng lỗi |
| Thủ quỹ | Phiếu thu/chi, sổ quỹ |
| Kế toán | Công nợ, chi phí, phân bổ, kỳ kế toán, sổ nhật ký chung |
| AI Agent | Đọc dữ liệu qua MCP |
| Hệ thống (System) | Job nền: giá vốn, phân bổ, sao lưu, cảnh báo |

### 4.2 Vai trò mặc định
Admin, Giám đốc, Quản lý bán hàng, Nhân viên kinh doanh, Mua hàng, Thủ kho, Thủ quỹ, Kế toán. Vai trò là dữ liệu — Admin tạo thêm/sửa tuỳ ý (vai trò `Admin` hệ thống không xoá được).

---

## 5. Đặc tả chức năng theo module

> Mỗi danh sách đều có tính năng dùng chung ở §6 (tìm kiếm, bộ lọc nâng cao, cột tuỳ chỉnh, xuất Excel, in…). Phần dưới chỉ liệt kê bộ lọc đặc thù.

### 5.1 Quản lý đơn hàng bán

#### 5.1.1 Thông tin đơn
| Trường | Kiểu | Bắt buộc | Ghi chú |
|---|---|---|---|
| Mã đơn | text | Tự sinh | Mẫu `DH{YYMM}{#####}`, cấu hình được |
| Khách hàng | ref partners (is_customer) | ✔ | Chọn nhanh / tạo nhanh KH; tự điền SĐT, địa chỉ mặc định, bảng giá, NV phụ trách |
| Kênh bán hàng | ref sales_channels | ✔ | |
| Đơn vị vận chuyển | ref shipping_carriers | | Có "Tự giao" / "Khách tự lấy" |
| Kho xuất hàng | ref warehouses | ✔ | Chỉ kho user được phân quyền |
| Ngày đặt hàng | datetime | ✔ | Mặc định hiện tại |
| Ngày giao dự kiến | date | | ≥ ngày đặt |
| NV phụ trách | ref users | ✔ | Mặc định người tạo / NV phụ trách KH |
| Người nhận | text | ✔ | |
| Địa chỉ giao hàng | text tự do | ✔ | nhập tự do; mặc định lấy địa chỉ KH, sửa được trên đơn |
| SĐT liên hệ | text | ✔ | Kiểm tra định dạng VN; mặc định SĐT KH, sửa được trên đơn (người nhận khác) |
| Bên thu tiền | enum | ✔ | **Khách trả trực tiếp** / **ĐVVC thu hộ (COD)** / **Sàn thu hộ** — quyết định đối tượng công nợ của đơn |
| Số tiền COD | money | | Mặc định = Tổng thanh toán − đã thu trước; chỉ với bên thu là ĐVVC |
| Mã vận đơn | text | | Nhập khi giao cho ĐVVC |
| Ghi chú đơn hàng | text | | In ra phiếu giao |
| Ghi chú nội bộ | text | | Không in |
| Bảng giá áp dụng | ref price_lists | | Theo loại KH, sửa được nếu có quyền |
| Hạn thanh toán | date | | = **ngày giao** + số ngày được nợ của KH |
| Trạng thái đơn | enum | | Xem 5.1.4 |
| Trạng thái thanh toán | enum | | Chưa TT / TT một phần / Đã TT / Đã hoàn tiền (một phần/toàn bộ) |
| Đính kèm | files | | ≤ 10 MB/file |

#### 5.1.2 Danh sách sản phẩm (dòng đơn)
| Trường | Ghi chú |
|---|---|
| SKU / tên / ảnh | Tìm theo SKU, tên, barcode; quét mã vạch |
| ĐVT | Chọn trong các ĐVT quy đổi của SP; tự tính `base_qty = qty × hệ số` |
| Số lượng | > 0; hiển thị tồn khả dụng (đã trừ lô hết hạn); **chặn xác nhận** nếu vượt |
| Đơn giá | Lấy theo bảng giá → giá niêm yết; sửa được nếu có quyền `sales.order.edit_price` |
| Chiết khấu dòng | % hoặc số tiền |
| Thuế suất | Mặc định theo SP (0/5/8/10%/KCT) |
| Thành tiền | Tự tính |
| Giá vốn | Chỉ hiển thị với quyền `product.cost.view`; chốt khi xuất kho |
| Lô / Serial | Thủ kho chọn ở bước xuất kho, hệ thống gợi ý lô hạn gần nhất |

#### 5.1.3 Bảng tính đơn hàng
```
Thành tiền dòng (trước CK)  = SL × Đơn giá
CK dòng                     = % × Thành tiền dòng   hoặc  số tiền
Tiền hàng dòng              = Thành tiền dòng − CK dòng
TẠM TÍNH                    = Σ Tiền hàng dòng
CHIẾT KHẤU TOÀN ĐƠN         = % × Tạm tính          hoặc  số tiền
   → phân bổ xuống từng dòng theo tỷ lệ Tiền hàng dòng (để tính VAT đúng)
Giá tính thuế dòng          = Tiền hàng dòng − CK toàn đơn phân bổ
VAT dòng                    = Giá tính thuế dòng × Thuế suất dòng
THUẾ VAT                    = Σ VAT dòng  (phí vận chuyển KHÔNG chịu VAT)
PHÍ VẬN CHUYỂN              = phí thu của khách → doanh thu dịch vụ 5113
TỔNG THANH TOÁN             = Tạm tính − CK toàn đơn + Phí vận chuyển + Thuế VAT
Đã thanh toán / Còn phải thu
```
- Làm tròn: làm tròn đến đồng ở **từng dòng** (CK phân bổ, giá tính thuế, VAT); các tổng = cộng các dòng đã làm tròn. Phần lệch do phân bổ CK toàn đơn dồn vào dòng có giá trị lớn nhất.
- Hiển thị thêm (theo quyền): **Giá vốn**, **Chi phí đơn hàng**, **Lãi gộp** = DT thuần − Giá vốn, **Lãi ròng đơn** = Lãi gộp − Chi phí đơn hàng.

#### 5.1.4 Trạng thái đơn
| Mã | Trạng thái | Ý nghĩa / tác động |
|---|---|---|
| DRAFT | Nháp | Sửa tự do, không tác động kho/công nợ |
| PENDING_APPROVAL | Chờ duyệt | Duyệt **1 cấp** khi vi phạm 1 trong các quy tắc: CK dòng/đơn vượt %, dư nợ + đơn > hạn mức, giá sau CK < giá vốn, tổng đơn > ngưỡng. Ngưỡng & vai trò duyệt cấu hình trong Quản trị |
| CONFIRMED | Đã xác nhận | **Giữ hàng** tại kho xuất; khoá sửa dòng (sửa phải quay về Nháp, nhả giữ hàng) |
| SHIPPED | Đã xuất hàng | **Tự sinh phiếu xuất kho**, trừ tồn, chốt giá vốn; bút toán Nợ 157 / Có 156 (hàng gửi đi bán) |
| IN_TRANSIT | Đang vận chuyển | Đã bàn giao ĐVVC, có mã vận đơn |
| DELIVERED | Đã giao | Khách đã nhận → **ghi nhận doanh thu, giá vốn (632/157), công nợ** với đối tượng theo "Bên thu tiền"; hạn thanh toán = ngày giao + số ngày nợ |
| COMPLETED | Hoàn tất | **Tự động** khi Đã giao + thanh toán đủ; với đơn COD/sàn: khi đối soát xong |
| CANCELLED | Đã huỷ | Chỉ từ Nháp/Chờ duyệt/Đã xác nhận (hoặc Giao thất bại sau khi hàng về kho); nhả giữ hàng; bắt buộc lý do; nếu đã thu tiền → chọn hoàn tiền hoặc giữ làm tiền khách trả trước |
| DELIVERY_FAILED | Giao thất bại / Hoàn về | Từ Đang vận chuyển; hàng về kho → phiếu nhập hoàn (Nợ 156 / Có 157); phí ship chiều về ghi **chi phí đơn hàng**; sau đó **giao lại trên cùng đơn** (xuất lại) hoặc huỷ |

#### 5.1.5 Chi tiết đơn hàng (các tab)
| Tab | Nội dung |
|---|---|
| Chi tiết sản phẩm | Dòng hàng, lô/serial đã xuất, SL đã trả, giá vốn (theo quyền) |
| Chi phí đơn hàng | Chi phí công ty tự chịu: loại chi phí (danh mục nền), số tiền, VAT, đối tượng nhận (ĐVVC/sàn/NV), trạng thái thanh toán, ghi chú, chứng từ; tổng hợp lãi ròng đơn |
| Sổ quỹ & thanh toán | Phiếu thu/chi gắn đơn, số tiền đã thu, còn nợ, hạn thanh toán; nút "Thu tiền" tạo nhanh phiếu thu; hoàn tiền |
| Lịch sử đơn hàng | Timeline: tạo, sửa (diff trường), chuyển trạng thái, in, thu tiền, đổi trả… kèm người & thời gian |
| Chứng từ liên quan | Phiếu xuất, phiếu nhập hoàn, phiếu trả/đổi, bút toán |
| Đính kèm | File, ảnh |

#### 5.1.6 Bộ lọc đặc thù
Mã đơn, KH (tên/SĐT), kênh, ĐVVC, kho, NV phụ trách, trạng thái đơn (nhiều), trạng thái thanh toán, khoảng ngày đặt/giao dự kiến/giao thực tế, khoảng tổng tiền, có/không công nợ quá hạn, có đổi trả, SKU có trong đơn, mã vận đơn, người tạo. Tab nhanh theo trạng thái kèm số đếm.

#### 5.1.7 Thao tác
Tạo, sửa, sao chép đơn, gửi duyệt, duyệt/từ chối, xác nhận, xuất hàng, cập nhật vận chuyển, xác nhận giao, giao thất bại, giao lại, hoàn tất, huỷ, thu tiền, tạo trả hàng/đổi hàng từ đơn, in (đơn A4, phiếu giao A5, bill K80 — mẫu thiết kế kéo thả, Q38), xuất Excel, thao tác hàng loạt (xác nhận, in, đổi trạng thái vận chuyển, gán NV).

### 5.2 Quản lý khách hàng
| Trường | Ghi chú |
|---|---|
| Mã KH | Tự sinh `KH#####`, sửa được |
| Tên khách hàng | ✔ |
| Số điện thoại | ✔ **Duy nhất**, mỗi KH **1 SĐT**; chuẩn hoá trước khi so trùng (bỏ khoảng trắng, +84 → 0) |
| Email | |
| Mã số thuế | 10 hoặc 13 số; kiểm định dạng |
| Loại khách hàng | Danh mục nền, Admin tự thiết lập; quyết định bảng giá |
| NV phụ trách | ref users |
| Địa chỉ | 1 địa chỉ, **nhập tự do** |
| Hạn mức công nợ | số tiền tối đa được nợ |
| Số ngày được nợ | dùng tính hạn thanh toán & quá hạn |
| Bảng giá | Mặc định theo loại KH, ghi đè được |
| Ghi chú | |
| Trạng thái | Hoạt động / Ngưng |
| Nhãn (tag) | Màu theo danh mục nền |

**Màn hình chi tiết KH (tab):** Thông tin · **Công nợ** (dư nợ hiện tại, hạn mức còn lại, sổ chi tiết công nợ) · **Tuổi nợ** (theo từng chứng từ, nhóm tuổi) · **Lịch sử đặt hàng** (đơn, tổng mua, lần mua gần nhất, AOV) · Đổi trả · Thanh toán · Đối chiếu công nợ · Nhật ký.

**Bộ lọc:** loại KH, NV phụ trách, có nợ quá hạn, khoảng dư nợ, vượt hạn mức, địa chỉ chứa…, ngày mua gần nhất, tổng mua, trạng thái, tag.
**Phạm vi dữ liệu:** vai trò Sales chỉ thấy KH mình phụ trách (và đơn của các KH đó do mình phụ trách).

### 5.3 Nhà cung cấp & Đơn mua hàng

#### 5.3.1 Nhà cung cấp
Dùng chung bảng `partners` (`is_supplier = 1`), màn hình & menu riêng. Trường như KH + số ngày được nợ NCC, tài khoản ngân hàng NCC, nhóm NCC. Tab: Thông tin · Công nợ phải trả · Tuổi nợ phải trả · Lịch sử PO/nhập hàng · Trả hàng NCC · Đối chiếu.
1 đối tác có thể vừa là KH vừa là NCC; công nợ phải thu và phải trả theo dõi riêng, **không bù trừ**. ĐVVC và sàn TMĐT cũng là đối tác (để theo dõi công nợ COD/tiền sàn).

#### 5.3.2 Đơn mua hàng (PO)
| Trường | Ghi chú |
|---|---|
| Mã PO, NCC, kho nhận, ngày đặt, ngày dự kiến nhận, NV mua hàng | |
| Dòng: SKU, ĐVT, SL, đơn giá mua, CK, thuế suất, thành tiền, **SL đã nhận** | |
| Tạm tính, CK, VAT, tổng | Cùng công thức §5.1.3 |
| Điều khoản thanh toán, ghi chú, đính kèm | |

Trạng thái: Nháp → Chờ duyệt → Đã duyệt → Nhận một phần → Đã nhận đủ → Đóng; Huỷ (khi chưa nhận). Nhập kho theo PO nhiều lần; **cho nhận vượt SL đặt tối đa X%** (X cấu hình, mặc định 0%). Công nợ NCC ghi nhận **khi nhập kho** theo SL thực nhận × đơn giá PO; số/ngày hoá đơn NCC nhập trên phiếu nhập.

#### 5.3.3 Chi phí mua hàng (landed cost)
- Chứng từ chi phí mua: loại chi phí (vận chuyển, bốc xếp, thuế NK, bảo hiểm…), số tiền, VAT, NCC dịch vụ (ghi nợ phải trả hoặc chi tiền ngay).
- Gắn với 1 hoặc nhiều phiếu nhập; tiêu thức: **theo giá trị** hoặc **theo số lượng**.
- Phân bổ vào giá vốn từng dòng nhập (giá vốn quản trị của SKU/lô gồm cả chi phí mua). Nếu hàng đã bán một phần khi chi phí về sau → phần tương ứng hàng đã xuất ghi vào **giá vốn kỳ hiện tại**.
- Hạch toán **tách TK 1562**: chi phí mua ghi Nợ 1562; khi xuất bán, bút toán giá vốn tách 2 phần — phần giá mua Có 1561, phần chi phí mua đã phân bổ cho đúng dòng xuất Có 1562 (thay vì phân bổ gộp cuối kỳ). Nhờ vậy số dư 1562 luôn khớp với phần chi phí mua của hàng còn tồn.

### 5.4 Trả hàng / Đổi hàng

| Nghiệp vụ | Luồng |
|---|---|
| **KH trả hàng** | Chọn đơn gốc (đã xuất) → chọn dòng & SL trả (≤ SL đã xuất − đã trả) → tình trạng hàng (Tốt → kho bán; Lỗi → hàng lỗi) → giá trị trả = đơn giá thực bán sau CK + VAT tương ứng → xử lý tiền: **hoàn tiền** (phiếu chi) hoặc **trừ công nợ** → nhập kho hoàn với **giá vốn = giá vốn lúc xuất** |
| **KH đổi hàng** | 1 phiếu gồm: hàng nhận về (IN) + hàng giao mới (OUT, giá theo **bảng giá hiện hành**) → chênh lệch > 0 thu thêm, < 0 hoàn lại/ghi giảm nợ → nhập hàng về; hàng giao mới **đi qua giao vận như đơn thường** (ĐVVC, mã vận đơn, trạng thái vận chuyển, giao thất bại) |
| **Trả hàng NCC** | **Bắt buộc** chọn phiếu nhập gốc → dòng, SL, lô/serial → xuất trả với giá vốn của lô/lớp nhập gốc → giảm công nợ phải trả hoặc NCC hoàn tiền (phiếu thu) |

Trạng thái phiếu: Nháp → Đã xác nhận → Đã nhập/xuất kho → (Đang giao — với đổi hàng) → Hoàn tất; Huỷ. Lý do trả lấy từ danh mục nền. **Không cho trả hàng không có đơn gốc**.

### 5.5 Quản lý sản phẩm
| Trường | Ghi chú |
|---|---|
| Mã SP cha / Tên SP | Sản phẩm cha gom các biến thể |
| Danh mục | Cây nhiều cấp |
| Thương hiệu | Danh mục nền |
| Thuộc tính biến thể | Vd: Màu, Size; sinh tổ hợp SKU tự động |
| **SKU** | Duy nhất; tự sinh hoặc nhập |
| Barcode | Mỗi SKU/ĐVT có thể có barcode riêng |
| Ảnh sản phẩm | Nhiều ảnh, ảnh chính; ảnh riêng theo biến thể; ≤ 10 MB/ảnh |
| ĐVT cơ sở | Đơn vị lưu tồn |
| **Đơn vị quy đổi** | Không BOM: vd Thùng = 24 Lon; hệ số, barcode, giá bán riêng theo ĐVT, ĐVT mặc định mua/bán |
| Giá bán niêm yết | Theo SKU (theo ĐVT cơ sở), chưa VAT |
| Thuế suất VAT | Mặc định cho bán hàng; thuế suất mua |
| Tồn kho tối thiểu | Đặt **theo từng kho**; cảnh báo khi tồn khả dụng của kho < min |
| Kiểu theo dõi | Không / **Lô + hạn dùng** / **Serial** (theo SP) |
| Hạn dùng cảnh báo trước (ngày) | Với SP theo lô, đặt riêng từng SP; lô **hết hạn bị chặn bán & xuất** trừ xuất huỷ / trả NCC |
| Vị trí lưu kho | **1 vị trí duy nhất trong mỗi kho**, chọn từ danh sách mã vị trí của kho |
| Giá vốn hiện tại | Chỉ đọc, theo quyền |
| Trạng thái | Đang bán / Ngưng bán |
| Mô tả, ghi chú | |

**Bảng giá**: tên, loại KH áp dụng, hiệu lực từ–đến, dòng giá theo SKU + ĐVT. Ưu tiên: bảng giá KH → bảng giá loại KH → giá niêm yết.

**Bộ lọc:** danh mục, thương hiệu, kiểu theo dõi, trạng thái, tồn dưới min, có/không ảnh, khoảng giá, kho có tồn.

### 5.6 Quản lý kho

**Cấu trúc vị trí**: mỗi kho có danh sách **mã vị trí 1 cấp** (vd `A-01-02`, đặt tên tự do); mỗi SKU có **đúng 1 vị trí** trong mỗi kho. Vì vậy tồn kho không cần theo dõi theo vị trí — vị trí là thuộc tính của cặp (SKU, kho), dùng để in phiếu soạn hàng và tìm hàng.

| Tab | Chức năng |
|---|---|
| **Tồn kho & vị trí** | Tồn theo SKU × kho × lô × tình trạng (Tốt/Lỗi), kèm mã vị trí của SKU trong kho: tồn thực, đang giữ, khả dụng, đang chuyển đến, giá trị tồn (theo quyền), hạn dùng; drill-down thẻ kho (nhập–xuất–tồn từng chứng từ); cảnh báo dưới min (theo kho), cận date, hết hạn. Thủ kho chỉ thấy kho được gán |
| **Nhập kho** | Loại: Nhập mua (theo PO), Nhập hoàn hàng bán, Nhập hàng giao thất bại, Nhập khác (lý do). Ghi lô/hạn, serial. Trạng thái Nháp → Đã ghi sổ; huỷ (đảo) nếu chưa bị xuất |
| **Xuất kho** | Loại: Xuất bán (tự sinh từ đơn), Xuất trả NCC, Xuất đổi hàng, Xuất khác (lý do: biếu tặng, dùng nội bộ…), Xuất huỷ. Gợi ý lô **FEFO** (hạn gần trước), chặn lô hết hạn (trừ xuất huỷ/trả NCC), chọn serial |
| **Chuyển kho** | 2 bước: Xuất chuyển (hàng sang trạng thái *đang chuyển*) → Nhận hàng tại kho đích (ghi nhận SL thực nhận, chênh lệch → xử lý). Giá vốn không đổi vì tính chung toàn công ty |
| **Hàng lỗi/hỏng** | Hàng lỗi là **tình trạng "Lỗi" trong cùng kho**: ghi nhận lỗi chuyển SL Tốt → Lỗi (kèm ảnh, lý do). Xử lý: Trả NCC / Sửa xong (về Tốt) / Thanh lý (bán giá thấp) / Huỷ (xuất huỷ, **Nợ 632**). Thanh lý và huỷ **phải được duyệt** trước khi thực hiện |
| **Kiểm kê** | Tạo phiếu (toàn kho / theo danh mục / theo vị trí) → chụp số sổ sách → nhập/quét số thực tế (nhiều người đếm) → xem chênh lệch → duyệt → **tự sinh phiếu điều chỉnh**. **Không khoá** nhập/xuất; chênh lệch = thực đếm − (sổ lúc chụp + biến động sau thời điểm chụp) |

**Quy tắc chung kho**
- **Tuyệt đối cấm tồn âm** — kiểm ở mọi chứng từ xuất, có khoá dòng trong transaction.
- Mọi biến động tồn đi qua `stock_documents` → `stock_moves` (sổ kho bất biến; sửa = đảo + ghi mới).
- Chứng từ lùi ngày trong kỳ đang mở → kích hoạt job **tính lại giá vốn** từ ngày đó; kỳ đã khoá → không cho phép.

### 5.7 Giá vốn
| Phương pháp | Cách tính |
|---|---|
| **FIFO** | Mỗi dòng nhập tạo 1 *cost layer* (SL, đơn giá gồm landed cost). Xuất tiêu thụ lớp cũ nhất trước; giá vốn dòng xuất = Σ(SL tiêu thụ × đơn giá lớp). Lưu chi tiết tiêu thụ để truy vết từng đơn hàng |
| **Bình quân di động** | Sau mỗi lần nhập: `ĐG mới = (Giá trị tồn + Giá trị nhập) / (SL tồn + SL nhập)`; xuất lấy ĐG hiện hành |
| **Bình quân cuối kỳ** | Trong kỳ giá vốn xuất là **tạm tính** (theo ĐG cuối kỳ trước); khi đóng kỳ: `ĐG = (Giá trị tồn đầu kỳ + Giá trị nhập trong kỳ) / (SL tồn đầu + SL nhập)`, cập nhật lại toàn bộ dòng xuất trong kỳ & bút toán 632 |

- Phương pháp lưu ở cấu hình hệ thống và chụp vào `fiscal_periods.cost_method`; đổi chỉ có hiệu lực từ kỳ chưa phát sinh chứng từ.
- Nhập hoàn hàng bán: giá vốn = giá vốn đã xuất cho dòng đó.
- Giá vốn tính **chung toàn công ty**, không theo kho: cost layer và đơn giá bình quân theo SKU, chuyển kho không làm đổi giá vốn.
- Hàng có lô/serial khi dùng FIFO: giá vốn = **giá nhập (gồm chi phí mua) của chính lô/serial được xuất** — mỗi lô/serial gắn với lớp giá của dòng nhập tạo ra nó. Hàng không theo dõi lô/serial dùng FIFO theo thứ tự lớp nhập. Với phương pháp bình quân, lô/serial chỉ dùng để truy vết, giá vốn vẫn là bình quân.

### 5.8 Sổ quỹ (theo nghiệp vụ kế toán VN — mẫu phiếu thu/chi theo chế độ TT99/2025; kế toán kiểm lại mẫu in)

#### 5.8.1 Tài khoản quỹ
| Trường | Ghi chú |
|---|---|
| Mã quỹ, Tên quỹ | vd `TM01` Tiền mặt văn phòng, `VCB01` Vietcombank |
| Loại | Tiền mặt / Ngân hàng / Ví điện tử |
| TK kế toán | 1111, 1121 (chi tiết theo ngân hàng — tài khoản con 1121xx) |
| Ngân hàng, chi nhánh, số TK, chủ TK | Với loại Ngân hàng |
| Loại tiền | Chỉ VND |
| Số dư đầu kỳ, ngày số dư đầu | Khai báo khi khởi tạo |
| Số dư hiện tại | Tự tính, chỉ đọc |
| Người quản lý (thủ quỹ) | ref users |
| Mặc định, Trạng thái | |

#### 5.8.2 Phiếu thu / Phiếu chi
| Trường | Ghi chú |
|---|---|
| Số phiếu | Tự sinh, riêng PT/PC `PT{YYMM}{####}`, `PC…`; theo quyển |
| Ngày chứng từ, Ngày hạch toán | Ngày hạch toán phải thuộc kỳ mở |
| Quỹ | ref cash_accounts |
| Loại thu/chi | Danh mục nền: Thu tiền bán hàng, Thu nợ KH, **Thu tiền đối soát COD/sàn**, Thu khác, NCC hoàn tiền / Chi trả NCC, Chi phí vận hành, Chi lương, Hoàn tiền KH, Tạm ứng, Chi khác… — mỗi loại gắn **TK đối ứng mặc định** |
| Đối tượng | Khách hàng / NCC / ĐVVC / Sàn / Nhân viên / Khác |
| Người nộp / Người nhận, Địa chỉ | Theo mẫu 01-TT/02-TT |
| Lý do | ✔ |
| Số tiền, Số tiền bằng chữ (tự sinh) | |
| Hình thức | Tiền mặt / Chuyển khoản; số tham chiếu giao dịch ngân hàng |
| TK Nợ / TK Có | Tự điền từ quỹ + loại thu/chi, sửa được theo quyền |
| Kèm theo … chứng từ gốc | Số lượng chứng từ gốc |
| **Cấn trừ chứng từ** | Phân bổ số tiền vào từng đơn hàng / PO / phiếu nhập / chi phí còn nợ (tự động theo FIFO hạn nợ hoặc chọn tay) |
| Bộ phận, Danh mục chi phí | Với phiếu chi chi phí |
| Trạng thái | Nháp → **Đã ghi sổ** (không bước duyệt) → Huỷ (bắt buộc lý do, quyền riêng, sinh bút toán đảo) |
| Người lập, Người duyệt, Thủ quỹ | |
| Đính kèm | Chứng từ ngân hàng, hoá đơn |

**Chuyển quỹ nội bộ**: rút tiền gửi về quỹ, nộp tiền vào ngân hàng — 1 chứng từ, ghi giảm quỹ nguồn, tăng quỹ đích cùng ngày (Nợ quỹ đích / Có quỹ nguồn).

#### 5.8.3 Nhật ký thu chi
Danh sách mọi phiếu đã ghi sổ theo quỹ, có **số dư đầu kỳ – tổng thu – tổng chi – số dư cuối kỳ** và số dư lũy kế từng dòng (như sổ quỹ tiền mặt S07-DN / sổ tiền gửi S08-DN). Lọc theo quỹ, khoảng ngày, loại thu/chi, đối tượng, người lập, trạng thái. In sổ quỹ theo mẫu.

### 5.9 Chi phí vận hành
**Định nghĩa:** các khoản chi không gắn trực tiếp một đơn hàng: thuê mặt bằng, lương, điện nước, internet, marketing, phần mềm, văn phòng phẩm…

| Trường | Ghi chú |
|---|---|
| Mã chứng từ, Ngày phát sinh, Kỳ | Kỳ = kỳ kế toán chứa ngày phát sinh |
| Danh mục chi phí | Cây danh mục (danh mục nền), mỗi danh mục gắn TK chi phí (641x/642x) |
| Bộ phận | ref departments (bộ phận = trung tâm chi phí) |
| Nhân viên liên quan | Bắt buộc với danh mục **Lương** (— lương ghi chi tiết từng NV), tuỳ chọn với danh mục khác |
| Đối tượng / NCC | Nếu ghi nợ phải trả |
| Diễn giải | |
| Số tiền chưa VAT, VAT, Tổng | |
| Hoá đơn: số, ký hiệu, ngày | |
| Hình thức | **Chi ngay** (sinh phiếu chi) / **Ghi nợ phải trả** (thanh toán sau) |
| Trạng thái | Nháp → Đã ghi sổ → Huỷ |
| Đính kèm | Hoá đơn, chứng từ |

Tác động: sinh bút toán Nợ 641x/642x, Nợ 1331 / Có 111, 112, 331.

**Bảng lương tháng**: màn hình nhập nhanh lương theo kỳ — mỗi dòng 1 nhân viên (bộ phận lấy theo NV, lương, phụ cấp, thưởng, khấu trừ, thực lĩnh) → ghi sổ sinh các khoản chi phí lương (Nợ 6411/6421 / Có 334) → chi lương bằng phiếu chi (Nợ 334 / Có 111, 112). Không tính BHXH/thuế TNCN tự động ở GĐ1 (nhập tay nếu có).

### 5.10 Phân bổ chi phí

**Hai loại phân bổ khác nhau về bản chất:**

| | A. Phân bổ vào giá vốn hàng nhập | B. Phân bổ chi phí quản trị |
|---|---|---|
| Nguồn | Chi phí mua hàng (landed cost) | Chi phí vận hành trong kỳ (+ chi phí đơn hàng chưa gắn đơn) |
| Đích | Dòng phiếu nhập (SKU) | Kênh bán / Đơn hàng / Sản phẩm / Bộ phận / Nhân viên |
| Tiêu thức | Giá trị / Số lượng | Doanh thu (thuần) / Số lượng |
| Thời điểm | Khi ghi nhận chi phí mua | Cuối kỳ (chạy tay hoặc khi đóng kỳ) |
| Tác động sổ sách | **Có** — Nợ 1562, giá vốn tách 1561/1562 khi xuất | **Không** — chỉ phục vụ báo cáo quản trị |

**Quy tắc phân bổ (B):** Mã, tên, **nguồn** (danh sách danh mục chi phí và/hoặc bộ phận), **đích** (kênh/đơn/SP/bộ phận/NV), **tiêu thức** (doanh thu / số lượng), phạm vi lọc đích (vd chỉ các kênh online), thứ tự ưu tiên, hiệu lực.

**Lượt phân bổ (run):** chọn kỳ → hệ thống tính *pool* = tổng chi phí nguồn trong kỳ → tính giá trị tiêu thức của từng đích (vd doanh thu thuần từng kênh) → `Phần phân bổ = Pool × Tiêu thức đích / Σ Tiêu thức` (phần dư làm tròn dồn vào đích lớn nhất) → xem trước → **Xác nhận** (lưu kết quả) / **Đảo** (huỷ để chạy lại). Kỳ đã khoá thì không chạy lại.

Ví dụ: Chi phí marketing tháng 12 = 100.000.000đ, đích = kênh, tiêu thức doanh thu: Shopee 600tr, Website 300tr, Cửa hàng 100tr → phân bổ 60tr / 30tr / 10tr.

- Mỗi quy tắc chạy **độc lập**: vd "Marketing → Kênh theo doanh thu", "Thuê kho → Sản phẩm theo số lượng". Một khoản chi phí chỉ nên nằm trong nguồn của 1 quy tắc cho mỗi loại đích; hệ thống cảnh báo nếu 1 danh mục chi phí bị phân bổ 2 lần vào cùng loại đích.
- Phân bổ cho Bộ phận/NV dùng tiêu thức **doanh thu do NV phụ trách**; chi phí nguồn do kế toán chọn khi tạo quy tắc.

### 5.11 Công nợ
| Chức năng | Mô tả |
|---|---|
| Phải thu KH | Tổng hợp theo KH: đầu kỳ, phát sinh tăng (đơn, phí), giảm (thu tiền, trả hàng, CK), cuối kỳ; vượt hạn mức |
| Phải trả NCC | Tương tự cho NCC (nhập hàng, chi phí mua, chi phí vận hành ghi nợ; trả tiền, trả hàng) |
| Sổ chi tiết công nợ | Theo từng chứng từ, số dư luỹ kế |
| **Tuổi nợ** | Tính theo **open item**: mỗi chứng từ tăng nợ có `ngày chứng từ`, `hạn thanh toán`; thanh toán cấn trừ vào chứng từ. Nhóm (cấu hình được): *Chưa đến hạn · Quá hạn 1–30 · 31–60 · 61–90 · > 90 ngày*. Hiển thị cả "tuổi nợ" (từ ngày phát sinh) và "số ngày quá hạn" |
| **Đối chiếu công nợ** | Tạo biên bản đối chiếu theo đối tác & khoảng ngày (đầu kỳ, phát sinh, cuối kỳ, danh sách chứng từ) → xuất PDF/Excel → trạng thái *Đã gửi / Đã xác nhận / Có chênh lệch* + ghi chú + file xác nhận |
| Công nợ đầu kỳ | Hệ thống bắt đầu trắng; vẫn có màn hình nhập số dư đầu nếu cần |
| Cảnh báo | Đến hạn trong N ngày, quá hạn, vượt hạn mức (khi tạo đơn) — trong app + Zalo nhóm |
| **Đối soát COD / tiền sàn** | Xem §5.11.1 |

#### 5.11.1 Đối soát COD & tiền sàn
**Nguyên tắc:** đơn có *Bên thu tiền* = ĐVVC (COD) hoặc Sàn → khi **Đã giao**, công nợ phải thu của đơn ghi cho **đối tác ĐVVC/sàn** (TK 131 chi tiết đối tượng ĐVVC/sàn), không ghi cho KH. Lịch sử mua hàng của KH vẫn hiển thị đơn bình thường.

**Phiếu đối soát** (nhập tay theo bảng kê ĐVVC/sàn gửi):
| Trường | Ghi chú |
|---|---|
| Mã phiếu, Đối tác (ĐVVC/sàn), Kỳ đối soát (từ–đến), Mã bảng kê của đối tác | |
| Dòng: Đơn hàng (chọn/quét mã đơn hoặc mã vận đơn), Số tiền đối tác đã thu, Phí vận chuyển bị trừ, Phí COD, Phí sàn/hoa hồng, Phí khác, **Thực nhận** | Có thể import Excel bảng kê |
| Tổng thu hộ, Tổng phí, Tổng thực nhận | Tự tính |
| Chênh lệch | So số tiền đối tác thu với số phải thu của đơn → cảnh báo dòng lệch |
| Trạng thái | Nháp → Đã xác nhận → Đã nhận tiền (gắn phiếu thu) |

**Khi xác nhận:** các khoản phí bị trừ tự động thêm vào **Chi phí đơn hàng** của từng đơn (để tính lãi ròng đơn) và hạch toán Nợ 641x / Có 131 (đối tác); phần thực nhận được thu bằng **phiếu thu** cấn trừ vào phiếu đối soát (Nợ 112 / Có 131 đối tác). Đơn được thu đủ → tự Hoàn tất.

### 5.12 Kế toán quản trị (TT99/2025, tự động hạch toán)
| Chức năng | Mô tả |
|---|---|
| **Kỳ kế toán** | Kỳ theo **tháng**; năm tài chính mặc định bắt đầu tháng 1 . Trạng thái: *Mở → Đã đóng (khoá sổ, Kế toán trưởng mở lại được) → Khoá vĩnh viễn*. Đóng kỳ chạy checklist: chứng từ nháp tồn đọng, tính giá vốn cuối kỳ (nếu bình quân cuối kỳ), phân bổ, **kết chuyển 911 tự động** |
| **Hệ thống tài khoản** | Seed theo **TT99/2025** (cấp 1, 2), thêm/sửa tài khoản chi tiết; cờ *theo dõi đối tượng*, *cho phép hạch toán*. Danh mục seed và bảng ánh xạ mặc định **phải được kế toán đối chiếu với TT99 trước go-live** |
| **Ánh xạ tài khoản** | Bảng quy tắc: *sự kiện nghiệp vụ* + điều kiện (kênh, danh mục SP, kho, quỹ, loại thu/chi, danh mục chi phí) → TK Nợ / TK Có. Ưu tiên quy tắc cụ thể nhất. Xem §11 |
| **Sổ nhật ký chung** | Tất cả bút toán theo thứ tự thời gian: ngày, số CT, diễn giải, TK Nợ, TK Có, số tiền, đối tượng, nguồn chứng từ (click mở chứng từ gốc). In theo mẫu sổ NKC của chế độ hiện hành |
| Bút toán thủ công | Cho điều chỉnh; có duyệt |
| **Sổ cái** | Theo từng TK: số dư đầu kỳ, phát sinh Nợ/Có từng bút toán, số dư cuối kỳ; lọc theo đối tượng |
| **Bảng cân đối phát sinh** | Mọi TK: dư đầu kỳ Nợ/Có, phát sinh Nợ/Có, dư cuối kỳ Nợ/Có; kiểm tra tổng Nợ = tổng Có |

Bút toán tự động **bất biến**: sửa/huỷ chứng từ gốc → sinh bút toán đảo + bút toán mới.

### 5.13 Báo cáo quản trị
Mọi báo cáo: bộ lọc kỳ (preset: hôm nay, tuần, tháng, quý, năm, tuỳ chọn), so sánh kỳ trước / cùng kỳ năm trước, lọc kho/kênh/NV/danh mục, drill-down đến chứng từ, xuất Excel/PDF.

| Báo cáo | Chỉ số chính |
|---|---|
| **Tổng quan** | Doanh thu thuần, lãi gộp, biên LG, số đơn, AOV, tỷ lệ huỷ/hoàn, tiền hiện có các quỹ, phải thu/phải trả, nợ quá hạn, giá trị tồn; cảnh báo: đơn chờ duyệt, tồn dưới min, cận date, nợ quá hạn |
| **Lãi lỗ** | Doanh thu bán hàng − Giảm trừ (CK thương mại, hàng bán bị trả lại) = DT thuần − Giá vốn = **Lãi gộp** − Chi phí đơn hàng − Chi phí vận hành (theo danh mục, bộ phận) + DT/CP khác = **Lãi thuần trước thuế**; theo tháng; theo kênh/SP sau phân bổ |
| **Sản phẩm** | Top bán chạy/chậm, SL – DT – LG theo SKU/danh mục, phân tích ABC, tỷ lệ trả hàng, SP không phát sinh bán N ngày |
| **Kho vận** | Nhập–xuất–tồn (SL & giá trị) theo kho/SKU/lô, vòng quay tồn kho, số ngày tồn, cận date/hết hạn, hàng lỗi, chênh lệch kiểm kê, thời gian xử lý đơn (xác nhận→xuất→giao), tỷ lệ giao thất bại theo ĐVVC |
| **Dòng tiền** | Thu – chi theo ngày/quỹ/loại, dòng tiền thuần, số dư quỹ, dự kiến thu (nợ đến hạn) & dự kiến chi (phải trả đến hạn) N ngày tới |
| **Công nợ** | Tổng hợp & chi tiết phải thu/phải trả, tuổi nợ, DSO/DPO, top nợ, quá hạn theo NV phụ trách |
| **Hiệu suất** | Theo NV: số đơn, DT, LG, AOV, tỷ lệ huỷ, công nợ quá hạn phụ trách; theo bộ phận: chi phí/DT |
| **Kênh bán** | DT, số đơn, AOV, LG, chi phí đơn hàng, lãi sau phân bổ, tỷ lệ hoàn theo kênh |

### 5.14 Danh mục nền
Một màn hình quản lý tập trung mọi danh mục; với mỗi giá trị: mã, tên, **màu chữ & màu nền nhãn**, thứ tự, mô tả, trạng thái.
- **Danh mục hệ thống (cố định)** — trạng thái đơn, trạng thái thanh toán, trạng thái PO, loại chứng từ kho…: **được sửa tên hiển thị & màu**, không thêm/xoá/đổi mã (vì gắn logic).
- **Danh mục người dùng** — thêm/sửa/xoá tự do; xoá giá trị đang được dùng → chỉ cho *ngưng sử dụng*.

Danh sách danh mục: Kênh bán hàng · Đơn vị vận chuyển · Kho & vị trí · Danh mục SP · Thương hiệu · ĐVT · Thuộc tính biến thể · Thuế suất · Loại khách hàng · Nhóm NCC · Nhãn (tag) · Bộ phận · Danh mục chi phí · Loại chi phí đơn hàng · Loại chi phí mua hàng · Loại thu / Loại chi · Lý do huỷ đơn · Lý do trả/đổi · Lý do nhập/xuất khác · Lý do hàng lỗi · Ngân hàng · Mẫu đánh số chứng từ · Nhóm Zalo · + các danh mục hệ thống (trạng thái đơn, trạng thái thanh toán, bên thu tiền, trạng thái PO, loại chứng từ kho…).

### 5.15 Quản trị hệ thống
**Người dùng:** username, họ và tên, email, SĐT, vai trò (nhiều), bộ phận, kho được phép, trạng thái (Hoạt động/Khoá), ảnh đại diện, lần đăng nhập cuối. Thao tác: tạo, sửa, khoá/mở, đặt lại mật khẩu, buộc đăng xuất mọi phiên, xem phiên đang hoạt động.

**Vai trò & phân quyền:**
- Quyền dạng mã `module.chức_năng.hành_động` — vd `sales.order.view`, `sales.order.create`, `sales.order.update`, `sales.order.delete`, `sales.order.approve`, `sales.order.export`, `sales.order.print`, `sales.order.cancel`, `sales.order.edit_price`.
- **Ma trận phân quyền**: hàng = chức năng (nhóm theo module, cây), cột = hành động *Xem · Thêm · Sửa · Xoá* + hành động đặc thù (Duyệt, Xuất file, In, Huỷ, Xem giá vốn…). Tick chọn cả hàng/cột, sao chép vai trò.
- **Phân quyền nút bấm**: mỗi nút trên UI gắn 1 mã quyền; frontend ẩn/disable nút, backend kiểm lại.
- **Quyền trường dữ liệu**: Xem giá vốn, Xem lãi, Xem SĐT đầy đủ.
- **Phạm vi dữ liệu**: gán theo vai trò — *Tất cả* (mặc định) · *Theo kho được gán* (Thủ kho: chỉ thấy tồn, chứng từ kho, đơn chờ xuất của kho mình) · *Chỉ dữ liệu của mình* (Sales: chỉ thấy KH và đơn mình phụ trách). Áp ở backend cho cả danh sách, chi tiết, báo cáo, xuất file.
- Quyền là hợp (union) các vai trò của user. Cache quyền ở Redis, xoá cache khi đổi vai trò.

**Cấu hình hệ thống:** thông tin công ty (tên, MST, địa chỉ, logo, chữ ký — sửa trực tiếp trên web), phương pháp giá vốn, mẫu đánh số chứng từ, ngưỡng & vai trò duyệt đơn, % nhận vượt PO, rate limit, chính sách mật khẩu, nhóm tuổi nợ, cấu hình Zalo bot.

**Thiết kế mẫu in (kéo thả)**: danh sách mẫu theo loại chứng từ (đơn A4, phiếu giao A5, bill K80, phiếu nhập/xuất kho, phiếu thu/chi, PO, biên bản đối chiếu công nợ, tem barcode, phiếu đối soát); mỗi loại nhiều mẫu, 1 mẫu mặc định. Trình thiết kế kéo thả: khối văn bản, biến dữ liệu (`{ma_don}`, `{khach_hang}`…), bảng dòng hàng, ảnh/logo, barcode/QR, đường kẻ; khổ giấy & lề; xem trước bằng dữ liệu thật; sao chép mẫu; khôi phục mẫu gốc. Dùng thư viện mã nguồn mở **pdfme** để rút ngắn thời gian.

**Thông báo Zalo bot**: khai báo bot token, danh sách nhóm Zalo (mã nhóm, tên), quy tắc *sự kiện → nhóm* (vd đơn chờ duyệt → nhóm Quản lý; đơn chờ xuất → nhóm Kho; nợ quá hạn → nhóm Kế toán; sao lưu lỗi, ổ đĩa đầy → nhóm Admin). Gửi qua hàng đợi, có thử lại và nhật ký gửi.

### 5.16 Giám sát hệ thống
| Tab | Nội dung |
|---|---|
| **Nhật ký hoạt động** | Ai – làm gì – lúc nào – trên bản ghi nào – IP – thiết bị – dữ liệu trước/sau (diff). Lọc theo user, module, hành động, khoảng ngày, mã chứng từ. Không ai sửa/xoá được; **lưu vĩnh viễn**, partition theo tháng |
| **Log kỹ thuật** | Lỗi & cảnh báo (WARN/ERROR) của API/worker/MCP: thời gian, mức, service, request_id, endpoint, thông điệp, stack; lọc & tìm theo request_id. Thống kê nhanh: số lỗi, latency p95, request/phút, 429 theo IP. **Lưu 30 ngày** |
| **Sao lưu** | Danh sách job (lịch, đích, lưu giữ), lịch sử chạy (trạng thái, dung lượng, thời gian), chạy ngay, tải bản sao lưu (quyền cao), kết quả kiểm tra khôi phục. Khôi phục thực hiện thủ công bằng script có xác nhận 2 bước (không làm trên UI) |

### 5.17 MCP server cho AI agent
- Service riêng `mcp` (Rust, `rmcp`), transport **Streamable HTTP** qua `https://mcp.onlyforme.site/mcp`, xác thực **Bearer token** riêng cho từng agent (quản lý trong Quản trị hệ thống: tên, phạm vi dataset, hạn mức, ngày hết hạn, thu hồi).
- Client: **Claude Code** — thêm server HTTP kèm header `Authorization: Bearer <token>`; **Claude Desktop** — dùng cầu nối `mcp-remote` trong file cấu hình để gửi header token (cách kết nối "custom connector" trực tiếp cần OAuth — có thể bổ sung OAuth ở giai đoạn sau).
- Kết nối MySQL bằng user `mcp_reader` chỉ có `SELECT` trên schema **`miho_report`** chứa các **view** báo cáo. View đã **che PII**: SĐT `09******89`, email `n***@domain.com`, MST che giữa, địa chỉ bị ẩn (địa chỉ nhập tự do nên không tách được tỉnh/thành). **Có giá vốn & lãi**. Không có quyền với bảng gốc, bảng user, token, log.
- **Tools**:

| Tool | Mô tả |
|---|---|
| `list_datasets` | Liệt kê view được phép + mô tả nghiệp vụ |
| `describe_dataset` | Cột, kiểu, ý nghĩa, ví dụ giá trị |
| `run_query` | Chạy SQL **SELECT** (kiểm bằng parser: 1 câu lệnh, chỉ SELECT, chỉ view cho phép), tự thêm `LIMIT` ≤ 5.000 dòng, `MAX_EXECUTION_TIME` 15 s |
| `get_report` | Báo cáo dựng sẵn có tham số: doanh thu theo kỳ/kênh, top SP, tồn dưới min, công nợ quá hạn, P&L tháng… |

- **Resources**: tài liệu nghiệp vụ, từ điển dữ liệu của các view.
- Mọi lời gọi ghi `mcp_query_logs`; rate limit theo token; có thể bật Cloudflare Access trước endpoint.
- Dataset: `v_sales_orders`, `v_sales_order_lines`, `v_customers`, `v_products`, `v_inventory_balance`, `v_stock_moves`, `v_purchase_orders`, `v_cash_flows`, `v_receivables_aging`, `v_payables_aging`, `v_expenses`, `v_pnl_monthly`, `v_channel_performance`, `v_staff_performance`.

---

## 6. Tính năng dùng chung

| Nhóm | Tính năng |
|---|---|
| **Tìm kiếm toàn cục** | Ô tìm kiếm (Ctrl+K) tìm đơn hàng, KH, NCC, SP, phiếu theo mã/tên/SĐT/barcode; **không phân biệt dấu** (cột `search_text` chuẩn hoá: thường, bỏ dấu, `đ→d`, FULLTEXT ngram) |
| **Tìm nhanh trên danh sách** | Debounce 300 ms, tìm theo các trường chính |
| **Bộ lọc nâng cao** | Trình dựng điều kiện (trường – toán tử – giá trị: bằng, chứa, trong danh sách, khoảng, rỗng/không rỗng), preset ngày, hiển thị filter chip, xoá nhanh |
| **Bộ lọc đã lưu (Saved views)** | Lưu bộ lọc + cột + sắp xếp; cá nhân hoặc chia sẻ cho vai trò; đặt mặc định |
| **Bảng dữ liệu** | Phân trang server-side (số trang cho danh sách chứng từ, keyset "Tải thêm" cho sổ / nhật ký, §3.5), sắp xếp nhiều cột, chọn/ẩn/sắp xếp/ghim/đổi độ rộng cột (lưu theo user), dòng tổng, mật độ hiển thị |
| **Thao tác hàng loạt** | Chọn nhiều → duyệt, đổi trạng thái, gán NV, in, xuất, xoá (theo quyền) |
| **Xuất dữ liệu** | Excel/CSV theo bộ lọc hiện tại; > 5.000 dòng chạy nền, báo khi xong, link tải hết hạn 24h |
| **Nhập dữ liệu** | Import Excel theo mẫu (SP, KH, NCC, tồn đầu, công nợ đầu, bảng giá): tải mẫu → upload → xem trước & báo lỗi từng dòng → xác nhận |
| **In ấn** | Mẫu in thiết kế kéo thả (A4/A5/K80), logo, in hàng loạt, in tem barcode SKU (§5.15) |
| **Đính kèm** | Kéo thả, xem trước ảnh/PDF, ≤ 10 MB |
| **Lịch sử bản ghi** | Timeline thay đổi trên mọi chứng từ/danh mục |
| **Thông báo** | Trong app, realtime (SSE): đơn cần duyệt, nợ quá hạn, tồn dưới min, cận date, export xong, sao lưu lỗi; đồng thời gửi **Zalo bot vào nhóm nội bộ** theo quy tắc sự kiện → nhóm |
| **Nhập liệu nhanh** | Quét barcode trong đơn/kho/kiểm kê, phím tắt (Ctrl+S lưu, Ctrl+Enter xác nhận), tự lưu nháp |
| **An toàn dữ liệu** | Xoá mềm + thùng rác khôi phục (danh mục); cảnh báo khi bản ghi bị người khác sửa (version) |
| **Định dạng VN** | `1.234.567 ₫`, ngày `dd/MM/yyyy`, số tiền bằng chữ |
| **Giao diện** | Ant Design, responsive (máy tính bảng/điện thoại), sáng/tối, chỉ tiếng Việt |

---

## 7. Use case

### 7.1 Sơ đồ use case tổng quát

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart LR
    SALE(["Nhân viên kinh doanh"])
    MGR(["Quản lý / Giám đốc"])
    PUR(["Mua hàng"])
    WH(["Thủ kho"])
    CASH(["Thủ quỹ"])
    ACC(["Kế toán"])
    ADM(["Quản trị hệ thống"])
    AI(["AI Agent"])
    SYS(["Hệ thống - job nền"])

    subgraph MIHO["Miho Manager"]
        UC1["Quản lý đơn hàng bán"]
        UC2["Quản lý khách hàng"]
        UC3["Đổi / trả hàng"]
        UC4["Duyệt đơn / PO"]
        UC5["Quản lý NCC & PO"]
        UC6["Nhập / xuất / chuyển kho"]
        UC7["Kiểm kê & hàng lỗi"]
        UC8["Phiếu thu / chi, sổ quỹ"]
        UC9["Công nợ & đối chiếu"]
        UC10["Chi phí vận hành"]
        UC11["Phân bổ chi phí"]
        UC12["Kỳ kế toán, ánh xạ TK, sổ NKC"]
        UC13["Báo cáo quản trị"]
        UC14["Danh mục nền"]
        UC15["Người dùng & phân quyền"]
        UC16["Giám sát & sao lưu"]
        UC17["Truy vấn dữ liệu qua MCP"]
        UC18["Tính giá vốn, cảnh báo, sao lưu tự động"]
    end

    SALE --- UC1 & UC2 & UC3 & UC8
    MGR --- UC4 & UC13
    PUR --- UC5
    WH --- UC6 & UC7
    CASH --- UC8
    ACC --- UC9 & UC10 & UC11 & UC12 & UC13
    ADM --- UC14 & UC15 & UC16
    AI --- UC17
    SYS --- UC18

    style SALE fill:#DBEAFE,stroke:#2563EB,stroke-width:2px
    style MGR fill:#EDE9FE,stroke:#7C3AED,stroke-width:2px
    style PUR fill:#CFFAFE,stroke:#0891B2,stroke-width:2px
    style WH fill:#FEF3C7,stroke:#D97706,stroke-width:2px
    style CASH fill:#DCFCE7,stroke:#16A34A,stroke-width:2px
    style ACC fill:#FCE7F3,stroke:#DB2777,stroke-width:2px
    style ADM fill:#F1F5F9,stroke:#475569,stroke-width:2px
    style AI fill:#FBEBE4,stroke:#D97757,stroke-width:2px
    style SYS fill:#CCFBF1,stroke:#0F766E,stroke-width:2px
    linkStyle 0,1,2,3 stroke:#2563EB,stroke-width:2px
    linkStyle 4,5 stroke:#7C3AED,stroke-width:2px
    linkStyle 6 stroke:#0891B2,stroke-width:2px
    linkStyle 7,8 stroke:#D97706,stroke-width:2px
    linkStyle 9 stroke:#16A34A,stroke-width:2px
    linkStyle 10,11,12,13,14 stroke:#DB2777,stroke-width:2px
    linkStyle 15,16,17 stroke:#475569,stroke-width:2px
    linkStyle 18 stroke:#D97757,stroke-width:2px
    linkStyle 19 stroke:#0F766E,stroke-width:2px
```

### 7.2 Danh mục use case

| Mã | Tên use case | Tác nhân chính |
|---|---|---|
| **Đơn hàng** | | |
| UC-SO-01 | Tạo đơn hàng | Sales |
| UC-SO-02 | Sửa đơn hàng | Sales |
| UC-SO-03 | Gửi duyệt / Duyệt / Từ chối đơn | Sales, Quản lý |
| UC-SO-04 | Xác nhận đơn (giữ hàng) | Sales |
| UC-SO-05 | Xuất hàng cho đơn | Thủ kho |
| UC-SO-06 | Cập nhật vận chuyển (mã vận đơn, đang giao) | Sales, Thủ kho |
| UC-SO-07 | Xác nhận đã giao | Sales |
| UC-SO-08 | Ghi nhận giao thất bại / hoàn về | Sales, Thủ kho |
| UC-SO-09 | Hoàn tất đơn | Sales / Hệ thống |
| UC-SO-10 | Huỷ đơn | Sales, Quản lý |
| UC-SO-11 | Thu tiền đơn hàng | Sales, Thủ quỹ |
| UC-SO-12 | Ghi nhận chi phí đơn hàng | Sales, Kế toán |
| UC-SO-13 | In đơn / phiếu giao | Sales, Thủ kho |
| UC-SO-14 | Tra cứu, lọc, xuất danh sách đơn | Tất cả có quyền |
| UC-SO-15 | Sao chép đơn | Sales |
| UC-SO-16 | Xem lịch sử đơn | Tất cả có quyền |
| **Khách hàng** | | |
| UC-CUS-01..03 | Thêm / Sửa / Ngưng KH | Sales |
| UC-CUS-04 | Xem công nợ & tuổi nợ KH | Sales, Kế toán |
| UC-CUS-05 | Xem lịch sử đặt hàng | Sales |
| UC-CUS-06 | Import KH | Admin, Sales |
| **Mua hàng** | | |
| UC-PUR-01 | Quản lý NCC | Mua hàng |
| UC-PUR-02 | Tạo PO | Mua hàng |
| UC-PUR-03 | Duyệt PO | Quản lý |
| UC-PUR-04 | Nhập kho theo PO | Thủ kho |
| UC-PUR-05 | Ghi nhận & phân bổ chi phí mua hàng | Kế toán |
| UC-PUR-06 | Đóng / huỷ PO | Mua hàng |
| **Đổi trả** | | |
| UC-RET-01 | Khách trả hàng | Sales, Thủ kho |
| UC-RET-02 | Khách đổi hàng | Sales, Thủ kho |
| UC-RET-03 | Trả hàng NCC | Mua hàng, Thủ kho |
| **Sản phẩm** | | |
| UC-PRD-01 | Tạo SP & biến thể | Admin, Mua hàng |
| UC-PRD-02 | Cấu hình ĐVT quy đổi | Admin |
| UC-PRD-03 | Quản lý ảnh SP | Admin |
| UC-PRD-04 | Thiết lập vị trí lưu kho | Thủ kho |
| UC-PRD-05 | Quản lý bảng giá | Quản lý |
| UC-PRD-06 | Import SP | Admin |
| **Kho** | | |
| UC-INV-01 | Xem tồn kho & vị trí, thẻ kho | Thủ kho |
| UC-INV-02 | Nhập kho khác | Thủ kho |
| UC-INV-03 | Xuất kho khác | Thủ kho |
| UC-INV-04 | Chuyển kho | Thủ kho |
| UC-INV-05 | Ghi nhận hàng lỗi/hỏng | Thủ kho |
| UC-INV-06 | Xử lý hàng lỗi | Thủ kho, Quản lý |
| UC-INV-07 | Kiểm kê | Thủ kho, Quản lý |
| **Sổ quỹ** | | |
| UC-CASH-01 | Quản lý tài khoản quỹ | Kế toán |
| UC-CASH-02 | Lập phiếu thu | Thủ quỹ, Sales |
| UC-CASH-03 | Lập phiếu chi | Thủ quỹ |
| UC-CASH-04 | Chuyển quỹ nội bộ | Thủ quỹ |
| UC-CASH-05 | Ghi sổ / huỷ phiếu | Thủ quỹ, Kế toán |
| UC-CASH-06 | Xem & in nhật ký thu chi | Thủ quỹ, Kế toán |
| **Chi phí & phân bổ** | | |
| UC-EXP-01 | Ghi nhận chi phí vận hành | Kế toán |
| UC-EXP-02 | Thanh toán chi phí | Thủ quỹ |
| UC-ALC-01 | Thiết lập quy tắc phân bổ | Kế toán |
| UC-ALC-02 | Chạy phân bổ kỳ | Kế toán |
| UC-ALC-03 | Đảo kết quả phân bổ | Kế toán |
| **Công nợ** | | |
| UC-DEBT-01 | Xem tổng hợp/chi tiết công nợ | Kế toán |
| UC-DEBT-02 | Xem tuổi nợ | Kế toán, Quản lý |
| UC-DEBT-03 | Lập biên bản đối chiếu | Kế toán |
| UC-DEBT-04 | Cấn trừ thanh toán – chứng từ | Kế toán |
| UC-DEBT-05 | Nhập công nợ đầu kỳ | Kế toán |
| UC-DEBT-06 | Đối soát COD / tiền sàn | Kế toán |
| UC-EXP-03 | Lập bảng lương tháng | Kế toán |
| **Kế toán** | | |
| UC-ACC-01 | Quản lý kỳ kế toán | Kế toán |
| UC-ACC-02 | Đóng / mở kỳ | Kế toán trưởng |
| UC-ACC-03 | Quản lý hệ thống tài khoản | Kế toán |
| UC-ACC-04 | Quản lý ánh xạ tài khoản | Kế toán |
| UC-ACC-05 | Xem sổ nhật ký chung | Kế toán |
| UC-ACC-06 | Bút toán thủ công | Kế toán |
| UC-ACC-07 | Tính / tính lại giá vốn | Kế toán, Hệ thống |
| UC-ACC-08 | Xem Sổ cái, Bảng cân đối phát sinh | Kế toán |
| **Báo cáo** | | |
| UC-RPT-01..08 | Xem 8 nhóm báo cáo | Quản lý, Kế toán |
| **Nền tảng** | | |
| UC-CAT-01 | Quản lý danh mục & màu nhãn | Admin |
| UC-SYS-01 | Đăng nhập / đăng xuất / đổi & quên mật khẩu | Mọi người |
| UC-SYS-02 | Quản lý người dùng | Admin |
| UC-SYS-03 | Quản lý vai trò & ma trận quyền | Admin |
| UC-SYS-04 | Cấu hình hệ thống | Admin |
| UC-SYS-05 | Xem nhật ký hoạt động | Admin |
| UC-SYS-06 | Xem log kỹ thuật | Admin |
| UC-SYS-07 | Quản lý sao lưu | Admin |
| UC-SYS-08 | Quản lý MCP client | Admin |
| UC-SYS-09 | Thiết kế mẫu in kéo thả | Admin |
| UC-SYS-10 | Cấu hình Zalo bot & quy tắc thông báo | Admin |
| **MCP** | | |
| UC-MCP-01 | Liệt kê / mô tả dataset | AI Agent |
| UC-MCP-02 | Truy vấn dữ liệu | AI Agent |
| UC-MCP-03 | Lấy báo cáo dựng sẵn | AI Agent |

### 7.3 Đặc tả use case chi tiết

#### UC-SO-01 — Tạo đơn hàng
| Mục | Nội dung |
|---|---|
| Tác nhân | Nhân viên kinh doanh |
| Mô tả | Tạo đơn hàng bán ở trạng thái Nháp |
| Tiền điều kiện | Đã đăng nhập; có quyền `sales.order.create`; có ít nhất 1 kho được gán |
| Hậu điều kiện | Đơn ở trạng thái **Nháp**; ghi lịch sử "Tạo đơn"; chưa tác động kho/công nợ |
| Kích hoạt | Bấm "Tạo đơn" ở danh sách đơn / chi tiết KH |

**Luồng chính**
1. Hệ thống mở form, điền sẵn ngày đặt = hiện tại, NV phụ trách = người tạo.
2. Người dùng tìm & chọn khách hàng (tên/SĐT/mã).
3. Hệ thống điền SĐT, địa chỉ mặc định, bảng giá, NV phụ trách KH; hiển thị dư nợ & hạn mức còn lại.
4. Người dùng chọn kênh bán, ĐVVC, kho xuất, ngày giao dự kiến, sửa địa chỉ/SĐT nếu cần.
5. Người dùng thêm sản phẩm (tìm hoặc quét barcode), chọn ĐVT, nhập SL.
6. Hệ thống lấy đơn giá theo bảng giá, thuế suất SP; hiển thị tồn khả dụng tại kho xuất; tính bảng tính đơn (§5.1.3).
7. Người dùng nhập CK dòng/CK toàn đơn, phí vận chuyển, ghi chú.
8. Người dùng bấm **Lưu nháp**.
9. Hệ thống kiểm tra hợp lệ, sinh mã đơn, lưu, ghi lịch sử, chuyển sang màn chi tiết.

**Luồng thay thế**
- 2a. KH chưa có → "Tạo nhanh KH" (tên, SĐT, địa chỉ) → quay lại bước 3. SĐT đã tồn tại → hệ thống mở KH có sẵn (SĐT duy nhất).
- 4a. Chọn Bên thu tiền = ĐVVC/Sàn → nhập/kiểm số tiền COD.
- 8a. Bấm **Lưu & xác nhận** → thực hiện tiếp UC-SO-04.

**Ngoại lệ**
- E1. SL vượt tồn khả dụng → cho lưu nháp nhưng **không cho xác nhận**.
- E2. Vi phạm quy tắc duyệt (CK vượt %, vượt hạn mức nợ, giá dưới vốn, tổng đơn lớn) → đánh dấu cần duyệt.
- E3. SĐT sai định dạng / thiếu trường bắt buộc → báo lỗi tại trường.

**Quy tắc nghiệp vụ:** BR-SO-01 mã đơn duy nhất; BR-SO-02 tiền tính bằng decimal, làm tròn đến đồng ở từng dòng; BR-SO-03 chỉ chọn kho được gán cho user; BR-SO-04 Sales chỉ tạo đơn cho KH mình phụ trách.

#### UC-SO-04 — Xác nhận đơn (giữ hàng)
| Mục | Nội dung |
|---|---|
| Tác nhân | Nhân viên kinh doanh |
| Tiền điều kiện | Đơn ở Nháp (không vi phạm quy tắc duyệt) hoặc đã được duyệt; quyền `sales.order.confirm` |
| Hậu điều kiện | Đơn **Đã xác nhận**; tạo `stock_reservations` cho từng dòng; tồn khả dụng giảm |

**Luồng chính:** 1) Bấm "Xác nhận". 2) Hệ thống kiểm tra quy tắc duyệt (CK, hạn mức nợ, giá dưới vốn). 3) Khoá dòng bằng `SELECT … FOR UPDATE` trên `stock_balances`, kiểm tra tồn khả dụng. 4) Tạo giữ hàng. 5) Đổi trạng thái, ghi lịch sử, gửi thông báo cho kho.
**Thay thế:** 2a. Vi phạm quy tắc → chuyển **Chờ duyệt**, gửi thông báo người duyệt trong app + Zalo nhóm (UC-SO-03). 3a. Thiếu hàng (tồn khả dụng không tính lô hết hạn) → **chặn**, báo danh sách SKU thiếu.
**Ngoại lệ:** Xung đột version (người khác vừa sửa) → yêu cầu tải lại.

#### UC-SO-05 — Xuất hàng cho đơn
| Mục | Nội dung |
|---|---|
| Tác nhân | Thủ kho |
| Tiền điều kiện | Đơn **Đã xác nhận**; quyền `inventory.issue.create` + kho được gán |
| Hậu điều kiện | Sinh **phiếu xuất bán** đã ghi sổ; trừ tồn; nhả giữ hàng; ghi giá vốn từng dòng; đơn → **Đã xuất hàng**; bút toán Nợ 157 / Có 1561, 1562 |

**Luồng chính:** 1) Thủ kho mở danh sách "Chờ xuất" (chỉ kho được gán). 2) Chọn đơn → hệ thống hiển thị mã vị trí của từng SKU + đề xuất lô (FEFO, bỏ lô hết hạn). 3) Thủ kho xác nhận/điều chỉnh lô, quét serial (bắt buộc với SP serial, đủ số lượng). 4) Bấm "Xác nhận xuất". 5) Hệ thống trong **1 transaction**: tạo phiếu xuất, ghi `stock_moves`, tính giá vốn (FIFO theo lô/serial được chọn hoặc lớp FIFO / ĐG bình quân), cập nhật `stock_balances`, giải phóng reservation, cập nhật giá vốn dòng đơn, đổi trạng thái đơn, sinh bút toán, ghi audit. 6) In phiếu xuất / phiếu giao.
**Ngoại lệ:** serial không thuộc kho/đã bán → báo lỗi; tồn thực tế không đủ (lệch sổ) → chặn, yêu cầu kiểm kê.

#### UC-SO-10 — Huỷ đơn
Tiền điều kiện: đơn ở Nháp / Chờ duyệt / Đã xác nhận; quyền `sales.order.cancel`. Luồng: chọn lý do (danh mục) + ghi chú → hệ thống nhả giữ hàng, đổi trạng thái, ghi lịch sử. Ngoại lệ: đơn đã thu tiền → người dùng chọn **hoàn tiền** (tạo phiếu chi) hoặc **giữ làm tiền khách trả trước** để trừ đơn sau. Đơn đã xuất → không huỷ được, phải dùng UC-SO-08 (giao thất bại → hàng về → huỷ) hoặc UC-RET-01.

#### UC-SO-11 — Thu tiền đơn hàng
| Mục | Nội dung |
|---|---|
| Tác nhân | Sales / Thủ quỹ |
| Tiền điều kiện | Đơn chưa huỷ, còn phải thu > 0; quyền `cash.receipt.create` |
| Hậu điều kiện | Phiếu thu **Đã ghi sổ** (không duyệt) cấn trừ vào đơn; cập nhật `paid_amount`, trạng thái thanh toán, công nợ, sổ quỹ, bút toán; đơn Đã giao + thu đủ → tự Hoàn tất |

Luồng: bấm "Thu tiền" trong tab Sổ quỹ & thanh toán → chọn quỹ, hình thức, số tiền (mặc định = còn phải thu), ngày, tham chiếu → lưu. Thay thế: thu trước khi giao (đặt cọc) → ghi nhận khách trả trước (Có 131 chi tiết đơn). Ngoại lệ: số tiền > còn phải thu → hỏi ghi phần dư thành trả trước hay chặn.

#### UC-RET-01 — Khách trả hàng
| Mục | Nội dung |
|---|---|
| Tác nhân | Sales (lập), Thủ kho (nhận hàng) |
| Tiền điều kiện | Đơn gốc đã xuất hàng; quyền `sales.return.create` |
| Hậu điều kiện | Phiếu trả hoàn tất: phiếu nhập hoàn (tình trạng Tốt/Lỗi), giảm doanh thu/công nợ hoặc phiếu chi hoàn tiền; cập nhật `returned_qty` dòng đơn; bút toán hàng bán bị trả lại |

Luồng chính: 1) Từ đơn gốc bấm "Trả hàng". 2) Hệ thống liệt kê dòng với SL còn được trả. 3) Nhập SL trả, tình trạng, lý do. 4) Hệ thống tính giá trị trả (đơn giá sau CK dòng + CK đơn phân bổ + VAT). 5) Chọn hình thức hoàn: hoàn tiền / trừ công nợ. 6) Xác nhận → chờ thủ kho nhận hàng. 7) Thủ kho kiểm, xác nhận nhập → hệ thống ghi tồn (giá vốn = giá vốn lúc xuất), bút toán, phiếu chi nếu hoàn tiền. 8) Hoàn tất.
Ngoại lệ: SL trả > SL còn được trả → chặn; đơn đã ở kỳ khoá sổ → hạch toán vào kỳ hiện tại.

#### UC-RET-02 — Khách đổi hàng
Luồng chính: từ đơn gốc bấm "Đổi hàng" → chọn hàng nhận về (như UC-RET-01) → thêm hàng giao mới (giá theo **bảng giá hiện hành**) → hệ thống tính chênh lệch → xác nhận (giữ hàng cho hàng mới) → thủ kho nhận hàng về + xuất hàng mới → **giao vận như đơn thường** (ĐVVC, mã vận đơn, đang giao, đã giao/giao thất bại) → thu thêm (phiếu thu/COD) / hoàn lại (phiếu chi hoặc ghi giảm nợ) → hoàn tất.

#### UC-PUR-04 — Nhập kho theo PO
| Mục | Nội dung |
|---|---|
| Tác nhân | Thủ kho |
| Tiền điều kiện | PO **Đã duyệt** hoặc **Nhận một phần** |
| Hậu điều kiện | Phiếu nhập đã ghi sổ; tăng tồn; tạo cost layer / cập nhật bình quân; tạo lô, serial; cập nhật `received_qty` PO & trạng thái PO; ghi công nợ phải trả NCC; bút toán |

Luồng chính: chọn PO → hệ thống điền dòng còn lại → thủ kho nhập SL thực nhận, lô + NSX + HSD, quét/nhập serial → nhập số hoá đơn NCC (nếu có) → ghi sổ (hàng được cất vào vị trí mặc định của SKU trong kho). Thay thế: nhận thiếu → PO thành "Nhận một phần"; nhận dư trong giới hạn % cấu hình → cho phép, vượt → chặn. Ngoại lệ: serial trùng → chặn; HSD < hôm nay → chặn nhập vào tình trạng Tốt.

#### UC-INV-04 — Chuyển kho (2 bước)
Luồng: Thủ kho kho nguồn tạo phiếu chuyển (kho đích, dòng, lô/serial) → **Xuất chuyển**: trừ tồn kho nguồn, tăng tồn "đang chuyển" → Thủ kho kho đích **Nhận hàng**, nhập SL thực nhận, vị trí → tăng tồn kho đích. Chênh lệch (thiếu) → ghi thành hàng thiếu chờ xử lý (Nợ 1381) và thông báo quản lý. Không sinh doanh thu; giá vốn giữ nguyên.

#### UC-INV-07 — Kiểm kê
| Bước | Mô tả |
|---|---|
| 1 | Quản lý kho tạo phiếu kiểm kê: kho, phạm vi (toàn bộ/danh mục/vị trí), người đếm |
| 2 | Bắt đầu kiểm → hệ thống **chụp số tồn sổ sách** tại thời điểm đó |
| 3 | Người đếm nhập/quét SL thực tế (theo vị trí, lô, serial) trên máy tính bảng |
| 4 | Hệ thống tính chênh lệch SL & giá trị; người dùng nhập nguyên nhân |
| 5 | Quản lý **duyệt** → hệ thống sinh phiếu điều chỉnh tăng/giảm, bút toán thừa/thiếu |
| Ngoại lệ | Phát sinh xuất/nhập trong lúc kiểm (không khoá): chênh lệch = thực đếm − (snapshot + biến động sau snapshot) |

#### UC-CASH-02 — Lập phiếu thu
Tiền điều kiện: quyền `cash.receipt.create`; ngày hạch toán thuộc kỳ mở. Luồng: chọn quỹ, loại thu → hệ thống điền TK đối ứng → chọn đối tượng → hệ thống liệt kê chứng từ còn nợ để cấn trừ (tự phân bổ theo hạn nợ cũ trước, sửa được) → nhập số tiền, lý do, đính kèm → Lưu nháp / Ghi sổ. Hậu điều kiện: số dư quỹ tăng, công nợ giảm, bút toán Nợ 111/112 / Có 131…, ghi nhật ký thu chi. Ngoại lệ: tổng cấn trừ > số tiền phiếu → chặn.

#### UC-DEBT-06 — Đối soát COD / tiền sàn
| Mục | Nội dung |
|---|---|
| Tác nhân | Kế toán |
| Tiền điều kiện | Có đơn Đã giao với Bên thu tiền = ĐVVC/Sàn còn phải thu; quyền `debt.cod_settlement.create` |
| Hậu điều kiện | Phiếu đối soát Đã xác nhận; phí bị trừ thành chi phí đơn hàng + bút toán; công nợ ĐVVC/sàn giảm khi có phiếu thu; đơn thu đủ → Hoàn tất |

Luồng chính: 1) Tạo phiếu, chọn đối tác & kỳ. 2) Thêm đơn bằng mã đơn/mã vận đơn hoặc import Excel bảng kê. 3) Nhập số đã thu hộ và các khoản phí mỗi đơn. 4) Hệ thống tính thực nhận, đánh dấu dòng lệch so với số phải thu. 5) Xác nhận → tạo chi phí đơn hàng & bút toán phí. 6) Khi tiền về: lập phiếu thu cấn trừ phiếu đối soát.
Ngoại lệ: đơn không thuộc đối tác/đã đối soát → chặn; dòng lệch → bắt buộc ghi chú lý do trước khi xác nhận.

#### UC-ALC-02 — Chạy phân bổ kỳ
| Mục | Nội dung |
|---|---|
| Tác nhân | Kế toán |
| Tiền điều kiện | Kỳ đang mở; có quy tắc phân bổ hiệu lực; chi phí kỳ đã ghi sổ |
| Hậu điều kiện | `allocation_runs` trạng thái **Đã xác nhận** + `allocation_results`; báo cáo lãi lỗ theo kênh/SP/đơn/bộ phận cập nhật |

Luồng: chọn kỳ + quy tắc (hoặc tất cả) → hệ thống tính pool & tiêu thức, hiển thị **bảng xem trước** (đích, giá trị tiêu thức, tỷ lệ, số tiền) → kế toán xác nhận → lưu. Thay thế: đã có run xác nhận → phải **Đảo** trước khi chạy lại. Ngoại lệ: tổng tiêu thức = 0 (không có doanh thu) → báo lỗi, không phân bổ quy tắc đó.

#### UC-ACC-02 — Đóng kỳ kế toán
Luồng: chọn kỳ → hệ thống chạy **checklist**: (1) không còn chứng từ Nháp/Chờ duyệt có ngày trong kỳ (hoặc liệt kê để xử lý), (2) tính giá vốn cuối kỳ nếu bình quân cuối kỳ, (3) phân bổ chi phí đã xác nhận, (4) cân đối Nợ = Có, (5) **tự động kết chuyển 911** → kế toán xác nhận → kỳ **Đã đóng**: mọi tạo/sửa/huỷ chứng từ có ngày hạch toán trong kỳ bị chặn. Mở lại kỳ: chỉ quyền `accounting.period.reopen`, bắt buộc lý do, ghi audit.

#### UC-SYS-03 — Quản lý vai trò & ma trận quyền
Luồng: Admin tạo/sửa vai trò → mở ma trận (cây module → chức năng; cột hành động) → tick quyền, chọn phạm vi dữ liệu (Tất cả / Theo kho được gán / Chỉ của mình) → lưu → hệ thống xoá cache quyền của các user thuộc vai trò, ghi audit (diff quyền). Ngoại lệ: không được bỏ quyền quản trị của vai trò Admin hệ thống cuối cùng.

#### UC-MCP-02 — AI agent truy vấn dữ liệu
| Mục | Nội dung |
|---|---|
| Tác nhân | AI Agent |
| Tiền điều kiện | Token hợp lệ, chưa hết hạn, còn hạn mức |
| Hậu điều kiện | Trả kết quả (≤ giới hạn dòng, PII đã che); ghi `mcp_query_logs` |

Luồng: agent gọi `run_query(sql)` → MCP kiểm token & rate limit → parse SQL: 1 câu, chỉ SELECT, chỉ view được cấp → thêm LIMIT, đặt `MAX_EXECUTION_TIME` → chạy bằng user `mcp_reader` → trả JSON (cột, dòng, cảnh báo cắt bớt) → ghi log. Ngoại lệ: SQL không hợp lệ/không được phép → lỗi mô tả rõ; quá thời gian → huỷ truy vấn, trả lỗi timeout.

---

## 8. User flow

### 8.1 Vòng đời trạng thái đơn hàng

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","transitionColor":"#6366F1","transitionLabelColor":"#334155"}}}%%
stateDiagram-v2
    state "Nháp" as DRAFT
    state "Chờ duyệt" as PENDING
    state "Đã xác nhận (giữ hàng)" as CONFIRMED
    state "Đã xuất hàng" as SHIPPED
    state "Đang vận chuyển" as TRANSIT
    state "Đã giao" as DELIVERED
    state "Hoàn tất" as COMPLETED
    state "Đã huỷ" as CANCELLED
    state "Giao thất bại / Hoàn về" as FAILED

    [*] --> DRAFT : Tạo đơn
    DRAFT --> PENDING : Vi phạm quy tắc duyệt
    DRAFT --> CONFIRMED : Xác nhận
    PENDING --> CONFIRMED : Duyệt
    PENDING --> DRAFT : Từ chối
    CONFIRMED --> DRAFT : Mở lại để sửa (nhả giữ hàng)
    CONFIRMED --> SHIPPED : Xuất kho (sinh phiếu xuất)
    SHIPPED --> TRANSIT : Bàn giao ĐVVC
    SHIPPED --> DELIVERED : Tự giao / khách lấy
    TRANSIT --> DELIVERED : Giao thành công
    TRANSIT --> FAILED : Giao thất bại
    FAILED --> TRANSIT : ĐVVC giao lại (hàng chưa về kho)
    FAILED --> SHIPPED : Hàng đã về kho, xuất lại
    FAILED --> CANCELLED : Hàng về kho, huỷ đơn
    DELIVERED --> COMPLETED : Đủ điều kiện hoàn tất
    DRAFT --> CANCELLED : Huỷ
    PENDING --> CANCELLED : Huỷ
    CONFIRMED --> CANCELLED : Huỷ
    COMPLETED --> [*]
    CANCELLED --> [*]

    classDef draft fill:#F1F5F9,stroke:#64748B,stroke-width:2px,color:#1E293B
    classDef wait fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef active fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef good fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef bad fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    class DRAFT draft
    class PENDING wait
    class CONFIRMED, SHIPPED, TRANSIT active
    class DELIVERED, COMPLETED good
    class FAILED, CANCELLED bad
```

### 8.2 Luồng xử lý đơn hàng end-to-end

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Sales: Tạo đơn (Nháp)"] --> B{"Vi phạm quy tắc duyệt?"}
    B -- Có --> C["Chờ duyệt → thông báo Quản lý"]
    C --> C1{"Quản lý duyệt?"}
    C1 -- Từ chối --> A
    C1 -- Duyệt --> D
    B -- Không --> D["Xác nhận → giữ hàng"]
    D --> E["Thủ kho: danh sách Chờ xuất"]
    E --> F["Chọn lô FEFO / quét serial / vị trí"]
    F --> G["Xác nhận xuất: trừ tồn, chốt giá vốn, bút toán"]
    G --> H["In phiếu giao, bàn giao ĐVVC, nhập mã vận đơn"]
    H --> I{"Giao thành công?"}
    I -- Có --> J["Đã giao"]
    I -- Không --> K["Giao thất bại → nhập hoàn kho"]
    K --> K1{"Giao lại?"}
    K1 -- Có --> H
    K1 -- Không --> X["Huỷ đơn"]
    J --> L["Thu tiền / cấn trừ công nợ"]
    L --> M{"Đã thanh toán đủ?"}
    M -- Có --> N["Hoàn tất"]
    M -- Chưa --> O["Theo dõi công nợ, tuổi nợ, nhắc hạn"]
    O --> L
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 4,5,11,18 stroke:#16A34A,stroke-width:2.5px
    linkStyle 3,12,15 stroke:#DC2626,stroke-width:2.5px
    linkStyle 1,19 stroke:#D97706,stroke-width:2.5px
    linkStyle 14,20 stroke:#7C3AED,stroke-width:2.5px,stroke-dasharray:6 4
    class A start
    class B,C1,I,K1,M decision
    class N done
    class X stop
```

### 8.3 Luồng mua hàng

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Cảnh báo tồn dưới min / nhu cầu"] --> B["Mua hàng: tạo PO"]
    B --> C{"Cần duyệt?"}
    C -- Có --> D["Quản lý duyệt PO"]
    C -- Không --> E
    D --> E["PO đã duyệt → gửi NCC (in/PDF)"]
    E --> F["Hàng về: Thủ kho nhập kho theo PO<br/>lô, HSD, serial, vị trí"]
    F --> G["Ghi tồn, cost layer / bình quân<br/>Ghi nợ phải trả NCC, bút toán"]
    G --> H{"Nhận đủ?"}
    H -- Chưa --> F
    H -- Đủ --> I["PO: Đã nhận đủ"]
    G --> J["Kế toán: ghi chi phí mua hàng → phân bổ vào giá vốn"]
    I --> K["Thủ quỹ: phiếu chi trả NCC, cấn trừ phiếu nhập"]
    K --> L["Đóng PO"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 3,9 stroke:#16A34A,stroke-width:2.5px
    linkStyle 2 stroke:#D97706,stroke-width:2.5px
    linkStyle 8 stroke:#7C3AED,stroke-width:2.5px,stroke-dasharray:6 4
    linkStyle 10 stroke:#DB2777,stroke-width:2.5px
    class A start
    class C,H decision
    class L done
```

### 8.4 Luồng khách trả hàng

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Từ đơn gốc: Trả hàng"] --> B["Chọn dòng, SL trả, tình trạng, lý do"]
    B --> C["Hệ thống tính giá trị trả gồm CK & VAT"]
    C --> D{"Hình thức hoàn"}
    D -- Hoàn tiền --> E["Chờ tạo phiếu chi"]
    D -- Trừ công nợ --> F["Ghi giảm phải thu"]
    E --> G["Thủ kho nhận hàng"]
    F --> G
    G --> H{"Tình trạng"}
    H -- Tốt --> I["Nhập kho bán được, giá vốn = giá vốn lúc xuất"]
    H -- Lỗi --> J["Nhập tình trạng Lỗi → quy trình hàng lỗi"]
    I --> K["Bút toán hàng bán bị trả lại + phiếu chi nếu hoàn tiền"]
    J --> K
    K --> L["Hoàn tất phiếu trả, cập nhật đơn gốc"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 3 stroke:#D97706,stroke-width:2.5px
    linkStyle 4 stroke:#0891B2,stroke-width:2.5px
    linkStyle 8 stroke:#16A34A,stroke-width:2.5px
    linkStyle 9 stroke:#DC2626,stroke-width:2.5px
    class A start
    class D,H decision
    class L done
```

### 8.5 Luồng đổi hàng

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart LR
    A["Đơn gốc"] --> B["Phiếu đổi:<br/>hàng nhận về + hàng giao mới"]
    B --> C{"Chênh lệch"}
    C -- "> 0" --> D["Thu thêm (phiếu thu / ghi nợ)"]
    C -- "< 0" --> E["Hoàn lại (phiếu chi / giảm nợ)"]
    C -- "= 0" --> F["Không phát sinh tiền"]
    D --> G["Nhập hàng về + Xuất hàng mới<br/>hàng mới đi qua giao vận"]
    E --> G
    F --> G
    G --> H["Hoàn tất"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 2 stroke:#16A34A,stroke-width:2.5px
    linkStyle 3 stroke:#D97706,stroke-width:2.5px
    linkStyle 4 stroke:#64748B,stroke-width:2.5px
    class A start
    class C decision
    class H done
```

### 8.6 Luồng chuyển kho

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","actorBkg":"#EEF2FF","actorBorder":"#6366F1","actorTextColor":"#1E293B","actorLineColor":"#CBD5E1","signalColor":"#2563EB","signalTextColor":"#1E293B","labelBoxBkgColor":"#EDE9FE","labelBoxBorderColor":"#7C3AED","labelTextColor":"#5B21B6","loopTextColor":"#5B21B6","noteBkgColor":"#FEF3C7","noteBorderColor":"#D97706"}}}%%
sequenceDiagram
    actor A as Thủ kho nguồn
    participant S as Hệ thống
    actor B as Thủ kho đích
    A->>S: Tạo phiếu chuyển (kho đích, SKU, lô/serial)
    A->>S: Xác nhận xuất chuyển
    S->>S: Trừ tồn nguồn, tăng tồn "đang chuyển"
    S-->>B: Thông báo có hàng đang đến
    B->>S: Nhận hàng, nhập SL thực nhận, vị trí
    alt Đủ
        S->>S: Tăng tồn kho đích, đóng phiếu
    else Thiếu
        S->>S: Tăng tồn theo SL thực nhận, ghi thiếu chờ xử lý
        S-->>A: Thông báo chênh lệch cho quản lý
    end
```

### 8.7 Luồng kiểm kê

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Tạo phiếu kiểm kê: kho, phạm vi, người đếm"] --> B["Bắt đầu: chụp số sổ sách"]
    B --> C["Đếm & nhập/quét SL thực tế"]
    C --> D["Xem chênh lệch SL & giá trị, nhập nguyên nhân"]
    D --> E{"Quản lý duyệt?"}
    E -- Yêu cầu đếm lại --> C
    E -- Duyệt --> F["Sinh phiếu điều chỉnh tăng/giảm"]
    F --> G["Bút toán thừa (3381) / thiếu (1381)"]
    G --> H["Hoàn tất"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 4 stroke:#7C3AED,stroke-width:2.5px,stroke-dasharray:6 4
    linkStyle 5 stroke:#16A34A,stroke-width:2.5px
    class A start
    class E decision
    class H done
```

### 8.8 Luồng thu tiền & cấn trừ công nợ

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Lập phiếu thu: quỹ, loại thu, đối tượng"] --> B["Hệ thống liệt kê chứng từ còn nợ"]
    B --> C["Tự cấn trừ theo hạn cũ trước / chọn tay"]
    C --> F["Ghi sổ ngay (không qua duyệt)"]
    F --> G["Tăng số dư quỹ"]
    F --> H["Giảm công nợ, cập nhật tuổi nợ"]
    F --> I["Cập nhật trạng thái thanh toán đơn"]
    F --> J["Bút toán Nợ 111/112 - Có 131"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 3 stroke:#16A34A,stroke-width:2.5px
    linkStyle 4 stroke:#2563EB,stroke-width:2.5px
    linkStyle 5 stroke:#7C3AED,stroke-width:2.5px
    linkStyle 6 stroke:#DB2777,stroke-width:2.5px
    class A start
    class F done
```

### 8.9 Luồng COD / tiền sàn

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Đơn Bên thu tiền = ĐVVC hoặc Sàn"] --> B["Đã giao → công nợ ghi cho ĐVVC/Sàn"]
    B --> C["Nhận bảng kê đối soát từ ĐVVC/Sàn"]
    C --> D["Kế toán lập phiếu đối soát: nhập / import Excel"]
    D --> E{"Có dòng lệch?"}
    E -- Có --> F["Ghi chú lý do, xử lý với đối tác"]
    F --> G
    E -- Không --> G["Xác nhận: phí bị trừ → chi phí đơn hàng + bút toán"]
    G --> H["Tiền về tài khoản → phiếu thu cấn trừ phiếu đối soát"]
    H --> I["Công nợ ĐVVC/Sàn giảm, đơn thu đủ → Hoàn tất"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 4 stroke:#DC2626,stroke-width:2.5px
    linkStyle 6 stroke:#16A34A,stroke-width:2.5px
    class A start
    class E decision
    class I done
```

### 8.10 Luồng phân bổ chi phí cuối kỳ

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Ghi nhận chi phí vận hành trong kỳ<br/>(danh mục + bộ phận)"] --> B["Cuối kỳ: chọn kỳ & quy tắc"]
    B --> C["Tính pool chi phí nguồn"]
    C --> D["Tính tiêu thức từng đích<br/>(doanh thu / số lượng)"]
    D --> E["Xem trước bảng phân bổ"]
    E --> F{"Xác nhận?"}
    F -- Không --> B
    F -- Có --> G["Lưu kết quả phân bổ"]
    G --> H["Báo cáo lãi lỗ theo kênh / SP / đơn / bộ phận"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 5 stroke:#7C3AED,stroke-width:2.5px,stroke-dasharray:6 4
    linkStyle 6 stroke:#16A34A,stroke-width:2.5px
    class A start
    class F decision
    class H done
```

### 8.11 Luồng đóng kỳ kế toán

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","edgeLabelBackground":"#FFFFFF","clusterBkg":"#F8FAFC","clusterBorder":"#CBD5E1"}}}%%
flowchart TD
    A["Chọn kỳ cần đóng"] --> B["Checklist: chứng từ nháp tồn đọng"]
    B --> C{"Bình quân cuối kỳ?"}
    C -- Có --> D["Tính giá vốn cuối kỳ, cập nhật dòng xuất & 632"]
    C -- Không --> E
    D --> E["Kiểm tra phân bổ chi phí đã xác nhận"]
    E --> F["Kiểm tra cân đối Nợ = Có"]
    F --> G["Kết chuyển 911 tự động"]
    G --> H["Đóng kỳ: chặn mọi chứng từ trong kỳ"]
    classDef start fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef decision fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef done fill:#DCFCE7,stroke:#16A34A,stroke-width:2px,color:#14532D
    classDef stop fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    linkStyle default stroke:#6366F1,stroke-width:2px
    linkStyle 2 stroke:#D97706,stroke-width:2.5px
    linkStyle 3 stroke:#16A34A,stroke-width:2.5px
    class A start
    class C decision
    class H done
```

### 8.12 Luồng request & rate limit

![Luồng request & rate limit](diagrams/luong-request.svg)

### 8.13 Luồng AI agent qua MCP

![Luồng AI agent qua MCP](diagrams/luong-mcp.svg)

### 8.14 Sơ đồ menu (sitemap)
```
Tổng quan (Dashboard)
Bán hàng      ─ Đơn hàng · Trả hàng · Đổi hàng · Khách hàng · Bảng giá
Mua hàng      ─ Đơn mua hàng · Chi phí mua hàng · Trả hàng NCC · Nhà cung cấp
Sản phẩm      ─ Sản phẩm · Danh mục SP
Kho           ─ Tồn kho & vị trí · Nhập kho · Xuất kho · Chuyển kho · Hàng lỗi/hỏng · Kiểm kê
Tài chính     ─ Sổ quỹ (Nhật ký thu chi · Phiếu thu · Phiếu chi · Tài khoản quỹ)
              ─ Công nợ (Phải thu · Phải trả · Tuổi nợ · Đối chiếu · Đối soát COD/sàn)
              ─ Chi phí vận hành · Bảng lương · Phân bổ chi phí
Kế toán       ─ Kỳ kế toán · Hệ thống tài khoản · Ánh xạ tài khoản · Sổ nhật ký chung · Sổ cái · Cân đối phát sinh
Báo cáo       ─ Tổng quan · Lãi lỗ · Sản phẩm · Kho vận · Dòng tiền · Công nợ · Hiệu suất · Kênh bán
Danh mục nền
Hệ thống      ─ Người dùng · Vai trò & phân quyền · Cấu hình · Mẫu in · Zalo bot · MCP clients
Giám sát      ─ Nhật ký hoạt động · Log kỹ thuật · Sao lưu
```

---

## 9. Thiết kế CSDL — ERD

### 9.1 Quy ước chung
- MySQL 8, InnoDB, `utf8mb4` / `utf8mb4_0900_ai_ci`.
- Khoá chính `id BIGINT UNSIGNED AUTO_INCREMENT`; mã nghiệp vụ `code` UNIQUE.
- Tiền: `DECIMAL(19,2)`; đơn giá vốn: `DECIMAL(19,4)`; số lượng: `DECIMAL(18,4)`; tỷ lệ: `DECIMAL(9,6)`.
- Cột chuẩn mọi bảng nghiệp vụ: `created_at, created_by, updated_at, updated_by, version` (+ `deleted_at` cho danh mục — xoá mềm).
- Trạng thái lưu `VARCHAR` mã (DRAFT, CONFIRMED…), nhãn & màu lấy từ `lookup_values` (danh mục hệ thống).
- Chứng từ đã ghi sổ **không UPDATE số liệu**; huỷ = bút toán/biến động đảo.
- Partition theo tháng: `activity_logs`, `stock_moves`, `journal_lines`, `tech_logs`, `mcp_query_logs`.
- Ký hiệu trong ERD: PK khoá chính, FK khoá ngoại, UK duy nhất.

### 9.2 ERD tổng quan (quan hệ giữa các nhóm thực thể chính)

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    partners ||--o{ sales_orders : "đặt"
    partners ||--o{ purchase_orders : "cung cấp"
    users ||--o{ sales_orders : "phụ trách"
    sales_channels ||--o{ sales_orders : "kênh"
    shipping_carriers ||--o{ sales_orders : "vận chuyển"
    warehouses ||--o{ sales_orders : "xuất từ"
    sales_orders ||--|{ sales_order_lines : "gồm"
    sales_orders ||--o{ sales_order_costs : "chi phí"
    sales_orders ||--o{ sales_order_events : "lịch sử"
    sales_orders ||--o{ return_orders : "đổi/trả"
    product_variants ||--o{ sales_order_lines : "bán"
    products ||--|{ product_variants : "biến thể"
    purchase_orders ||--|{ purchase_order_lines : "gồm"
    purchase_orders ||--o{ stock_documents : "nhập theo"
    stock_documents ||--|{ stock_document_lines : "gồm"
    stock_document_lines ||--o{ stock_moves : "sinh"
    stock_document_lines ||--o{ cost_layers : "tạo lớp"
    product_variants ||--o{ stock_balances : "tồn"
    warehouses ||--o{ stock_balances : "chứa"
    cash_accounts ||--o{ cash_vouchers : "thu/chi"
    cash_vouchers ||--o{ cash_voucher_allocations : "cấn trừ"
    partners ||--o{ debt_entries : "công nợ"
    partners ||--o{ cod_settlements : "ĐVVC/sàn đối soát"
    cod_settlements ||--|{ cod_settlement_lines : "gồm"
    sales_orders ||--o{ cod_settlement_lines : "được đối soát"
    expenses }o--|| expense_categories : "thuộc"
    payrolls ||--|{ payroll_lines : "gồm"
    allocation_runs ||--|{ allocation_results : "kết quả"
    journal_entries ||--|{ journal_lines : "gồm"
    gl_accounts ||--o{ journal_lines : "hạch toán"
    fiscal_periods ||--o{ journal_entries : "thuộc kỳ"
```

### 9.3 Người dùng, phân quyền & hệ thống

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    departments ||--o{ users : "thuộc"
    departments ||--o{ departments : "cha"
    users ||--o{ user_roles : ""
    roles ||--o{ user_roles : ""
    roles ||--o{ role_permissions : ""
    permissions ||--o{ role_permissions : ""
    users ||--o{ user_warehouses : ""
    warehouses ||--o{ user_warehouses : ""
    users ||--o{ refresh_tokens : "phiên"
    users ||--o{ saved_views : "bộ lọc"
    users ||--o{ notifications : "nhận"

    departments {
        bigint id PK
        varchar code UK
        varchar name
        bigint parent_id FK
        bigint manager_user_id FK
        boolean is_active
    }
    users {
        bigint id PK
        varchar username UK
        varchar full_name
        varchar email UK
        varchar phone
        varchar password_hash
        bigint department_id FK
        varchar status "ACTIVE LOCKED"
        boolean mfa_enabled
        int failed_login_count
        datetime locked_until
        datetime last_login_at
    }
    roles {
        bigint id PK
        varchar code UK
        varchar name
        text description
        varchar data_scope "ALL WAREHOUSE DEPARTMENT OWN"
        boolean is_system
    }
    permissions {
        bigint id PK
        varchar code UK "sales.order.create"
        varchar module
        varchar feature
        varchar action
        varchar name
        int sort_order
    }
    user_roles {
        bigint user_id PK, FK
        bigint role_id PK, FK
    }
    role_permissions {
        bigint role_id PK, FK
        bigint permission_id PK, FK
    }
    user_warehouses {
        bigint user_id PK, FK
        bigint warehouse_id PK, FK
    }
    refresh_tokens {
        bigint id PK
        bigint user_id FK
        varchar token_hash UK
        varchar ip
        varchar user_agent
        datetime expires_at
        datetime revoked_at
    }
    saved_views {
        bigint id PK
        bigint user_id FK
        varchar module
        varchar name
        json filters
        json columns
        json sort
        boolean is_shared
        boolean is_default
    }
    notifications {
        bigint id PK
        bigint user_id FK
        varchar type
        varchar title
        text body
        varchar link
        datetime read_at
    }
```

### 9.4 Danh mục nền

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    lookup_types ||--o{ lookup_values : "gồm"
    warehouses ||--o{ warehouse_locations : "vị trí 1 cấp"
    product_categories ||--o{ product_categories : "cha"
    expense_categories ||--o{ expense_categories : "cha"
    price_lists ||--o{ price_list_items : "gồm"
    shipping_carriers }o--o| partners : "đối tác công nợ COD"
    sales_channels }o--o| partners : "sàn - đối tác công nợ"

    lookup_types {
        bigint id PK
        varchar code UK "ORDER_STATUS CUSTOMER_TYPE ..."
        varchar name
        boolean is_system "chỉ sửa tên và màu"
        boolean allow_custom_values
    }
    lookup_values {
        bigint id PK
        bigint type_id FK
        varchar code
        varchar name
        varchar text_color
        varchar bg_color
        int sort_order
        boolean is_system
        boolean is_active
        json meta "vd TK đối ứng mặc định"
    }
    sales_channels {
        bigint id PK
        varchar code UK
        varchar name
        bigint partner_id FK "sàn thu hộ, nếu có"
        varchar text_color
        varchar bg_color
        boolean is_active
    }
    shipping_carriers {
        bigint id PK
        varchar code UK
        varchar name
        bigint partner_id FK
        varchar phone
        varchar tracking_url_template
        varchar bg_color
        boolean is_active
    }
    warehouses {
        bigint id PK
        varchar code UK
        varchar name
        varchar address
        bigint manager_user_id FK
        boolean is_active
    }
    warehouse_locations {
        bigint id PK
        bigint warehouse_id FK
        varchar code "UK theo kho, vd A-01-02"
        varchar name
        boolean is_active
    }
    product_categories {
        bigint id PK
        bigint parent_id FK
        varchar code UK
        varchar name
        int sort_order
    }
    units {
        bigint id PK
        varchar code UK
        varchar name
    }
    tax_rates {
        bigint id PK
        varchar code UK "VAT0 VAT5 VAT8 VAT10 KCT"
        varchar name
        decimal rate
        boolean is_active
    }
    expense_categories {
        bigint id PK
        bigint parent_id FK
        varchar code UK
        varchar name
        bigint gl_account_id FK
        varchar bg_color
    }
    price_lists {
        bigint id PK
        varchar code UK
        varchar name
        bigint customer_type_id FK "lookup_values"
        date valid_from
        date valid_to
        boolean is_active
    }
    price_list_items {
        bigint id PK
        bigint price_list_id FK
        bigint variant_id FK
        bigint unit_id FK
        decimal price
    }
    number_sequences {
        bigint id PK
        varchar doc_type UK
        varchar pattern "DH{YYMM}{#####}"
        varchar reset_cycle "NEVER YEAR MONTH"
        varchar current_period
        bigint current_value
    }
    system_settings {
        varchar setting_key PK
        json setting_value
        datetime updated_at
    }
```

### 9.5 Đối tác (Khách hàng & Nhà cung cấp)

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    partners ||--o{ partner_tags : ""
    lookup_values ||--o{ partner_tags : "nhãn"
    users ||--o{ partners : "phụ trách"
    price_lists ||--o{ partners : "áp dụng"

    partners {
        bigint id PK
        varchar code UK
        varchar name
        boolean is_customer
        boolean is_supplier
        boolean is_carrier "ĐVVC thu hộ COD"
        boolean is_marketplace "sàn thu hộ"
        bigint customer_type_id FK "lookup"
        bigint supplier_group_id FK "lookup"
        varchar phone UK "1 SĐT, chuẩn hoá"
        varchar email
        varchar tax_code
        varchar address "nhập tự do"
        bigint owner_user_id FK
        bigint price_list_id FK
        decimal credit_limit
        int payment_term_days
        int supplier_payment_term_days
        varchar bank_account_no
        varchar bank_name
        text note
        varchar status
        varchar search_text "không dấu, FULLTEXT"
    }
    partner_tags {
        bigint partner_id PK, FK
        bigint tag_id PK, FK
    }
```

### 9.6 Sản phẩm

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    product_categories ||--o{ products : "phân loại"
    products ||--|{ product_variants : "SKU"
    products ||--|{ product_units : "ĐVT quy đổi"
    units ||--o{ product_units : ""
    products ||--o{ product_images : "ảnh"
    product_variants ||--o{ product_images : "ảnh biến thể"
    files ||--o{ product_images : ""
    product_attributes ||--|{ product_attribute_values : ""
    product_variants ||--o{ variant_attribute_values : ""
    product_attribute_values ||--o{ variant_attribute_values : ""
    product_variants ||--o{ variant_locations : "vị trí mặc định"
    warehouse_locations ||--o{ variant_locations : ""
    product_variants ||--o{ variant_min_stocks : "tồn tối thiểu"

    products {
        bigint id PK
        varchar code UK
        varchar name
        bigint category_id FK
        bigint brand_id FK "lookup"
        bigint base_unit_id FK
        varchar tracking_type "NONE LOT SERIAL"
        int expiry_warning_days
        bigint sale_tax_rate_id FK
        bigint purchase_tax_rate_id FK
        text description
        boolean is_active
    }
    product_variants {
        bigint id PK
        bigint product_id FK
        varchar sku UK
        varchar barcode
        varchar name
        decimal list_price "chưa VAT, theo ĐVT cơ sở"
        boolean is_active
        varchar search_text
    }
    product_units {
        bigint id PK
        bigint product_id FK
        bigint unit_id FK
        decimal factor "so với ĐVT cơ sở"
        boolean is_base
        varchar barcode
        decimal list_price
        boolean is_default_sale
        boolean is_default_purchase
    }
    product_attributes {
        bigint id PK
        varchar name "Màu, Size"
    }
    product_attribute_values {
        bigint id PK
        bigint attribute_id FK
        varchar value
    }
    variant_attribute_values {
        bigint variant_id PK, FK
        bigint attribute_value_id PK, FK
    }
    product_images {
        bigint id PK
        bigint product_id FK
        bigint variant_id FK
        bigint file_id FK
        int sort_order
        boolean is_primary
    }
    variant_locations {
        bigint variant_id PK, FK
        bigint warehouse_id PK, FK
        bigint location_id FK "đúng 1 vị trí / SKU / kho"
    }
    variant_min_stocks {
        bigint variant_id PK, FK
        bigint warehouse_id PK, FK
        decimal min_qty "tồn tối thiểu theo kho"
    }
    files {
        bigint id PK
        varchar bucket
        varchar object_key UK
        varchar original_name
        varchar mime_type
        bigint size_bytes
        varchar sha256
        bigint uploaded_by FK
        datetime created_at
    }
```

### 9.7 Kho & giá vốn

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    product_variants ||--o{ lots : "lô"
    product_variants ||--o{ serials : "serial"
    lots ||--o{ serials : ""
    stock_documents ||--|{ stock_document_lines : "gồm"
    stock_document_lines ||--o{ stock_line_serials : ""
    serials ||--o{ stock_line_serials : ""
    stock_document_lines ||--o{ stock_moves : "sổ kho"
    stock_document_lines ||--o| cost_layers : "tạo lớp FIFO"
    cost_layers ||--o{ cost_consumptions : "bị tiêu thụ"
    stock_document_lines ||--o{ cost_consumptions : "dòng xuất"
    product_variants ||--o| avg_costs : "bình quân di động"
    product_variants ||--o{ period_avg_costs : "bình quân cuối kỳ"
    product_variants ||--o{ stock_balances : ""
    stock_balances }o--|| warehouses : ""
    stock_balances }o--o| lots : ""
    product_variants ||--o{ stock_reservations : "giữ hàng"
    stock_transfers ||--|{ stock_transfer_lines : ""
    stock_transfers ||--o| stock_documents : "phiếu xuất chuyển"
    stock_counts ||--|{ stock_count_lines : ""
    stock_counts ||--o| stock_documents : "phiếu điều chỉnh"
    damage_reports ||--|{ damage_report_lines : ""

    lots {
        bigint id PK
        bigint variant_id FK
        varchar lot_no
        date mfg_date
        date exp_date
        bigint receipt_line_id FK
    }
    serials {
        bigint id PK
        bigint variant_id FK
        varchar serial_no UK
        bigint lot_id FK
        varchar status "IN_STOCK RESERVED SOLD RETURNED DEFECTIVE"
        bigint warehouse_id FK
        bigint cost_layer_id FK "giá vốn đích danh khi FIFO"
    }
    stock_balances {
        bigint id PK
        bigint variant_id FK
        bigint warehouse_id FK
        bigint lot_id FK
        varchar stock_status "GOOD DEFECTIVE IN_TRANSIT"
        decimal qty_on_hand
        decimal qty_reserved
    }
    stock_documents {
        bigint id PK
        varchar code UK
        varchar doc_type "RECEIPT ISSUE TRANSFER_OUT TRANSFER_IN ADJUST DAMAGE RETURN_IN RETURN_OUT"
        bigint reason_id FK "lookup"
        bigint warehouse_id FK
        bigint partner_id FK
        varchar source_type "SO PO RETURN COUNT TRANSFER MANUAL"
        bigint source_id
        datetime doc_date
        date posting_date
        bigint period_id FK
        varchar supplier_invoice_no
        date supplier_invoice_date
        varchar status "DRAFT POSTED CANCELLED"
        decimal total_value
        text note
    }
    stock_document_lines {
        bigint id PK
        bigint document_id FK
        bigint variant_id FK
        bigint unit_id FK
        decimal factor
        decimal qty
        decimal base_qty
        bigint lot_id FK
        varchar stock_status
        decimal unit_price "giá mua"
        decimal landed_cost_amount
        decimal unit_cost
        decimal total_cost
        bigint source_line_id "dòng đơn/PO"
    }
    stock_line_serials {
        bigint line_id PK, FK
        bigint serial_id PK, FK
    }
    stock_moves {
        bigint id PK
        bigint variant_id FK
        bigint warehouse_id FK
        bigint lot_id FK
        varchar stock_status
        datetime move_date
        bigint document_line_id FK
        decimal qty_in
        decimal qty_out
        decimal unit_cost
        decimal value_in
        decimal value_out
    }
    cost_layers {
        bigint id PK
        bigint variant_id FK "chung toàn công ty"
        bigint lot_id FK "lô gắn đúng lớp của nó"
        bigint receipt_line_id FK
        datetime layer_date
        decimal qty_in
        decimal qty_remaining
        decimal unit_purchase_cost "phần 1561"
        decimal unit_landed_cost "phần 1562"
        decimal unit_cost
    }
    cost_consumptions {
        bigint id PK
        bigint layer_id FK
        bigint issue_line_id FK
        decimal qty
        decimal unit_cost
    }
    avg_costs {
        bigint variant_id PK, FK
        decimal qty
        decimal total_value
        decimal unit_cost
        datetime updated_at
    }
    period_avg_costs {
        bigint period_id PK, FK
        bigint variant_id PK, FK
        decimal opening_qty
        decimal opening_value
        decimal in_qty
        decimal in_value
        decimal unit_cost
    }
    stock_reservations {
        bigint id PK
        bigint variant_id FK
        bigint warehouse_id FK
        bigint lot_id FK
        varchar source_type "SO EXCHANGE"
        bigint source_line_id
        decimal qty
        varchar status "ACTIVE RELEASED CONSUMED"
    }
    stock_transfers {
        bigint id PK
        varchar code UK
        bigint from_warehouse_id FK
        bigint to_warehouse_id FK
        varchar status "DRAFT IN_TRANSIT RECEIVED CANCELLED"
        bigint out_document_id FK
        bigint in_document_id FK
        datetime shipped_at
        datetime received_at
    }
    stock_transfer_lines {
        bigint id PK
        bigint transfer_id FK
        bigint variant_id FK
        bigint lot_id FK
        decimal qty_sent
        decimal qty_received
    }
    stock_counts {
        bigint id PK
        varchar code UK
        bigint warehouse_id FK
        varchar scope_type "ALL CATEGORY LOCATION"
        json scope_ids
        varchar status "DRAFT COUNTING REVIEW APPROVED CANCELLED"
        datetime snapshot_at
        bigint approved_by FK
        bigint adjustment_document_id FK
    }
    stock_count_lines {
        bigint id PK
        bigint count_id FK
        bigint variant_id FK
        bigint lot_id FK
        varchar stock_status
        decimal system_qty "tại snapshot"
        decimal moves_after_snapshot
        decimal counted_qty
        decimal diff_qty
        decimal unit_cost
        decimal diff_value
        varchar reason
        bigint counted_by FK
    }
    damage_reports {
        bigint id PK
        varchar code UK
        bigint warehouse_id FK
        varchar disposition "RETURN_SUPPLIER REPAIR LIQUIDATE DESTROY"
        varchar status "DRAFT PENDING_APPROVAL APPROVED DONE CANCELLED"
        bigint approved_by FK
        bigint document_id FK
    }
    damage_report_lines {
        bigint id PK
        bigint report_id FK
        bigint variant_id FK
        bigint lot_id FK
        decimal qty
        bigint reason_id FK
        bigint file_id FK
    }
```

### 9.8 Mua hàng & chi phí mua hàng

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    partners ||--o{ purchase_orders : "NCC"
    purchase_orders ||--|{ purchase_order_lines : "gồm"
    purchase_order_lines ||--o{ stock_document_lines : "nhập theo"
    landed_costs ||--|{ landed_cost_items : "khoản chi phí"
    landed_costs ||--|{ landed_cost_receipts : "gắn phiếu nhập"
    stock_documents ||--o{ landed_cost_receipts : ""
    landed_costs ||--|{ landed_cost_allocations : "phân bổ"
    stock_document_lines ||--o{ landed_cost_allocations : ""

    purchase_orders {
        bigint id PK
        varchar code UK
        bigint supplier_id FK
        bigint warehouse_id FK
        date order_date
        date expected_date
        bigint buyer_user_id FK
        varchar status "DRAFT PENDING_APPROVAL APPROVED PARTIAL RECEIVED CLOSED CANCELLED"
        varchar payment_status
        decimal subtotal
        decimal discount_amount
        decimal vat_amount
        decimal total_amount
        text note
        int version
    }
    purchase_order_lines {
        bigint id PK
        bigint po_id FK
        bigint variant_id FK
        bigint unit_id FK
        decimal factor
        decimal qty
        decimal received_qty
        decimal returned_qty
        decimal unit_price
        decimal discount_amount
        decimal tax_rate
        decimal tax_amount
        decimal line_total
    }
    landed_costs {
        bigint id PK
        varchar code UK
        date cost_date
        varchar basis "VALUE QTY"
        decimal total_amount
        varchar status "DRAFT POSTED CANCELLED"
        text note
    }
    landed_cost_items {
        bigint id PK
        bigint landed_cost_id FK
        bigint cost_type_id FK "lookup"
        bigint partner_id FK
        decimal amount
        decimal vat_amount
        varchar invoice_no
    }
    landed_cost_receipts {
        bigint landed_cost_id PK, FK
        bigint stock_document_id PK, FK
    }
    landed_cost_allocations {
        bigint id PK
        bigint landed_cost_id FK
        bigint receipt_line_id FK
        decimal basis_value
        decimal allocated_amount
        decimal amount_to_inventory
        decimal amount_to_cogs "phần hàng đã bán"
    }
```

### 9.9 Bán hàng, duyệt & đổi trả

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    partners ||--o{ sales_orders : "KH"
    sales_orders ||--|{ sales_order_lines : "gồm"
    sales_orders ||--o{ sales_order_costs : "chi phí đơn"
    sales_orders ||--o{ sales_order_events : "lịch sử"
    sales_orders ||--o{ stock_documents : "phiếu xuất"
    sales_orders ||--o{ return_orders : "đổi trả"
    return_orders ||--|{ return_order_lines : "gồm"
    sales_order_lines ||--o{ return_order_lines : "dòng gốc"
    approval_rules ||--o{ approval_requests : ""
    sales_orders ||--o{ approval_requests : "cần duyệt"

    sales_orders {
        bigint id PK
        varchar code UK
        bigint customer_id FK
        bigint channel_id FK
        bigint carrier_id FK
        bigint warehouse_id FK
        bigint salesperson_id FK
        bigint price_list_id FK
        datetime order_date
        date expected_delivery_date
        varchar receiver_name
        varchar shipping_phone
        varchar shipping_address "tự do"
        varchar collection_method "DIRECT COD MARKETPLACE"
        bigint receivable_partner_id FK "KH hoặc ĐVVC/sàn"
        decimal cod_amount
        varchar tracking_no
        text note
        text internal_note
        varchar status
        varchar payment_status
        varchar approval_status
        decimal subtotal
        varchar order_discount_type "PERCENT AMOUNT"
        decimal order_discount_value
        decimal order_discount_amount
        decimal shipping_fee
        decimal vat_amount
        decimal total_amount
        decimal paid_amount
        decimal returned_amount
        decimal cogs_amount
        decimal direct_cost_amount
        date due_date
        datetime confirmed_at
        datetime shipped_at
        datetime delivered_at
        datetime completed_at
        datetime cancelled_at
        bigint cancel_reason_id FK
        int version
    }
    sales_order_lines {
        bigint id PK
        bigint order_id FK
        int line_no
        bigint variant_id FK
        bigint unit_id FK
        decimal factor
        decimal qty
        decimal base_qty
        decimal list_price
        decimal unit_price
        varchar discount_type
        decimal discount_value
        decimal discount_amount
        decimal order_discount_alloc
        decimal taxable_amount
        bigint tax_rate_id FK
        decimal tax_rate
        decimal tax_amount
        decimal line_total
        decimal shipped_qty
        decimal returned_qty
        decimal cogs_amount
        text note
    }
    sales_order_costs {
        bigint id PK
        bigint order_id FK
        bigint cost_type_id FK "lookup"
        bigint partner_id FK
        decimal amount
        decimal vat_amount
        varchar payment_status
        bigint cod_settlement_line_id FK "nếu sinh từ đối soát"
        text note
    }
    sales_order_events {
        bigint id PK
        bigint order_id FK
        varchar event_type
        varchar from_status
        varchar to_status
        json changes
        bigint user_id FK
        datetime created_at
    }
    approval_rules {
        bigint id PK
        varchar doc_type "SO PO CASH ..."
        varchar rule_type "DISCOUNT CREDIT_LIMIT BELOW_COST AMOUNT"
        json condition
        bigint approver_role_id FK
        boolean is_active
    }
    approval_requests {
        bigint id PK
        varchar doc_type
        bigint doc_id
        bigint rule_id FK
        varchar status "PENDING APPROVED REJECTED"
        bigint requested_by FK
        bigint decided_by FK
        datetime decided_at
        text comment
    }
    return_orders {
        bigint id PK
        varchar code UK
        varchar return_type "CUSTOMER_RETURN EXCHANGE SUPPLIER_RETURN"
        bigint partner_id FK
        varchar origin_type "SO RECEIPT"
        bigint origin_id
        bigint warehouse_id FK
        date return_date
        bigint reason_id FK
        varchar status "DRAFT CONFIRMED STOCKED COMPLETED CANCELLED"
        varchar settlement "REFUND DEBT_OFFSET"
        decimal return_amount
        decimal new_goods_amount
        decimal difference_amount
        text note
    }
    return_order_lines {
        bigint id PK
        bigint return_id FK
        varchar direction "IN OUT"
        bigint origin_line_id
        bigint variant_id FK
        bigint unit_id FK
        decimal factor
        decimal qty
        decimal unit_price
        decimal discount_alloc
        decimal tax_amount
        decimal line_total
        varchar item_condition "GOOD DEFECTIVE"
        decimal unit_cost
    }
```

### 9.10 Sổ quỹ & công nợ

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    gl_accounts ||--o{ cash_accounts : "TK kế toán"
    cash_accounts ||--o{ cash_vouchers : ""
    partners ||--o{ cash_vouchers : "đối tượng"
    cash_vouchers ||--o{ cash_voucher_allocations : "cấn trừ"
    partners ||--o{ debt_entries : ""
    debt_entries ||--o{ debt_settlements : "bên nợ"
    debt_entries ||--o{ debt_settlements : "bên thanh toán"
    partners ||--o{ debt_reconciliations : ""
    partners ||--o{ cod_settlements : "ĐVVC/sàn"
    cod_settlements ||--|{ cod_settlement_lines : ""
    sales_orders ||--o{ cod_settlement_lines : ""
    cod_settlements ||--o{ cash_voucher_allocations : "được thu"

    cod_settlements {
        bigint id PK
        varchar code UK
        bigint partner_id FK "ĐVVC hoặc sàn"
        date from_date
        date to_date
        varchar partner_statement_no
        decimal total_collected
        decimal total_fees
        decimal total_net
        decimal received_amount
        varchar status "DRAFT CONFIRMED RECEIVED CANCELLED"
        bigint file_id FK "bảng kê gốc"
        text note
    }
    cod_settlement_lines {
        bigint id PK
        bigint settlement_id FK
        bigint order_id FK
        varchar tracking_no
        decimal expected_amount "phải thu của đơn"
        decimal collected_amount
        decimal shipping_fee
        decimal cod_fee
        decimal marketplace_fee
        decimal other_fee
        decimal net_amount
        decimal difference
        varchar note
    }

    cash_accounts {
        bigint id PK
        varchar code UK
        varchar name
        varchar account_type "CASH BANK EWALLET"
        bigint gl_account_id FK
        varchar bank_name
        varchar bank_branch
        varchar account_no
        varchar account_holder
        varchar currency
        decimal opening_balance
        date opening_date
        decimal current_balance
        bigint keeper_user_id FK
        boolean is_default
        boolean is_active
    }
    cash_vouchers {
        bigint id PK
        varchar code UK
        varchar voucher_type "RECEIPT PAYMENT TRANSFER"
        varchar book_no
        bigint category_id FK "lookup loại thu chi"
        bigint cash_account_id FK
        bigint to_cash_account_id FK
        date doc_date
        date posting_date
        bigint period_id FK
        varchar object_type "CUSTOMER SUPPLIER EMPLOYEE OTHER"
        bigint partner_id FK
        bigint employee_id FK
        varchar payer_receiver_name
        varchar payer_receiver_address
        varchar reason
        decimal amount
        varchar amount_in_words
        varchar payment_method "CASH TRANSFER"
        varchar bank_reference
        int attached_doc_count
        bigint debit_account_id FK
        bigint credit_account_id FK
        bigint department_id FK
        bigint expense_category_id FK
        varchar status "DRAFT PENDING POSTED CANCELLED"
        bigint approved_by FK
        bigint cashier_id FK
        varchar cancel_reason
    }
    cash_voucher_allocations {
        bigint id PK
        bigint voucher_id FK
        varchar doc_type "SO RECEIPT EXPENSE RETURN LANDED_COST ORDER_COST COD_SETTLEMENT PAYROLL"
        bigint doc_id
        decimal amount
    }
    debt_entries {
        bigint id PK
        bigint partner_id FK
        varchar side "AR AP"
        varchar doc_type
        bigint doc_id
        varchar doc_code
        date doc_date
        date due_date
        decimal debit
        decimal credit
        decimal open_amount
        varchar description
        bigint period_id FK
    }
    debt_settlements {
        bigint id PK
        bigint debit_entry_id FK
        bigint credit_entry_id FK
        decimal amount
        date settled_date
    }
    debt_reconciliations {
        bigint id PK
        varchar code UK
        bigint partner_id FK
        varchar side "AR AP"
        date from_date
        date to_date
        decimal opening_balance
        decimal increase_amount
        decimal decrease_amount
        decimal closing_balance
        varchar status "DRAFT SENT CONFIRMED DISPUTED"
        datetime confirmed_at
        bigint file_id FK
        text note
    }
```

### 9.11 Chi phí vận hành & phân bổ

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    expense_categories ||--o{ expenses : ""
    departments ||--o{ expenses : "bộ phận"
    allocation_rules ||--|{ allocation_rule_sources : "nguồn"
    allocation_rules ||--o{ allocation_runs : ""
    fiscal_periods ||--o{ allocation_runs : ""
    allocation_runs ||--|{ allocation_results : ""
    fiscal_periods ||--o{ payrolls : ""
    payrolls ||--|{ payroll_lines : ""
    users ||--o{ payroll_lines : "nhân viên"

    payrolls {
        bigint id PK
        varchar code UK
        bigint period_id FK
        decimal total_net
        varchar status "DRAFT POSTED CANCELLED"
        varchar payment_status
    }
    payroll_lines {
        bigint id PK
        bigint payroll_id FK
        bigint employee_id FK
        bigint department_id FK
        decimal base_salary
        decimal allowance
        decimal bonus
        decimal deduction
        decimal net_amount
        varchar note
    }

    expenses {
        bigint id PK
        varchar code UK
        date expense_date
        bigint period_id FK
        bigint category_id FK
        bigint department_id FK
        bigint employee_id FK
        bigint partner_id FK
        varchar description
        decimal amount
        decimal vat_amount
        decimal total_amount
        varchar invoice_no
        varchar invoice_series
        date invoice_date
        varchar settle_mode "PAY_NOW PAYABLE"
        varchar payment_status
        varchar status "DRAFT POSTED CANCELLED"
    }
    allocation_rules {
        bigint id PK
        varchar code UK
        varchar name
        varchar target_type "CHANNEL ORDER PRODUCT DEPARTMENT EMPLOYEE"
        varchar basis "REVENUE QTY"
        json target_filter
        int priority
        boolean is_active
    }
    allocation_rule_sources {
        bigint id PK
        bigint rule_id FK
        varchar source_type "EXPENSE_CATEGORY DEPARTMENT"
        bigint source_id
    }
    allocation_runs {
        bigint id PK
        bigint period_id FK
        bigint rule_id FK
        decimal pool_amount
        decimal basis_total
        varchar status "PREVIEW CONFIRMED REVERSED"
        bigint run_by FK
        datetime run_at
    }
    allocation_results {
        bigint id PK
        bigint run_id FK
        varchar target_type
        bigint target_id
        decimal basis_value
        decimal ratio
        decimal amount
    }
```

### 9.12 Kế toán

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    gl_accounts ||--o{ gl_accounts : "TK cha"
    gl_accounts ||--o{ account_mappings : "Nợ"
    gl_accounts ||--o{ account_mappings : "Có"
    fiscal_periods ||--o{ journal_entries : ""
    journal_entries ||--|{ journal_lines : ""
    gl_accounts ||--o{ journal_lines : ""
    fiscal_periods ||--o{ opening_balances : ""
    gl_accounts ||--o{ opening_balances : ""

    fiscal_periods {
        bigint id PK
        varchar code UK "2026-12"
        int fiscal_year
        date start_date
        date end_date
        varchar status "OPEN CLOSED LOCKED"
        varchar cost_method "FIFO AVG_MOVING AVG_PERIOD"
        bigint closed_by FK
        datetime closed_at
    }
    gl_accounts {
        bigint id PK
        varchar code UK "131 1121 33311"
        varchar name
        bigint parent_id FK
        int level
        varchar nature "DEBIT CREDIT BOTH"
        boolean is_postable
        boolean track_partner
        boolean is_system
        boolean is_active
    }
    account_mappings {
        bigint id PK
        varchar event_code "SALE_REVENUE SALE_VAT COGS ..."
        json conditions "kênh, danh mục, kho, quỹ ..."
        bigint debit_account_id FK
        bigint credit_account_id FK
        int priority
        boolean is_active
    }
    journal_entries {
        bigint id PK
        varchar code UK
        date entry_date
        bigint period_id FK
        varchar source_type
        bigint source_id
        varchar source_code
        varchar description
        boolean is_manual
        varchar status "POSTED REVERSED"
        bigint reversal_of_id FK
        bigint created_by FK
    }
    journal_lines {
        bigint id PK
        bigint entry_id FK
        bigint gl_account_id FK
        decimal debit
        decimal credit
        bigint partner_id FK
        bigint department_id FK
        bigint channel_id FK
        bigint variant_id FK
        varchar description
    }
    opening_balances {
        bigint id PK
        bigint period_id FK
        bigint gl_account_id FK
        bigint partner_id FK
        decimal debit
        decimal credit
    }
```

### 9.13 Giám sát, đính kèm & MCP

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial","primaryColor":"#EEF2FF","primaryBorderColor":"#6366F1","primaryTextColor":"#1E293B","lineColor":"#6366F1","tertiaryColor":"#F8FAFC","attributeBackgroundColorOdd":"#FFFFFF","attributeBackgroundColorEven":"#F5F7FF"}}}%%
erDiagram
    users ||--o{ activity_logs : "thực hiện"
    files ||--o{ attachments : ""
    backup_jobs ||--o{ backup_runs : ""
    mcp_clients ||--o{ mcp_query_logs : ""
    zalo_groups ||--o{ notification_rules : "nhận"
    notification_rules ||--o{ notification_deliveries : "gửi"

    print_templates {
        bigint id PK
        varchar doc_type "SO DELIVERY RECEIPT_K80 STOCK_IN STOCK_OUT CASH_IN CASH_OUT PO DEBT_RECON BARCODE COD"
        varchar name
        varchar paper_size "A4 A5 K80 custom"
        json layout "schema pdfme"
        boolean is_default
        boolean is_system "mẫu gốc, không xoá"
        int version
    }
    zalo_groups {
        bigint id PK
        varchar name
        varchar zalo_chat_id
        boolean is_active
    }
    notification_rules {
        bigint id PK
        varchar event_code "SO_PENDING_APPROVAL SO_READY_TO_SHIP DEBT_OVERDUE LOW_STOCK NEAR_EXPIRY BACKUP_FAILED DISK_LOW"
        bigint zalo_group_id FK
        varchar message_template
        boolean is_active
    }
    notification_deliveries {
        bigint id PK
        bigint rule_id FK
        varchar ref_type
        bigint ref_id
        varchar status "QUEUED SENT FAILED"
        int attempts
        text error
        datetime sent_at
    }

    activity_logs {
        bigint id PK
        bigint user_id FK
        varchar action "CREATE UPDATE DELETE APPROVE LOGIN EXPORT ..."
        varchar module
        varchar entity_type
        bigint entity_id
        varchar entity_code
        json before_data
        json after_data
        varchar ip
        varchar user_agent
        varchar request_id
        datetime created_at
    }
    tech_logs {
        bigint id PK
        datetime ts
        varchar level
        varchar service "api worker mcp"
        varchar request_id
        varchar method
        varchar path
        int status_code
        int duration_ms
        text message
        text stack
    }
    attachments {
        bigint id PK
        varchar entity_type
        bigint entity_id
        bigint file_id FK
        bigint created_by FK
    }
    backup_jobs {
        bigint id PK
        varchar name
        varchar cron
        varchar target "LOCAL REMOTE"
        boolean include_db
        boolean include_files
        int retention_days
        boolean is_active
    }
    backup_runs {
        bigint id PK
        bigint job_id FK
        datetime started_at
        datetime finished_at
        varchar status "RUNNING SUCCESS FAILED"
        bigint size_bytes
        varchar location
        varchar sha256
        boolean restore_verified
        text error
    }
    ip_rules {
        bigint id PK
        varchar cidr
        varchar rule_type "WHITELIST BLACKLIST"
        varchar note
    }
    mcp_clients {
        bigint id PK
        varchar name
        varchar token_hash UK
        json allowed_datasets
        int rate_limit_per_min
        datetime expires_at
        boolean is_active
        bigint created_by FK
    }
    mcp_query_logs {
        bigint id PK
        bigint client_id FK
        varchar tool
        text query_text
        int row_count
        int duration_ms
        varchar status
        text error
        datetime created_at
    }
```

### 9.14 Index chính
| Bảng | Index |
|---|---|
| sales_orders | (status, order_date), (customer_id, order_date), (salesperson_id, order_date), (channel_id, order_date), (warehouse_id, status), (receivable_partner_id, status), tracking_no |
| sales_order_lines | (order_id), (variant_id) |
| partners | (is_customer, status), (owner_user_id), phone UK, tax_code, FULLTEXT(search_text) |
| product_variants | sku UK, barcode, FULLTEXT(search_text) |
| stock_balances | UK(variant_id, warehouse_id, lot_id, stock_status) |
| stock_moves | (variant_id, warehouse_id, move_date) |
| cost_layers | (variant_id, qty_remaining, layer_date), (lot_id) |
| cod_settlement_lines | (order_id), (settlement_id) |
| debt_entries | (partner_id, side, open_amount, due_date) |
| cash_vouchers | (cash_account_id, posting_date), (partner_id) |
| journal_lines | (gl_account_id, entry_id), (partner_id) |
| activity_logs | (entity_type, entity_id), (user_id, created_at) |

---

## 10. Thiết kế REST API

### 10.1 Quy ước
- Base path `/api/v1`, JSON, `snake_case`, thời gian ISO-8601 (`Asia/Ho_Chi_Minh` khi hiển thị, lưu UTC).
- Danh sách: `GET /api/v1/sales-orders?page=1&page_size=50&sort=-order_date,code&q=0901&status=CONFIRMED,SHIPPED&order_date_from=2026-12-01&order_date_to=2026-12-31&channel_id=3`
- Bộ lọc nâng cao: `POST /api/v1/sales-orders/search` body `{ "filters":[{"field":"total_amount","op":"between","value":[1000000,5000000]}], "sort":[…], "page":1 }`.
- Phản hồi danh sách: `{ "data":[…], "meta":{"page":1,"page_size":50,"total":1234}, "summary":{"total_amount":…} }`.
- Hành động nghiệp vụ là sub-resource động từ: `POST /sales-orders/{id}/confirm`, `/ship`, `/deliver`, `/cancel`, `/approve`.
- Cập nhật: `PATCH` + `If-Match: <version>` (optimistic lock) → xung đột trả `409`.
- Tạo chứng từ quan trọng nhận header `Idempotency-Key` (chống bấm 2 lần).
- Lỗi chuẩn RFC 7807: `{ "type", "title", "status", "code":"STOCK_NOT_ENOUGH", "detail", "errors":{"lines[0].qty":["…"]}, "request_id" }`.
- Mã HTTP: 200/201/204, 400 validate, 401, 403 thiếu quyền, 404, 409 xung đột/trạng thái không hợp lệ, 413 file quá lớn, 422 vi phạm nghiệp vụ, 429, 500.

### 10.2 Nhóm endpoint chính
| Nhóm | Endpoint |
|---|---|
| Auth | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `GET /me`, `GET /me/permissions` |
| Đơn hàng | `GET/POST /sales-orders`, `GET/PATCH/DELETE /sales-orders/{id}`, `POST /sales-orders/{id}/{submit|approve|reject|confirm|reopen|ship|in-transit|deliver|delivery-failed|complete|cancel|duplicate}`, `GET/POST /sales-orders/{id}/costs`, `GET /sales-orders/{id}/payments`, `GET /sales-orders/{id}/events`, `GET /sales-orders/{id}/print?template=` |
| Đối tác | `GET/POST /customers`, `/suppliers`, `/carriers-partners` (cùng bảng), `GET /partners/{id}/debts`, `/aging`, `/orders`, `GET /partners/lookup-phone?phone=` |
| Mua hàng | `/purchase-orders` (+ `/approve`, `/receive`, `/close`, `/cancel`), `/landed-costs` (+ `/allocate`, `/post`) |
| Đổi trả | `/returns` (+ `/confirm`, `/stock-in`, `/stock-out`, `/complete`, `/cancel`) |
| Sản phẩm | `/products`, `/products/{id}/variants`, `/products/{id}/units`, `/products/{id}/images`, `/price-lists` |
| Kho | `/inventory/balances`, `/inventory/stock-card?variant_id=`, `/stock-documents` (+ `/post`, `/cancel`), `/stock-transfers` (+ `/ship`, `/receive`), `/damage-reports`, `/stock-counts` (+ `/start`, `/lines`, `/approve`) |
| Quỹ | `/cash-accounts`, `/cash-vouchers` (+ `/post`, `/cancel`), `/cash-journal` |
| Công nợ | `/debts/receivables`, `/debts/payables`, `/debts/aging`, `/debt-reconciliations` (+ `/export`, `/confirm`), `/cod-settlements` (+ `/import`, `/confirm`, `/cancel`) |
| Chi phí | `/expenses`, `/payrolls` (+ `/post`), `/allocation-rules`, `/allocation-runs` (+ `/preview`, `/confirm`, `/reverse`) |
| Kế toán | `/fiscal-periods` (+ `/close`, `/reopen`, `/checklist`), `/gl-accounts`, `/account-mappings`, `/journal-entries`, `/ledgers/general?account=`, `/ledgers/trial-balance?period=`, `/cost-recalculations` |
| Báo cáo | `/reports/{overview|pnl|products|logistics|cashflow|debts|performance|channels}` |
| Danh mục | `/lookups/{type_code}`, `/sales-channels`, `/carriers`, `/warehouses`, `/warehouses/{id}/locations`, `/categories`, `/units`, `/tax-rates`, `/expense-categories` |
| Hệ thống | `/users`, `/roles`, `/roles/{id}/permissions`, `/permissions/tree`, `/settings`, `/ip-rules`, `/mcp-clients`, `/print-templates` (+ `/preview`, `/reset`), `/zalo-groups`, `/notification-rules` (+ `/test`) |
| Giám sát | `/activity-logs`, `/tech-logs`, `/backup-jobs`, `/backup-runs` (+ `/run-now`) |
| Tiện ích | `POST /files` (multipart ≤ 10 MB), `GET /files/{id}`, `/exports` (job), `/imports` (+ `/validate`, `/commit`), `/search?q=` (toàn cục), `/notifications`, `GET /events/stream` (SSE) |

---

## 11. Hạch toán tự động & ánh xạ tài khoản

Bảng mặc định theo **TT99/2025** — kế toán chỉnh trong *Ánh xạ tài khoản*. Số hiệu dưới đây dùng các tài khoản phổ biến; **kế toán phải đối chiếu với danh mục TK của TT99 trước go-live**, đặc biệt các TK chi tiết (1562, 157, 521x, 641x/642x).

| Sự kiện (event_code) | Thời điểm | Nợ | Có |
|---|---|---|---|
| SALE_GOODS_OUT | **Xuất hàng** (doanh thu ghi khi giao) | 157 | 1561 + 1562 (phần chi phí mua) |
| SALE_GOODS_BACK | Giao thất bại, hàng về kho | 1561 + 1562 | 157 |
| SALE_REVENUE | **Đã giao** | 131 (đối tượng = Bên thu tiền: KH / ĐVVC / Sàn) | 5111 |
| SALE_VAT | Đã giao | 131 | 33311 |
| SALE_SHIPPING_FEE | Đã giao — phí ship thu khách, **không VAT** | 131 | 5113 |
| SALE_COGS | Đã giao | 632 | 157 |
| SALE_ORDER_DISCOUNT | Nếu CK thể hiện riêng trên hoá đơn; nếu trừ thẳng vào giá thì không phát sinh | 521 (CK thương mại) | 131 |
| ORDER_DIRECT_COST | Chi phí đơn hàng (gồm phí ship chiều về) | 6417 / 6418 | 331 (ĐVVC/sàn) / 111 / 112 |
| COD_SETTLEMENT_FEES | Xác nhận đối soát — phí bị ĐVVC/sàn trừ | 6417 / 6418 | 131 (ĐVVC/sàn) |
| COD_SETTLEMENT_RECEIPT | Tiền đối soát về | 1121 | 131 (ĐVVC/sàn) |
| CUSTOMER_PREPAYMENT | Thu tiền trước khi giao (cọc). Nếu huỷ đơn và giữ tiền: **không phát sinh thêm bút toán**, số dư Có 131 của KH dùng cấn trừ đơn sau | 1111 / 1121 | 131 (KH) |
| CUSTOMER_RETURN | Hàng bán bị trả lại | 521 (hàng bán bị trả lại) + 33311 | 131 / 111 / 112 |
| CUSTOMER_RETURN_STOCK | Nhập lại kho | 1561 + 1562 | 632 |
| PURCHASE_RECEIPT | Nhập kho mua | 1561 + 1331 | 331 |
| LANDED_COST | Chi phí mua hàng — **tách 1562** | 1562 + 1331 | 331 / 111 / 112 |
| LANDED_COST_SOLD | Phần chi phí mua của hàng **đã bán** khi chi phí về sau | 632 | 1562 |
| PAYROLL | Ghi sổ bảng lương | 6411 / 6421 | 334 |
| PAYROLL_PAYMENT | Chi lương | 334 | 1111 / 1121 |
| SUPPLIER_RETURN | Trả hàng NCC (theo phiếu nhập gốc) | 331 | 1561 + 1331 |
| CASH_RECEIPT_CUSTOMER | Thu tiền KH | 1111 / 1121 | 131 |
| CASH_PAYMENT_SUPPLIER | Trả tiền NCC | 331 | 1111 / 1121 |
| CASH_REFUND_CUSTOMER | Hoàn tiền KH | 131 | 1111 / 1121 |
| CASH_TRANSFER | Chuyển quỹ | Quỹ đích | Quỹ nguồn |
| EXPENSE | Chi phí vận hành | 641x / 642x + 1331 | 1111 / 1121 / 331 |
| STOCK_ISSUE_OTHER | Xuất khác (biếu tặng, nội bộ) | 641x / 642x | 1561 |
| STOCK_DAMAGE_DESTROY | Huỷ hàng lỗi (sau khi duyệt) | 632 | 1561 + 1562 |
| STOCK_COUNT_SHORTAGE | Kiểm kê thiếu | 1381 | 1561 |
| STOCK_COUNT_SURPLUS | Kiểm kê thừa | 1561 | 3381 |
| TRANSFER_SHORTAGE | Chuyển kho thiếu | 1381 | 1561 |
| PERIOD_CLOSE | Kết chuyển cuối kỳ **tự động** | 511/911… | 911/632/641/642… |

Mỗi bút toán sinh tự động lưu `source_type/source_id` → mở được chứng từ gốc từ sổ NKC; `journal_lines` lưu thêm đối tượng, bộ phận, kênh, SKU để báo cáo quản trị theo nhiều chiều.

---

## 12. Yêu cầu phi chức năng

| Hạng mục | Chỉ tiêu |
|---|---|
| Đồng thời | 1.000 người dùng đồng thời, không lỗi, CPU < 70% — kiểm chứng trên VPS i7 thế hệ 6 / 16 GB (§3.5) |
| Thời gian phản hồi | p95 < 300 ms cho đọc danh sách/chi tiết; < 800 ms cho tạo/ghi sổ chứng từ; báo cáo < 3 s (dữ liệu 1 năm) |
| Khả dụng | 99,5%/tháng (giới hạn bởi 1 VPS) |
| Toàn vẹn | Mọi thao tác ghi kho/tiền/công nợ/bút toán trong 1 transaction; tuyệt đối không tồn âm; Nợ = Có |
| Bảo mật | OWASP Top 10, RBAC backend, audit 100% thao tác ghi, mã hoá backup |
| Sao lưu | RPO ≤ 1 giờ (binlog), RTO ≤ 4 giờ |
| Log | Log JSON, có `request_id` xuyên suốt; log kỹ thuật 30 ngày, nhật ký hoạt động vĩnh viễn |
| Upload | ≤ 10 MB/file |
| Trình duyệt | Chrome, Edge, Safari, Firefox 2 phiên bản gần nhất; responsive cho máy tính bảng & điện thoại |
| Kiểm thử | Unit test engine giá vốn/hạch toán/công nợ ≥ 90% coverage; integration test API; E2E (Playwright) luồng chính; load test k6 |

---

## 13. Phân mức ưu tiên

Kế hoạch triển khai, tiến độ từng hạng mục, tiêu chí go-live và thông tin cần bổ sung nằm trong [KE_HOACH_TRIEN_KHAI.md](KE_HOACH_TRIEN_KHAI.md).

**Nguyên tắc triển khai**
1. **Mô hình dữ liệu và engine lõi làm đúng ngay từ đầu** (tồn kho, giá vốn, công nợ, bút toán). Đây là phần không sửa được sau khi có dữ liệu thật; giao diện có thể làm đơn giản rồi hoàn thiện dần.
2. **Ưu tiên theo mức P0 → P1 → P2**: P0 phải chạy ổn ngày go-live; P1 go-live ở mức luồng chính; P2 hoàn thiện sau go-live mà không ảnh hưởng dữ liệu đã nhập, vì chứng từ nguồn và bút toán được ghi từ ngày đầu.
3. **Bút toán luôn sinh lại được từ chứng từ gốc**: job "dựng lại sổ" chạy lại cho kỳ đang mở khi engine hạch toán hoặc bảng ánh xạ thay đổi, không phải nhập lại chứng từ.

| Mức | Nội dung |
|---|---|
| **P0 — bắt buộc ngày go-live** | Đăng nhập, vai trò & ma trận quyền, phạm vi dữ liệu, danh mục nền; Sản phẩm/biến thể/ĐVT/lô/serial; KH, NCC, ĐVVC, sàn; Đơn hàng đủ trạng thái + duyệt 1 cấp + giữ hàng + xuất kho tự động; PO + nhập theo PO; Tồn kho & thẻ kho; engine giá vốn (FIFO theo lô/serial, BQ di động, BQ cuối kỳ); Phiếu thu/chi, tài khoản quỹ, nhật ký thu chi; Công nợ phải thu/phải trả + tuổi nợ; Engine hạch toán tự động + Sổ NKC; In phiếu bằng mẫu mặc định; Nhật ký hoạt động; Sao lưu local + Google Drive; Rate limit, upload + ClamAV |
| **P1 — go-live luồng chính** | Trả hàng KH, đổi hàng, trả NCC; Chuyển kho 2 bước; Hàng lỗi + duyệt; Kiểm kê; Đối soát COD/sàn; Chi phí đơn hàng; Chi phí vận hành; Landed cost; Báo cáo Tổng quan & Lãi lỗ; Sổ cái & Cân đối phát sinh; Thông báo trong app |
| **P2 — hoàn thiện sau go-live** | Thiết kế mẫu in kéo thả (go-live dùng mẫu mặc định + sửa thông tin cố định); Zalo bot; Phân bổ chi phí; Bảng lương; Đóng kỳ + kết chuyển 911; 6 nhóm báo cáo còn lại; Đối chiếu công nợ; MCP server; Log kỹ thuật trên UI; Saved views, import Excel |

---

## 14. Rủi ro & giải pháp

| Rủi ro | Mức | Giải pháp |
|---|---|---|
| **Phạm vi lớn, 1 người phát triển, thời gian tới go-live ngắn** | **Rất cao** | Phân mức P0/P1/P2 (§13); làm đúng engine lõi trước; bút toán dựng lại được từ chứng từ; tiêu chí go-live trong kế hoạch triển khai; ghi chép song song tuần đầu |
| Thiếu thời gian kiểm thử → sai tồn/giá vốn/công nợ trên dữ liệu thật | Cao | Unit test engine giá vốn & hạch toán ngay khi viết; báo cáo đối chiếu tự động: sổ kho vs TK 156, công nợ vs TK 131/331, sổ quỹ vs TK 111/112 |
| 1 VPS Windows = điểm lỗi duy nhất | Cao | Backup Google Drive + kiểm tra khôi phục hằng tuần; tài liệu dựng lại môi trường bằng compose; cân nhắc VPS Linux dự phòng |
| VPS 16 GB RAM / 256 GB SSD | TB | Giới hạn RAM từng container (§3.5); ClamAV chạy on-demand nếu thiếu RAM; cảnh báo ổ đĩa < 20%; giữ backup local 7 ngày |
| Google Drive cá nhân chỉ 15 GB | TB | Nén + giữ có giới hạn; chuyển Workspace hoặc R2 nếu đầy |
| API Zalo Bot có thể không hỗ trợ gửi vào nhóm như mong muốn | TB | Kiểm tra sớm; thông báo trong app vẫn hoạt động độc lập |
| Docker Desktop trên Windows: I/O & khởi động lại sau update | TB | Named volume WSL2, auto-start, quản lý Windows Update, giám sát health |
| Nhiều NV chung IP văn phòng bị rate limit | Thấp | ~10 người/IP: hạn mức IP đã nâng, có nhóm IP tin cậy |
| Chứng từ lùi ngày làm sai giá vốn | Cao | Job tính lại giá vốn, khoá kỳ, cảnh báo khi nhập lùi ngày |
| Sai lệch tồn do thao tác đồng thời | Cao | Khoá dòng `FOR UPDATE`, transaction, kiểm thử đồng thời |
| Ánh xạ tài khoản sai → sổ sai | Cao | Kế toán duyệt bảng ánh xạ trước go-live; báo cáo đối chiếu sổ kho vs TK 156, công nợ vs TK 131/331 |
| AI agent truy vấn nặng làm chậm hệ thống | TB | Timeout, LIMIT, rate limit, chỉ view; (tuỳ chọn) MySQL replica cho báo cáo |
| Phạm vi lớn | Cao | Chia giai đoạn, ưu tiên luồng cốt lõi, thống nhất yêu cầu bằng tài liệu này |
| Ánh xạ TK theo TT99/2025 chưa được kế toán kiểm | TB | Kế toán đối chiếu trước go-live; bút toán dựng lại được sau khi sửa ánh xạ |

