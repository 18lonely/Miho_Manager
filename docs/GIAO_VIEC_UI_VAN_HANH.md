# Giao việc giao diện: Chỉ số vận hành

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/report_operations.rs` và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa trong `frontend/src/`. Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token. Không thêm thư viện, không thêm mục menu.
- `pages/reports/SalesReportPage.tsx` thành 3 tab, giữ nguyên nội dung cũ (tiêu đề thẻ, `tableKey`, bộ lọc, so sánh kỳ, nút) ở tab đầu "Doanh số". Hai tab mới đặt ở file riêng: "Xử lý đơn & giao hàng" (`FulfillmentTab.tsx`) và "Hiệu suất nhân viên" (`StaffTab.tsx`).
- Làm theo cách đã dùng ở `InventoryReportPage.tsx` / `InventoryAnalysisTab.tsx`: bộ chọn kỳ và nút Xuất Excel nằm trong từng tab, `destroyOnHidden`, chỉ gọi API khi mở tab, dùng lại `reportCommon.tsx`.
- Cả hai tab dùng quyền `report.sales.view`, xuất Excel `report.sales.export`.

## 1. Xử lý đơn & giao hàng

`GET /reports/sales/fulfillment` (xuất: `/export` cùng tham số).

Tham số: `from`, `to`, `group_by` (`carrier` mặc định / `warehouse` / `channel` / `day` / `month`), `warehouse_id`, `channel_id`, `carrier_id`, `page`, `page_size`. Trả về `{ page, totals }`; mỗi dòng: `key, code, name, delivered, ship_hours, handover_hours, delivery_hours, total_hours, p90_hours, on_time_rate, failed, fail_rate`. Các cột giờ và tỷ lệ có thể null (hiện "—").

- 4 thẻ từ `totals`: "Thời gian xử lý trung bình" (`total_hours`, dòng phụ "90% đơn xong trong …" từ `p90_hours`), "Xác nhận → xuất kho" (`ship_hours`), "Tỷ lệ giao thất bại" (`fail_rate`, dòng phụ "N lượt thất bại / M đơn giao xong"), "Giao đúng hẹn" (`on_time_rate`).
- Giờ hiển thị dễ đọc bằng một hàm dùng chung: dưới 1 giờ thì phút ("36 phút"), dưới 48 giờ thì "5,5 giờ", từ 48 giờ thì "3,2 ngày".
- Cột: mã (ẩn khi nhóm theo ngày / tháng), tên, đơn giao xong, ba chặng (nhóm cột "Thời gian trung bình": Xuất kho, Bàn giao, Giao hàng), tổng, 90% đơn, đúng hẹn (%), lượt thất bại, tỷ lệ thất bại (%); dòng tổng từ `totals`. Tỷ lệ thất bại từ 10% trở lên dùng màu báo lỗi.
- Bộ lọc: nhóm theo (`aria-label="Nhóm theo"`), kho (`warehouses`), kênh bán (`sales-channels`), đơn vị vận chuyển (`shipping-carriers` hoặc khoá danh mục đang dùng ở màn Đơn bán).
- Ghi chú: "Tính trên các đơn giao xong trong kỳ, từ lúc xác nhận đơn. Đơn giao lại tính từ lần xuất kho đầu tiên. Tỷ lệ thất bại = lượt giao thất bại ÷ (lượt thất bại + đơn giao xong), tính cho đơn vị đã nhận giao lượt đó. Giao đúng hẹn chỉ tính đơn có ngày hẹn giao."

## 2. Hiệu suất nhân viên

`GET /reports/sales/staff` (xuất: `/export`).

Tham số: `from`, `to`, `group_by` (`employee` mặc định / `department`), `department_id`, `page`, `page_size`. Trả về `{ page, totals }`; mỗi dòng: `key, code, name, department_name, orders, order_value, average_order, cancelled, cancel_rate, net_revenue, gross_profit, gross_margin, overdue, expense, expense_rate`.

- Cột nhân viên: mã, tên, bộ phận, số đơn, giá trị đơn, giá trị TB/đơn, đơn huỷ, tỷ lệ huỷ (%), doanh thu thuần, lãi gộp, biên lãi gộp (%), nợ quá hạn hiện tại. Nhóm theo bộ phận: bỏ cột bộ phận, thêm "Chi phí (641, 642)" và "Chi phí / doanh thu (%)". Dòng tổng từ `totals`.
- Lãi gộp, biên lãi chỉ hiện khi có `sales.order.view_cost`; nợ quá hạn khi có `debt.receivable.view`; hai cột chi phí khi có `report.expense.view`.
- Đầu trang chọn "Nhân viên / Bộ phận" bằng `Segmented`; lọc theo bộ phận (`departments`).
- Ghi chú: "Số đơn tính theo ngày đặt đơn, không gồm đơn nháp; doanh thu thuần tính theo ngày giao và trừ hàng trả nên hai số có thể lệch kỳ. Nợ quá hạn là số hiện tại của khách nhân viên phụ trách." Khi nhóm theo bộ phận thêm: "Bộ phận lấy theo hồ sơ nhân viên hiện tại."

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
