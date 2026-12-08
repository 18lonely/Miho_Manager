# KẾ HOẠCH TRIỂN KHAI — MIHO MANAGER

| Mục | Nội dung |
|---|---|
| Cập nhật | 08/12/2026 |
| Căn cứ đánh giá | Mã nguồn nhánh `main`, sau khi làm phần lõi giai đoạn 3 (engine kho & giá vốn), phần P0 giai đoạn 4 (đơn mua hàng), phần lõi giai đoạn 5 (đơn bán hàng), phần P0 giai đoạn 7 (sổ quỹ, công nợ), phần P0 giai đoạn 9 (engine hạch toán, Sổ nhật ký chung), chuyển kho 2 bước, hàng lỗi / hỏng, kiểm kê, khách trả hàng, khách đổi hàng, trả hàng NCC, Sổ cái / Bảng cân đối phát sinh, tab Chi phí đơn hàng, chi phí mua hàng (landed cost), đối soát COD / sàn, báo cáo Tổng quan và Lãi lỗ theo tháng |
| Đặc tả | [KE_HOACH_DU_AN.md](KE_HOACH_DU_AN.md) |
| Go-live dự kiến | Cuối tuần 12–13/12/2026 |
| Nguồn lực | 1 người phát triển |

**Ký hiệu:** `[x]` đã xong · `[ ]` chưa làm · 🟡 đã làm một phần (ghi rõ phần còn thiếu) · **P0 / P1 / P2** mức ưu tiên theo §13 của đặc tả.

Một hạng mục chỉ được đánh `[x]` khi đã có trong mã nguồn. Phần "Kiểm tra" ở cuối mỗi giai đoạn là cách xác nhận giai đoạn đó hoàn thành.

---

## 1. Tổng quan tiến độ

| # | Giai đoạn | Mức | Xong | Một phần | Chưa làm | Trạng thái |
|---|---|---|---|---|---|---|
| 0 | Môi trường & hạ tầng | P0 | 6 | 1 | 4 | 🟡 Chạy được trên máy, còn phần vận hành VPS |
| 1 | Nền tảng (auth, phân quyền, danh mục, upload, nhật ký) | P0 | 28 | 3 | 9 | 🟡 Phần lõi xong |
| 2 | Sản phẩm & đối tác | P0 | 6 | 0 | 3 | 🟡 Phần chính xong; còn tab chi tiết đối tác, ảnh theo biến thể, import Excel |
| 3 | Engine kho & giá vốn | P0/P1 | 7 | 2 | 1 | 🟡 Engine ghi sổ, 3 phương pháp giá vốn, giữ hàng, phiếu nhập/xuất khác, tồn kho & thẻ kho, chuyển kho 2 bước, hàng lỗi (ghi nhận lỗi, sửa xong, huỷ có duyệt), kiểm kê không khoá kho xong; còn tính lại giá vốn, thanh lý hàng lỗi |
| 4 | Mua hàng | P0/P1 | 7 | 0 | 0 | ✅ PO, duyệt, nhập kho theo PO, công nợ NCC, in PO, trả hàng NCC, chi phí mua hàng (phân bổ vào giá vốn, tách 1562) xong |
| 5 | Bán hàng | P0/P1 | 11 | 0 | 0 | ✅ Đơn bán đủ vòng đời (duyệt, giữ hàng, xuất kho, giao, giao thất bại, thu tiền → tự Hoàn tất, huỷ có hoàn tiền) kèm bút toán 157 / doanh thu / giá vốn, in A4/A5/K80, tab chi phí đơn & lãi ròng đơn; chi phí đơn nhập tay hạch toán theo trả lời 08/12 (công nợ phải trả hoặc phiếu chi tự lập) |
| 6 | Đổi trả | P1 | 4 | 0 | 0 | ✅ Khách trả hàng (trừ công nợ / hoàn tiền), khách đổi hàng (hàng mới đi qua đơn giao đổi, cấn trừ / thu thêm / hoàn lại chênh lệch) và trả hàng NCC xong |
| 7 | Sổ quỹ, công nợ, đối soát | P0/P1/P2 | 6 | 1 | 2 | 🟡 Phần P0 xong (tài khoản quỹ, phiếu thu/chi/chuyển quỹ có cấn trừ và bút toán, sổ quỹ, công nợ & tuổi nợ, công nợ đầu kỳ), đối soát COD / sàn xong (nhập tay); còn cấn trừ trả trước không qua phiếu mới, import bảng kê Excel cho đối soát (để làm sau), biên bản đối chiếu (P2) |
| 8 | Chi phí, lương, phân bổ | P1/P2 | 2 | 0 | 3 | ⬜ Mới có schema |
| 9 | Kế toán | P0/P1/P2 | 7 | 0 | 4 | 🟡 Phần P0 xong (engine hạch toán theo ánh xạ, Sổ nhật ký chung, dựng lại sổ kỳ mở, màn hình Hệ thống TK & Ánh xạ), Sổ cái & Bảng cân đối phát sinh xong; còn bút toán tay, kỳ kế toán, kết chuyển 911, số dư đầu kỳ |
| 10 | Báo cáo | P1/P2 | 1 | 0 | 3 | 🟡 Tổng quan (dashboard) và Lãi lỗ theo tháng xong; còn các báo cáo P2, bảng tổng hợp, báo cáo đối chiếu tự động |
| 11 | Tiện ích dùng chung | P0/P1/P2 | 0 | 2 | 7 | ⬜ |
| 12 | Vận hành, tích hợp, AI | P0/P2 | 1 | 0 | 10 | ⬜ |

**Tóm tắt:** phần nền (đăng nhập, người dùng, vai trò, ma trận quyền, danh mục, lookup, upload file, nhật ký hoạt động) đã chạy được. Đã có sản phẩm (biến thể, ĐVT quy đổi, ảnh, vị trí và tồn tối thiểu theo kho), khách hàng, nhà cung cấp, ĐVVC & sàn thu hộ, bảng giá. Đã có engine ghi sổ kho và giá vốn (FIFO theo lô/serial, bình quân di động, bình quân cuối kỳ tạm tính) trong `miho-core`, phiếu nhập khác / xuất khác (nháp → ghi sổ → huỷ bằng phiếu đảo), màn hình Tồn kho & vị trí và thẻ kho, chuyển kho 2 bước (xuất chuyển → đang chuyển → nhận theo SL thực nhận, thiếu ghi Nợ 1381; huỷ khi đang chuyển), hàng lỗi / hỏng (ghi nhận lỗi Tốt → Lỗi kèm lý do và ảnh, sửa xong Lỗi → Tốt, huỷ hàng lỗi phải gửi duyệt → duyệt → xuất huỷ Nợ 632), kiểm kê không khoá kho (chụp sổ → đếm → duyệt hoặc đếm lại → phiếu nhập thừa Có 3381 / xuất thiếu Nợ 1381). Đã có đơn mua hàng: tạo → duyệt → nhập kho theo PO nhiều lần (chặn nhận vượt %), ghi công nợ phải trả NCC khi nhập, in PO; chi phí mua hàng (landed cost) gắn nhiều phiếu nhập theo PO, phân bổ theo giá trị / số lượng, phần hàng còn tồn vào giá vốn tồn kho (1562), phần hàng đã xuất vào giá vốn kỳ hiện tại, công nợ phải trả NCC dịch vụ. Đã có sổ quỹ và công nợ: tài khoản quỹ (số dư tự tính), phiếu thu / chi / chuyển quỹ ghi sổ ngay, cấn trừ vào chứng từ còn nợ (đơn bán, phiếu nhập mua, số dư đầu kỳ), tiền đặt cọc đơn, sổ quỹ in được, công nợ phải thu / phải trả theo open item kèm tuổi nợ và sổ chi tiết, nhập công nợ đầu kỳ. Đã có engine hạch toán: bút toán tự động theo bảng ánh xạ (có điều kiện kho / kênh / lý do) cho phiếu nhập mua, nhập / xuất khác, xuất kho đơn bán (157), đơn đã giao (doanh thu, thuế, phí ship, giá vốn), phiếu thu / chi / chuyển quỹ; huỷ chứng từ sinh bút toán đảo; Sổ nhật ký chung (lọc, mở chứng từ gốc, in), Sổ cái theo TK (TK đối ứng, số dư luỹ kế, in) và Bảng cân đối phát sinh (TK cha cộng dồn TK con, in), dựng lại sổ các kỳ đang mở, màn hình Hệ thống tài khoản và Định khoản tự động. Đã có đơn bán hàng: bảng tính dùng chung với PO, duyệt 1 cấp theo quy tắc, xác nhận giữ hàng theo lô (FEFO), xuất kho theo đơn (chọn lô/serial, chốt giá vốn), bàn giao ĐVVC, đã giao (ghi công nợ phải thu theo bên thu tiền), giao thất bại → giao lại / nhập hoàn kho → xuất lại / huỷ, thu tiền đơn (tự Hoàn tất khi thu đủ), huỷ đơn đã thu (hoàn tiền / giữ làm trả trước), lịch sử đơn, in đơn A4 / phiếu giao A5 / bill K80, tab chi phí đơn hàng (nhập tay, có đối tượng ghi công nợ phải trả, không có đối tượng tự lập phiếu chi, Nợ 6417 / 1331) kèm lãi gộp / lãi ròng đơn đã giao. Schema CSDL cho toàn bộ các module đã có trong migration. Đã có trả hàng: khách trả hàng theo đơn đã giao (nhập hoàn về đúng lớp giá đã xuất, Tốt / Lỗi, trừ công nợ hoặc hoàn tiền tự lập phiếu chi, bút toán 5212 / 33311 / 131 và 1561 / 632), trả hàng NCC theo phiếu nhập gốc (xuất trả đúng lớp giá nhập, lấy hàng Tốt hoặc Lỗi, trừ công nợ phải trả hoặc chờ NCC hoàn tiền), khách đổi hàng (hàng nhận về như khách trả hàng; hàng giao mới theo bảng giá hiện hành đi qua đơn giao đổi tự tạo khi xác nhận, giữ hàng và giao vận như đơn thường; giá trị hàng nhận về cấn trừ vào đơn giao đổi, khách trả thêm chênh lệch qua phiếu thu / COD, phần dư hoàn tiền hoặc trừ công nợ). Đã có đối soát COD / tiền sàn: phiếu theo ĐVVC / sàn, thêm đơn đã giao còn phải thu đối tác (theo mã đơn / mã vận đơn hoặc mọi đơn trong kỳ), nhập số đã thu hộ và phí ship / COD / sàn / khác theo bảng kê; xác nhận cấn trừ số thu hộ vào công nợ từng đơn (thu thiếu vẫn là công nợ đối tác, bắt buộc ghi lý do), phí thành chi phí đơn hàng và bút toán Nợ 6417 / Có 131; tiền về bằng phiếu thu cấn trừ vào phiếu đối soát (nút "Nhận tiền"), thu đủ thì đơn thu đủ tự Hoàn tất. Đã có báo cáo Tổng quan (doanh thu thuần, lãi gộp, biên lãi gộp theo sổ; số đơn, giá trị TB/đơn, tỷ lệ huỷ / trả; tiền các quỹ, phải thu / phải trả, nợ quá hạn, giá trị tồn; cảnh báo đơn chờ duyệt, dưới tồn tối thiểu, cận date, hết hạn, nợ quá hạn; chỉ hiện phần có quyền xem) và báo cáo Lãi lỗ 12 tháng đọc từ bút toán đã ghi sổ (khớp Bảng cân đối phát sinh, bấm số mở Sổ cái, in). Các module chứng từ còn lại (đối chiếu công nợ, chi phí, kỳ kế toán, các báo cáo P2) chưa làm; các menu đó còn trỏ tới trang `Placeholder`.

**Việc ưu tiên tiếp theo:** chi phí vận hành (P1, giai đoạn 8); sau đó sao lưu Google Drive (P0, chờ link thư mục) và mẫu in phiếu nhập / xuất kho.

---

## 2. Lịch theo ngày

| Ngày | Việc chính | Đầu ra | Trạng thái |
|---|---|---|---|
| T2 07/12 | Tài liệu; khởi tạo repo; docker-compose (mysql, redis, minio, clamav, cloudflared); tunnel `app.onlyforme.site`; migration CSDL | Môi trường chạy được, schema lõi | 🟡 Xong, trừ việc chạy thử tunnel trên tên miền thật |
| T3 08/12 | Backend nền: auth, RBAC + phạm vi dữ liệu, audit log, rate limit, upload/ClamAV, danh mục nền. Frontend khung Ant Design: layout, menu, bảng/bộ lọc chung, form chung | Đăng nhập, phân quyền, danh mục chạy được | 🟡 Đã làm sớm từ 07/12; còn bảng dữ liệu nâng cao, bộ lọc nâng cao |
| T4 09/12 | Sản phẩm/biến thể/ĐVT/lô/serial/ảnh, đối tác, kho & vị trí; **engine tồn kho + giá vốn + unit test** | Thẻ kho, giá vốn đúng theo 3 phương pháp | ✅ Xong sớm từ 07/12 (tính lại giá vốn bình quân cuối kỳ khi đóng kỳ làm cùng giai đoạn 9) |
| T5 10/12 | PO + nhập theo PO; đơn hàng đủ trạng thái, duyệt, giữ hàng, xuất kho, giao, giao thất bại | Luồng mua & bán end-to-end | ✅ Xong sớm từ 07/12 (bút toán của đơn bán làm cùng engine hạch toán, thu tiền làm cùng Sổ quỹ) |
| T6 11/12 | Sổ quỹ, công nợ & tuổi nợ, **engine hạch toán + NKC**; đổi trả, chuyển kho, hàng lỗi, kiểm kê | Tiền, công nợ, sổ sách | ✅ Xong sớm từ 07/12 (sổ quỹ, công nợ & tuổi nợ, engine hạch toán + NKC, chuyển kho, hàng lỗi, kiểm kê, khách trả hàng, khách đổi hàng, trả NCC) |
| T7 12/12 | Đối soát COD/sàn, chi phí, landed cost, báo cáo Tổng quan & Lãi lỗ, Sổ cái/CĐPS, in mẫu mặc định; sao lưu Google Drive; load test k6; tự kiểm thử toàn luồng | Bản release ứng viên | 🟡 Sổ cái / CĐPS, landed cost xong sớm từ 07/12; đối soát COD / sàn, báo cáo Tổng quan & Lãi lỗ xong 08/12 |
| CN 13/12 | **Go-live**: nhập danh mục, tạo người dùng, kiểm kê đầu kỳ để nhập tồn đầu, số dư quỹ đầu; hướng dẫn nhanh; theo dõi lỗi | Hệ thống vận hành | ⬜ |
| 14–20/12 | Sửa lỗi phát sinh; hoàn thiện P1 còn thiếu; làm P2 | Hoàn thiện | ⬜ |
| Trước 31/12 | Đóng kỳ tháng 12 đầu tiên (cần đóng kỳ + kết chuyển 911) | Kỳ 12/2026 đã đóng | ⬜ |

---

## 3. Chi tiết theo giai đoạn

### Giai đoạn 0 — Môi trường & hạ tầng (P0)

- [x] `deploy/docker-compose.yml`: `mysql` 8.4, `redis` 7, `minio`, `clamav`, `api`, `web`; `cloudflared` bật bằng profile `tunnel`
- [x] Image MinIO build từ mã nguồn (`deploy/minio/Dockerfile`, tag `RELEASE.2025-10-15T17-29-55Z`)
- [x] Cấu hình MySQL truyền bằng tham số `command` (file `.cnf` mount từ Windows bị bỏ qua)
- [x] Mạng docker `172.28.0.0/16`; các cổng chỉ bind `127.0.0.1`; nginx chỉ tin `CF-Connecting-IP` từ mạng docker, API chỉ tin header IP từ `TRUSTED_PROXY_CIDR`
- [x] `deploy/.env.example`; `deploy/.env` nằm trong `.gitignore`
- [x] Health check `GET /api/v1/health` (MySQL bắt buộc, báo trạng thái Redis và MinIO)
- [ ] 🟡 Cloudflare Tunnel: cấu hình container đã có; chưa xác nhận chạy với `app.onlyforme.site` và `mcp.onlyforme.site`
- [ ] `.wslconfig` (RAM/CPU cho WSL2), Docker Desktop tự khởi động, Windows tự đăng nhập sau khi khởi động lại, đặt giờ Windows Update
- [ ] Giới hạn RAM từng container theo bảng phân bổ (§3.5 đặc tả)
- [ ] Chạy `api` 2 replica
- [ ] Cloudflare Access cho các trang quản trị nội bộ (MinIO console, Swagger)

**Kiểm tra:** `cd deploy; docker compose up -d --build` → `GET /api/v1/health` trả `"status": "ok"`; truy cập `https://app.onlyforme.site` qua tunnel đăng nhập được.

### Giai đoạn 1 — Nền tảng (P0)

**Backend**
- [x] Migration toàn bộ schema (hệ thống, danh mục, sản phẩm & kho, mua/bán, tài chính & kế toán), tự chạy khi API khởi động
- [x] Dữ liệu mẫu: lookup, ĐVT, thuế suất, hệ thống tài khoản TT99 (cấp 1–2), bảng ánh xạ tài khoản mặc định, danh mục chi phí, 8 vai trò mặc định, mẫu đánh số 23 loại chứng từ, cấu hình hệ thống mặc định
- [x] Đăng nhập, đăng xuất, refresh token (xoay vòng; dùng lại token đã thu hồi thì thu hồi mọi phiên của user), `GET /auth/me`
- [x] Đổi mật khẩu; buộc đổi mật khẩu khi `must_change_password` (chặn mọi route ngoài `/auth/`)
- [x] Khoá tạm tài khoản sau nhiều lần sai mật khẩu
- [x] Mật khẩu Argon2id; chính sách tối thiểu ≥ 8 ký tự, có chữ và số
- [x] Tạo tài khoản `admin` lần đầu từ `ADMIN_INITIAL_PASSWORD`, không ghi đè nếu đã tồn tại
- [ ] Quên mật khẩu / đặt lại mật khẩu (`/auth/forgot-password`, `/auth/reset-password`)
- [ ] Chính sách mật khẩu cấu hình được trên giao diện
- [x] Danh mục quyền `module.feature.action` khai báo trong `permissions.rs`, đồng bộ vào bảng `permissions` mỗi lần khởi động; vai trò `ADMIN` nhận mọi quyền
- [x] Extractor `AuthUser`: kiểm JWT, `users.version`, cache `Authz` trong Redis theo `authz:{user}:{ver}`
- [x] Phạm vi dữ liệu `Own` < `Warehouse` < `All`, lấy phạm vi rộng nhất khi có nhiều vai trò
- [ ] 🟡 Áp phạm vi dữ liệu vào danh sách, chi tiết, báo cáo, xuất file: đã áp phạm vi kho cho tồn kho, thẻ kho, phiếu nhập/xuất, đơn mua; đơn bán áp cả phạm vi `Own` (Sales chỉ thấy / tạo đơn cho KH mình phụ trách); Tổng quan lọc đơn / tồn theo phạm vi; các module sau áp tiếp khi làm
- [x] Người dùng: danh sách có lọc, tạo, sửa, khoá/mở khoá, đặt lại mật khẩu, gán vai trò và kho
- [ ] Xem phiên đang hoạt động, buộc đăng xuất mọi phiên, ảnh đại diện người dùng
- [x] Vai trò: thêm/sửa/xoá, ma trận quyền dạng cây, phạm vi dữ liệu theo vai trò
- [x] Rate limit trên Redis theo IP, theo user, đăng nhập (IP + username), upload; trả `429` + `Retry-After`
- [ ] 🟡 Rate limit còn thiếu: header `X-RateLimit-*`, giới hạn xuất file và MCP, danh sách IP whitelist/blacklist (bảng `ip_rules` đã có)
- [x] Cấu hình chạy lúc runtime trong `system_settings` (JSON), tải lại mỗi 60 giây
- [ ] Màn hình Cấu hình hệ thống (thông tin công ty, logo, phương pháp giá vốn, ngưỡng duyệt, % nhận vượt PO, rate limit, nhóm tuổi nợ)
- [x] Upload: giới hạn 10 MB ở nginx và API, đoán MIME từ nội dung, quét ClamAV, lưu MinIO, tải về qua URL ký HMAC
- [ ] Ảnh sản phẩm: thumbnail 200/600px, chuyển webp, xoá EXIF
- [x] Danh mục đơn giản dùng chung CRUD `/catalogs/{key}`: ĐVT, thuế suất, phòng ban, kho, vị trí kho, danh mục sản phẩm (cây), danh mục chi phí (cây), kênh bán, ĐVVC; xoá mềm
- [x] Lookup: mã, tên, màu chữ, màu nền; danh mục hệ thống chỉ sửa tên và màu
- [x] API ô chọn `/options` (người dùng, đối tác, tài khoản kế toán)
- [x] Nhật ký hoạt động: `common::log_change` ghi trước/sau trong cùng giao dịch; API danh sách có lọc
- [x] Đánh số chứng từ `sequence::next_number` (khoá `FOR UPDATE` trên `number_sequences`, múi giờ UTC+7)
- [x] Lỗi theo RFC 7807 kèm `code`; phân trang `PageQuery` / `Page<T>`
- [ ] Optimistic locking `If-Match` cho chứng từ; header `Idempotency-Key` khi tạo chứng từ
- [ ] CSRF token cho thao tác ghi
- [ ] Partition theo tháng cho `activity_logs`, `stock_moves`, `journal_lines`, `tech_logs`, `mcp_query_logs`
- [x] Unit test: `permissions.rs`, `security.rs`, `sequence.rs`, `text.rs`, `storage.rs`

**Frontend**
- [x] Khung React 18 + Vite + Ant Design 5 + TanStack Query, layout chính
- [x] Cây menu theo phân hệ, ẩn/hiện theo quyền `*.view`
- [x] `api/client.ts`: access token giữ trong bộ nhớ, gặp 401 thì gọi `/auth/refresh` một lần dùng chung rồi thử lại
- [x] Trang: Đăng nhập, Đổi mật khẩu, Người dùng, Vai trò & phân quyền, Danh mục nền, Kho & vị trí, Nhật ký hoạt động
- [x] `CatalogPage` dùng chung cho mọi danh mục, tự dựng form theo metadata từ API
- [x] Component chung: `FilterBar`, `RefSelect`, `ColorTag`/`LookupTag`, `ColorField`, `FileUpload`; hook `usePaged`, `useOptions`, `useLookups`
- [ ] 🟡 Bảng dữ liệu chung: đã có phân trang server-side và thanh lọc cơ bản; chưa có chọn/ẩn/ghim cột lưu theo user, dòng tổng, bộ lọc nâng cao
- [ ] Giao diện sáng/tối

**Kiểm tra:** `cargo test` qua; `npm run build` qua (kiểm kiểu); đăng nhập `admin` → bị buộc đổi mật khẩu → tạo vai trò, người dùng, sửa một danh mục → thấy đủ các dòng trong Nhật ký hoạt động; user không có quyền không thấy menu tương ứng và bị API trả `403`.

### Giai đoạn 2 — Sản phẩm & đối tác (P0)

- [x] Schema: `products`, `product_variants`, `product_units`, `product_attributes`, `product_attribute_values`, `variant_attribute_values`, `product_images`, `variant_locations`, `variant_min_stocks`, `price_lists`, `price_list_items`, `partners`, `partner_tags`
- [x] Sản phẩm: SP cha, thuộc tính biến thể sinh đủ tổ hợp SKU (tổ hợp không bán thì chuyển Ngừng bán), SKU tự sinh/nhập, barcode theo SKU và theo ĐVT, ĐVT quy đổi (hệ số, giá riêng, ĐVT mặc định mua/bán), ảnh (nhiều ảnh, ảnh chính), kiểu theo dõi (không / lô + hạn dùng / serial), ngưỡng cảnh báo cận date, tồn tối thiểu theo kho, vị trí theo kho, trạng thái. Chặn đổi ĐVT cơ sở / kiểu theo dõi khi SP đã có chứng từ kho
- [ ] Ảnh riêng theo biến thể (cột `product_images.variant_id` đã có)
- [x] Bảng giá theo loại khách hàng hoặc gán riêng cho KH, hiệu lực từ–đến, dòng giá theo SKU × ĐVT; API `GET /price-lists/resolve` chọn giá theo thứ tự bảng giá KH → loại KH → giá niêm yết (`miho-core/src/product.rs`, có unit test)
- [x] Khách hàng: SĐT duy nhất sau chuẩn hoá (báo trùng kèm tên đối tác đang giữ số), kiểm MST 10/13 số, loại KH, hạn mức nợ, số ngày nợ, NV phụ trách, bảng giá riêng, nhãn; phạm vi `Own`: Sales chỉ thấy KH mình phụ trách, KH tạo mới tự gán cho mình
- [ ] Màn hình chi tiết KH / NCC theo tab (Công nợ, Tuổi nợ, Lịch sử đơn / PO, Đổi trả, Thanh toán, Đối chiếu, Nhật ký): làm cùng các giai đoạn 4, 5, 7
- [x] Nhà cung cấp (nhóm NCC, số ngày được nợ NCC, tài khoản ngân hàng); ĐVVC và sàn là đối tác (màn "ĐVVC & sàn thu hộ", quyền `partner.collector.*`) để theo dõi công nợ COD/tiền sàn. Một đối tác có thể vừa là KH vừa là NCC; thêm/bỏ vai trò cần quyền của vai trò đó
- [x] Tìm kiếm không dấu: cột `search_text` của `partners` và `product_variants` được cập nhật khi lưu; tìm bằng `LIKE` trên cột đã chuẩn hoá (xem mục 6)
- [ ] Import Excel sản phẩm, khách hàng, NCC (có thể chuyển P2)

**Kiểm tra:** tạo SP có 2 thuộc tính (Màu × Size) → sinh đủ tổ hợp SKU; tạo KH với SĐT `+84 901 234 567` khi đã có `0901234567` → bị chặn; tài khoản Sales chỉ thấy KH mình phụ trách.

### Giai đoạn 3 — Engine kho & giá vốn (P0, P1)

- [x] Schema: `stock_documents`, `stock_document_lines`, `stock_moves`, `stock_balances`, `lots`, `serials`, `stock_line_serials`, `cost_layers`, `cost_consumptions`, `avg_costs`, `period_avg_costs`, `stock_reservations`, `stock_transfers`, `stock_counts`, `damage_reports`
- [x] Engine ghi sổ kho trong `miho-core` (`stock.rs`): chứng từ → `stock_moves` bất biến, cập nhật `stock_balances`, khoá dòng `FOR UPDATE` (khoá theo SKU trên `avg_costs` rồi số dư kho), cấm tồn âm (P0)
- [ ] 🟡 Giá vốn FIFO (theo lô/serial), bình quân di động, bình quân cuối kỳ + unit test (P0): hàm tính và unit test cho cả 3 phương pháp (`inventory.rs`); FIFO lấy đúng lớp giá của lô/serial được xuất; bình quân cuối kỳ hiện xuất theo giá tạm tính (đơn giá kỳ trước, chưa có thì đơn giá sổ sách). Còn thiếu: cập nhật lại giá vốn các dòng xuất khi đóng kỳ (làm cùng đóng kỳ ở giai đoạn 9)
- [x] Giữ hàng, tồn khả dụng, chặn lô hết hạn, gợi ý FEFO (P0): tồn khả dụng = tồn thực − đang giữ (xuất chỉ lấy phần khả dụng), chặn xuất lô hết hạn (trừ xuất huỷ / trả NCC), ô chọn lô sắp theo hạn dùng. Giữ / nhả giữ hàng `stock::reserve` / `stock::release`: giữ theo từng lô theo FEFO, bỏ lô hết hạn, thiếu hàng báo đủ danh sách SKU thiếu
- [x] Nhập kho khác, xuất kho khác (có lý do, lô/hạn dùng, serial), huỷ chứng từ đã ghi sổ bằng phiếu đảo; phiếu nhập chỉ huỷ được khi hàng chưa bị xuất sau đó (P0). Xuất huỷ hàng lỗi cần duyệt nên làm cùng mục Hàng lỗi/hỏng
- [x] Màn hình Tồn kho & vị trí (tồn thực, đang giữ, khả dụng, tối thiểu, giá trị tồn theo quyền `inventory.stock.view_value`), thẻ kho theo khoảng ngày, cảnh báo dưới min / cận date / hết hạn (P0)
- [ ] Tính lại giá vốn khi có chứng từ lùi ngày trong kỳ mở (P0). Hiện engine chặn ghi lùi ngày khi SKU đã có phát sinh sau ngày chứng từ (`STOCK_BACKDATED`)
- [x] Chuyển kho 2 bước (P1): Nháp → Xuất chuyển (trừ tồn khả dụng kho nguồn, hàng sang tình trạng "Đang chuyển" ở kho đích, chặn lô hết hạn) → Nhận hàng theo SL thực nhận từng dòng (không vượt SL chuyển) → Đã nhận. Phần thiếu xuất khỏi kho đích bằng phiếu xuất gốc chuyển kho (tính giá vốn, Nợ 1381 / Có 1561, 1562). Huỷ khi Nháp hoặc Đang chuyển (phiếu đảo, hàng và serial về kho nguồn). Lô / serial theo dòng; giá vốn không đổi, xuất / nhận chuyển không sinh bút toán. Phạm vi kho: xem khi có kho nguồn hoặc kho đích được gán, xuất / huỷ theo kho nguồn, nhận theo kho đích (`stock_transfers.rs`, `stock::post_transfer_out` / `post_transfer_in` / `reverse_transfer_out`)
- [ ] 🟡 Hàng lỗi/hỏng + duyệt trước khi huỷ/thanh lý (P1): phiếu hàng lỗi theo kho, mỗi dòng SKU / lô / serial, SL theo ĐVT cơ sở, lý do (danh mục "Lý do hàng lỗi"), ảnh minh chứng. Ghi nhận lỗi (Tốt → Lỗi, lấy phần khả dụng) và Sửa xong (Lỗi → Tốt) xử lý ngay bằng phiếu đổi tình trạng `STATUS_CHANGE` (số DC…, không đổi giá vốn, không sinh bút toán). Huỷ hàng: Nháp → Gửi duyệt → Duyệt (quyền `inventory.damage.approve`) hoặc Trả về nháp có lý do → Xuất huỷ: phiếu xuất `DAMAGE` từ hàng Lỗi, tính giá vốn, bút toán Nợ 632 / Có 1561, 1562. Huỷ phiếu (có lý do) khi chưa xử lý. Phạm vi kho theo kho của phiếu (`damage_reports.rs`, `miho_core::damage`, `stock::post_status_change`, có unit test). Trả NCC hàng lỗi làm bằng phiếu Trả hàng NCC (chọn lấy từ hàng Lỗi). Còn thiếu: thanh lý (bán giá thấp, cần đơn bán lấy được hàng Lỗi)
- [x] Kiểm kê không khoá kho, chênh lệch tính cả biến động sau snapshot (P1): phiếu theo kho, phạm vi toàn kho / danh mục SP (gồm danh mục con) / vị trí kho. Bắt đầu kiểm chụp số sổ sách các dòng tồn Tốt / Lỗi khác 0 (SKU × lô × tình trạng) và mốc sổ kho (`stock_counts.snapshot_move_id`); nhiều người nhập SL đếm song song (ghi người đếm, nguyên nhân), thêm dòng hàng có mà sổ không có (lô phải đã có); gửi duyệt khi mọi dòng đã đếm → Duyệt (quyền `inventory.count.approve`) hoặc Đếm lại có lý do. Chênh lệch = thực đếm − (sổ lúc chụp + nhập / xuất sau chụp), chốt lúc duyệt: thừa → phiếu nhập gốc COUNT theo đơn giá bình quân hiện tại (Nợ 1561 / Có 3381), thiếu → phiếu xuất gốc COUNT tính giá vốn (Nợ 1381 / Có 1561, 1562). Huỷ (có lý do) khi chưa duyệt. Giá trị chênh lệch theo quyền `inventory.stock.view_value` (`stock_counts.rs`, `miho_core::count`, có unit test)

**Kiểm tra:** unit test cho 3 phương pháp giá vốn với cùng bộ chứng từ mẫu cho kết quả khớp tính tay; test nhiều phiên xuất đồng thời cùng một SKU không tạo tồn âm.

Đã kiểm hàng lỗi 07/12 qua API trên CSDL tạm: nhập hàng thường 10×100, lô L1 5×200, serial S1–S3 ×500; ghi nhận lỗi 4 / 2 (lô L1) / S1 → tồn Tốt 6 / 3 / S2, S3, Lỗi 4 / 2 / S1, thiếu lý do bị chặn; ghi nhận lỗi 7 khi chỉ còn 6 Tốt bị chặn `STOCK_NOT_ENOUGH`, phiếu vẫn Nháp; sửa xong 1 → Tốt 7, Lỗi 3; huỷ hàng 3 + S1 + 2 lô L1: xử lý khi Nháp / Chờ duyệt bị chặn, trả về không lý do bị chặn, trả về → Nháp → gửi lại → duyệt → xuất huỷ giá trị 1.200, bút toán Nợ 632 / Có 1561 1.200, S1 thành đã xuất; huỷ phiếu xuất huỷ từ màn Phiếu xuất bị chặn `DOC_FROM_SOURCE`; huỷ phiếu đã duyệt → Đã huỷ, không xử lý được nữa; xuất huỷ vượt tồn Lỗi bị chặn. TK 1561 = giá trị tồn (2.300); dựng lại sổ cho đúng bút toán như trước.

Đã kiểm kiểm kê 07/12 qua API trên CSDL tạm: nhập hàng thường 10×100, lô L1 5×200, serial S1–S3 ×500; phiếu toàn kho chụp 3 dòng; sau chụp xuất khác 2 hàng thường → biến động sau chụp −2; đếm thường 7 (thiếu 1, −100), lô 6 (thừa 1), serial 3, thêm dòng hàng thường tình trạng Lỗi đếm 2; gửi duyệt khi còn dòng chưa đếm bị chặn, thêm dòng trùng / lô chưa có bị chặn, chờ duyệt không sửa số đếm, đếm lại thiếu lý do bị chặn; đếm lại → gửi lại → duyệt: phiếu xuất thiếu Nợ 1381 / Có 1561 100, phiếu nhập thừa Nợ 1561 / Có 3381 400; tồn Tốt 7 / Lỗi 2 / lô 6; phiếu đã duyệt không huỷ được, phiếu điều chỉnh không huỷ được từ màn phiếu kho; phiếu thứ hai lệch serial bị chặn `COUNT_SERIAL_DIFF` rồi huỷ; phạm vi danh mục cha chỉ lấy hàng thuộc danh mục con. TK 1561 = giá trị tồn (3.600); dựng lại sổ cho đúng bút toán như trước.

Đã kiểm chuyển kho 07/12 qua API trên CSDL tạm: chuyển K1 → K2 hàng thường 10, hàng lô 4 (lô A), hàng serial 2 → K1 còn 10 / 6 / 1, K2 "Đang chuyển" 10 / 4 / 2, không sinh bút toán; nhận serial thiếu bị chặn; nhận hàng thường 8 → K2 Tốt 8 / 4 / 2, serial S1, S2 về K2, phiếu xuất hàng thiếu 2 cái Nợ 1381 / Có 1561 2.000; phiếu thứ hai xuất rồi huỷ khi đang chuyển → hàng và serial S3 về K1; chuyển vượt tồn bị chặn `STOCK_NOT_ENOUGH`; cùng kho, nhận lại, huỷ phiếu đã nhận, huỷ phiếu kho sinh từ chuyển kho đều bị chặn. TK 1561 = tổng giá trị tồn 2 kho (32.000); dựng lại sổ cho số dư như trước.

Đã kiểm 07/12: `cargo test` (bộ mẫu nhập 10×100, 10×130, xuất 15, nhập 5×160, xuất 8: FIFO 1.650 / 1.130, bình quân di động 1.725 / 1.100, bình quân cuối kỳ đơn giá 124). Chạy thử qua API trên CSDL tạm: cùng bộ mẫu cho đúng số trên; 6 phiếu xuất 1 cái ghi sổ đồng thời khi tồn 2 → 2 thành công, 4 bị chặn `STOCK_NOT_ENOUGH`, tồn về 0; huỷ phiếu xuất trả hàng về đúng lớp giá; chặn xuất lô hết hạn; xuất serial lấy giá của chính serial.

### Giai đoạn 4 — Mua hàng (P0, P1)

- [x] Schema: `purchase_orders`, `purchase_order_lines`, `landed_costs`, `landed_cost_items`, `landed_cost_receipts`, `landed_cost_allocations`
- [x] Quyền `purchase.order.*`, `purchase.landed_cost.*`, `purchase.return.*` đã khai báo
- [x] PO: tạo → gửi duyệt → duyệt (hoặc trả về nháp) → nhập theo PO nhiều lần, cho nhận vượt tối đa % cấu hình, trạng thái nhận một phần / đủ / đóng / huỷ; tiền đơn tính theo §5.1.3 (CK dòng, CK toàn đơn phân bổ, VAT từng dòng, làm tròn đến đồng) trong `miho_core::pricing`; huỷ phiếu nhập theo PO bằng phiếu đảo, trừ lại SL đã nhận (P0)
- [x] Ghi công nợ phải trả NCC khi nhập kho (`debt_entries` AP = SL thực nhận × giá PO sau chiết khấu + VAT, hạn trả theo số ngày được nợ NCC); huỷ phiếu nhập đảo công nợ nếu chưa trả / cấn trừ; nhập số/ngày hoá đơn NCC trên phiếu nhập (P0)
- [x] In PO mẫu mặc định (in từ trình duyệt) (P0)
- [x] Chi phí mua hàng: phân bổ theo giá trị / số lượng, hạch toán tách 1562, phần hàng đã bán vào giá vốn kỳ hiện tại (P1): màn "Chi phí mua hàng" (quyền `purchase.landed_cost.*`, số CPM…). Phiếu gồm các khoản chi phí (loại theo danh mục "Loại chi phí mua hàng", NCC dịch vụ bắt buộc, số tiền chưa VAT, VAT, số hoá đơn) và một hoặc nhiều phiếu nhập theo PO đã ghi sổ; Nháp (xem trước phân bổ theo tồn hiện tại) → Ghi sổ → Huỷ (bắt buộc lý do). Ghi sổ: tổng tiền chưa VAT phân bổ cho từng dòng nhập theo giá trị nhập hoặc SL (làm tròn đồng, lệch dồn dòng lớn nhất — `miho_core::purchase::allocate_by_basis`, có unit test); mỗi dòng tách theo SL còn lại của lớp giá: phần còn tồn cộng vào đơn giá chi phí mua của lớp giá và `avg_costs.landed_value` (xuất sau đó tự Có 1562), phần đã xuất ghi Nợ 632 / Có 1562 (`stock::apply_landed`, `split_by_remaining`, có unit test); bút toán Nợ 1562, 1331 / Có 331 từng NCC dịch vụ; công nợ phải trả theo NCC (hạn theo số ngày được nợ NCC), trả bằng phiếu chi TK 331 cấn trừ vào phiếu. Huỷ: chỉ khi công nợ chưa trả / cấn trừ và lớp giá các dòng chưa biến động từ lúc ghi sổ (`stock::remove_landed`), bút toán đảo, đảo công nợ. Phiếu nhập đã có chi phí mua không huỷ được (`DOC_HAS_LANDED_COST`). Dựng lại sổ có cả phiếu chi phí mua; bút toán mở được phiếu từ Sổ NKC / Sổ cái
- [x] Trả hàng NCC bắt buộc gắn phiếu nhập gốc (P1): xem giai đoạn 6

**Kiểm tra:** PO 100 cái → nhập 60 rồi 40 → PO "Đã nhận đủ", tồn và công nợ NCC khớp; nhận vượt quá % cấu hình bị chặn.

Đã kiểm chi phí mua hàng 08/12 qua API trên CSDL tạm (luồng thật: NCC, sản phẩm, PO A 10 × 100.000, B 30 × 10.000 → duyệt → nhập đủ → xuất khác 6 A): thiếu dữ liệu, khoản chi phí không có NCC dịch vụ, gắn phiếu xuất thay cho phiếu nhập PO đều bị chặn; LC1 40.000 + VAT 4.000 theo giá trị → A 30.769 (còn 4/10: 12.307,6 vào tồn, 18.461,4 vào giá vốn), B 9.231; ghi sổ lại bị chặn; bút toán Nợ 1562 40.000, 1331 4.000, 632 18.461,4 / Có 331 44.000, 1562 18.461,4; xuất thêm 2 A → giá trị 206.153,8 (gồm 2 × 3.076,9 chi phí mua); huỷ LC1 sau đó bị chặn `LANDED_LAYER_CHANGED`, huỷ phiếu nhập bị chặn `DOC_HAS_LANDED_COST`; LC2 3.000 theo SL → A 750, B 2.250, huỷ thiếu lý do bị chặn, huỷ được khi hàng chưa biến động (lớp giá, giá trị tồn và công nợ trở về như trước). Phiếu chi 20.000 TK 331 cấn trừ vào LC1 → còn phải trả 24.000, huỷ LC1 bị chặn `DEBT_SETTLED`. CĐPS tổng Nợ = Có; TK 1562 = phần chi phí mua của hàng còn tồn (15.384,8 = `avg_costs.landed_value` 6.153,8 + 9.231); TK 331 khớp công nợ; dựng lại sổ cho đúng số dư từng TK. `cargo test`, `npm run build` qua.

Đã kiểm 07/12 qua API trên CSDL tạm: PO 2 dòng (105.000, CK đơn 1.000 phân bổ 952 / 48, VAT 10.400, tổng 114.400); chưa duyệt không nhập được; nhập 60 → Nhận một phần, giá trị nhập 59.428,80, công nợ 65.372; nhập 41 khi còn 40 bị chặn; nhập đủ → Đã nhận đủ, tồn 100; huỷ phiếu 60 → còn 40, công nợ được đối trừ; đóng đơn thì không nhập thêm.

### Giai đoạn 5 — Bán hàng (P0, P1)

- [x] Schema: `sales_orders`, `sales_order_lines`, `sales_order_costs`, `sales_order_events`, `approval_rules`, `approval_requests`
- [x] Quyền `sales.order.*` đã khai báo (xác nhận, duyệt, giao vận chuyển, xác nhận giao, huỷ, sửa giá, xem giá vốn…)
- [x] Form đơn hàng và bảng tính: VAT từng dòng, chiết khấu dòng và toàn đơn (% hoặc số tiền) phân bổ xuống dòng, làm tròn từng dòng, phí ship không VAT (P0). Giá lấy theo bảng giá KH → loại KH → niêm yết theo ĐVT; sửa đơn giá cần quyền `sales.order.price_override`; KH, người nhận, SĐT, địa chỉ, NV phụ trách tự điền theo khách hàng
- [x] 9 trạng thái đơn và chuyển trạng thái theo sơ đồ §8.1 đặc tả, lịch sử đơn (`sales_order_events`, tab Lịch sử) (P0)
- [x] Quy tắc duyệt 1 cấp: chiết khấu vượt %, vượt hạn mức nợ, giá dưới giá vốn, tổng đơn lớn; ngưỡng lấy từ `system_settings.sales_approval` (để trống = chưa áp dụng); người có `sales.order.approve` duyệt / từ chối; lý do hiện trên đơn (`miho_core::sales`, có unit test) (P0)
- [x] Xác nhận → giữ hàng theo lô (FEFO); thiếu tồn → chặn, báo các SKU thiếu; mở lại về Nháp để sửa thì nhả giữ hàng (P0)
- [x] Xuất hàng → tự sinh phiếu xuất, chốt giá vốn, bút toán 157 (P0): thủ kho chọn lô (gợi ý theo lô đang giữ) / serial, phiếu xuất bán ghi sổ ngay qua engine kho, giá vốn ghi vào dòng đơn và đơn; bút toán Nợ 157 / Có 1561 (+ 1562 phần chi phí mua)
- [x] Đang vận chuyển, đã giao (ghi doanh thu, công nợ theo bên thu tiền), giao thất bại, giao lại, hoàn tất tự động (P0): bàn giao ĐVVC (bắt buộc mã vận đơn), đã giao ghi công nợ phải thu cho KH / ĐVVC thu hộ / sàn (hạn = ngày giao + số ngày được nợ), giao thất bại → giao lại, hoặc nhập hoàn kho (phiếu đảo, ghi phí ship chiều về vào chi phí đơn) → xuất lại / huỷ. Tự Hoàn tất khi đã giao và thu đủ (phiếu thu gắn đơn; huỷ phiếu thu làm số đã thu giảm thì đơn quay về Đã giao). Đã giao sinh bút toán Nợ 131 theo bên thu tiền / Có 5111, 33311, 5113 và Nợ 632 / Có 157; nhập hoàn kho sinh bút toán đảo của phiếu xuất (Nợ 1561 / Có 157)
- [x] Huỷ đơn: nhả giữ hàng; đơn đã thu chọn hoàn tiền hoặc giữ làm tiền trả trước (P0): huỷ từ Nháp / Chờ duyệt / Đã xác nhận / Giao thất bại đã về kho, bắt buộc lý do; đơn đã thu thì chọn hoàn tiền (tự lập phiếu chi ghi sổ) hoặc giữ làm tiền khách trả trước
- [x] In đơn A4, phiếu giao A5, bill K80 bằng mẫu mặc định (in từ trình duyệt) (P0)
- [x] Tab Chi phí đơn hàng, lãi gộp và lãi ròng đơn (P1): tab "Chi phí đơn" trên đơn (quyền `sales.order_cost.view`), thêm / sửa / xoá chi phí ở mọi trạng thái đơn (quyền `sales.order_cost.create` / `update` / `delete`): loại chi phí (danh mục "Loại chi phí đơn hàng", chỉ loại đang dùng), đối tượng nhận (đối tác, tuỳ chọn), số tiền chưa VAT và VAT (làm tròn đến đồng), ghi chú; ghi lịch sử đơn (COST_ADD / COST_UPDATE / COST_DELETE) và nhật ký hoạt động. `direct_cost_amount` của đơn = tổng số tiền chưa VAT (gồm phí ship chiều về khi nhập hoàn kho). Đơn Đã giao / Hoàn tất hiện DT thuần (tiền hàng sau CK chưa VAT + phí ship − hàng khách trả / đổi lại đã hoàn tất, chưa VAT), giá vốn (giá vốn đã xuất − giá vốn phiếu nhập hoàn của phiếu trả / đổi), lãi gộp, chi phí đơn, lãi ròng (quyền `sales.order.view_cost`; `miho_core::sales::OrderProfit`, có unit test). Hạch toán theo trả lời 08/12 (mục 5): có đối tượng nhận → công nợ phải trả `ORDER_COST` (hạn theo số ngày được nợ NCC) + bút toán Nợ 6417, 1331 / Có 331, trả bằng phiếu chi TK 331 cấn trừ, cột Thanh toán hiện đã trả / còn nợ; không có đối tượng → tự lập phiếu chi đã ghi sổ từ quỹ chọn (mặc định quỹ mặc định, số tiền gồm VAT, loại chi "Chi phí đơn hàng" → Nợ 6417) + bút toán tách VAT Nợ 1331 / Có 6417; phí ship chiều về khi nhập hoàn kho ghi cho đối tác của ĐVVC trên đơn (chưa gắn đối tác thì chặn `CARRIER_NO_PARTNER`). Chi phí đã hạch toán: xoá = huỷ (giữ dòng CANCELLED, bút toán đảo, đảo công nợ hoặc huỷ phiếu chi tự lập; đã trả / cấn trừ thì chặn `DEBT_SETTLED`), sửa = huỷ + ghi dòng mới; phiếu chi tự lập không huỷ trực tiếp được (`VOUCHER_FROM_ORDER_COST`). Dựng lại sổ có chi phí đơn (`journal::post_order_cost` / `cancel_order_cost`)

**Kiểm tra:** đơn đi hết Nháp → Chờ duyệt → Đã xác nhận → Đã xuất → Đang vận chuyển → Đã giao → thu đủ → Hoàn tất; tồn, giá vốn, công nợ, sổ quỹ và bút toán khớp nhau.

Đã kiểm hạch toán chi phí đơn 08/12 qua API trên CSDL tạm (luồng thật: PO nhập 10 A → đơn 2 A ĐVVC GHN (đối tác) → xác nhận → xuất → bàn giao → giao thất bại → nhập hoàn kho phí ship về 25.000): phí ship về ghi chi phí đơn cho GHN, còn nợ 25.000; đóng gói 10.000 + VAT 1.000 không đối tượng → phiếu chi PC… 11.000 đã ghi sổ từ quỹ mặc định; ship thực trả 20.000 + VAT 2.000 cho GHN → công nợ 22.000; bút toán Nợ 6417 25.000 / Có 331, Nợ 1331 1.000 / Có 6417 1.000, Nợ 6417 20.000, 1331 2.000 / Có 331 22.000; huỷ trực tiếp phiếu chi tự lập bị chặn; phiếu chi 10.000 TK 331 cấn trừ vào chi phí ship → đã trả 10.000, xoá chi phí đó bị chặn `DEBT_SETTLED`; sửa đóng gói 8.000 + 800 → phiếu chi cũ huỷ, phiếu chi mới 8.800; xoá phí ship về (chưa trả) → công nợ đảo, tổng chi phí 28.000; sửa chi phí đã huỷ → 404; quỹ không tồn tại bị chặn. CĐPS tổng Nợ = Có; 6417 = 28.000, 1331 = 2.800, 331 = 1.012.000 (GHN còn 12.000 khớp công nợ), 1111 = −18.800; dựng lại sổ cho đúng số dư từng TK. `cargo test`, `npm run build` qua.

Đã kiểm chi phí đơn 07/12 qua API trên CSDL tạm (đơn Đã giao dựng bằng SQL: tiền hàng 200.000, CK đơn 10.000, ship 30.000, giá vốn 80.000; một phiếu khách trả hoàn tất 55.000 gồm VAT 5.000, phiếu nhập hoàn giá vốn 20.000; một phiếu trả đã huỷ): chưa có chi phí → DT thuần 170.000, giá vốn 60.000, lãi gộp = lãi ròng 110.000 (phiếu đã huỷ không tính); thêm phí ship thực trả 25.000,4 cho ĐVVC → lưu 25.000, lãi ròng 85.000; thêm đóng gói 5.000 không đối tượng → tổng 30.000; sửa phí ship còn 20.000 → tổng 25.000; số tiền 0, VAT âm, loại không thuộc danh mục chi phí đơn, đối tượng không tồn tại đều bị chặn; sửa chi phí qua đơn khác → 404; xoá → tổng 20.000; lịch sử đơn đủ 4 thao tác; đơn Nháp nhập được chi phí, không hiện lãi. `cargo test`, `npm run build` qua.

Đã kiểm 07/12 qua API trên CSDL tạm (phần đến Đã giao; thu tiền / bút toán chưa có): đơn 3 dòng CK dòng 10%, CK đơn 1.000 phân bổ 137 / 457 / 406, VAT 293, phí ship 30.000, tổng 33.233; xác nhận giữ lô A 5 + lô B 1, bỏ lô hết hạn; đơn thứ hai thiếu hàng bị chặn `STOCK_NOT_ENOUGH`; CK vượt 5% → Chờ duyệt → từ chối → gửi lại → duyệt; vượt hạn mức nợ và giá dưới vốn đều chuyển Chờ duyệt; xuất kho theo lô / serial chọn, giá vốn 400 / 1.210 / 1.000; bàn giao → giao thất bại → nhập hoàn (tồn, serial về kho, phí ship về 25.000) → xuất lại (giá vốn 2.650) → đã giao, công nợ KH 33.233 hạn +7 ngày; đơn COD ghi nợ ĐVVC, COD nhỏ hơn tổng thì phần còn lại ghi nợ khách; huỷ và mở lại đơn nhả hết giữ hàng.

### Giai đoạn 6 — Đổi trả (P1)

- [x] Schema: `return_orders`, `return_order_lines`
- [x] Khách trả hàng: SL ≤ đã xuất − đã trả, tình trạng Tốt/Lỗi, hoàn tiền hoặc trừ công nợ, giá vốn nhập lại = giá vốn lúc xuất: từ đơn Đã giao / Hoàn tất (nút "Trả hàng" trên đơn) → chọn dòng, SL ≤ SL đơn − đã trả, lô / serial đã xuất cho dòng, tình trạng Tốt / Lỗi, lý do → giá trị trả = phần tương ứng của thành tiền dòng (sau mọi chiết khấu, gồm VAT; lần trả hết lấy đúng phần còn lại; phí ship không hoàn) → Nháp → Xác nhận → Nhập hàng & hoàn tất (quyền `sales.return.post`): phiếu nhập hoàn RETURN_IN trả hàng về đúng các lớp giá đã xuất (`stock::post_return_in`, serial về đúng lớp của serial; Nợ 1561, 1562 / Có 632), Có công nợ phải thu của khách, bút toán Nợ 5212, 33311 / Có 131; trừ công nợ (cấn trừ khoản phải thu của đơn rồi các khoản khác, phần dư là trả trước) hoặc hoàn tiền (tự lập phiếu chi ghi sổ). Cập nhật `returned_qty`, `returned_amount`; đơn tính đã thu đủ theo tổng đơn − hàng trả lại
- [x] Khách đổi hàng: hàng mới theo giá hiện hành, đi qua giao vận như đơn thường, thu thêm / hoàn lại chênh lệch: từ đơn Đã giao / Hoàn tất (nút "Đổi hàng") → phiếu đổi (loại `EXCHANGE`, số DT…) gồm hàng nhận về (dòng `IN`, chọn như khách trả hàng: SL ≤ SL đơn − đã trả − đã đổi, lô / serial đã xuất, Tốt / Lỗi) và hàng giao mới (dòng `OUT`, giá theo bảng giá hiện hành của khách, thuế suất bán của sản phẩm; sửa giá cần `sales.order.price_override`); phiếu hiện giá trị trả, hàng mới, chênh lệch. Xác nhận → tự tạo đơn giao đổi (`sales_orders.source_return_id`, người nhận / ĐVVC / kênh / kho theo đơn gốc) ở trạng thái Đã xác nhận, giữ hàng; thiếu hàng thì không xác nhận được. Đơn giao đổi đi qua xuất kho, bàn giao, đã giao / giao thất bại như đơn thường; đơn gốc COD thì COD chỉ thu phần chênh lệch. Nhận hàng về & hoàn tất (quyền `sales.return.post`): như khách trả hàng (nhập hoàn đúng lớp giá đã xuất, Có 131, bút toán 5212 / 33311 / 131); giá trị hàng nhận về cấn trừ vào đơn giao đổi tới tổng đơn (đơn đã giao thì cấn trừ ngay khoản phải thu, chưa giao thì cấn trừ khi giao), phần dư hoàn tiền (tự lập phiếu chi) hoặc trừ công nợ; khách trả thêm chênh lệch bằng phiếu thu gắn đơn giao đổi (hoặc COD). Huỷ phiếu đã xác nhận huỷ luôn đơn giao đổi khi đơn chưa xuất kho và chưa thu tiền. Màn hình "Khách đổi hàng" dùng chung `ReturnsPage`; đơn giao đổi hiện liên kết phiếu đổi và phần hàng đổi đã cấn trừ (`returns.rs`, `sales_orders::create_exchange_order`, `miho_core::returns::exchange_split`, có unit test)
- [x] Trả hàng NCC theo phiếu nhập gốc, giá vốn của lô/lớp nhập gốc: gốc là phiếu nhập kho theo PO đã ghi sổ; SL ≤ SL nhập − đã trả, lấy từ hàng Tốt hoặc Lỗi (gồm hàng lỗi khách trả về), serial của dòng nhập còn trong kho; giá trị = giá trị dòng nhập (làm tròn đến đồng như công nợ) + VAT theo tỷ lệ → hoàn tất (quyền `purchase.return.post`): phiếu xuất trả RETURN_OUT lấy đúng lớp giá của dòng nhập gốc (chặn nếu lớp đó đã xuất hết, `RETURN_LAYER_SHORT`), Nợ 331 / Có 1561, 1331, Nợ công nợ phải trả; trừ công nợ (cấn trừ khoản phải trả của phiếu nhập gốc rồi các khoản khác) hoặc chờ NCC hoàn tiền (phiếu thu "NCC hoàn tiền" cấn trừ vào phiếu trả). Cập nhật `purchase_order_lines.returned_qty`. Màn hình chung `ReturnsPage`, API `/returns` (`returns.rs`, `miho_core::returns`, có unit test)

**Kiểm tra:** trả một phần đơn đã giao → `returned_qty`, tồn, công nợ và bút toán hàng bán bị trả lại đúng; không tạo được phiếu trả không có đơn gốc; đổi hàng → đơn giao đổi đi hết giao vận, chênh lệch thu thêm / hoàn lại đúng, công nợ khách không đổi ngoài phần chênh lệch.

Đã kiểm 07/12 qua API trên CSDL tạm: PO nhập 10 thường ×100, 5 lô L1 ×200, serial S1–S3 ×500 (VAT 10%, phải trả 3.850); SO1 bán 3 / 2 / S1 (13.200) giao, thu đủ → Hoàn tất. Khách trả R1 (trừ công nợ) 1 thường Tốt + S1 Lỗi = 6.600: trả vượt SL, serial không thuộc đơn, hàng lô thiếu lô, không có đơn gốc, hoàn tất khi chưa xác nhận đều bị chặn; S1 về kho tình trạng Lỗi; đơn đã thu đủ nên 6.600 thành tiền trả trước của khách. R2 hoàn tiền 2 thường còn lại = 2.200 (lấy đúng phần còn lại 3.300 − 1.100), tự lập phiếu chi; SO1 vẫn Hoàn tất, hàng trả lại 8.800. SO2 2 thường (2.200) chưa thu, trả 1 trừ công nợ → còn nợ 1.100; thu 1.200 bị chặn, thu 1.100 → Hoàn tất. Trả NCC T1 (trừ công nợ) 2 thường, 1 lô L1, S1 Lỗi (hàng khách trả) = 990 → phải trả phiếu nhập còn 2.860; không huỷ được phiếu nhập đã trả NCC; T2 chờ hoàn tiền 110 → phiếu thu "NCC hoàn tiền" cấn trừ vào phiếu trả; trả vượt SL bị chặn; huỷ nháp cần lý do. Đối chiếu: TK 1561 = giá trị tồn (2.000), 131 = công nợ phải thu (−6.600, trả trước), 331 = phải trả (2.860), 632 = 500 (đúng giá vốn hàng thực bán), 5212 = 9.000, 1111 = sổ quỹ (12.210); dựng lại sổ cho đúng số bút toán như trước.

Đã kiểm khách đổi hàng 07/12 qua API trên CSDL tạm: nhập áo / quần / mũ 20 cái (giá 100.000 / 150.000 / 50.000, VAT 10%). (A) Đơn trực tiếp 2 áo 220.000 chưa thu, đổi 1 áo lấy 1 quần: giá trị trả 110.000, hàng mới 165.000, chênh lệch +55.000; đổi vượt SL, thiếu hàng giao mới bị chặn; xác nhận → đơn giao đổi Đã xác nhận, thu trực tiếp, giữ 1 quần; không xoá được đơn giao đổi; nhận hàng về → tồn áo 19, đơn gốc `returned_qty` 1, `returned_amount` 0 (giá trị chuyển sang đơn đổi), đơn giao đổi cấn trừ 110.000, còn phải thu 55.000, thu cọc 60.000 bị chặn; giao → phải thu mở 55.000, thu 55.000 → Hoàn tất; công nợ khách 220.000 (đơn gốc chưa thu). (B) Đơn 1 quần đã thu đủ, đổi lấy 1 mũ (chênh lệch −110.000, hoàn tiền), đơn giao đổi giao trước khi nhận hàng về → còn phải thu; nhận hàng về (quần tình trạng Lỗi) → đơn giao đổi Hoàn tất, phiếu chi hoàn 110.000, đơn gốc vẫn Hoàn tất; công nợ khách không đổi. (C) Đơn COD 1 áo, đổi lấy 1 quần → đơn giao đổi COD 55.000, công nợ ĐVVC 110.000 + 55.000. (D) Huỷ phiếu đổi đã xác nhận → đơn giao đổi Đã huỷ, nhả giữ hàng; huỷ thiếu lý do bị chặn; đơn giao đổi đã xuất kho thì không huỷ được phiếu đổi (`EXCHANGE_ORDER_SHIPPED`). Bút toán phiếu đổi Nợ 5212 100.000, 33311 10.000 / Có 131 110.000; tổng Nợ = Có, TK 131 = công nợ phải thu, TK 1561 = giá trị tồn trên thẻ kho, TK 1111 = sổ quỹ; dựng lại sổ cho đúng số bút toán và số dư từng TK như trước. Khách trả hàng sau đó trên cùng đơn vẫn đúng (SL còn trả tính cả phiếu đổi).

### Giai đoạn 7 — Sổ quỹ, công nợ, đối soát (P0, P1, P2)

- [x] Schema: `cash_accounts`, `cash_vouchers`, `cash_voucher_allocations`, `debt_entries`, `debt_settlements`, `debt_reconciliations`, `cod_settlements`, `cod_settlement_lines`
- [x] Tài khoản quỹ, số dư đầu (P0): tiền mặt / ngân hàng / ví, gắn TK 111x / 112x / 113x, thủ quỹ, quỹ mặc định; số dư hiện tại tự tính
- [ ] 🟡 Phiếu thu, phiếu chi, chuyển quỹ nội bộ: ghi sổ ngay, huỷ sinh bút toán đảo, cấn trừ vào chứng từ còn nợ (P0): nháp → ghi sổ (không duyệt) → huỷ bắt buộc lý do; TK Nợ / Có tự điền từ quỹ và TK đối ứng mặc định của loại thu / chi, sửa được; TK đối ứng 131 / 331 thì ghi công nợ và cấn trừ chứng từ chọn tay hoặc tự phân bổ theo hạn cũ trước, phần dư là trả trước; phiếu thu gắn đơn chưa giao là tiền đặt cọc; huỷ phiếu bỏ cấn trừ và ghi dòng công nợ đảo; in mẫu 01-TT / 02-TT (`cash_vouchers.rs`, `miho_core::debt`). Ghi sổ sinh bút toán Nợ / Có theo TK trên phiếu (đối tượng trên TK 131 / 331), huỷ sinh bút toán đảo ngày huỷ. Còn thiếu: cấn trừ tiền trả trước còn dư vào khoản phải thu mà không qua thu tiền mới
- [x] Nhật ký thu chi theo quỹ, số dư luỹ kế, in sổ quỹ (P0): danh sách phiếu lọc theo quỹ / loại / trạng thái / ngày; Sổ quỹ có số dư đầu kỳ, tổng thu, tổng chi, số dư luỹ kế từng dòng, in theo mẫu S07-DN / S08-DN rút gọn
- [x] Công nợ phải thu / phải trả theo open item, tuổi nợ theo nhóm cấu hình được (P0): tổng hợp theo đối tác (số dư, quá hạn, các nhóm tuổi nợ theo `system_settings.aging_buckets`, trả trước, hạn mức), sổ chi tiết có số dư luỹ kế; Sales chỉ thấy KH mình phụ trách
- [x] Nhập công nợ đầu kỳ (P0): từng khoản theo đối tác, có hạn thanh toán để tính tuổi nợ; xoá được khi chưa cấn trừ (quyền `debt.opening.*`)
- [x] Đối soát COD / tiền sàn (P1): màn "Đối soát COD / sàn" (menu Bán hàng, quyền `sales.cod.*`, số DS…). Phiếu theo một ĐVVC / sàn, ngày đối soát, kỳ đối soát (ngày giao), mã bảng kê. Thêm đơn đã giao còn phải thu đối tác (theo mã đơn / mã vận đơn hoặc "thêm mọi đơn còn phải thu trong kỳ"); đơn đã nằm trong phiếu nháp khác thì không thêm được. Mỗi dòng: phải thu (phần còn mở của đơn với đối tác), đã thu hộ (≤ phải thu), phí ship, phí COD, phí sàn, phí khác (đã gồm VAT), thực nhận, chênh lệch. Nháp → Xác nhận (quyền `sales.cod.post`; kiểm lại số còn phải thu, dòng lệch bắt buộc ghi lý do, tổng thực nhận không âm): số đã thu hộ cấn trừ khoản phải thu của từng đơn (phần thu thiếu vẫn là công nợ của đối tác trên đơn), phần thực nhận thành khoản phải thu của phiếu đối soát; phí thành chi phí đơn hàng (loại Phí vận chuyển thực trả / Phí thu hộ COD / Phí sàn / Chi phí khác, không sửa / xoá được trên đơn) và bút toán Nợ 6417 / Có 131 đối tác (ánh xạ COD_SETTLEMENT_FEES). Nhận tiền: nút "Nhận tiền" tự lập và ghi sổ phiếu thu "Thu tiền đối soát COD/sàn" cấn trừ vào phiếu (hoặc lập phiếu thu TK 131 chọn chứng từ "Đối soát COD/sàn"); nhận đủ thực nhận → Đã nhận tiền, số đã thu hộ tính vào số đã thu của đơn, đơn thu đủ → Hoàn tất; huỷ phiếu thu → phiếu về Đã xác nhận, đơn về Đã giao. Huỷ phiếu (có lý do) khi chưa có phiếu thu: bỏ cấn trừ, đảo công nợ, xoá chi phí đơn đã ghi, bút toán đảo. Dựng lại sổ có cả phiếu đối soát; bút toán mở được phiếu từ Sổ NKC / Sổ cái (`cod_settlements.rs`, `miho_core::cod`, có unit test)
- [ ] ⏸ Import bảng kê Excel cho phiếu đối soát (P1): **để làm sau** theo chủ dự án (08/12); khi làm cần file mẫu bảng kê thật của từng ĐVVC / sàn
- [ ] Biên bản đối chiếu công nợ, xuất PDF/Excel (P2)

**Kiểm tra:** thu tiền một phần cho 2 đơn → tự cấn trừ đơn hạn cũ trước; số dư quỹ, công nợ và trạng thái thanh toán đơn cập nhật đúng.

Đã kiểm đối soát COD / sàn 08/12 qua API trên CSDL tạm (luồng thật: nhập kho, 3 đơn COD qua GHN 230.000 / đơn, xác nhận → xuất kho → bàn giao → đã giao; công nợ GHN 690.000 = TK 131 GHN): đối tác không phải ĐVVC / sàn, không có đơn, thu hộ vượt số phải thu, phí âm, đơn lặp, đơn đang nằm trong phiếu nháp khác đều bị chặn; danh sách đơn chờ đối soát lọc theo đối tác / mã vận đơn, bỏ đơn đang ở phiếu nháp khác. DS1: đơn 1 thu hộ 230.000, phí ship 25.000 + COD 2.500; đơn 2 thu hộ 220.000 (thiếu 10.000), phí ship 25.000 → thu hộ 450.000, phí 52.500, thực nhận 397.500; xác nhận khi dòng lệch chưa có lý do bị chặn `COD_DIFF_NOTE`; xác nhận → công nợ GHN 637.500 (giảm đúng phí) = TK 131 GHN, TK 6417 52.500, đơn 1 hết phải thu, đơn 2 còn 10.000, khoản phải thu 397.500 của phiếu hiện trong danh sách chứng từ cấn trừ của phiếu thu; chi phí đơn 1 = 27.500 (2 dòng gắn DS1, sửa / xoá bị chặn `COST_FROM_SETTLEMENT`), lịch sử đơn có "Đối soát COD / sàn"; đơn đã đối soát hết không thêm vào phiếu khác. Nhận tiền vượt phần còn lại bị chặn; nhận 200.000 → vẫn Đã xác nhận; nhận nốt → Đã nhận tiền, đơn 1 Hoàn tất (đã thu 230.000), đơn 2 vẫn Đã giao (đã thu 220.000), TK 1121 = 397.500; huỷ phiếu đối soát đã có phiếu thu bị chặn `COD_RECEIVED`; huỷ phiếu thu thứ hai → phiếu về Đã xác nhận, đơn 1 về Đã giao, nhận lại → Hoàn tất; GHN bù 10.000 bằng phiếu thu gắn đơn 2 → đơn 2 Hoàn tất. DS2 xác nhận rồi huỷ (thiếu lý do bị chặn) → đơn 3 phải thu lại 230.000, chi phí đơn bị xoá, lịch sử có "Huỷ đối soát", bút toán đảo, công nợ GHN = TK 131 GHN; DS3 thực nhận 0 → Đã nhận tiền ngay, đơn 3 Hoàn tất, huỷ → đơn 3 về Đã giao; thực nhận âm bị chặn `COD_NET_NEGATIVE`; xoá nháp được. Tổng Nợ = Có; TK 131 = công nợ phải thu, TK 6417 = phí phiếu còn hiệu lực, TK 1121 = sổ quỹ; dựng lại sổ cho đúng số bút toán và số dư từng TK như trước; Sổ NKC mở được phiếu đối soát. `cargo test`, `npm run build` qua.

Đã kiểm 07/12 qua API trên CSDL tạm: đặt cọc 3.000 cho đơn 10.000 → Thanh toán một phần; thu vượt số còn phải thu bị chặn; giao hàng tự cấn trừ cọc (còn nợ 7.000); thu nốt → Hoàn tất; huỷ phiếu thu → đơn về Đã giao, công nợ mở lại 7.000; phiếu thu 9.000 cấn trừ 7.000, còn 2.000 trả trước; cấn trừ khi TK đối ứng không phải 131 / 331 bị chặn; huỷ đơn đã cọc → hoàn tiền tự lập phiếu chi (Đã hoàn tiền) / giữ làm trả trước; công nợ đầu kỳ NCC 500.000 quá hạn 40 ngày vào nhóm 31–60, trả 300.000 còn 200.000, không xoá được số dư đầu kỳ đã cấn trừ; số dư cuối sổ chi tiết khớp bảng tổng hợp; chuyển quỹ Nợ 1121 / Có 1111; số dư quỹ và sổ quỹ (đầu kỳ, tổng thu, tổng chi, luỹ kế) khớp tính tay.

### Giai đoạn 8 — Chi phí, lương, phân bổ (P1, P2)

- [x] Schema: `expenses`, `payrolls`, `payroll_lines`, `allocation_rules`, `allocation_rule_sources`, `allocation_runs`, `allocation_results`
- [x] Danh mục chi phí (cây, gắn tài khoản chi phí) quản lý qua `/catalogs/expense-categories`
- [ ] Chi phí vận hành: chi ngay (sinh phiếu chi) hoặc ghi nợ phải trả (P1)
- [ ] Bảng lương tháng chi tiết từng nhân viên (P2)
- [ ] Phân bổ chi phí quản trị: quy tắc, chạy kỳ, xem trước, xác nhận, đảo (P2)

**Kiểm tra:** ví dụ §5.10 đặc tả (marketing 100tr chia theo doanh thu 3 kênh) cho đúng 60tr / 30tr / 10tr.

### Giai đoạn 9 — Kế toán (P0, P1, P2)

- [x] Schema: `gl_accounts`, `fiscal_periods`, `account_mappings`, `journal_entries`, `journal_lines`, `opening_balances`
- [x] Dữ liệu mẫu hệ thống tài khoản TT99 và bảng ánh xạ mặc định theo §11 đặc tả
- [x] Engine hạch toán tự động từ chứng từ theo bảng ánh xạ, bút toán bất biến (sửa = đảo + ghi mới) (P0): `miho_core::journal`, gọi trong giao dịch của chứng từ. Quy tắc ánh xạ có điều kiện kho / kênh bán / lý do nhập-xuất khác, chọn ưu tiên cao rồi cụ thể nhất; thiếu ánh xạ thì chặn ghi sổ (`MAPPING_MISSING`). Đang hạch toán: nhập kho theo PO (Nợ 1561, 1331 / Có 331), nhập khác (Nợ 1561 / Có 3381), xuất khác (Nợ 6418, dùng nội bộ 6428 / Có 1561, 1562), xuất kho đơn bán (Nợ 157 / Có 1561, 1562), xuất huỷ hàng lỗi (Nợ 632 / Có 1561, 1562), kiểm kê thừa (Nợ 1561 / Có 3381) / thiếu (Nợ 1381 / Có 1561, 1562), đơn đã giao (Nợ 131 theo bên thu tiền / Có 5111, 33311, 5113; Nợ 632 / Có 157), phiếu thu / chi / chuyển quỹ; huỷ phiếu kho / phiếu thu chi → bút toán đảo, bút toán gốc chuyển REVERSED. Có unit test
- [x] Sổ nhật ký chung, mở chứng từ gốc từ bút toán (P0): lọc theo ngày, TK (gồm TK con), số bút toán / chứng từ / diễn giải; tổng phát sinh; bấm số chứng từ mở phiếu kho / đơn bán / phiếu thu chi; in mẫu S03a-DN rút gọn
- [x] Job "dựng lại sổ" cho kỳ đang mở (P0): nút "Dựng lại sổ" (quyền `accounting.journal.regenerate`) xoá bút toán tự động của mọi kỳ đang mở và sinh lại theo ánh xạ hiện tại, theo thứ tự thời gian, trong một giao dịch
- [x] Màn hình Hệ thống tài khoản và Ánh xạ tài khoản (P0): cây TK, thêm TK con (TK cha chuyển thành TK tổng hợp; chặn khi TK cha đang được dùng), sửa tên / tính chất / theo dõi đối tượng / trạng thái, xoá TK tự thêm chưa dùng; thêm / sửa / xoá quy tắc ánh xạ, mỗi nghiệp vụ đang hạch toán luôn còn quy tắc mặc định
- [x] Sổ cái, Bảng cân đối phát sinh (P1): màn "Sổ cái & CĐPS" (menu Báo cáo, quyền `report.ledger.view`), lọc theo khoảng ngày. Bảng CĐPS liệt kê mọi TK có số dư hoặc phát sinh: số dư đầu kỳ, phát sinh Nợ / Có, số dư cuối kỳ (tách dư Nợ / dư Có theo số dư ròng), TK cha cộng dồn TK con (`miho_core::journal::roll_up`, có unit test), dòng tổng cộng các TK cấp 1; bấm số hiệu TK mở Sổ cái của TK đó. Sổ cái một TK (gồm TK con): số dư đầu kỳ, từng dòng bút toán với TK đối ứng, đối tượng, số dư luỹ kế, mở chứng từ gốc, cộng phát sinh, số dư cuối kỳ. Bỏ qua bút toán nháp. In mẫu S03b-DN / bảng CĐPS rút gọn. API `GET /accounting/trial-balance`, `GET /accounting/ledger`
- [ ] Bút toán thủ công có duyệt (P1)
- [ ] Kỳ kế toán: mở, đóng (checklist), mở lại có lý do (P2)
- [ ] Kết chuyển 911 tự động khi đóng kỳ (P2, cần xong trước 31/12)
- [ ] Số dư đầu kỳ tài khoản (P2)

**Kiểm tra:** sau luồng bán và mua mẫu, tổng Nợ = tổng Có trên Bảng cân đối phát sinh; số dư TK 156 khớp giá trị tồn kho, TK 131/331 khớp sổ công nợ, TK 111/112 khớp sổ quỹ.

Đã kiểm Sổ cái / CĐPS 07/12: unit test `roll_up` (TK cha 156 cộng 1561, 1562; tách dư Nợ / Có); chạy đúng các câu SQL của API trên CSDL tạm với bút toán mẫu (nhập mua 25/11 trước kỳ, bán 03/12, thu tiền 05/12, một bút toán nháp): số dư đầu kỳ 1561 = 100, 1331 = 10, 331 = −110 (dư Có); phát sinh trong kỳ tổng Nợ = tổng Có = 500; bút toán nháp không vào sổ; Sổ cái 156 lấy cả 1561, TK đối ứng dòng nhập mua là 331; Sổ cái 131: dòng bán đối ứng "1561, 33311, 5111" (bút toán mẫu gộp 2 cặp, xem mục 6), dòng thu tiền đối ứng 1111, số dư cuối 0. Chưa kiểm qua giao diện (CSDL đang chạy chưa có bút toán); `npm run build` qua.

Đã kiểm 07/12 qua API trên CSDL tạm (phần P0, chưa có Bảng CĐPS nên cộng số dư từ Sổ NKC): PO 100 cái CK đơn 333, nhập 60 + 40 → Nợ 1561 59.800 + 39.867, 1331 5.980 + 3.987 / Có 331 NCC; đơn 10 cái + ship 30.000 xuất kho Nợ 157 / Có 1561 9.966,70, đã giao Nợ 131 52.000 / Có 5111 20.000, 33311 2.000, 5113 30.000 và Nợ 632 / Có 157; thu tiền Nợ 1111 / Có 131; phiếu chi trả NCC 20.000 huỷ → bút toán đảo; xuất dùng nội bộ 2 cái theo quy tắc có điều kiện → Nợ 6428; giao thất bại nhập hoàn và huỷ phiếu nhập PO → bút toán đảo, 157 về 0. Tổng Nợ = Có; 1561 = giá trị tồn trên thẻ kho (87.706,96), 131 = công nợ phải thu (0), 331 = phải trả (109.634), 1111 = sổ quỹ (52.000). Dựng lại sổ cho đúng số bút toán và số dư như trước; sửa ánh xạ giá vốn sang 6418 rồi dựng lại → giá vốn chuyển sang 6418, đổi lại thì về 632. Không xoá được quy tắc mặc định; không thêm TK con dưới 131 đang dùng.

### Giai đoạn 10 — Báo cáo (P1, P2)

- [x] Tổng quan (dashboard) và Lãi lỗ theo tháng (P1): trang chủ "Tổng quan" (quyền `report.dashboard.view`, `GET /reports/overview?from=&to=`), chọn kỳ có sẵn hôm nay / tuần / tháng / tháng trước / quý / năm. Kinh doanh trong kỳ: doanh thu thuần, giá vốn, lãi gộp, biên lãi gộp theo sổ (cần `report.profit.view`); số đơn (theo ngày đơn giờ VN, trừ Nháp / Đã huỷ / đơn giao đổi), giá trị TB/đơn, tỷ lệ huỷ (đơn huỷ / đơn không phải Nháp), tỷ lệ trả (đơn có phiếu trả / đổi hoàn tất / số đơn) (cần `sales.order.view`, lọc phạm vi kho và `Own`). Hiện tại: tiền các quỹ đang dùng (cần quyền quỹ), phải thu / phải trả và phần quá hạn (cần quyền công nợ, Sales chỉ KH mình), giá trị tồn (cần `inventory.stock.view_value`, cùng đơn giá màn Tồn kho). Cảnh báo: đơn chờ duyệt, SKU × kho dưới tồn tối thiểu, dòng tồn cận date / hết hạn, số đối tác nợ quá hạn, kèm liên kết. Báo cáo "Lãi lỗ" (quyền `report.profit.view`, `GET /reports/pnl?year=`): 12 tháng + cả năm; Doanh thu (511) − Giảm trừ (521) = DT thuần − Giá vốn (632) = Lãi gộp − Chi phí bán hàng (641) − Chi phí QLDN (642) + DT tài chính (515) − CP tài chính (635) + Thu nhập khác (711) − Chi phí khác (811) = Lãi thuần trước thuế; mỗi nhóm kèm TK cấp 2 có phát sinh; bỏ bút toán nháp và bút toán kết chuyển (có dòng 911); bấm số tiền mở Sổ cái TK đúng tháng; in A4 ngang (`miho_core::report::build_pnl`, có unit test)
- [ ] Sản phẩm, Kho vận, Dòng tiền, Công nợ, Hiệu suất, Kênh bán (P2)
- [ ] Bảng tổng hợp `report_daily_*` cập nhật bởi worker cho báo cáo nặng (P2)
- [ ] Báo cáo đối chiếu tự động: sổ kho vs TK 156, công nợ vs TK 131/331, sổ quỹ vs TK 111/112

**Kiểm tra:** số liệu báo cáo Lãi lỗ một tháng khớp với Bảng cân đối phát sinh cùng kỳ.

Đã kiểm Tổng quan & Lãi lỗ 08/12 qua API trên CSDL tạm (dữ liệu nạp bằng SQL): bút toán tháng 11 (bán 100, giá vốn 60) và tháng 12 (bán 200.000 + ship 30.000, hàng trả lại 50.000, giá vốn 120.000, chi phí đơn 25.000, chi phí QLDN 10.000, thu nhập khác 3.000), một bút toán nháp 999 và một cặp bút toán gốc / đảo 7.000 trên 6417. Lãi lỗ: T11 DT thuần 100, lãi gộp 40, lãi thuần 40; T12 DT 230.000, giảm trừ 50.000, DT thuần 180.000, lãi gộp 60.000, chi phí bán hàng 25.000, QLDN 10.000, lãi thuần 28.000; cả năm 28.040. Khớp phát sinh trên Bảng CĐPS tháng 12 (511 Có 230.000, 521 Nợ 50.000, 632 Nợ 120.000, 641 Nợ 32.000 / Có 7.000, 642 Nợ 10.000, 711 Có 3.000). Thêm bút toán kết chuyển Nợ 5111 / Có 911 200.000 → Lãi lỗ không đổi. Tổng quan 01–08/12: 4 đơn (đơn lúc 00:30 ngày 01/12 giờ VN được tính, 23:30 ngày 30/11 không tính, đơn giao đổi và Nháp không tính), giá trị 510.000, TB/đơn 127.500, huỷ 20%, trả 25%, chờ duyệt 1; DT thuần 180.000, lãi gộp 60.000, biên 33,33%; quỹ 1.000.000 (quỹ ngưng dùng không cộng); phải thu 320.000, quá hạn 250.000; phải trả 25.000 quá hạn; giá trị tồn 7.000; cảnh báo dưới tồn tối thiểu 1, cận date 1, hết hạn 1. Người chỉ có `report.dashboard.view` nhận kết quả rỗng; phạm vi kho chưa gán kho → số 0, không có lãi / quỹ / công nợ / giá trị tồn; không có quyền → 403; khoảng ngày ngược bị chặn. `cargo test`, `npm run build` qua.

### Giai đoạn 11 — Tiện ích dùng chung (P0, P1, P2)

- [ ] 🟡 Mẫu in mặc định cho đơn, phiếu giao, bill K80, phiếu nhập/xuất, phiếu thu/chi, PO (P0): đã có PO, đơn bán A4, phiếu giao A5, bill K80, phiếu thu / chi (01-TT / 02-TT), sổ quỹ, sổ nhật ký chung, sổ cái, bảng cân đối phát sinh (in qua trình duyệt); còn phiếu nhập/xuất
- [ ] Thiết kế mẫu in kéo thả bằng pdfme (P2)
- [ ] 🟡 Đính kèm trên chứng từ: bảng `attachments` và component `FileUpload` đã có; chưa gắn vào chứng từ nào
- [ ] Thông báo trong app realtime qua SSE (P1)
- [ ] Tìm kiếm toàn cục Ctrl+K không dấu (P2)
- [ ] Xuất Excel theo bộ lọc, chạy nền khi > 5.000 dòng (P2)
- [ ] Import Excel theo mẫu: tải mẫu → xem trước lỗi từng dòng → xác nhận (P2)
- [ ] 🟡 Saved views: bảng `saved_views` đã có; chưa có API và giao diện (P2)
- [ ] Quét barcode trong đơn/kho/kiểm kê, phím tắt, tự lưu nháp (P2)

**Kiểm tra:** in được phiếu giao A5 của một đơn thật; thông báo "đơn chờ duyệt" hiện ngay ở tài khoản người duyệt.

### Giai đoạn 12 — Vận hành, tích hợp, AI (P0, P2)

- [x] Schema: `backup_jobs`, `backup_runs`, `zalo_groups`, `notification_rules`, `notification_deliveries`, `mcp_clients`, `mcp_query_logs`, `tech_logs`
- [ ] Worker Rust, hàng đợi Redis Streams
- [ ] Sao lưu: `mysqldump` nén + mã hoá AES hằng ngày 01:00, binlog, giữ 7 bản local, `rclone` lên Google Drive, kiểm tra khôi phục hằng tuần, màn hình Sao lưu (P0)
- [ ] Cảnh báo ổ đĩa trống < 20% (P0)
- [ ] Ghi log kỹ thuật WARN/ERROR vào `tech_logs`, màn hình Log kỹ thuật, giữ 30 ngày (P2)
- [ ] Zalo bot: khai báo bot, nhóm, quy tắc sự kiện → nhóm, gửi qua hàng đợi có thử lại (P2)
- [ ] MCP server (`rmcp`, Streamable HTTP), user MySQL `mcp_reader`, schema `miho_report` với các view đã che PII, quản lý token (P2)
- [ ] OpenAPI 3 + Swagger UI nội bộ
- [ ] Load test k6 1.000 VU
- [ ] E2E Playwright cho các luồng chính
- [ ] Unit test engine giá vốn / hạch toán / công nợ đạt ≥ 90% coverage

**Kiểm tra:** chạy sao lưu thủ công → bản sao xuất hiện trên Google Drive → khôi phục thử vào DB tạm thành công.

---

## 4. Tiêu chí go-live

- [ ] Tạo đơn → duyệt → xác nhận → xuất → giao → thu tiền → Hoàn tất chạy trơn tru; tồn, giá vốn, công nợ, sổ quỹ, bút toán khớp nhau.
- [ ] PO → nhập kho (có lô/serial) → trả NCC đúng giá vốn và công nợ.
- [ ] Không tạo được tồn âm khi nhiều người xuất cùng lúc (test đồng thời).
- [ ] Sales chỉ thấy KH/đơn của mình; thủ kho chỉ thấy kho được gán.
- [ ] Sao lưu chạy và khôi phục thử thành công ít nhất 1 lần.
- [ ] Có phương án dự phòng: tuần đầu vẫn ghi chép song song (Excel) để đối chiếu.

---

## 5. Thông tin cần chủ dự án cung cấp

| Nội dung | Ảnh hưởng | Trạng thái hiện tại trong hệ thống |
|---|---|---|
| Ngưỡng duyệt đơn: chiết khấu vượt bao nhiêu %, tổng đơn trên bao nhiêu đồng, vai trò nào duyệt | Cấu hình ngày go-live | ✅ Đã chốt 08/12: chiết khấu trên 10%, tổng đơn trên 20.000.000 đồng (migration `20261214000001` ghi vào `sales_approval`). Người duyệt: ai có quyền `sales.order.approve` |
| % cho phép nhận vượt số lượng trên PO | Cấu hình ngày go-live | ✅ Đã chốt 08/12: không giới hạn (`purchase.over_receipt_percent = null`) |
| Zalo bot: đã tạo bot chưa, đã thêm bot vào các nhóm nội bộ chưa; danh sách nhóm và sự kiện muốn nhận. Cần kiểm tra API Zalo Bot có hỗ trợ gửi vào nhóm không, nếu không phải dùng Zalo OA | Zalo bot (P2) | 08/12: chưa có bot. Chưa làm |
| Google Drive: tài khoản cá nhân (15 GB) hay Google Workspace; thư mục lưu bản sao | Sao lưu ngoài (P0) | 08/12: Drive cá nhân (15 GB); chủ dự án gửi link thư mục sau. Chưa làm |
| VPS có tự đăng nhập Windows sau khi khởi động lại không | Docker Desktop tự chạy lại | ✅ 08/12: đã bật tự đăng nhập |
| Năm tài chính có bắt đầu từ tháng 1 không | Kỳ kế toán | ✅ 08/12: bắt đầu tháng 1 (`fiscal.year_start_month = 1`) |
| Có dùng màn hình Bảng lương tháng không; có cần tính BHXH / thuế TNCN không | Bảng lương (P2) | ✅ 08/12: có dùng Bảng lương, không tính tự động BHXH / TNCN. Chưa làm |
| Danh sách người dùng và vai trò ban đầu, 2 kho, kênh bán, ĐVVC, sàn đang dùng | Chuẩn bị dữ liệu go-live | 08/12: đã tạo trên CSDL đang chạy tài khoản quản trị của chủ dự án (vai trò ADMIN, không bắt đổi mật khẩu; tạo trực tiếp trên CSDL, không lưu mật khẩu trong mã nguồn). Còn chờ danh sách người dùng khác, kho, kênh bán, ĐVVC, sàn |
| Chi phí đơn hàng: (1) chi phí có đối tượng nhận (ĐVVC, sàn) ghi công nợ phải trả Có 331 rồi trả bằng phiếu chi cấn trừ, hay trả ngay bằng quỹ? (2) Chi phí không có đối tượng (đóng gói, NV tự chi) trả ngay bằng quỹ (tự lập phiếu chi) hay chỉ ghi quản trị? (3) VAT của chi phí đơn được khấu trừ (Nợ 1331) hay tính vào chi phí? (4) Phí sàn / phí COD bị trừ thẳng vào tiền đối soát (Có 131 đối tác) có nhập tay trên đơn không, hay chỉ sinh từ phiếu đối soát? (5) Chi phí nào vào 6417, chi phí nào vào 6418? | Hạch toán chi phí đơn (ORDER_DIRECT_COST) và theo dõi thanh toán | 08/12 đã trả lời: (1) có đối tượng → ghi công nợ phải trả Có 331, trả bằng phiếu chi cấn trừ; (2) không có đối tượng → tự lập phiếu chi từ quỹ; (3) VAT chi phí đơn khấu trừ Nợ 1331; (4) phí sàn / phí COD bị trừ khi đối soát sinh từ phiếu đối soát COD / sàn (Nợ 6417 / Có 131, phí đã gồm VAT nên không tách); (5) mọi chi phí đơn vào 6417. ✅ Đã làm 08/12 theo trả lời này |
| Kế toán đối chiếu hệ thống tài khoản và bảng ánh xạ với TT99/2025 | Độ đúng của sổ sách | ✅ 08/12: kế toán đã đối chiếu, đồng ý hệ thống TK và bảng ánh xạ mặc định §11 (vẫn sửa được trên màn Ánh xạ, dựng lại sổ sau khi sửa) |

---

## 6. Điểm khác nhau giữa đặc tả và mã hiện tại

| Hạng mục | Đặc tả | Mã hiện tại |
|---|---|---|
| Thuật toán rate limit | GCRA / sliding window bằng Lua trên Redis | Đếm theo cửa sổ cố định trên Redis (`middleware::hit`) |
| Mã quyền sửa giá, xem giá vốn | `sales.order.edit_price`, `product.cost.view` | `sales.order.price_override`, `sales.order.view_cost`, `product.product.view_cost` |
| Phạm vi dữ liệu của vai trò | ERD liệt kê `ALL WAREHOUSE DEPARTMENT OWN` | `ALL WAREHOUSE OWN` |
| Số replica `api` | 2 | 1 |
| Service `worker`, `mcp`, `backup` | Có trong sơ đồ triển khai | Chưa có trong `docker-compose.yml` |
| Tìm kiếm không dấu | FULLTEXT ngram trên `search_text` | `LIKE '%…%'` trên `search_text`. Với bộ stopword mặc định của InnoDB, parser ngram bỏ mọi token có chứa stopword (gồm cả `a`, `i`, `an`, `en`, `la`), nên FULLTEXT sẽ bỏ sót phần lớn tên tiếng Việt không dấu. Với vài nghìn KH và vài trăm SKU thì `LIKE` đủ nhanh. Muốn dùng FULLTEXT phải tắt stopword (`innodb_ft_enable_stopword=0`) rồi dựng lại index |
| Quyền ĐVVC & sàn | Không có nhóm quyền riêng | Thêm `partner.collector.*` cho màn "ĐVVC & sàn thu hộ" |
| Chứng từ kho lùi ngày | Kích hoạt job tính lại giá vốn từ ngày đó | Chưa có job; engine chặn ghi sổ nếu SKU đã có phát sinh sau ngày chứng từ (`STOCK_BACKDATED`) |
| Mở kỳ kế toán | Mở kỳ trên màn hình Kỳ kế toán | Chứng từ kho đầu tiên của tháng tự tạo kỳ đang mở, chụp phương pháp giá vốn từ cấu hình `costing.method` |
| Nhập kho theo PO | Thủ kho nhập SL thực nhận rồi ghi sổ | Một bước: tạo phiếu nhập và ghi sổ ngay, không có phiếu nhập nháp theo PO. Chặn HSD < hôm nay vào tình trạng Tốt chỉ áp cho nhập theo PO |
| Thủ kho xem PO | Thủ kho nhập kho theo PO | API cho người có `inventory.receipt.post` xem PO để nhập kho; menu "Đơn mua hàng" vẫn cần `purchase.order.view`, nên cần tích quyền này cho vai trò Thủ kho |
| Chiết khấu toàn đơn PO | Không có cột riêng | Thêm `purchase_order_lines.order_discount_amount` (phần CK toàn đơn phân bổ cho dòng) |
| Trạng thái serial | `IN_STOCK RESERVED SOLD RETURNED DEFECTIVE IN_TRANSIT` | Thêm `ISSUED` (đã xuất khỏi kho qua phiếu xuất) và `CANCELLED` (phiếu nhập tạo ra serial đã bị huỷ) |
| Giữ hàng | `stock_reservations` theo SKU × kho | Thêm `stock_reservations.lot_id`: giữ trên đúng dòng tồn của lô (FEFO) để `qty_reserved` theo lô khớp; serial không giữ đích danh, thủ kho chọn khi xuất |
| Bảng giá áp dụng trên đơn bán | Chọn bảng giá trên đơn, sửa được nếu có quyền | Không chọn bảng giá trên đơn (`sales_orders.price_list_id` để trống): giá từng dòng tự lấy theo thứ tự bảng giá KH → loại KH → niêm yết và lưu vào `list_price`; khác giá đó cần `sales.order.price_override` |
| Quy tắc duyệt đơn bán | Bảng `approval_rules` (quy tắc + vai trò duyệt) | Ngưỡng đọc từ `system_settings.sales_approval`; ai có quyền `sales.order.approve` đều duyệt được; bảng `approval_rules` chưa dùng. "Giá dưới giá vốn" so giá sau mọi chiết khấu (theo ĐVT cơ sở) với đơn giá sổ sách hiện tại `avg_costs.unit_cost`, kể cả khi dùng FIFO. "Vượt hạn mức" chỉ xét đơn khách trả trực tiếp; dư nợ = số dư mở công nợ phải thu của KH, chưa cộng đơn đã xác nhận mà chưa giao |
| Bên thu tiền COD / sàn | Đối tượng công nợ theo bên thu tiền | Đối tác công nợ lấy từ ĐVVC (`shipping_carriers.partner_id`) hoặc kênh bán (`sales_channels.partner_id`), nên cần khai báo trong danh mục trước. Tiền COD nhỏ hơn tổng thì phần còn lại ghi nợ khách hàng |
| Xuất kho theo đơn bán | Thủ kho xuất theo đơn | Xuất một lần đủ cả đơn (không xuất từng phần); số lượng chọn theo lô / serial tính theo ĐVT cơ sở |
| Giao thất bại, hàng về kho | Phiếu nhập hoàn (Nợ 156 / Có 157) | Phiếu đảo của phiếu xuất bán (hàng về đúng lớp giá đã xuất); đơn ở lại "Giao thất bại" tới khi xuất lại hoặc huỷ |
| Số dư tài khoản quỹ | Cột "Số dư hiện tại" lưu trên quỹ | Tính khi đọc = số dư đầu + các phiếu đã ghi sổ; cột `cash_accounts.current_balance` không dùng. Không chặn chi làm số dư quỹ âm |
| Phiếu thu / chi ghi công nợ | Theo đối tượng của phiếu | Theo TK đối ứng: 131 → phải thu, 331 → phải trả (TK khác không ghi công nợ dù có chọn đối tượng). TK đối ứng mặc định lưu ở `lookup_values.meta.gl_account` của loại thu / chi (Tạm ứng chưa có TK mặc định vì hệ thống TK mẫu chưa có 141) |
| Ngày chứng từ / ngày hạch toán phiếu thu chi | Hai ngày riêng | Một ngày (ngày hạch toán = ngày chứng từ) |
| Tiền đặt cọc đơn | Có 131 chi tiết đơn | Phiếu thu gắn đơn chưa giao ghi Có 131 của khách (chưa cấn trừ), tự cấn trừ vào khoản phải thu khi đơn được giao. Huỷ đơn chọn "giữ làm trả trước" thì bỏ gắn phiếu khỏi đơn, tiền thành trả trước chung của khách |
| Nhóm tuổi nợ | Cấu hình được | Đọc từ `system_settings.aging_buckets` (mặc định [0, 30, 60, 90]); chưa có màn hình sửa |
| Thủ kho xem đơn bán | Thủ kho xuất hàng theo danh sách "Chờ xuất" | API cho người có `inventory.issue.post` xem đơn (theo kho được gán); menu "Đơn bán hàng" vẫn cần `sales.order.view`. Chưa có màn "Chờ xuất" riêng, lọc trạng thái Đã xác nhận trên danh sách đơn |
| Dựng lại sổ | Job nền cho kỳ đang mở | Thao tác đồng bộ trên màn hình Sổ nhật ký chung (một giao dịch), chưa có worker. Số bút toán sinh lại lấy theo tháng hiện tại nên có thể nhảy số |
| Giao thất bại, bút toán hàng về kho | Sự kiện SALE_GOODS_BACK (Nợ 1561 + 1562 / Có 157) | Bút toán đảo của bút toán xuất kho (đúng TK đã dùng lúc xuất); ánh xạ SALE_GOODS_BACK không dùng |
| Bút toán phiếu thu / chi | Sự kiện CASH_RECEIPT_CUSTOMER, CASH_PAYMENT_SUPPLIER, CASH_REFUND_CUSTOMER | TK Nợ / Có lấy thẳng trên phiếu (quỹ + TK đối ứng của loại thu chi, sửa được), không qua bảng ánh xạ; các ánh xạ CASH_* không dùng |
| Nhập kho khác | Không có trong bảng §11 | Thêm sự kiện STOCK_RECEIPT_OTHER (Nợ 1561 / Có 3381) và STOCK_ISSUE_OTHER_LANDED (Nợ 6418 / Có 1562); quy tắc mẫu "xuất dùng nội bộ" → Nợ 6428 |
| Giá trị nhập kho theo PO trên sổ cái | Bằng giá trị tồn | Nợ 1561 = giá trị từng dòng làm tròn đến đồng (khớp công nợ phải trả và hoá đơn NCC), còn giá trị tồn trên thẻ kho giữ 2 chữ số lẻ, nên TK 1561 có thể lệch giá trị tồn dưới 1 đồng mỗi dòng nhập có giá lẻ |
| Chi phí mua hàng: thanh toán | Ghi nợ phải trả hoặc chi tiền ngay | Mọi khoản đều ghi công nợ phải trả NCC dịch vụ (bắt buộc chọn NCC); "chi tiền ngay" = lập phiếu chi TK 331 cấn trừ vào phiếu chi phí mua (không tự lập phiếu chi). VAT chi phí mua ghi Nợ 1331 |
| Chi phí mua hàng: phiếu nhập gắn kèm, phần hàng đã xuất | Gắn phiếu nhập; phần hàng đã bán vào giá vốn | Chỉ gắn phiếu nhập theo PO đã ghi sổ còn hiệu lực. Phần "đã xuất" tính theo SL còn lại của lớp giá dòng nhập lúc ghi sổ (mọi lý do xuất: bán, xuất khác, huỷ, kiểm kê thiếu, trả NCC) và ghi hết Nợ 632. Hàng đang ở đơn đã xuất kho chưa giao (157) cũng tính là đã xuất. Đơn giá chi phí mua của lớp làm tròn 4 chữ số nên TK 1562 có thể lệch giá trị trên lớp giá dưới 1 đồng. Huỷ phiếu chỉ khi lớp giá chưa biến động từ lúc ghi sổ; khách trả lại hàng đã xuất trước khi có chi phí mua thì nhập về với chi phí mua 0 theo lớp tiêu thụ cũ. Chưa lọc theo phạm vi kho (phiếu kế toán) |
| Chi phí đơn hàng | ORDER_DIRECT_COST Nợ 6417 / 6418 / Có 331 (ĐVVC / sàn) / 111 / 112; trạng thái thanh toán, chứng từ đính kèm | Theo trả lời 08/12: mọi chi phí đơn vào 6417, VAT khấu trừ 1331; có đối tượng → Có 331 + công nợ phải trả, không có đối tượng → phiếu chi tự lập (Nợ 6417 cả VAT) kèm bút toán tách VAT Nợ 1331 / Có 6417. Trạng thái thanh toán tính từ công nợ khi xem (cột `payment_status` không dùng); chưa có đính kèm. Chi phí đã hạch toán không xoá cứng: huỷ (CANCELLED) + bút toán đảo; sửa = huỷ + ghi mới (dòng mới, số id mới). Chi phí do phiếu đối soát COD / sàn ghi chỉ gỡ bằng cách huỷ phiếu đối soát. Bút toán chi phí đơn chưa mở được đơn từ Sổ NKC (nguồn là dòng chi phí). Lãi gộp / lãi ròng chỉ tính khi đơn Đã giao / Hoàn tất; DT thuần gồm phí ship thu khách, trừ hàng trả / đổi lại theo phiếu đã hoàn tất |
| Sổ cái: TK đối ứng | Từng cặp Nợ / Có | Bút toán chỉ lưu dòng theo TK và bên (không lưu cặp), nên TK đối ứng = mọi TK bên kia của bút toán. Bút toán gộp nhiều cặp (đơn đã giao: 131 / 5111, 33311 và 632 / 157) liệt kê đủ các TK bên kia, vd dòng Có 157 hiện "131, 632" |
| Bảng cân đối phát sinh: số dư đầu kỳ, TK lưỡng tính | Số dư đầu kỳ TK; TK 131 / 331 trình bày cả dư Nợ và dư Có theo đối tượng | Số dư đầu kỳ = luỹ kế bút toán trước ngày bắt đầu (chưa có số dư đầu kỳ TK, P2). Mỗi TK chỉ hiện số dư ròng (Nợ − Có) ở một bên, kể cả TK lưỡng tính |
| Số dư đầu của quỹ, công nợ đầu kỳ | Vào sổ cái qua số dư đầu kỳ TK | Chưa vào sổ cái (số dư đầu kỳ TK là P2) nên TK 111/131/331 chỉ khớp sổ quỹ / công nợ khi không có số dư đầu |
| Chiều phân tích trên dòng bút toán | Đối tượng, bộ phận, kênh, SKU | Có đối tượng (chỉ trên TK theo dõi đối tượng) và kênh bán (bút toán đơn bán); chưa ghi bộ phận, SKU |
| Giá trị dòng chuyển kho trên thẻ kho | Không nêu | Xuất / nhận chuyển ghi giá trị theo đơn giá bình quân hiện tại của SKU (chỉ để theo dõi theo kho); giá vốn và lớp giá chung toàn công ty không đổi. Phần thiếu tính giá vốn theo phương pháp của kỳ |
| Hàng serial thiếu khi nhận chuyển kho | Ghi thiếu chờ xử lý | Hàng serial phải nhận đủ; chưa chọn được serial bị thiếu |
| Thông báo chênh lệch chuyển kho | Thông báo quản lý | Chưa có (chờ thông báo trong app); phiếu hiện nhãn "Thiếu hàng" trên danh sách |
| Cách xử lý hàng lỗi | Trả NCC / Sửa xong / Thanh lý / Huỷ | Có Ghi nhận lỗi (`MARK_DEFECTIVE`, Tốt → Lỗi), Sửa xong, Huỷ; Thanh lý và Trả NCC chưa có. Duyệt huỷ: ai có `inventory.damage.approve` đều duyệt được (không dùng `approval_rules`) |
| Kiểm kê: người đếm, quét barcode | Chọn người đếm khi tạo phiếu; nhập / quét SL trên máy tính bảng | Không phân công người đếm trên phiếu: ai có `inventory.count.update` đều nhập được, mỗi dòng ghi người đếm cuối; chưa có quét barcode (P2). SL đếm theo ĐVT cơ sở |
| Kiểm kê hàng serial | Đếm theo serial | Đếm theo số lượng; serial lệch thì chặn duyệt (`COUNT_SERIAL_DIFF`), xử lý bằng phiếu nhập / xuất khác chọn đúng serial rồi đếm lại |
| Kiểm kê: phiếu điều chỉnh | Một phiếu điều chỉnh (ADJUST) tăng / giảm | Hai phiếu: phiếu nhập thừa và phiếu xuất thiếu, gốc COUNT (`stock_counts.surplus_document_id`, `adjustment_document_id`); hàng thừa nhập theo đơn giá bình quân hiện tại của SKU. Dòng mới chỉ nhận lô đã có (lô mới nhập bằng phiếu nhập khác) |
| Dòng phiếu hàng lỗi | Không nêu ĐVT | Số lượng theo ĐVT cơ sở (bảng `damage_report_lines` không có cột ĐVT); thêm cột `serial_nos` |
| Khách trả hàng: đơn gốc | Đơn đã xuất | Chỉ đơn Đã giao / Hoàn tất (doanh thu đã ghi nhận); đơn đang vận chuyển dùng luồng giao thất bại → nhập hoàn kho. Trạng thái phiếu: Nháp → Đã xác nhận → Hoàn tất (gộp bước "Đã nhập kho" vào Hoàn tất). Phí ship không hoàn. Bên phải trả ghi Có công nợ luôn là khách hàng của đơn (kể cả đơn COD / sàn) |
| Khách trả hàng: nhập lại kho | Phiếu nhập hoàn, giá vốn = giá vốn lúc xuất | Trả hàng về đúng các lớp giá đã tiêu thụ khi xuất (phần đã hoàn ghi thành dòng tiêu thụ âm của dòng xuất), giá trị theo giá vốn đơn vị lúc xuất; nhờ vậy hàng lỗi khách trả vẫn trả NCC được theo lớp nhập gốc |
| Khách đổi hàng: trạng thái phiếu | Nháp → Đã xác nhận → Đã nhập/xuất kho → Đang giao → Hoàn tất | Nháp → Đã xác nhận (tạo đơn giao đổi) → Hoàn tất (đã nhận hàng về). Phần giao hàng mới theo dõi trên đơn giao đổi (đơn bán thường), phiếu hiện trạng thái đơn đó; phiếu có thể Hoàn tất trước khi đơn giao đổi được giao |
| Khách đổi hàng: đơn giao đổi | Hàng mới giá theo bảng giá hiện hành, đi qua giao vận | Đơn tự tạo khi xác nhận, đã giữ hàng, không qua quy tắc duyệt; không chiết khấu, không phí ship; người nhận, ĐVVC, kênh, kho, NV theo đơn gốc (mở lại đơn về Nháp để sửa); đơn gốc COD → COD bằng phần chênh lệch, đơn gốc sàn / trực tiếp → khách trả trực tiếp |
| Khách đổi hàng: tiền | Chênh lệch > 0 thu thêm, < 0 hoàn lại / giảm nợ | Giá trị hàng nhận về cấn trừ vào đơn giao đổi tới tổng đơn; chỉ phần dư mới hoàn tiền / trừ công nợ và cộng vào `returned_amount` của đơn gốc (đơn gốc vẫn phải thu đủ phần đã chuyển sang đơn đổi). Đơn giao đổi bị huỷ sau khi đã nhận hàng về thì phần cấn trừ thành tiền khách trả trước |
| Trả hàng NCC: lớp giá | Giá vốn của lô / lớp nhập gốc | Lấy đúng lớp giá của dòng nhập gốc; hàng thường (không lô) mà lớp đó đã bị xuất hết theo FIFO thì chặn trả (`RETURN_LAYER_SHORT`). Gốc chỉ là phiếu nhập theo PO (không trả theo phiếu nhập khác). NCC hoàn tiền không tự lập phiếu thu: để mở khoản giảm phải trả, lập phiếu thu cấn trừ sau |
| Nhận vượt số lượng PO | % cấu hình | `purchase.over_receipt_percent` là số % hoặc `null` = không giới hạn (đang đặt `null` theo chủ dự án 08/12) |
| Đối soát COD / sàn: công nợ | Phiếu thu cấn trừ vào phiếu đối soát (Nợ 112 / Có 131 đối tác) | Xác nhận phiếu ghi hai dòng công nợ của đối tác loại COD_SETTLEMENT: bên Có = tổng đã thu hộ (cấn trừ ngay vào khoản phải thu của từng đơn), bên Nợ = tổng thực nhận (khoản phiếu thu cấn trừ). Số dư công nợ đối tác giảm đúng bằng phí, khớp bút toán Nợ 6417 / Có 131 |
| Đối soát COD / sàn: phí | Nợ 641x / Có 131; phí thành chi phí đơn hàng | Mọi loại phí vào 6417 (ánh xạ COD_SETTLEMENT_FEES), không tách VAT (phí trên bảng kê đã gồm VAT). Chi phí đơn ghi theo loại Phí vận chuyển thực trả / Phí thu hộ COD / Phí sàn / Chi phí khác, VAT 0, gắn dòng đối soát; một bút toán cho cả phiếu (không chia theo kênh) |
| Đối soát COD / sàn: dòng lệch | So số đối tác thu với số phải thu, cảnh báo dòng lệch, ghi chú lý do | Số đã thu hộ không được lớn hơn số còn phải thu của đơn với đối tác; thu thiếu bắt buộc ghi lý do, phần thiếu vẫn là công nợ của đối tác trên đơn (đưa vào phiếu đối soát sau hoặc thu bằng phiếu thu gắn đơn). Không có trạng thái riêng cho đơn "đã đối soát": đơn hết phải thu thì không thêm được nữa |
| Đối soát COD / sàn: đơn Hoàn tất | Đơn thu đủ → Hoàn tất (với đơn COD / sàn: khi đối soát xong) | Số đã thu hộ trên dòng chỉ tính vào số đã thu của đơn khi phiếu Đã nhận tiền (phiếu thu cấn trừ đủ thực nhận); nhận một phần thì đơn chưa Hoàn tất. Phiếu có thực nhận 0 chuyển Đã nhận tiền ngay khi xác nhận |
| Báo cáo Lãi lỗ: nguồn số liệu, chi tiết | Chi phí đơn hàng, chi phí vận hành theo danh mục / bộ phận; theo kênh / SP sau phân bổ | Đọc từ bút toán đã ghi sổ theo nhóm TK (511, 521, 632, 641, 642, 515, 635, 711, 811) để khớp Bảng CĐPS; chi phí đơn hàng nằm trong 6417 cùng các chi phí bán hàng khác (chưa tách dòng riêng); chưa có lọc kênh / SP / bộ phận, so sánh kỳ trước, xuất Excel. Bỏ bút toán có dòng TK 911 (kết chuyển, chuẩn bị cho đóng kỳ). Lãi lỗ không lọc theo phạm vi dữ liệu (báo cáo toàn công ty, cần `report.profit.view`) |
| Báo cáo Tổng quan | Doanh thu thuần, lãi gộp… với so sánh kỳ, lọc kho / kênh / NV | Doanh thu thuần / lãi gộp theo sổ (toàn công ty); số đơn, tỷ lệ huỷ / trả theo đơn bán và phạm vi dữ liệu; số dư quỹ, công nợ, giá trị tồn, cảnh báo là số hiện tại (không theo kỳ chọn). Mỗi khối chỉ trả khi người xem có quyền của module đó. Chưa có so sánh kỳ trước, bộ lọc kho / kênh / NV, biểu đồ |
| Đối soát COD / sàn: nhập liệu, huỷ | Thêm đơn bằng mã đơn / mã vận đơn hoặc import Excel; đính kèm bảng kê gốc | Thêm đơn theo mã đơn / mã vận đơn hoặc hàng loạt theo khoảng ngày giao; chưa có import Excel (chờ mẫu bảng kê) và chưa gắn file bảng kê (`cod_settlements.file_id` chưa dùng). Huỷ phiếu đã xác nhận chỉ khi chưa có phiếu thu cấn trừ (huỷ phiếu thu trước). Chưa lọc theo phạm vi kho (phiếu kế toán) |

Cần chọn một phía cho từng dòng: sửa đặc tả theo mã, hoặc sửa mã theo đặc tả.
