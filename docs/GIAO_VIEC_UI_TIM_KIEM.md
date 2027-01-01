# Giao việc giao diện: Tìm kiếm dữ liệu trong Ctrl+K

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/search.rs` và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa `frontend/src/components/ui/CommandPalette.tsx` và phần CSS `.miho-palette-*` trong `frontend/src/styles/`. Không sửa màn hình nào khác, không thêm thư viện. Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md).
- Giữ nguyên phần tìm chức năng đang có (lọc tại chỗ, phím tắt, hiệu ứng, class `.miho-palette-item`, mục chức năng khớp vẫn đứng đầu danh sách).

## API

`GET /api/v1/search?q=` → `{ groups: [{ key, label, items: [{ id, code, name, sub, date, path }] }] }`

- Trả rỗng khi `q` dưới 2 ký tự. Mỗi nhóm tối đa 5 dòng. Chỉ có nhóm người dùng được xem.
- `name`: đối tác, kho hoặc tên sản phẩm; `sub`: SĐT hoặc SKU; `date`: `YYYY-MM-DD`. Ba trường này có thể null.
- `path` đã có `?open=<id>`, chỉ cần `navigate(path)`.

## Giao diện

1. Gõ từ 2 ký tự thì gọi API sau 250 ms ngừng gõ, huỷ yêu cầu cũ (TanStack Query với `signal`, `staleTime` 30 giây, giữ kết quả cũ trong lúc tải). Phần chức năng lọc tức thì, không chờ API.
2. Khi có từ khoá: nhóm "Chức năng" trước, rồi từng nhóm dữ liệu theo thứ tự API trả về, mỗi nhóm có tiêu đề nhỏ. Chưa gõ gì thì giữ danh sách chức năng như hiện nay, không có tiêu đề nhóm.
3. Dòng dữ liệu: mã (đậm), tên, dòng phụ nhỏ gồm `sub` và ngày `dd/mm/yyyy`. Biểu tượng theo nhóm, lấy từ bộ Phosphor đang dùng. Dòng dữ liệu cũng dùng class `.miho-palette-item` và thêm `data-kind="<key>"`; dòng chức năng có `data-kind="page"`. Tên dài thì cắt bằng dấu ba chấm.
4. Mũi tên lên / xuống đi qua mọi dòng của mọi nhóm, cuộn dòng đang chọn vào khung nhìn; Enter mở dòng đang chọn. Kết quả API về sau không được làm nhảy dòng người dùng đang chọn sang dòng khác.
5. Đang tải: dòng "Đang tìm dữ liệu…" ở cuối danh sách. Lỗi: "Không tìm được dữ liệu, thử lại" (bấm để gọi lại), phần chức năng vẫn dùng được. Không có gì khớp và đã tải xong: "Không tìm thấy kết quả phù hợp".
6. Ô nhập: placeholder "Tìm chức năng, khách hàng, sản phẩm, số phiếu, SĐT…", có `aria-label="Tìm nhanh"`. Danh sách dùng `role="listbox"`, dòng `role="option"` kèm `aria-selected`.
7. Mobile 390px: vùng chạm tối thiểu 44px, danh sách cuộn được, không tràn ngang.

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
