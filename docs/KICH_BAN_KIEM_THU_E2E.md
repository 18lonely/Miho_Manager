# Kịch bản kiểm thử giao diện end-to-end (bấm thật)

Tài liệu này dùng để kiểm thử thủ công trên giao diện Miho Manager: người kiểm thử bấm thật từng nút, theo đúng thứ tự nghiệp vụ, và đối chiếu kết quả. Tài liệu bao phủ mọi màn hình đang chạy (không gồm các mục còn trỏ tới `Placeholder`, chỉ kiểm tra rằng chúng hiện "Sắp có").

Danh sách nút được lấy từ mã nguồn `frontend/src` tại thời điểm viết. Khi thêm hoặc đổi nút, cập nhật bảng tương ứng.

---

## 0. Chuẩn bị

### 0.1 Môi trường

- **Không chạy trên CSDL thật.** Nhiều thao tác ghi sổ chỉ huỷ được bằng chứng từ đảo, đóng kỳ sinh bút toán kết chuyển. Dùng một stack docker riêng (CSDL trống), hoặc khôi phục bản sao lưu vào CSDL thử.
- Stack: `cd deploy; docker compose up -d --build`, mở `http://localhost:8080` (hoặc `npm run dev` ở cổng 5173).
- Trình duyệt: Chrome bản mới, cửa sổ ≥ 1440px cho phần desktop; DevTools chế độ thiết bị (iPhone 14, 390px) cho phần mobile ở mục 13.
- Mở DevTools tab Console và Network trong suốt quá trình: mọi lỗi đỏ ở Console hoặc phản hồi 5xx đều ghi là **lỗi**, kể cả khi giao diện trông bình thường.

### 0.2 Tài khoản kiểm thử

| Tài khoản | Vai trò | Phạm vi | Dùng cho |
|---|---|---|---|
| `admin` | ADMIN | Toàn bộ | Gần như mọi kịch bản |
| `e2e.kho` | Vai trò `E2E_KHO` (tạo ở TC-ROLE-02) | Theo kho, chỉ `E2E-KA` | Kiểm tra phân quyền & phạm vi kho (mục 12) |
| `e2e.duyet` | Vai trò `E2E_DUYET` | Toàn bộ | Duyệt bút toán tay, đơn bán cần duyệt (người duyệt khác người lập) |

### 0.3 Dữ liệu kiểm thử

Mọi mã do người kiểm thử tạo đều có tiền tố `E2E-` để dễ lọc và dọn. Số liệu chuẩn dùng trong kịch bản (thuế suất **0%** để dễ đối chiếu):

| Đối tượng | Mã | Ghi chú |
|---|---|---|
| Kho | `E2E-KA`, `E2E-KB` | Kho A có vị trí `A-01`, `A-02` |
| ĐVT | `E2E-CAI` (Cái), `E2E-HOP` (Hộp) | 1 Hộp = 10 Cái |
| Danh mục SP | `E2E-DM` → con `E2E-DM-CON` | |
| SP thường | `E2E-SP1` | Theo dõi: Không; 2 biến thể Màu = Đỏ / Xanh |
| SP lô | `E2E-SP2` | Theo dõi: Lô + hạn dùng |
| SP serial | `E2E-SP3` | Theo dõi: Serial / IMEI |
| Khách hàng | `E2E-KH1` (hạn mức nợ 1.000.000), `E2E-KH2` | |
| NCC | `E2E-NCC1` (hàng hoá), `E2E-NCC2` (dịch vụ vận chuyển) | |
| ĐVVC / sàn | `E2E-GHN` | |
| Quỹ | `E2E-TM` (Tiền mặt, TK 1111, số dư đầu 10.000.000), `E2E-NH` (Ngân hàng, TK 1121) | |

### 0.4 Cách ghi kết quả

Mỗi bảng có cột **KQ**: điền `Đạt`, `Lỗi` (kèm mã lỗi / ảnh chụp / request id trong Network), hoặc `Bỏ qua` (ghi lý do). Mã kịch bản dạng `TC-<NHÓM>-<số>`.

### 0.5 Kiểm tra chung áp dụng cho MỌI nút ghi dữ liệu

Không lặp lại ở từng dòng, nhưng phải để ý ở mọi thao tác:

1. Nút hiện trạng thái đang tải (spinner) và không bấm lại được khi đang gửi.
2. Thành công: có thông báo xanh đúng nội dung; danh sách tự cập nhật mà không cần F5.
3. Bấm nhanh 2 lần liên tiếp vào nút tạo / ghi sổ: chỉ sinh **một** chứng từ (Idempotency-Key).
4. Form thiếu trường bắt buộc: báo lỗi dưới trường, không gửi request.
5. Đóng popup khi form đang sửa dở: hỏi xác nhận "Đóng luôn".
6. Lỗi nghiệp vụ (422) hiện thông báo tiếng Việt dễ hiểu, không hiện JSON thô.
7. Sau mỗi thao tác ghi, mục **Hệ thống → Nhật ký HĐ** có dòng tương ứng (kiểm tra ngẫu nhiên, và bắt buộc ở TC-ACT).
8. Chứng từ ghi sổ có bút toán: số chứng từ xuất hiện ở **Kế toán → Sổ NKC**, bấm vào số chứng từ mở đúng chứng từ gốc.

---

## 1. Khung ứng dụng (dùng chung)

### 1.1 Đăng nhập, quên mật khẩu, đổi mật khẩu

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-AUTH-01 | Mở `/login`, bấm **Đăng nhập** khi để trống | Báo "Nhập tên đăng nhập", "Nhập mật khẩu" | |
| TC-AUTH-02 | Nhập sai mật khẩu, bấm **Đăng nhập** | Thông báo lỗi; Nhật ký HĐ ghi `Đăng nhập sai` | |
| TC-AUTH-03 | Sai mật khẩu liên tiếp đến ngưỡng | Tài khoản bị khoá tạm / rate limit, thông báo rõ ràng | |
| TC-AUTH-04 | Bấm nút đổi giao diện sáng / tối ở trang đăng nhập | Đổi theme ngay, F5 vẫn giữ | |
| TC-AUTH-05 | Bấm **Quên mật khẩu?** → nhập tên đăng nhập + ghi chú → **Gửi yêu cầu** | Hiện thông điệp đã gửi, nút đổi thành **Đóng**; admin nhận thông báo ở chuông | |
| TC-AUTH-06 | Đăng nhập đúng bằng `admin` | Vào trang Tổng quan | |
| TC-AUTH-07 | Đăng nhập tài khoản mới tạo (bắt buộc đổi MK) | Bị đưa tới `/change-password`; mọi trang khác chặn cho tới khi đổi | |
| TC-AUTH-08 | Ở Đổi mật khẩu: mật khẩu mới không khớp ô nhập lại → **Đổi mật khẩu** | Báo không khớp | |
| TC-AUTH-09 | Mật khẩu mới không đạt chính sách (ngắn, thiếu chữ số…) | Báo lỗi theo chính sách ở Cấu hình | |
| TC-AUTH-10 | Đổi mật khẩu hợp lệ | "Đã đổi mật khẩu"; Nhật ký ghi `Đổi mật khẩu` | |
| TC-AUTH-11 | Ở trang Đổi mật khẩu (không bắt buộc), bấm nút quay lại | Quay về trang trước | |
| TC-AUTH-12 | Menu tài khoản (avatar) → **Đổi mật khẩu** | Mở popup đổi mật khẩu | |
| TC-AUTH-13 | Menu tài khoản → **Đăng xuất** | Về `/login`; nút Back của trình duyệt không vào lại được | |
| TC-AUTH-14 | Để tab mở quá hạn access token rồi bấm một nút bất kỳ | Tự làm mới token, thao tác vẫn chạy, không bị đá ra | |

### 1.2 Điều hướng, tìm nhanh, thông báo

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-NAV-01 | Bấm logo / **Trang chủ** | Về Tổng quan | |
| TC-NAV-02 | Bấm lần lượt từng phân hệ trên thanh trên (Bán hàng, Đối tác, Mua hàng, Sản phẩm, Kho vận, Tài chính, Kế toán, Báo cáo, Hệ thống) | Mở tab đầu tiên của phân hệ; thanh menu cấp 2 hiện đúng các tab | |
| TC-NAV-03 | Bấm từng tab menu cấp 2 của mọi phân hệ (danh sách ở mục 14) | Mỗi trang mở không lỗi, tiêu đề đúng | |
| TC-NAV-04 | Bấm mọi tab của phân hệ Hệ thống, gồm Mẫu in và Nhật ký KT | Mở đúng màn, không còn trang "Sắp có" | |
| TC-NAV-05 | Bấm nút **Thu gọn chỉ hiện icon** / **Mở rộng hiện tên mục** ở thanh trên và menu cấp 2 | Chuyển chế độ, F5 vẫn giữ | |
| TC-NAV-06 | Bấm **Thu gọn lên viền trên**, **Thu gọn vào viền trái**, **Thu gọn vào viền phải** | Thanh tương ứng ẩn vào mép; bấm / rê vào mép để mở lại | |
| TC-NAV-07 | Bấm **Tìm nhanh** (hoặc `Ctrl K`) → gõ "kiem ke" → mũi tên xuống → `Enter` | Mở trang Kiểm kê; `Esc` đóng palette | |
| TC-NAV-08 | Bấm nút đổi giao diện sáng / tối ở thanh tiện ích | Đổi theme mọi trang | |
| TC-NAV-09 | Gõ tay URL của trang không có quyền (bằng `e2e.kho`, ví dụ `/admin/users`) | Hiện "Không có quyền", không lộ dữ liệu | |
| TC-NAV-10 | Gõ URL không tồn tại `/abc` | Trang Placeholder, không trắng màn hình | |
| TC-NTF-01 | Bấm **chuông thông báo** | Mở danh sách; số chưa đọc đúng | |
| TC-NTF-02 | Bấm một thông báo | Chuyển tới chứng từ liên quan, thông báo thành đã đọc | |
| TC-NTF-03 | Bấm **Đánh dấu đã đọc tất cả** | Badge về 0, nút bị vô hiệu | |
| TC-NTF-04 | Bấm **Xem thêm** (khi > 1 trang) | Nạp tiếp trang sau | |
| TC-NTF-05 | Mở 2 trình duyệt (admin và user khác); user khác thực hiện thao tác sinh thông báo (gửi duyệt bút toán tay) | Chuông admin cập nhật realtime, không cần F5 | |

### 1.3 Bảng danh sách và bộ lọc (kiểm trên một trang, ví dụ Sản phẩm, rồi kiểm nhanh các trang khác)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-TBL-01 | Gõ từ khoá vào ô **Tìm theo mã, tên…**, bấm biểu tượng tìm / Enter | Lọc đúng; tìm không dấu vẫn ra kết quả có dấu | |
| TC-TBL-02 | Chọn từng bộ lọc (trạng thái, kho, khoảng ngày…) | Lọc đúng, số bản ghi ở phân trang đúng | |
| TC-TBL-03 | Bấm **Tải lại** | Gọi lại API, giữ bộ lọc | |
| TC-TBL-04 | Bấm **Cài đặt cột** → ẩn 1 cột, **Di chuyển lên / xuống**, đặt **Ghim trái / Ghim phải**, đổi mật độ **Gọn / Vừa / Rộng** | Bảng áp ngay; F5 và đăng nhập lại vẫn giữ | |
| TC-TBL-05 | Kéo mép tiêu đề cột để đổi độ rộng | Độ rộng được lưu | |
| TC-TBL-06 | Trong Cài đặt cột bấm **Về mặc định** | Về cấu hình gốc | |
| TC-TBL-07 | Bấm sang trang 2, đổi số dòng / trang | Đúng dữ liệu | |
| TC-TBL-08 | Bấm tiêu đề cột có sắp xếp | Sắp xếp tăng / giảm đúng | |
| TC-TBL-09 | Bảng có dòng tổng (Chi phí HĐ, Phải thu…) | Dòng tổng khớp tổng các dòng theo bộ lọc | |
| TC-TBL-10 | Ở trang có cuộn kiểu **Trước / Sau** (Sổ quỹ, Thẻ kho, Sổ cái, Nhật ký HĐ, sổ chi tiết công nợ) | Bấm **Sau** rồi **Trước** quay đúng trang cũ; hết dữ liệu thì nút bị vô hiệu | |
| TC-TBL-11 | Bấm **Sao chép** (CopyButton) cạnh mã chứng từ nếu có | Dán ra đúng mã; tooltip "Đã sao chép" | |

---

## 2. Hệ thống (làm trước để có dữ liệu nền)

### 2.1 Cấu hình (`/admin/settings`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-SET-01 | Thẻ **Thông tin công ty**: nhập tên, MST, điện thoại, địa chỉ, email → **Tải logo** (file PNG) → **Lưu** | "Đã lưu cấu hình"; logo hiện; dùng khi in phiếu | |
| TC-SET-02 | **Bỏ logo** → **Lưu** | Logo mất | |
| TC-SET-03 | **Tải logo** bằng file > 10 MB / file `.exe` đổi đuôi `.png` | Bị từ chối, thông báo rõ | |
| TC-SET-04 | **Phương pháp giá vốn**: chọn FIFO → **Lưu** (ghi lại để tính kỳ vọng giá vốn ở mục 7–8) | Lưu được | |
| TC-SET-05 | **Nhập kho theo đơn mua**: % nhận vượt = 10 → **Lưu** | Lưu được (dùng ở TC-PO-09) | |
| TC-SET-06 | **Ngưỡng duyệt đơn bán**: Chiết khấu vượt 20%, Tổng đơn trên 5.000.000, bật **vượt hạn mức công nợ**, bật **Giá bán dưới giá vốn** → **Lưu** | Lưu được (dùng ở TC-SO-05) | |
| TC-SET-07 | **Nhóm tuổi nợ**: nhập `0, 30, 60, 90` → **Lưu**; thử `30, 0` | Hợp lệ lưu được; sai thứ tự bị báo lỗi | |
| TC-SET-08 | **Chính sách mật khẩu**: độ dài 8, bật chữ hoa / chữ số → **Lưu** | Áp dụng ở TC-AUTH-09 | |
| TC-SET-09 | **Giới hạn tần suất**: đổi một ngưỡng → **Lưu** | Có hiệu lực trong ≤ 60 giây (header `X-RateLimit-Limit` đổi) | |

### 2.2 Danh mục nền (`/admin/channels`, `/admin/carriers`, `/admin/units`, `/admin/tax-rates`, `/admin/expense-categories`, `/admin/departments`) và Kho & vị trí

Áp dụng cùng một bộ thao tác cho mỗi danh mục (dùng chung `CatalogPage`):

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-CAT-01 | Bấm từng tab danh mục: Kênh bán, ĐVVC, Đơn vị tính, Thuế suất, DM chi phí, Phòng ban | Mỗi tab hiện đúng danh sách | |
| TC-CAT-02 | **Thêm** → điền form → **Lưu** (tạo ĐVT `E2E-CAI`, `E2E-HOP`; thuế 0%; kênh `E2E-KENH`; ĐVVC `E2E-GHN`; DM chi phí `E2E-CP`; phòng ban `E2E-PB`) | "Đã lưu", dòng mới xuất hiện | |
| TC-CAT-03 | **Thêm** trùng mã đã có | Báo trùng (409), không tạo | |
| TC-CAT-04 | Bấm biểu tượng **Sửa** một dòng → đổi tên → **Lưu** | Tên mới hiển thị | |
| TC-CAT-05 | Lọc **Đang dùng / Ngừng dùng**; tắt công tắc đang dùng một bản ghi | Bản ghi ngừng dùng không còn trong ô chọn ở form chứng từ | |
| TC-CAT-06 | Bấm **Xoá** (thùng rác) → **Xoá** bản ghi chưa dùng | "Đã xoá" | |
| TC-CAT-07 | **Xoá** bản ghi đã được chứng từ dùng (làm lại sau mục 8) | Bị chặn, thông báo rõ | |
| TC-WH-01 | `/inventory/warehouses` → **Thêm** kho `E2E-KA`, `E2E-KB` | Tạo được | |
| TC-WH-02 | Bấm mở rộng dòng kho `E2E-KA` → **Thêm** vị trí `A-01`, `A-02`; sửa, xoá một vị trí thử | Vị trí thuộc đúng kho; mã vị trí trùng trong cùng kho bị chặn | |
| TC-PCAT-01 | `/products/categories` → **Thêm** `E2E-DM`, rồi `E2E-DM-CON` chọn cha `E2E-DM` | Hiện dạng cây | |

### 2.3 Lookup chung (`/admin/lookups`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-LKP-01 | Bấm từng **Loại danh mục** bên trái | Cột phải hiện giá trị của loại đó | |
| TC-LKP-02 | Loại hệ thống (có biểu tượng khoá) | Không có nút **Thêm giá trị**; sửa chỉ được tên và màu | |
| TC-LKP-03 | Loại cho phép thêm (ví dụ Lý do trả hàng, Nhãn đối tác, Thương hiệu) → **Thêm giá trị** → mã, tên, **Màu chữ**, **Màu nền**, thứ tự → **Lưu** | Tag hiện đúng màu | |
| TC-LKP-04 | Bấm **Sửa** (bút chì) → đổi tên → **Lưu** | Cập nhật | |
| TC-LKP-05 | Bấm **Xoá** → **Xoá** giá trị không phải hệ thống | "Đã xoá" | |
| TC-LKP-06 | Tạo các giá trị cần cho phần sau: Thương hiệu `E2E-BR`, Lý do nhập khác / xuất khác, Lý do huỷ đơn, Loại chi phí đơn hàng, Loại chi phí mua hàng, Lý do hàng lỗi (nếu chưa có) | Có sẵn ở các ô chọn | |

### 2.4 Vai trò & quyền (`/admin/roles`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-ROLE-01 | Bấm tên vai trò ADMIN | Mở chi tiết; vai trò hệ thống không có nút xoá | |
| TC-ROLE-02 | **Thêm vai trò** → mã `E2E_KHO`, tên, phạm vi **Theo kho được gán**, tích quyền: Kho vận (view / create / post các phiếu), Sản phẩm view → **Lưu** | "Đã lưu vai trò…" | |
| TC-ROLE-03 | **Thêm vai trò** `E2E_DUYET`, phạm vi **Toàn bộ dữ liệu**, quyền `accounting.journal.approve`, `sales.order.approve`, xem Kế toán, Bán hàng → **Lưu** | Tạo được | |
| TC-ROLE-04 | Trong form quyền: tích / bỏ cả một nhóm chức năng (mở / gập Collapse) | Tích nhóm tích hết quyền con | |
| TC-ROLE-05 | Sửa `E2E_KHO` bỏ một quyền khi `e2e.kho` đang đăng nhập | User đó mất nút tương ứng ngay ở lần thao tác tiếp theo (token cũ vô hiệu) | |
| TC-ROLE-06 | Bấm **Xoá** vai trò thử `E2E_TMP` (tạo trước) | "Đã xoá vai trò" | |

### 2.5 Người dùng (`/admin/users`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-USR-01 | **Thêm người dùng** `e2e.kho` → **Tải ảnh** đại diện → họ tên, MK ban đầu, email, phòng ban `E2E-PB`, vai trò `E2E_KHO`, kho `E2E-KA` → **Lưu** | "Đã lưu người dùng" | |
| TC-USR-02 | Tạo `e2e.duyet` (vai trò `E2E_DUYET`) | Tạo được | |
| TC-USR-03 | Thêm trùng tên đăng nhập | Báo trùng | |
| TC-USR-04 | Bấm tên người dùng / nhấp đúp dòng → sửa → **Bỏ ảnh** → **Lưu** | Cập nhật | |
| TC-USR-05 | Lọc **Hoạt động / Đã khoá** | Lọc đúng | |
| TC-USR-06 | Nút ba chấm → **Phiên đăng nhập** (khi `e2e.kho` đang đăng nhập ở trình duyệt khác) | Thấy phiên, IP, thiết bị | |
| TC-USR-07 | Trong Phiên đăng nhập bấm **Đăng xuất** (mọi phiên) → xác nhận | Trình duyệt kia bị đá về đăng nhập ở thao tác tiếp theo; **Đóng** đóng popup | |
| TC-USR-08 | Ba chấm → **Đặt lại mật khẩu** → nhập MK mới → **Đặt lại** | User phải đổi MK ở lần đăng nhập sau | |
| TC-USR-09 | Ba chấm → **Khoá tài khoản** → **Khoá** | Tag "Đã khoá"; user đó không đăng nhập được | |
| TC-USR-10 | Ba chấm → **Mở khoá** | Đăng nhập lại được | |
| TC-USR-11 | Ba chấm ở dòng của chính `admin` | Không có mục **Khoá tài khoản** | |

### 2.6 Quy tắc IP (`/monitor/ip-rules`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-IP-01 | **Thêm quy tắc** → IP `10.99.99.1`, loại **Chặn**, ghi chú → **Lưu** | "Đã lưu quy tắc IP" | |
| TC-IP-02 | Đổi loại sang **Tin cậy** | Hiện ô **Hạn mức (request / phút)** bắt buộc | |
| TC-IP-03 | Nhập CIDR sai (`10.0.0.1/40`) | Báo lỗi trường | |
| TC-IP-04 | Bấm IP / nhấp đúp để sửa → **Lưu**; bấm **Xoá** → **Xoá** | Cập nhật / xoá được | |
| TC-IP-05 | **Không** thêm quy tắc chặn IP của chính máy kiểm thử (sẽ tự khoá mình) | — | |

---

## 3. Sản phẩm (`/products/list`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PRD-01 | **Thêm sản phẩm** → tên `E2E SP1`, danh mục `E2E-DM-CON`, thương hiệu, ĐVT cơ sở `E2E-CAI`, theo dõi **Không theo dõi**, thuế bán / mua 0% | Form đủ trường | |
| TC-PRD-02 | **Thêm ĐVT quy đổi** → `E2E-HOP`, hệ số 10; thử thêm rồi bấm **Xoá dòng** | Thêm / xoá dòng được | |
| TC-PRD-03 | **Thêm thuộc tính** → Màu, giá trị Đỏ, Xanh | Bảng **Biến thể (SKU)** tự sinh 2 SKU | |
| TC-PRD-04 | Nhập SKU, barcode, giá niêm yết 150.000 cho từng biến thể; tắt công tắc một biến thể rồi bật lại | Giá trị giữ khi đổi qua lại | |
| TC-PRD-05 | **Thêm ảnh** (JPG có EXIF xoay) ×2; bấm xoá một ảnh | Ảnh hiển thị đúng chiều; ảnh đầu là ảnh chính | |
| TC-PRD-06 | **Lưu** | "Đã lưu sản phẩm"; mã tự sinh nếu bỏ trống | |
| TC-PRD-07 | Mở lại SP → bấm nút **Vị trí & tồn tối thiểu theo kho** (biểu tượng kho) của một SKU → đặt `E2E-KA` vị trí `A-01`, tồn tối thiểu 5 → **Lưu** | "Đã lưu"; dùng ở bộ lọc "Dưới tồn tối thiểu" | |
| TC-PRD-08 | Tạo `E2E SP2` theo dõi **Lô + hạn dùng**, nhập **Cảnh báo trước hạn dùng** 30 ngày | Lưu được | |
| TC-PRD-09 | Tạo `E2E SP3` theo dõi **Serial / IMEI** | Lưu được | |
| TC-PRD-10 | Lọc **Đang bán / Ngưng bán**, **Có ảnh / Chưa có ảnh**, danh mục | Lọc đúng | |
| TC-PRD-11 | Bấm mã SP mở chi tiết, sửa tên → **Lưu** | Cập nhật | |
| TC-PRD-12 | **Xoá** (thùng rác) một SP thử chưa phát sinh → **Xoá** | "Đã xoá sản phẩm" | |
| TC-PRD-13 | **Xoá** `E2E SP1` sau khi đã có chứng từ (làm sau mục 6) | Bị chặn: "Chỉ xoá được SP chưa phát sinh…" | |
| TC-IMP-01 | **Import Excel** → **Tải file mẫu** | Tải về file `.xlsx` | |
| TC-IMP-02 | Điền 3 dòng hợp lệ + 1 dòng lỗi (thiếu tên) → **Chọn file Excel** | Bảng kiểm tra hiện dòng lỗi; bật **Chỉ dòng lỗi** chỉ còn dòng lỗi; nút **Ghi dữ liệu** bị vô hiệu khi còn lỗi | |
| TC-IMP-03 | Sửa file, **Chọn file khác** → **Ghi N …** (nút đổi nhãn theo số dòng) | Thêm đúng 3 SP; **Đóng** | |

---

## 4. Đối tác (`/partners/customers`, `/partners/suppliers`, `/partners/collectors`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PTN-01 | Khách hàng → **Thêm khách hàng** → bỏ trống SĐT → **Lưu** | Báo "Nhập SĐT" | |
| TC-PTN-02 | Tạo `E2E-KH1`: SĐT, địa chỉ, loại KH, NV phụ trách, hạn mức nợ 1.000.000, số ngày nợ 30, nhãn → **Lưu** | "Đã lưu khách hàng" | |
| TC-PTN-03 | Bỏ hết vai trò đối tác trong form | Báo lỗi vai trò | |
| TC-PTN-04 | Tạo `E2E-KH2` | | |
| TC-PTN-05 | Nhà cung cấp → **Thêm nhà cung cấp** `E2E-NCC1` (nhóm NCC, số ngày nợ, số TK, ngân hàng), `E2E-NCC2` | Lưu được | |
| TC-PTN-06 | ĐVVC & sàn → **Thêm** `E2E-GHN` | Không có nút Import Excel ở tab này | |
| TC-PTN-07 | Bấm mã đối tác → mở **Chi tiết đối tác**: bấm lần lượt tab **Thông tin**, **Công nợ**, **Lịch sử đặt hàng** / **Lịch sử PO / nhập hàng**, **Đổi trả** / **Trả hàng NCC**, **Thanh toán**, **Nhật ký** | Mỗi tab tải không lỗi (kiểm lại sau khi có chứng từ ở mục 8) | |
| TC-PTN-08 | Trong chi tiết bấm **Sửa** | Mở form sửa | |
| TC-PTN-09 | Trong tab lịch sử, bấm mã đơn / PO / phiếu | Mở đúng chứng từ | |
| TC-PTN-10 | Lọc **Hoạt động / Ngưng**; đặt một đối tác ngưng | Đối tác ngưng không còn trong ô chọn chứng từ mới | |
| TC-PTN-11 | **Xoá** đối tác chưa phát sinh → **Xoá**; xoá `E2E-KH1` sau khi có đơn | Lần đầu xoá được; lần sau bị chặn | |
| TC-PTN-12 | **Import Excel** khách hàng và NCC (như TC-IMP-01..03) | Nhập đúng | |

---

## 5. Thiết lập tài chính – kế toán

### 5.1 Hệ thống tài khoản (`/accounting/accounts`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-ACC-01 | Mở trang | Cây TK theo TT99/2025 | |
| TC-ACC-02 | **Thêm TK con** ở dòng 111 → số hiệu `1119`, tên "E2E tiền mặt phụ", tính chất **Dư Nợ** → **Lưu** | "Đã lưu tài khoản"; nằm dưới 111 | |
| TC-ACC-03 | **Thêm TK cấp 1** trùng số hiệu có sẵn | Báo trùng | |
| TC-ACC-04 | **Sửa** TK vừa tạo, bật **Theo dõi đối tượng**, tắt **Đang sử dụng** → **Lưu** | Cập nhật | |
| TC-ACC-05 | **Xoá** TK vừa tạo → **Xoá** | "Đã xoá"; TK hệ thống không có nút Xoá | |

### 5.2 Định khoản tự động (`/accounting/mappings`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-MAP-01 | Bật / tắt **Chỉ nghiệp vụ đang hạch toán tự động** | Danh sách thay đổi | |
| TC-MAP-02 | **Thêm quy tắc** → nghiệp vụ, TK Nợ, TK Có, điều kiện kho `E2E-KB`, ưu tiên 10 → **Lưu** | Thông báo nhắc bấm "Dựng lại sổ" | |
| TC-MAP-03 | **Sửa** quy tắc → **Lưu**; **Xoá** → **Xoá** | Cập nhật / xoá được. Xoá quy tắc thử để không ảnh hưởng số liệu phần sau | |

### 5.3 Tài khoản quỹ (`/cash/accounts`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-CA-01 | **Thêm quỹ** `E2E-TM`: loại **Tiền mặt**, TK 1111, thủ quỹ, số dư đầu 10.000.000, ngày số dư đầu = ngày đầu tháng, **Quỹ mặc định** → **Lưu** | Lưu được | |
| TC-CA-02 | **Thêm quỹ** `E2E-NH` loại **Ngân hàng** | Hiện thêm ô ngân hàng, chi nhánh, số TK, chủ TK | |
| TC-CA-03 | Bấm mã quỹ / nhấp đúp → sửa → **Lưu** | Cập nhật | |
| TC-CA-04 | **Xoá** một quỹ thử → **Xoá**; xoá `E2E-TM` sau khi có phiếu | Lần sau bị chặn | |

### 5.4 Công nợ đầu kỳ (`/debts/receivable`, `/debts/payable`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-DO-01 | Phải thu → **Nhập số dư đầu kỳ** → đối tác `E2E-KH2`, số dư 200.000, ngày, hạn → **Lưu** | "Đã nhập số dư đầu kỳ"; dòng KH2 dư nợ 200.000 | |
| TC-DO-02 | Phải trả → nhập số dư đầu `E2E-NCC1` 300.000 | Dư có 300.000 | |
| TC-DO-03 | **Import số dư đầu kỳ** (phải thu) → tải mẫu, nhập file | Nhập đúng | |
| TC-DO-04 | Bấm mã KH2 → sổ chi tiết → dòng OPENING bấm **Xoá** → **Xoá** → nhập lại như TC-DO-01 | Xoá và nhập lại được | |

### 5.5 Số dư đầu kỳ tài khoản (`/accounting/opening`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-OB-01 | **Lấy từ sổ quỹ & công nợ đầu kỳ** | Điền các dòng 1111 / 131 / 331 khớp số ở 5.3–5.4; nếu đã có dòng thì hỏi **Thay** | |
| TC-OB-02 | **Thêm dòng** → TK 4111 bên Có để cân → bấm xoá một dòng thừa | Tổng Nợ = Tổng Có | |
| TC-OB-03 | **Lưu** khi lệch Nợ / Có | Báo lỗi lệch | |
| TC-OB-04 | **Lưu** khi cân | Hiện số bút toán, kỳ, người lập | |
| TC-OB-05 | **Xoá** → **Xoá** rồi lưu lại | Xoá toàn bộ và lưu lại được | |

---

## 6. Mua hàng

### 6.1 Đơn mua PO (`/purchase/orders`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PO-01 | **Tạo đơn mua** → NCC `E2E-NCC1`, kho `E2E-KA`, ngày đặt, dự kiến nhận, NV mua hàng, điều khoản | Form đúng | |
| TC-PO-02 | **Thêm dòng** ×3: SP1-Đỏ 10 Cái × 100.000; SP2 20 Cái × 50.000; SP3 2 Cái × 1.000.000; thử đổi ĐVT sang Hộp ở một dòng rồi đổi lại; xoá thử một dòng | Tạm tính, chiết khấu toàn đơn, thuế, tổng tính lại ngay | |
| TC-PO-03 | **Lưu** | "Đã lưu đơn mua", trạng thái Nháp | |
| TC-PO-04 | **Lưu & gửi duyệt** | Trạng thái Chờ duyệt, hiện cảnh báo chờ duyệt | |
| TC-PO-05 | **Trả về nháp** | Về Nháp | |
| TC-PO-06 | **Duyệt** → **Duyệt** | Trạng thái Đã duyệt; hiện nút **Nhập kho** | |
| TC-PO-07 | **In** | Mở bản in PO có logo / thông tin công ty | |
| TC-PO-08 | Bấm tên NCC trong chi tiết | Mở chi tiết đối tác | |
| TC-PO-09 | **Nhập kho** → nhận SP1 6 cái (thiếu 4), SP2 20 cái lô `L01` NSX / HSD, SP3 2 serial `SN001`, `SN002`, số HĐ NCC → **Ghi sổ phiếu nhập** → **Ghi sổ** | "Đã nhập kho theo đơn mua"; đơn thành Nhận một phần; bảng phiếu nhập có 1 phiếu Đã ghi sổ | |
| TC-PO-10 | **Nhập kho** lần 2 SP1 nhận 5 cái (vượt 1 = 10%) | Cho phép (ngưỡng TC-SET-05); nhập 6 cái thì bị chặn | |
| TC-PO-11 | Ở bảng phiếu nhập bấm **Huỷ phiếu** của phiếu lần 2 → **Huỷ phiếu** | Tồn kho và công nợ NCC đảo lại; phiếu Đã huỷ | |
| TC-PO-12 | Nhập lại SP1 4 cái → đơn Đã nhận đủ | Trạng thái Đã nhận | |
| TC-PO-13 | **Đóng đơn** → **Đóng đơn** | Trạng thái Đã đóng; hết nút Nhập kho và Huỷ phiếu nhập | |
| TC-PO-14 | Tạo PO thử → **Xoá nháp** → **Xoá** | Đơn biến mất | |
| TC-PO-15 | Tạo PO thử → duyệt → **Huỷ đơn** → **Huỷ đơn** | Trạng thái Đã huỷ | |
| TC-PO-16 | Kiểm tra: Phải trả `E2E-NCC1` tăng đúng tổng giá trị đã nhập (6×100k + 20×50k + 2×1.000k + 4×100k = 4.000.000) cộng số dư đầu 300.000 | Khớp | |

### 6.2 Chi phí mua hàng (`/purchase/landed-costs`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-LC-01 | **Tạo phiếu** → ngày, tiêu thức **Theo số lượng**, chọn phiếu nhập SP1 lần 1 (6 cái), **Thêm khoản**: loại chi phí vận chuyển, NCC dịch vụ `E2E-NCC2`, 60.000 | Bảng phân bổ: 10.000 / cái | |
| TC-LC-02 | Đổi sang **Theo giá trị** | Bảng phân bổ tính lại | |
| TC-LC-03 | **Lưu nháp** → **Xoá nháp** một phiếu thử | Được | |
| TC-LC-04 | **Lưu & ghi sổ** → **Ghi sổ** | Đã ghi sổ; bút toán hiện; phải trả `E2E-NCC2` +60.000; giá vốn SP1 lô đó thành 110.000 | |
| TC-LC-05 | **Huỷ phiếu** → nhập lý do → **Huỷ phiếu**; sau đó tạo và ghi sổ lại | Huỷ được (nút xác nhận bị khoá khi lý do trống) | |
| TC-LC-06 | Lọc **Nháp / Đã ghi sổ / Đã huỷ** | Lọc đúng | |

### 6.3 Trả hàng NCC (`/purchase/returns`) — làm sau mục 6.1

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PR-01 | **Tạo phiếu trả** → **Phiếu nhập gốc** = phiếu nhập lần 1, trả SP2 2 cái lô `L01`, hình thức **Trừ công nợ phải trả**, lý do | Giá trị trả ước tính = 2 × 50.000 | |
| TC-PR-02 | **Lưu nháp** → **Lưu & xác nhận** | Trạng thái Đã xác nhận | |
| TC-PR-03 | **Xuất trả & hoàn tất** → **Hoàn tất** | Phiếu xuất kho sinh (link **Phiếu kho** mở đúng); phải trả NCC1 giảm 100.000 | |
| TC-PR-04 | Phiếu trả thứ 2 hình thức **NCC hoàn tiền (lập phiếu thu sau)** → hoàn tất | Hiện gợi ý lập phiếu thu | |
| TC-PR-05 | Phiếu thử → **Huỷ phiếu** (lý do) / **Xoá nháp** | Được | |

---

## 7. Kho vận

### 7.1 Phiếu nhập / xuất khác (`/inventory/receipts`, `/inventory/issues`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-SD-01 | Phiếu nhập → **Nhập khác** → kho `E2E-KA`, lý do nhập khác, đối tác, **Thêm dòng** SP1-Xanh 10 × 90.000, tình trạng Tốt | Form đúng | |
| TC-SD-02 | Dòng SP2 cần **Số lô**, NSX, HSD; dòng SP3 cần **Serial** (đúng bằng số lượng) | Thiếu thì báo lỗi | |
| TC-SD-03 | **Lưu nháp** | "Đã lưu nháp" | |
| TC-SD-04 | **Lưu & ghi sổ** → **Ghi sổ** | Đã ghi sổ; tồn tăng | |
| TC-SD-05 | **In** phiếu đã ghi sổ | Bản in đúng | |
| TC-SD-06 | **Huỷ phiếu** → **Huỷ phiếu** | Sinh phiếu đảo ngày hôm nay; phiếu ghi "Đã huỷ bằng phiếu …" | |
| TC-SD-07 | Phiếu nháp → **Xoá nháp** | Được | |
| TC-SD-08 | Phiếu nhập với **Ngày chứng từ** lùi trước một phát sinh đã có của cùng SKU → ghi sổ | Hiện hộp "Ghi lùi ngày: tính lại giá vốn" xem trước các dòng đổi giá vốn trước khi **Ghi sổ**. SKU đã có chi phí mua hàng ghi sổ sau ngày đó thì bị chặn kèm hướng dẫn | |
| TC-SD-09 | Phiếu xuất → **Xuất khác** SP1-Xanh 3 cái, SP2 chọn lô (gợi ý hạn gần nhất), SP3 chọn serial → **Lưu & ghi sổ** | Tồn giảm đúng | |
| TC-SD-10 | Phiếu xuất vượt tồn | Báo `STOCK_NOT_ENOUGH` | |
| TC-SD-11 | **Import tồn kho** (chỉ có ở Phiếu nhập) → tải mẫu, chọn ngày, nhập file → **Ghi sổ phiếu nhập (N dòng)** → **Ghi sổ** | Sinh một phiếu nhập khác đã ghi sổ | |
| TC-SD-12 | Lọc trạng thái **Nháp / Đã ghi sổ / Đã huỷ** | Lọc đúng | |

### 7.2 Tồn kho & thẻ kho (`/inventory/stock`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-STK-01 | Lọc kho `E2E-KA`, tình trạng **Tốt / Lỗi** | Số tồn khớp các phiếu đã ghi sổ | |
| TC-STK-02 | Lọc **Dưới tồn tối thiểu**, **Cận date**, **Hết hạn**; bật **Hiện dòng tồn 0** | Lọc đúng (SP1-Đỏ hiện ở dưới tồn tối thiểu nếu < 5) | |
| TC-STK-03 | Bấm SKU → **Thẻ kho**; **Sau / Trước** | Thẻ kho liệt kê đủ phát sinh, tồn luỹ kế đúng; bấm số chứng từ mở chứng từ | |
| TC-STK-04 | Đăng nhập user không có quyền `inventory.stock.view_value` | Cột giá trị bị ẩn | |

### 7.3 Chuyển kho (`/inventory/transfers`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-TR-01 | **Tạo phiếu chuyển** → kho nguồn `E2E-KA`, đích `E2E-KB`, **Thêm dòng** SP1-Đỏ 4, SP2 3 (chọn lô) | Chọn nguồn = đích bị chặn | |
| TC-TR-02 | **Lưu nháp** → **Xoá nháp** một phiếu thử | Được | |
| TC-TR-03 | **Lưu & xuất chuyển** → **Xuất chuyển** | Trạng thái Đang chuyển; kho A giảm; link **Phiếu xuất chuyển** mở đúng | |
| TC-TR-04 | Nhập SL thực nhận SP1 = 3 (thiếu 1) → **Nhận hàng** → **Nhận hàng** | Hộp xác nhận nói phần thiếu ghi TK 1381; kho B +3 SP1, +3 SP2; mục "Hàng thiếu / huỷ" có 1 | |
| TC-TR-05 | Phiếu thứ 2 xuất chuyển → **Huỷ phiếu** khi đang chuyển → **Huỷ phiếu** | Hàng về lại kho nguồn | |
| TC-TR-06 | Phiếu nháp → **Huỷ phiếu** | Trạng thái Đã huỷ | |

### 7.4 Hàng lỗi / hỏng (`/inventory/damages`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-DM-01 | **Tạo phiếu** → kho A, cách xử lý **Ghi nhận lỗi**, **Thêm dòng** SP1-Xanh 2, lý do, **Ảnh** minh chứng; bấm xoá ảnh rồi tải lại | Lý do bắt buộc với Ghi nhận lỗi | |
| TC-DM-02 | **Lưu & xử lý** → **Xử lý** | Tồn Tốt −2, Lỗi +2; giá vốn không đổi | |
| TC-DM-03 | Phiếu **Sửa xong** 1 cái → **Lưu & xử lý** | Lỗi −1, Tốt +1 | |
| TC-DM-04 | Phiếu **Huỷ hàng** 1 cái Lỗi → chỉ có **Lưu & gửi duyệt** (không có Lưu & xử lý) | Trạng thái Chờ duyệt | |
| TC-DM-05 | **Trả về** (lý do) → sửa → gửi duyệt lại | Về Nháp rồi Chờ duyệt | |
| TC-DM-06 | **Duyệt** → **Duyệt** → **Xuất huỷ** → **Xuất huỷ** | Hàng ra khỏi kho; link **Phiếu kho** mở phiếu xuất; giá trị ghi Nợ 632 | |
| TC-DM-07 | Phiếu thử → **Huỷ phiếu** (lý do) / **Xoá nháp** | Nút xác nhận bị khoá khi lý do trống | |

### 7.5 Kiểm kê (`/inventory/counts`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-CNT-01 | **Tạo phiếu kiểm kê** → kho A, phạm vi **Danh mục** `E2E-DM` (gồm con) | Phạm vi Vị trí thì chọn vị trí | |
| TC-CNT-02 | **Lưu nháp** → **Lưu & bắt đầu kiểm** → **Bắt đầu** | Trạng thái Đang kiểm; hiện số chụp sổ | |
| TC-CNT-03 | Nhập SL đếm: SP1-Đỏ ít hơn sổ 1, SP1-Xanh nhiều hơn sổ 2 → **Lưu số đếm** | Nút chỉ bật khi có thay đổi | |
| TC-CNT-04 | **Thêm dòng** SKU có trong kho nhưng ngoài danh sách (lô có sẵn, tình trạng, SL, nguyên nhân) → **Thêm** | Dòng mới xuất hiện | |
| TC-CNT-05 | Bật **Chỉ dòng chênh lệch** | Chỉ còn dòng lệch | |
| TC-CNT-06 | **Lưu & gửi duyệt** khi còn dòng chưa đếm | Bị chặn | |
| TC-CNT-07 | Đếm đủ → **Lưu & gửi duyệt** → **Gửi duyệt** | Trạng thái Chờ duyệt | |
| TC-CNT-08 | **Đếm lại** (lý do) → **Trả về đếm lại** → gửi duyệt lại | Về Đang kiểm | |
| TC-CNT-09 | **Duyệt** → **Duyệt** | Sinh **Phiếu xuất thiếu** và **Phiếu nhập thừa** (link mở đúng), bút toán 1381 / 3381 | |
| TC-CNT-10 | Phiếu thử → **Huỷ phiếu** / **Xoá nháp** | Được | |

---

## 8. Bán hàng

### 8.1 Bảng giá (`/sales/price-lists`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PL-01 | **Thêm bảng giá** `E2E-BG` → áp dụng cho loại KH của `E2E-KH1`, hiệu lực từ / đến, **Thêm dòng giá** SP1-Đỏ Cái 140.000, SP1-Đỏ Hộp 1.300.000 → **Lưu** | "Đã lưu bảng giá" | |
| TC-PL-02 | Mở lại → **Import dòng giá** → tải mẫu, nhập file | Dòng giá được thêm | |
| TC-PL-03 | Xoá một dòng giá → **Lưu**; tắt **Đang dùng** | Cập nhật | |
| TC-PL-04 | **Xoá** bảng giá thử → **Xoá** | Được | |

### 8.2 Đơn bán hàng (`/sales/orders`) — luồng chính

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-SO-01 | **Tạo đơn** → KH `E2E-KH1`, kênh, kho A, NV phụ trách | Người nhận / SĐT / địa chỉ gợi ý theo KH | |
| TC-SO-02 | **Thêm dòng** SP1-Đỏ 3 Cái | Đơn giá tự lấy từ bảng giá `E2E-BG` (140.000) | |
| TC-SO-03 | Chiết khấu dòng kiểu **đ** và **%**; chiết khấu toàn đơn; phí vận chuyển thu khách | Tạm tính / thuế / tổng tính đúng | |
| TC-SO-04 | Bên thu tiền **COD** mà không chọn ĐVVC → lưu | Báo "Đơn COD cần chọn ĐVVC" | |
| TC-SO-05 | Chiết khấu 25% → **Lưu & xác nhận** | Đơn sang Chờ duyệt, cảnh báo nêu lý do (vượt chiết khấu) | |
| TC-SO-06 | Đăng nhập `e2e.duyet` → mở đơn → **Từ chối** | Cảnh báo "Đơn bị từ chối duyệt" | |
| TC-SO-07 | Sửa chiết khấu về 0 → **Lưu & xác nhận** | Đã xác nhận và giữ hàng (tồn khả dụng giảm, tồn thực chưa giảm) | |
| TC-SO-08 | **Mở lại để sửa** → **Mở lại** | Về Nháp, hàng giữ được nhả | |
| TC-SO-09 | **Lưu & xác nhận** lại → (nếu cần duyệt) **Duyệt** → **Duyệt** | Đã xác nhận | |
| TC-SO-10 | **Xuất kho** → chọn lô / serial nếu có (**Thêm lô** để xuất từ 2 lô) → **Xác nhận xuất** → **Xuất kho** | "Đã xuất kho cho đơn"; trạng thái Đã xuất; tab **Phiếu kho** có phiếu xuất bán | |
| TC-SO-11 | **Bàn giao ĐVVC** → ĐVVC `E2E-GHN`, mã vận đơn → OK | Trạng thái Đang giao | |
| TC-SO-12 | **Đã giao** → **Đã giao** | Trạng thái Đã giao; phải thu KH1 tăng = tổng đơn | |
| TC-SO-13 | Tab **Sản phẩm** / **Chi phí** / **Phiếu kho** / **Lịch sử** | Đủ dữ liệu; người có `sales.order.view_cost` thấy giá vốn & lãi | |
| TC-SO-14 | Tab Chi phí → **Thêm chi phí** (loại phí ship, đối tượng `E2E-GHN`, quỹ, 30.000) → **Lưu** | "Đã cập nhật chi phí đơn hàng"; lãi ròng đơn giảm 30.000 | |
| TC-SO-15 | Chi phí → **Sửa** → **Lưu**; **Xoá** → **Xoá** | Sinh bút toán đảo | |
| TC-SO-16 | **Thu tiền** → quỹ `E2E-TM`, số tiền một phần, hình thức, ngày → OK | Phải thu giảm; hiện "còn phải thu" đúng; bấm lại thu nốt | |
| TC-SO-17 | **In** → **Đơn hàng (A4)**, **Phiếu giao (A5)**, **Bill K80** | Ba mẫu in đúng khổ | |
| TC-SO-18 | Bấm tên khách hàng trong chi tiết | Mở chi tiết đối tác | |
| TC-SO-19 | Giá trị: giá vốn dòng SP1-Đỏ khớp FIFO (lớp đầu 110.000 sau chi phí mua hàng) | Khớp | |

### 8.3 Đơn bán hàng — luồng phụ

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-SO-20 | Đơn 2 (KH2, COD) → xác nhận → xuất kho → bàn giao → **Giao thất bại** → **Giao thất bại** | Trạng thái Giao thất bại | |
| TC-SO-21 | **Giao lại** → nhập ĐVVC / mã vận đơn | Về Đang giao; giao thất bại lần nữa | |
| TC-SO-22 | **Nhập hoàn kho** → phí ship chiều về, ghi chú → OK | Hàng về kho; hiện **Xuất kho lại** và **Huỷ đơn** | |
| TC-SO-23 | **Huỷ đơn** → lý do huỷ, ghi chú → OK | Đơn Đã huỷ, hiện lý do | |
| TC-SO-24 | Đơn đã thu tiền trước rồi huỷ → chọn **Hoàn tiền cho khách** (chọn quỹ) / **Giữ làm tiền khách trả trước** | Sinh phiếu chi hoàn / khoản trả trước tương ứng | |
| TC-SO-25 | Đơn nháp → **Xoá nháp** | Được | |
| TC-SO-26 | Đơn có tổng vượt hạn mức công nợ KH1 | Cần duyệt | |
| TC-SO-27 | Đơn bán dưới giá vốn (người có `sales.order.price_override` sửa đơn giá) | Cần duyệt | |
| TC-SO-28 | Đơn bán vượt tồn (dưới các ngưỡng duyệt) → **Lưu & xác nhận** | Báo "chỉ còn … khả dụng". Đơn vượt ngưỡng duyệt thì sang Chờ duyệt trước khi kiểm tồn | |

### 8.4 Khách trả hàng (`/sales/returns`) và Khách đổi hàng (`/sales/exchanges`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-RT-01 | Từ đơn đã giao bấm **Trả hàng** | Mở Khách trả hàng với **Đơn bán gốc** điền sẵn | |
| TC-RT-02 | Trả 1 SP1-Đỏ, tình trạng nhập lại **Lỗi**, hình thức **Trừ công nợ**, lý do → **Lưu nháp** → **Lưu & xác nhận** | Đã xác nhận | |
| TC-RT-03 | **Nhập hàng & hoàn tất** → **Hoàn tất** | Phiếu nhập kho (link mở đúng) với giá vốn = giá vốn lúc xuất; phải thu giảm | |
| TC-RT-04 | Phiếu trả khác hình thức **Hoàn tiền (lập phiếu chi)**, chọn **Quỹ chi hoàn tiền** → hoàn tất | Link **Phiếu chi hoàn tiền** mở đúng phiếu chi | |
| TC-RT-05 | Trả nhiều hơn số đã mua | Bị chặn | |
| TC-RT-06 | Phiếu thử → **Huỷ phiếu** (lý do) / **Xoá nháp** | Được | |
| TC-EX-01 | Từ đơn đã giao bấm **Đổi hàng** → trả 1 SP1-Đỏ, **Thêm hàng giao mới** SP1-Xanh 1 | Hiện Hàng giao mới và Chênh lệch | |
| TC-EX-02 | **Lưu & xác nhận** | Sinh **Đơn giao đổi** (link mở đơn bán mới) | |
| TC-EX-03 | **Nhận hàng về & hoàn tất** → **Hoàn tất** | Hàng đổi về kho, giá trị cấn trừ vào đơn giao đổi | |
| TC-EX-04 | Ở đơn giao đổi, mục "Đơn giao đổi của phiếu" bấm số phiếu | Về đúng phiếu đổi | |

### 8.5 Đối soát COD / sàn (`/sales/cod`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-COD-01 | Chuẩn bị: 1 đơn COD `E2E-GHN` đã giao | — | |
| TC-COD-02 | **Tạo phiếu** → ĐVVC `E2E-GHN`, ngày, kỳ đối soát, mã bảng kê | Nút **Thêm mọi đơn còn phải thu trong kỳ** bật khi đã chọn đối tác | |
| TC-COD-03 | **Thêm mọi đơn còn phải thu trong kỳ**; nhập phí, thực nhận; xoá thử một dòng | Thực nhận / chênh lệch tính đúng | |
| TC-COD-04 | **Lưu nháp** → **Xoá nháp** một phiếu thử | Được | |
| TC-COD-05 | **Lưu & xác nhận** → **Xác nhận** | Đã xác nhận; công nợ các đơn được cấn trừ; phí vào chi phí đơn | |
| TC-COD-06 | **Nhận tiền** → quỹ `E2E-NH`, số tiền, ngày, mã giao dịch → **Lập & ghi sổ phiếu thu** | "Đã lập phiếu thu"; Đã nhận cập nhật | |
| TC-COD-07 | Phiếu đã nhận tiền | Không còn nút **Huỷ phiếu** | |
| TC-COD-08 | Phiếu đã xác nhận chưa nhận tiền → **Huỷ phiếu** (lý do) | Huỷ, công nợ đơn trở lại | |

---

## 9. Tài chính

### 9.1 Phiếu thu / chi / chuyển quỹ (`/cash/vouchers`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-CV-01 | **Phiếu thu** → quỹ `E2E-TM`, loại thu, số tiền 200.000, đối tượng **Khách hàng** `E2E-KH2`, lý do | Khung **Cấn trừ chứng từ còn nợ** hiện các khoản còn nợ của KH2 | |
| TC-CV-02 | **Tự phân bổ (hạn cũ trước)** | Phân bổ vào khoản cũ nhất (số dư đầu kỳ 200.000) | |
| TC-CV-03 | **Lưu nháp** → mở lại → **Xoá nháp** một phiếu thử | Được | |
| TC-CV-04 | **Ghi sổ** → **Ghi sổ** | "Đã ghi sổ …"; phải thu KH2 về 0; sổ quỹ +200.000 | |
| TC-CV-05 | **In** | Bản in phiếu thu có số tiền bằng chữ, logo | |
| TC-CV-06 | **Phiếu chi** cho `E2E-NCC1` 1.000.000, cấn trừ vào phiếu nhập → **Ghi sổ** | Phải trả NCC1 giảm | |
| TC-CV-07 | Phiếu chi đối tượng **Nhân viên** / **Khác**, chỉnh **TK đối ứng**, hình thức **Chuyển khoản** + mã giao dịch, số chứng từ gốc kèm | Định khoản Nợ/Có hiện đúng sau khi ghi sổ | |
| TC-CV-08 | **Chuyển quỹ** từ `E2E-TM` sang `E2E-NH` 500.000; thử chọn quỹ nhận = quỹ chuyển | Trường hợp trùng bị chặn; hợp lệ thì hai quỹ thay đổi ngược chiều | |
| TC-CV-09 | Phiếu chi vượt số dư quỹ | Báo lỗi hoặc cảnh báo theo quy tắc | |
| TC-CV-10 | Phiếu đã ghi sổ → **Huỷ phiếu** → lý do → **Huỷ phiếu** | Trạng thái Đã huỷ, hiện lý do; cấn trừ được gỡ | |
| TC-CV-11 | Mở phiếu bằng link `?open=` từ chứng từ khác (từ Sổ NKC, chi tiết đối tác) | Mở đúng phiếu | |

### 9.2 Sổ quỹ (`/cash/book`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-CB-01 | Chọn quỹ `E2E-TM`, khoảng ngày | Số dư đầu kỳ + tổng thu − tổng chi = cuối kỳ | |
| TC-CB-02 | **Sau / Trước** | Luỹ kế liên tục | |
| TC-CB-03 | **In sổ quỹ** | Bản in đúng | |

### 9.3 Công nợ phải thu / phải trả (`/debts/receivable`, `/debts/payable`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-DB-01 | Xem danh sách, cột tuổi nợ theo nhóm `0, 30, 60, 90` | Số liệu khớp các chứng từ trên | |
| TC-DB-02 | Bấm mã → **Sổ chi tiết công nợ**: đầu kỳ, phát sinh, cuối kỳ; **Sau / Trước** | Đúng | |
| TC-DB-03 | Bấm tên đối tác | Mở chi tiết đối tác | |
| TC-DB-04 | KH có khoản trả trước (từ TC-SO-24 "Giữ làm tiền khách trả trước") → **Cấn trừ trả trước** → chọn khoản → **Cấn trừ** | "Đã cấn trừ … (phiếu …)"; nút bị khoá khi không còn gì để cấn | |
| TC-DB-05 | Ở danh sách phiếu cấn trừ bấm **Huỷ** → lý do → **Huỷ phiếu** | "Đã huỷ phiếu cấn trừ"; ghi chú "Huỷ: …" | |

### 9.4 Chi phí hoạt động (`/expenses/list`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-EXP-01 | **Thêm chi phí** → ngày, danh mục `E2E-CP`, bộ phận, diễn giải, 1.000.000 + VAT 100.000 | **Tổng thanh toán** 1.100.000 | |
| TC-EXP-02 | Hình thức **Chi ngay**, quỹ chi trống → **Lưu & ghi sổ** → **Ghi sổ** | Tự lập phiếu chi từ quỹ mặc định (link **Phiếu chi**) | |
| TC-EXP-03 | Chi phí **Ghi nợ phải trả NCC** không chọn NCC | Báo "Chọn nhà cung cấp" | |
| TC-EXP-04 | Ghi nợ cho `E2E-NCC2` → ghi sổ | Phải trả NCC2 tăng; hiện "Đã trả / phải trả" | |
| TC-EXP-05 | Danh mục lương mà không chọn nhân viên | Báo lỗi | |
| TC-EXP-06 | **Lưu nháp** / **Xoá nháp**; **Huỷ phiếu** đã ghi sổ (lý do) | Huỷ thì phiếu chi tự lập bị huỷ theo | |
| TC-EXP-07 | Lọc trạng thái; dòng **Cộng theo bộ lọc (trừ phiếu huỷ)** | Đúng | |

---

## 10. Kế toán

### 10.1 Sổ nhật ký chung (`/accounting/journal`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-JR-01 | Lọc khoảng ngày, loại chứng từ, tìm số chứng từ | Mọi chứng từ ghi sổ ở mục 5–9 đều có bút toán; Tổng Nợ = Tổng Có | |
| TC-JR-02 | Bấm số chứng từ gốc ở một dòng | Mở chứng từ gốc đúng (`?open=`) | |
| TC-JR-03 | Chứng từ đã huỷ | Có tag "Đã đảo" và bút toán đảo | |
| TC-JR-04 | **Trang trước / Trang sau** | Đúng | |
| TC-JR-05 | **In sổ** | Bản in đúng; nút bị khoá khi không có dữ liệu | |
| TC-JR-06 | **Dựng lại sổ** → **Dựng lại** | Thông báo số bút toán xoá / sinh; tổng số liệu Sổ cái không đổi (ghi lại trước và sau) | |

### 10.2 Bút toán thủ công (`/accounting/manual-entries`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-MJ-01 | **Thêm bút toán** → ngày, diễn giải, **Thêm dòng** Nợ 642 / Có 1111 50.000; xoá thử một dòng | Hiện chênh lệch khi lệch | |
| TC-MJ-02 | **Lưu nháp** | "Đã lưu …" | |
| TC-MJ-03 | **Lưu & gửi duyệt** khi lệch Nợ / Có | Bị chặn | |
| TC-MJ-04 | Cân → **Lưu & gửi duyệt** | "Đã gửi duyệt …"; `e2e.duyet` nhận thông báo | |
| TC-MJ-05 | Người lập không phải ADMIN mở bút toán Chờ duyệt do mình lập | Không tự duyệt được (bị chặn tự duyệt). ADMIN được miễn quy tắc này (công ty chỉ có một quản trị) | |
| TC-MJ-06 | `e2e.duyet` → **Từ chối** → lý do → **Từ chối** | Trạng thái Bị từ chối | |
| TC-MJ-07 | Người lập sửa → gửi duyệt lại → `e2e.duyet` **Duyệt & ghi sổ** → **Duyệt** | "Đã duyệt, bút toán đã ghi sổ"; hiện trên Sổ NKC | |
| TC-MJ-08 | **Huỷ bút toán** → lý do → **Huỷ bút toán** | "Đã huỷ bằng bút toán đảo" | |
| TC-MJ-09 | Nháp thử → **Xoá nháp** → **Xoá** | "Đã xoá nháp" | |
| TC-MJ-10 | Lọc trạng thái Nháp / Chờ duyệt / Bị từ chối / Đã ghi sổ / Đã huỷ | Lọc đúng | |

### 10.3 Kỳ kế toán (`/accounting/periods`) — làm **sau cùng**

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PER-01 | Bấm **Đóng kỳ** ở kỳ hiện tại | Hiện checklist (chứng từ nháp, chờ duyệt…) và kết quả lãi / lỗ dự kiến | |
| TC-PER-02 | Còn chứng từ nháp / chờ duyệt | Nút **Kết chuyển & đóng kỳ** bị khoá hoặc checklist báo đỏ | |
| TC-PER-03 | Xử lý hết → **Kết chuyển & đóng kỳ** | "Đã đóng kỳ …: lãi/lỗ …"; Sổ NKC có bút toán kết chuyển 911 / 421 ngày cuối kỳ | |
| TC-PER-04 | Thử tạo và ghi sổ một phiếu có ngày trong kỳ đã đóng | Bị chặn | |
| TC-PER-05 | **Mở lại** → không nhập lý do → **Mở lại** | Báo "Nhập lý do mở lại kỳ" | |
| TC-PER-06 | Nhập lý do → **Mở lại** | "Đã mở lại kỳ …"; bút toán kết chuyển bị xoá | |

---

## 11. Báo cáo

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-RPT-01 | Tổng quan: bấm từng mốc **Hôm nay / Tuần này / Tháng này / Tháng trước / Quý này / Năm nay** | Số liệu và biểu đồ đổi theo | |
| TC-RPT-02 | Bấm từng thẻ KPI: Doanh thu thuần, Lãi gộp → Lãi lỗ; Số đơn bán → Đơn bán; Tỷ lệ huỷ / trả → Khách trả hàng; Tiền các quỹ → Sổ quỹ; Công nợ phải thu / phải trả → trang công nợ; Giá trị tồn kho → Tồn kho | Mở đúng trang | |
| TC-RPT-03 | Bấm từng cảnh báo trong khối cảnh báo của Tổng quan | Mở đúng trang liên quan | |
| TC-RPT-04 | Doanh thu thuần ở Tổng quan = Lãi lỗ cùng kỳ | Khớp | |
| TC-RPT-05 | Lãi lỗ: chọn năm, bật **Ẩn dòng trống**, bấm một số tiền | Mở Sổ cái TK đó đúng tháng | |
| TC-RPT-06 | Lãi lỗ: **In** | Bản in đúng | |
| TC-RPT-07 | Sổ cái & CĐPS: tab **Bảng cân đối phát sinh**, chọn kỳ | Tổng Nợ = Tổng Có ở đầu kỳ, phát sinh, cuối kỳ | |
| TC-RPT-08 | Bấm số hiệu TK | Chuyển sang tab **Sổ cái** của TK đó; **Trước / Sau**; bấm số chứng từ mở chứng từ | |
| TC-RPT-09 | **In** ở từng tab | Bản in đúng | |
| TC-RPT-10 | Đối chiếu sổ: **Tải lại** | Sổ kho ↔ 156, Sổ quỹ ↔ 111/112, công nợ ↔ 131/331 không chênh lệch; bấm số liệu mở Sổ cái | |

---

## 12. Phân quyền và phạm vi dữ liệu (đăng nhập `e2e.kho`)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-PERM-01 | Xem thanh trên | Chỉ thấy phân hệ có quyền (Kho vận, Sản phẩm) | |
| TC-PERM-02 | Tồn kho, phiếu nhập / xuất | Chỉ thấy dữ liệu kho `E2E-KA`; ô chọn kho chỉ có KA | |
| TC-PERM-03 | Mở bằng URL một phiếu của kho KB (`/inventory/receipts?open=<id>`) | Bị từ chối, không lộ dữ liệu | |
| TC-PERM-04 | Trang Sản phẩm | Không có nút **Thêm sản phẩm**, **Import Excel**, **Xoá** | |
| TC-PERM-05 | Không có quyền huỷ phiếu kho | Không thấy nút **Huỷ phiếu** | |
| TC-PERM-06 | Gọi thẳng API không có quyền (ví dụ DELETE trong DevTools) | 403, thông báo tiếng Việt | |
| TC-PERM-07 | Không có `inventory.stock.view_value` | Ẩn cột / ô giá trị ở Tồn kho, thẻ kho, kiểm kê, hàng lỗi | |

## 12b. Nhật ký hoạt động & Sao lưu

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-ACT-01 | `/monitor/activity`: lọc phân hệ, hành động, người dùng, khoảng ngày | Có đủ dòng cho các thao tác đã làm (thêm, sửa, xoá, đăng nhập, khoá, upload…) | |
| TC-ACT-02 | Mở rộng một dòng | Thấy before / after, thiết bị, mã yêu cầu | |
| TC-ACT-03 | **Sau / Trước** | Đúng | |
| TC-ACT-04 | Upload file nhiễm EICAR (test virus) ở một ô tải file | Bị chặn; Nhật ký ghi "Chặn file độc" | |
| TC-BK-01 | `/monitor/backups`: **Sao lưu ngay** → **Sao lưu** | Lượt mới "Chờ chạy" → "Đang chạy" → "Thành công"; nút bị khoá khi đang chạy | |
| TC-BK-02 | Thẻ dung lượng ổ đĩa, khung **Job sao lưu** | Hiện đúng | |
| TC-BK-03 | Bấm **Kiểm tra khôi phục vào CSDL tạm** ở bản thành công | Trạng thái khôi phục chạy rồi hiện kết quả | |
| TC-BK-04 | Bấm **Tải bản sao lưu (đã mã hoá)** | Tải về file | |
| TC-BK-05 | Rê chuột lên tag Lỗi của lượt thất bại (nếu có) | Tooltip hiện lỗi | |

---

## 13. Giao diện mobile (390px)

| Mã | Thao tác (bấm) | Mong đợi | KQ |
|---|---|---|---|
| TC-MOB-01 | Thanh điều hướng dưới: bấm từng phân hệ; **Mở thanh điều hướng chính** (drawer) | Điều hướng được | |
| TC-MOB-02 | Thanh tab cấp 2 cuộn ngang | Bấm từng tab được | |
| TC-MOB-03 | Thanh trên: **Tìm nhanh**, đổi theme, **Tài khoản** → Đổi mật khẩu / Đăng xuất | Hoạt động | |
| TC-MOB-04 | **Thu gọn** thanh trên / thanh dưới vào mép, mở lại | Hoạt động | |
| TC-MOB-05 | Bảng danh sách: chuyển **Thẻ / Bảng**; bấm một thẻ | Mở chi tiết | |
| TC-MOB-06 | **Mở bộ lọc** (drawer) → chọn lọc → **Đặt lại** → chọn lại → **Áp dụng** | Huy hiệu số bộ lọc đúng | |
| TC-MOB-07 | Mở popup tạo chứng từ (đơn bán) | Hiện dạng drawer toàn màn hình, nút cuối form bấm được, không bị bàn phím che | |
| TC-MOB-08 | Làm trọn một đơn bán nhỏ từ Tạo đơn → Đã giao trên mobile | Không có nút nào bị tràn / không bấm được | |

---

## 14. Chuỗi E2E tổng hợp (chạy liền một mạch, kiểm số cuối)

Chạy sau khi các mục trên đã đạt, trên dữ liệu sạch, để đối chiếu số liệu cuối cùng. Giá vốn FIFO, thuế 0%.

1. Nhập tồn qua PO: `E2E-NCC1`, SP1-Đỏ 10 × 100.000 → ghi sổ nhập kho. **Kiểm:** tồn 10; phải trả NCC1 = 1.000.000.
2. Chi phí mua hàng 50.000 (NCC2) phân bổ theo số lượng vào phiếu nhập trên. **Kiểm:** giá vốn đơn vị 105.000; phải trả NCC2 = 50.000.
3. Đơn bán `E2E-KH1` SP1-Đỏ 3 × 150.000 → xác nhận → xuất kho → bàn giao → đã giao. **Kiểm:** tồn 7; phải thu KH1 = 450.000; giá vốn đơn = 315.000; lãi gộp = 135.000.
4. Thu tiền đơn 450.000 vào `E2E-TM`. **Kiểm:** phải thu KH1 = 0; quỹ TM tăng 450.000.
5. Khách trả 1 cái (Tốt, trừ công nợ → tạo phải thu âm / trả trước). **Kiểm:** tồn 8; giá trị nhập lại 105.000.
6. Phiếu chi trả NCC1 1.000.000, cấn trừ phiếu nhập. **Kiểm:** phải trả NCC1 = 0.
7. Chi phí hoạt động 200.000 chi ngay. **Kiểm:** quỹ TM giảm 200.000.
8. **Đối chiếu sổ** → không chênh lệch. **Lãi lỗ** tháng: doanh thu thuần 300.000 (450.000 − 150.000 hàng bị trả), giá vốn 210.000, chi phí mua hàng không vào chi phí kỳ (đã vào giá vốn), chi phí QLDN 200.000. **CĐPS** cân.
9. Đóng kỳ → kiểm bút toán kết chuyển → mở lại kỳ.

Ghi lại mọi chênh lệch so với số kỳ vọng kèm số chứng từ.

---

## 15. Danh sách màn hình cần đi qua (đánh dấu khi xong)

- [ ] Đăng nhập, Quên mật khẩu, Đổi mật khẩu
- [ ] Tổng quan
- [ ] Bán hàng: Đơn bán hàng, Khách trả hàng, Khách đổi hàng, Đối soát COD / sàn, Bảng giá
- [ ] Đối tác: Khách hàng, Nhà cung cấp, ĐVVC & sàn thu hộ (+ Chi tiết đối tác, mọi tab)
- [ ] Mua hàng: Đơn mua PO (+ Nhập kho), Chi phí mua hàng, Trả hàng NCC
- [ ] Sản phẩm: Danh sách SP (+ Kho của SKU, Import), Danh mục SP
- [ ] Kho vận: Tồn kho (+ Thẻ kho), Phiếu nhập (+ Import tồn kho), Phiếu xuất, Chuyển kho, Hàng lỗi / hỏng, Kiểm kê, Kho & Vị trí
- [ ] Tài chính: Phiếu thu / chi, Sổ quỹ, Tài khoản quỹ, Phải thu, Phải trả, Chi phí HĐ; Đối chiếu CN, Phân bổ CP, Bảng lương
- [ ] Kế toán: Sổ NKC, Bút toán tay, Kỳ kế toán, Hệ thống TK, Định khoản tự động, Số dư đầu kỳ
- [ ] Báo cáo: Lãi lỗ, Sổ cái & CĐPS, Đối chiếu sổ; 5 báo cáo Sắp có
- [ ] Hệ thống: Người dùng, Vai trò & quyền, Danh mục nền (6 tab), Lookup chung, Cấu hình, Nhật ký HĐ, Sao lưu, Quy tắc IP, Mẫu in, Nhật ký KT
- [ ] Khung: thanh trên, menu cấp 2, thanh tiện ích, chuông, Ctrl K, theme, mobile

## 16. Dọn dữ liệu sau kiểm thử

Chứng từ đã ghi sổ không xoá được bằng giao diện. Cách dọn: bỏ stack thử (`docker compose down -v` trên stack riêng) hoặc khôi phục lại bản sao lưu chụp trước khi kiểm thử. **Không chạy `down -v` trên stack thật.**

## 17. Chạy tự động bằng Playwright

Các kịch bản trên đã được chuyển thành test Playwright bấm thật trên giao diện, trong `frontend/e2e/`.

### 17.1 Stack thử riêng

Bộ test ghi sổ chứng từ, đóng / mở kỳ, khoá người dùng nên **chỉ chạy trên stack `miho-e2e`** (project docker riêng, CSDL / MinIO / Redis riêng, web ở `127.0.0.1:8090`). Global setup từ chối chạy vào cổng 8080 trừ khi đặt `E2E_ALLOW_ANY_TARGET=1`.

```powershell
cd deploy
docker compose -p miho-e2e -f docker-compose.yml -f docker-compose.e2e.yml up -d          # lần đầu / khởi động
docker compose -p miho-e2e -f docker-compose.yml -f docker-compose.e2e.yml up -d --build  # sau khi sửa code (build image :e2e riêng)
docker compose -p miho-e2e -f docker-compose.yml -f docker-compose.e2e.yml down -v        # xoá sạch dữ liệu thử
```

Admin của stack thử có mật khẩu ban đầu `E2e-Init-2026`; lần chạy đầu global setup đổi sang `E2e-Admin-2026!` và nâng ngưỡng rate limit đăng nhập / upload.

### 17.2 Chạy

```powershell
cd frontend
npx playwright install chromium     # lần đầu
npm run e2e                         # cả bộ (khoảng 30–40 phút, 1 worker, tuần tự)
npm run e2e:report                  # mở báo cáo HTML (ảnh, trace của test lỗi)
```

- Mỗi lượt chạy sinh hậu tố mới (vd `C1TO`) cho mọi mã dữ liệu (`KAC1TO`, `SP1DC1TO`, `e2e.kho.c1to`…) nên chạy lại nhiều lần trên cùng stack không trùng mã.
- Các file spec phụ thuộc nhau theo thứ tự nghiệp vụ. Chạy lại một phần trên dữ liệu của lượt trước: `$env:E2E_RUN='C1TO'; npx playwright test 08 -g "TC-SO"` (hậu tố lấy ở `e2e/.run/state.json`). Các test tạo chứng từ rồi đổi trạng thái (đơn bán, PO…) cần chạy từ test tạo chứng từ đó.
- Lỗi JS trên trang và phản hồi API 5xx làm test thất bại (mục 0.5).

### 17.3 Tương ứng file ↔ mục kịch bản

| File | Mục |
|---|---|
| `01-shell` | 1 (đăng nhập, điều hướng, tìm nhanh, theme, chuông) |
| `02-admin` | 2 (cấu hình, danh mục nền, kho, lookup, vai trò, người dùng, IP) |
| `03-products` | 2.2 danh mục SP, 3 (sản phẩm, import) |
| `04-partners` | 4 |
| `05-finance-setup` | 5 |
| `06-purchase` | 6 |
| `07-inventory` | 7 |
| `08-sales` | 8 |
| `09-cash` | 9 |
| `10-accounting` | 10 |
| `11-reports` | 11 |
| `12-permissions` | 12 |
| `13-monitor` | 12b (nhật ký, chặn file độc bằng file thử EICAR, sao lưu) |
| `14-mobile` | 13 |
| `16-attachments` | File đính kèm: quyền xem / gắn / gỡ theo chứng từ, tải lên và gỡ trên 12 màn chứng từ |
| `18-debt-reconciliation` | Biên bản đối chiếu công nợ: khớp sổ chi tiết, bản chụp giữ nguyên sau khi gửi, vòng trạng thái, quyền, in / Excel / đính kèm |
| `19-allocation` | Phân bổ chi phí cho kênh bán / sản phẩm: quy tắc, chia khớp báo cáo Bán hàng, xác nhận đồng thời, đảo, chạy lại, kỳ đã đóng, quyền; báo cáo lãi lỗ sau phân bổ khớp Chi phí và Lãi lỗ; giao diện |
| `20-metrics` | Chỉ số tồn kho (ABC, vòng quay, số ngày tồn, hàng lâu không bán) và công nợ (DSO / DPO): đối chiếu với số tính tay từ các báo cáo khác, bộ lọc, quyền, Excel, giao diện |
| `21-compare` | So sánh kỳ trước / cùng kỳ năm trước của Tổng quan, Lãi lỗ, Bán hàng, Dòng tiền, Chi phí: khớp chính báo cáo đó chạy cho kỳ so sánh, Excel, giao diện |
| `22-list-export` | Xuất Excel 27 màn danh sách / sổ: số dòng, dòng tổng, số dư đầu / cuối kỳ khớp màn hình, bộ lọc, quyền, ẩn giá trị, nút tải, 390px |
| `23-data-checks` | Kiểm số liệu qua API: phân trang sổ công nợ khi chèn chứng từ giữa chừng, chi tiết khách hàng khớp màn gốc, ảnh riêng của SKU |
| `24-search` | Tìm kiếm Ctrl+K: đối tác, sản phẩm, 14 loại chứng từ; quyền và phạm vi kho; bàn phím, mở thẳng chi tiết, mạng chậm / lỗi |
| `25-operations` | Xử lý đơn & giao hàng, hiệu suất nhân viên / bộ phận: tự tính lại từ lịch sử từng đơn rồi đối chiếu, khớp báo cáo Bán hàng, Chi phí, Tổng quan; quyền, Excel, giao diện |
| `27-print` | Mẫu in xếp theo khối: mẫu gốc mọi loại phiếu, dựng trang (thoát HTML, ẩn hiện, sang trang, K80), API và quyền, nút In dùng mẫu mặc định / mẫu gốc, màn thiết kế |
| `26-list-filter` | Bộ lọc nâng cao: mọi trường của 19 danh sách (phép lọc bù nhau cộng lại bằng tổng), đối chiếu tự lọc, Excel, quyền và phạm vi kho; bộ lọc đã lưu: mặc định, chia sẻ theo vai trò; giao diện 18 màn |
| `28-list-sort` | Sắp xếp theo cột: mọi cột của 19 danh sách đủ dòng, đúng thứ tự hai chiều, ô trống cuối; phân trang khi giá trị bằng nhau, Excel cùng thứ tự, quyền; giao diện 18 màn, lưu cùng bộ lọc, 390px |
| `29-tech-logs` | Nhật ký kỹ thuật: cảnh báo thật (file EICAR) được ghi kèm mã yêu cầu, tìm / lọc / phân trang, quyền, giao diện, 390px |
| `17-defective-sale` | Bán thanh lý hàng lỗi: luôn duyệt, giữ / xuất / hoàn đúng tình trạng, khách trả về Lỗi; thao tác trên màn đơn bán |
| `15-payroll-reports` | 5 màn báo cáo dạng bảng (dòng tổng khớp API, xuất Excel, dự kiến thu chi), Bảng lương trọn luồng, 6 màn ở 390px |

Mục 14 (chuỗi số liệu tổng hợp) được kiểm từng phần trong các spec trên: công nợ NCC tăng đúng giá trị nhập, sổ quỹ đầu kỳ + thu − chi = cuối kỳ, Bảng cân đối phát sinh cân Nợ = Có, Đối chiếu sổ khớp, doanh thu Tổng quan = Lãi lỗ.

### 17.4 Lỗi đã biết (test đánh dấu `test.fail`)

Hiện không còn. Test tái hiện lỗi chưa sửa của app thì đánh dấu `test.fail`: Playwright tính là "qua" khi lỗi còn, và báo "Expected to fail, but passed" khi lỗi đã được sửa (lúc đó gỡ `test.fail`).

Đã sửa 30/12: nút Lưu kẹt trạng thái đang tải 3 giây sau lỗi máy chủ (`02-admin`); popup Nhập kho theo đơn giữ số của lần mở trước (`06-purchase`), popup Xuất kho đơn bán cùng lỗi.

Cũng 30/12: ô chọn đối tác chỉ lọc trong 50 đối tác đầu theo tên nên có trên 50 đối tác là không chọn được phần còn lại; nay tìm trên máy chủ (`RefSelect`, `/options/partners?q=&include=`).

### 17.5 Quan sát khác khi chạy (chưa có test riêng)

- **Cấu hình**: lưu một thẻ làm các thẻ khác nạp lại giá trị trên máy chủ, nên phần đang sửa dở ở thẻ khác (chưa lưu) bị mất.
- **Ô chọn trong popup** (đã sửa 01/01/2027, test TC-PRD-07b): bấm ô chọn trong lúc popup còn đang phóng to thì danh sách thả xuống chỉ rộng ~35px. Popup nay mở bằng hiện dần. Cùng chỗ: mở popup con khi popup ngoài chưa mở xong thì popup ngoài giành lại focus, danh sách đang mở tự đóng; nay popup chưa nhận bấm cho tới khi mở xong (150 ms).
- **Mở chứng từ không có quyền bằng URL** (`?open=<id>` của kho khác): không lộ dữ liệu, nhưng app không báo gì (lỗi API bị nuốt).
- **Quy tắc IP**: tạo được nhiều quy tắc trùng cùng một IP / CIDR.
- **Số liệu kế toán có phần lẻ đồng**: phân bổ chi phí mua hàng không chia hết (vd 60.000 cho 7 đơn vị) để lại số lẻ như 132.857,1 trên TK 1562 / 156 / 632. Sổ vẫn cân; cần kế toán xác nhận có làm tròn tới đồng hay không.
- **Popup chọn khách hàng** (đơn bán): trong lúc chờ debounce, danh sách vẫn hiện kết quả của lần tìm trước nên dễ bấm nhầm.
