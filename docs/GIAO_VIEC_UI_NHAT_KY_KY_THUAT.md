# Giao việc giao diện: nhật ký kỹ thuật

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/tech_logs.rs` và là nguồn đúng cho kiểu dữ liệu.

Chỉ sửa trong `frontend/src/`. Tuân thủ `docs/QUY_TAC_GIAO_DIEN.md`: không inline style, chỉ dùng token, chữ tiếng Việt. Không thêm thư viện. Bám theo `pages/monitor/ActivityPage.tsx` (cùng bố cục, cùng cách phân trang Trước / Sau).

## 1. API (đã có, quyền `monitor.tech.view`)

`GET /monitor/tech?level=&q=&from=&to=&before=&page_size=` → `{ items: Row[], next_cursor: number | null }`, mới nhất trước; dùng `useCursorPaged`.

```ts
interface Row {
  id: number; ts: string; level: 'ERROR' | 'WARN'; service: string;
  request_id: string | null; method: string | null; path: string | null;
  status_code: number | null; duration_ms: number | null; message: string; stack: string | null;
}
```

`GET /monitor/tech/stats` →

```ts
interface Stats {
  errors_24h: number; warnings_24h: number; keep_days: number; window_minutes: number;
  recent: { minutes: number; requests: number; per_minute: number; p95_ms: number | null;
            server_errors: number; rate_limited: number; rate_limited_ips: [string, number][] };
}
```

## 2. Màn `pages/monitor/TechLogsPage.tsx`, đường dẫn `/monitor/tech`

- Thêm route trong `App.tsx`; trong `layouts/navigation.tsx` bỏ `comingSoon` của mục `/monitor/tech` và thêm vào bảng tải trước như các màn khác.
- `Card` tiêu đề "Nhật ký kỹ thuật", ghi chú nhỏ "Lưu {keep_days} ngày gần nhất".
- Hàng số liệu (dùng lại kiểu thẻ số liệu sẵn có ở các màn báo cáo / giám sát, không tự chế kiểu mới), mỗi ô có nhãn đúng như sau: "Lỗi 24 giờ", "Cảnh báo 24 giờ", "Request / phút", "Thời gian xử lý p95" (đơn vị ms, `null` → "—"), "Bị giới hạn tần suất (429)". Ô 429: nếu có `rate_limited_ips` thì liệt kê IP và số lần (chú giải hoặc dòng phụ). Ba ô cuối ghi rõ "{window_minutes} phút gần nhất". Số liệu tự tải lại mỗi 30 giây khi tab đang mở; lỗi tải số liệu không làm hỏng bảng.
- `FilterBar`: ô tìm placeholder "Mã yêu cầu, thông điệp, đường dẫn"; `ResponsiveRangePicker` (không có khoảng mặc định); `Select` placeholder "Mức" với "Lỗi" (`ERROR`), "Cảnh báo" (`WARN`). Nút tải lại làm mới cả bảng và số liệu.
- `DataTable` `tableKey="tech-logs"`, `rowKey="id"`, các cột: Thời gian (`ts`, `fmtDateTime`), Mức (`level`, Tag đỏ "Lỗi" / cam "Cảnh báo"), Thông điệp (`message`), Yêu cầu (`key: 'request'`, `method` + `path`), Mã trả về (`status_code`), Xử lý (`duration_ms`, "123 ms"). Giá trị `null` để trống.
- Mở rộng dòng: thông điệp đầy đủ, "Mã yêu cầu" (có nút sao chép), và khối "Chi tiết" hiện `stack` giữ nguyên xuống dòng, phông đơn cách, cuộn trong khối, không làm tràn ngang trang. Hiện dạng chữ thường, không dựng HTML.
- Bấm vào mã yêu cầu thì lọc bảng theo mã đó (ô tìm hiện đúng mã).
- Trống: "Không có lỗi hay cảnh báo nào". Di động 390px không tràn ngang; sáng / tối đều đọc được.

## 3. Xong khi

- `npm run build` (trong `frontend/`) sạch (người giao việc tự chạy).
- Không có quyền `monitor.tech.view` thì không thấy mục menu.
