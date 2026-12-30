# Giao việc giao diện: 5 màn báo cáo (Bán hàng, Xuất nhập tồn, Công nợ, Dòng tiền, Chi phí)

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/report_tables.rs` (mục 1–3), `report_finance.rs` (mục 4–5) và là nguồn đúng cho kiểu dữ liệu. Làm trên nhánh `feat/bao-cao-quan-tri`.

## Phạm vi

- Chỉ sửa trong `frontend/`. Không sửa `backend/`; thấy API thiếu hoặc sai thì ghi lại để báo, không tự tính bù ở giao diện.
- Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline CSS, màu và khoảng cách lấy từ token.
- Tạo 5 trang trong `frontend/src/pages/reports/`: `SalesReportPage.tsx`, `InventoryReportPage.tsx`, `DebtReportPage.tsx`, `CashReportPage.tsx`, `ExpenseReportPage.tsx`.
- Khai báo route lazy trong `frontend/src/App.tsx`, gỡ `comingSoon` của 5 tab trong `frontend/src/layouts/navigation.tsx`.
- Trong `frontend/e2e/specs/01-shell.spec.ts`, chuyển "Bán hàng", "Xuất nhập tồn", "Công nợ", "Dòng tiền", "Chi phí" của phân hệ Báo cáo từ `soon` sang `tabs`.

## Quy ước chung

- Gốc API: `/api/v1`. Mọi số tiền và số lượng trả về dạng **chuỗi**; hiển thị bằng `fmtNumber`. Giá trị `null` hiện "—" (không hiện 0).
- `from`, `to` bắt buộc, dạng `YYYY-MM-DD`, gồm cả hai đầu. Mặc định: đầu tháng này đến hôm nay. Dùng `ResponsiveRangePicker`, mốc chọn nhanh như `DashboardPage.tsx`.
- Phân trang ở máy chủ: `page`, `page_size` (tối đa 200). Đổi bộ lọc thì về trang 1. Máy chủ đã sắp xếp sẵn, không bật sắp xếp cột ở client (chỉ sắp được trang đang xem).
- Phản hồi: `{ page: { items, total, page, page_size }, totals }`. `totals` là tổng của **mọi trang**, truyền vào prop `totals` của `DataTable`; không tự cộng ở client.
- Dùng lại `FilterBar`, `DataTable`, `EmptyState`, `useOptions`. Có đủ trạng thái đang tải, trống, lỗi (`problemOf`).
- Nút "Xuất Excel": gọi địa chỉ `/export` cùng bộ lọc với `responseType: 'blob'`, cách tải như `components/ImportExcel.tsx`. Chỉ hiện khi có quyền `export`. Khi lỗi, thân phản hồi là Blob nên phải đọc ra JSON mới lấy được thông báo; giới hạn 10 lần / phút trả 429.

## 1. Bán hàng — `/reports/sales`

Quyền xem `report.sales.view`, xuất `report.sales.export`.
`GET /reports/sales`, `GET /reports/sales/export`

| Tham số | Ghi chú |
|---|---|
| `group_by` | Bắt buộc: `product`, `category`, `channel`, `salesperson`, `customer`, `day`, `month` |
| `warehouse_id`, `channel_id`, `salesperson_id`, `category_id` | Tuỳ chọn; danh mục gồm cả danh mục con |

Khoá `useOptions`: `warehouses`, `sales-channels`, `users`, `product-categories`.

Dòng: `key` (số, dùng làm `rowKey`), `code` (null khi nhóm theo ngày / tháng hoặc chưa phân loại), `name`, `orders`, `qty`, `revenue`, `returned_qty`, `returned_revenue`, `net_revenue`, `cogs`, `gross_profit`, `gross_margin` (%).

- `cogs`, `gross_profit`, `gross_margin` là `null` khi người xem không có `sales.order.view_cost`: ẩn hẳn 3 cột.
- Doanh thu thuần, lãi gộp có thể âm (kỳ chỉ có hàng trả).
- Tổng số đơn không bằng tổng cột "Số đơn" khi nhóm theo sản phẩm / danh mục, vì một đơn có nhiều sản phẩm. Lấy đúng `totals.orders`.
- Chú thích trên màn: "Doanh thu chưa VAT, không gồm phí ship, ghi theo ngày giao; hàng trả ghi theo ngày hoàn tất phiếu trả."

## 2. Xuất nhập tồn — `/reports/inventory`

Quyền xem `report.inventory.view`, xuất `report.inventory.export`.
`GET /reports/inventory`, `GET /reports/inventory/export`

Tham số tuỳ chọn: `q` (SKU, tên, barcode), `warehouse_id`, `category_id`.

Dòng (khoá = `variant_id` + `warehouse_id`): `sku`, `variant_name`, `unit_name`, `warehouse_name`, `opening_qty`, `in_qty`, `out_qty`, `closing_qty`, `opening_value`, `in_value`, `out_value`, `closing_value`.

- Gộp cột theo 4 nhóm Tồn đầu / Nhập / Xuất / Tồn cuối, mỗi nhóm có SL và Giá trị.
- Các cột giá trị là `null` khi không có `inventory.stock.view_value`: ẩn hẳn.
- Một dòng có thể có giá trị nhập mà SL nhập bằng 0 (chi phí mua hàng phân bổ vào tồn). Đây là số đúng.

## 3. Công nợ — `/reports/debt`

Quyền xem `report.debt.view` **và** quyền của phía đang xem: `debt.receivable.view` (AR) hoặc `debt.payable.view` (AP). Chỉ hiện phía người dùng có quyền. Xuất: `report.debt.export`.
`GET /reports/debt`, `GET /reports/debt/export`

Tham số: `side` bắt buộc (`AR` phải thu, `AP` phải trả); tuỳ chọn `q`, `owner_user_id`.

Dòng: `partner_id`, `code`, `name`, `owner_name`, `opening`, `increase`, `decrease`, `closing`, `overdue`, `aging` (mảng). Phản hồi có thêm `aging_titles` (tên cột, cùng thứ tự với `aging`, thay đổi theo cấu hình nên không viết cứng) và `aging_as_of`.

- `overdue` và `aging` là số **hiện tại** (`aging_as_of`), không theo kỳ đang chọn: phải ghi rõ trên màn.
- `closing` âm nghĩa là đối tác trả trước / trả thừa.

## 4. Dòng tiền — `/reports/cash`

Quyền xem `report.cash.view`, xuất `report.cash.export`.
`GET /reports/cash`, `GET /reports/cash/export`, `GET /reports/cash/forecast`

Tham số: `group_by` bắt buộc (`day`, `month`, `account`, `type`); tuỳ chọn `cash_account_id` (danh sách quỹ: `GET /cash-accounts/options`).

Dòng: `key` (chuỗi, dùng làm `rowKey`), `code`, `name`, `opening`, `receipts`, `payments`, `transfer_in`, `transfer_out`, `net`, `closing`.

- `opening`, `closing` là `null` khi nhóm theo `type`: ẩn hai cột.
- Chuyển quỹ nội bộ nằm ở cột riêng, không cộng vào Thu / Chi. Khi xem mọi quỹ, hai cột này bằng nhau.
- Chỉ có dòng cho ngày / tháng có phát sinh.

Khối "Dự kiến thu / chi" dùng `/reports/cash/forecast?days=30` (1–180), không phụ thuộc kỳ đang chọn. Phản hồi: `as_of`, `to`, `balance` (tiền hiện có), `overdue` và `totals` (mỗi cái có `receivable`, `payable`), `items` (`date`, `receivable`, `payable`).

- `totals` không gồm phần đã quá hạn (`overdue`); hiện riêng.
- Phía nào `null` là không có quyền xem công nợ phía đó: ẩn, không hiện 0.

## 5. Chi phí — `/reports/expense`

Quyền xem `report.expense.view`, xuất `report.expense.export`.
`GET /reports/expense`, `GET /reports/expense/export`

Tham số: `group_by` bắt buộc (`category`, `department`, `employee`, `account`, `month`); tuỳ chọn `category_id` (gồm danh mục con), `department_id`. Khoá `useOptions`: `expense-categories`, `departments`.

Dòng: `key` (chuỗi), `code`, `name`, `selling` (TK 641), `admin` (TK 642), `amount`, `share` (%).

- Số tiền có thể âm (kỳ chỉ có bút toán huỷ).
- Chú thích trên màn: "Chi phí chưa VAT theo sổ kế toán (TK 641, 642), khớp báo cáo Lãi lỗ; không gồm giá vốn và chi phí tài chính."

## Xong khi

1. `npm run build` không lỗi.
2. Xem được cả 5 màn ở giao diện sáng, tối và mobile 390px.
3. Đổi bộ lọc, chuyển trang, xuất Excel chạy đúng; tổng trên màn khớp dòng tổng trong file Excel.
