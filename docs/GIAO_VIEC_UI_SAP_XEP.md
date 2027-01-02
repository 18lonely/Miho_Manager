# Giao việc giao diện: sắp xếp theo cột ở các danh sách

Dành cho Antigravity. API đã xong (`backend/crates/miho-api/src/routes/list_filter.rs`, `order_by`) và là nguồn đúng.

Chỉ sửa trong `frontend/src/`. Tuân thủ `docs/QUY_TAC_GIAO_DIEN.md`: không inline style, chỉ dùng token, chữ tiếng Việt. Không thêm thư viện. Không đổi mã cột, `tableKey`, thứ tự cột, hàm in, khoảng ngày mặc định.

## 1. API (đã có)

- `GET /list-filters/{module}` nay trả thêm `sorts: string[]`: mã các cột người dùng này được sắp xếp. Trùng mã cột của `DataTable` (`key`, không có thì `dataIndex`). Mảng có thể chứa mã không có trên bảng: bỏ qua.
- Danh sách và `/export` của mỗi màn nhận thêm tham số `sort`: `total_amount` là tăng dần, `-total_amount` là giảm dần. Không có tham số thì thứ tự mặc định như cũ. Cột lạ → 400 `errors.sort[0]`.
- `filters` của bộ lọc đã lưu (`/saved-views`) nhận thêm `sort?: string` cùng dạng.

## 2. `components/DataTable.tsx`

Thêm prop tuỳ chọn:

```ts
sorting?: { module: string; value?: string; onChange: (sort: string | undefined) => void };
```

- Không truyền `sorting` thì bảng y như cũ, không gọi thêm API.
- Lấy `sorts` bằng một hook dùng chung với `ListFilterTools` (cùng `queryKey`, để hai nơi không tải hai lần; tách hook ra file riêng nếu cần tránh import vòng). Cột có mã nằm trong `sorts` thì bật sắp xếp phía máy chủ của Ant Design: `sorter: true`, `sortOrder` điều khiển theo `value`. Không tự sắp dữ liệu ở trình duyệt.
- Bấm tiêu đề: tăng dần → giảm dần → bỏ sắp xếp. Gọi `onChange('cột')`, `onChange('-cột')`, `onChange(undefined)`. Chú giải khi rê chuột bằng tiếng Việt: "Bấm để sắp xếp tăng dần", "Bấm để sắp xếp giảm dần", "Bấm để bỏ sắp xếp".
- Kéo đổi độ rộng cột, double-click tay kéo và bấm nút "Cài đặt cột" (nằm trong tiêu đề) **không** được làm đổi sắp xếp.
- Tiêu đề đang sắp xếp phải có `aria-sort` đúng (Ant Design tự gắn, đừng làm mất khi dùng ô tiêu đề tuỳ biến). Mũi tên không đè chữ, cột canh phải vẫn canh phải; màu lấy từ token, đúng cả giao diện sáng và tối.
- Di động, chế độ thẻ: thêm ô chọn `aria-label="Sắp xếp"` (các cột sắp được, kèm "Mặc định") và nút đổi chiều `aria-label="Đổi chiều sắp xếp"` (chỉ hiện khi đã chọn cột) cạnh nút chuyển Thẻ / Bảng. Cột đang ẩn vẫn chọn được.

## 3. `components/filters/ListFilterTools.tsx`

- `FilterValue` và `SavedViewFilters` thêm `sort?: string`.
- Lưu bộ lọc thì lưu kèm `sort` đang dùng (không có thì bỏ khoá). Áp dụng bộ lọc đã lưu thì thay luôn `sort` (bộ lọc không có `sort` → `undefined`). `sort` không nằm trong `sorts` (mất quyền) thì bỏ qua, không gửi lên.
- Sửa / xoá điều kiện nâng cao phải giữ nguyên `sort`.
- Việc so "người dùng đã đổi gì chưa" trước khi tự áp bộ lọc mặc định phải tính cả `sort`.

## 4. Gắn vào 14 màn

Mọi màn đang dùng `ListFilterTools` (bảng ở mục 3 của `docs/GIAO_VIEC_UI_BO_LOC.md`, `module` lấy y như prop `module` đang truyền):

1. State `sort`, đưa vào `filterValue`, `handleApplyFilter`, tham số danh sách và `exportParams` (file Excel theo đúng thứ tự trên màn).
2. `DataTable` chính của màn nhận `sorting={{ module, value: sort, onChange }}`; đổi sắp xếp thì về trang 1. Bảng con trong popup không gắn.
3. Màn dùng chung nhiều loại (`kind`): đổi loại thì xoá `sort` cùng lúc với `conditions`.

## 5. Xong khi

- `npm run build` (trong `frontend/`) sạch (người giao việc tự chạy).
- Không sắp xếp thì request gửi đi y như trước (không có `sort`).
