# Giao việc giao diện: Chỉ số tồn kho và công nợ

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/report_metrics.rs` và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa trong `frontend/src/`. Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token. Không thêm thư viện, không thêm mục menu.
- Thêm tab vào hai màn đang có, giữ nguyên nội dung cũ làm tab đầu (không đổi tiêu đề thẻ, `tableKey`, bộ lọc, nút của phần cũ):
  - `pages/reports/InventoryReportPage.tsx`: tab "Xuất nhập tồn" (cũ) và "Vòng quay & ABC" (mới, đặt ở `InventoryAnalysisTab.tsx`).
  - `pages/reports/DebtReportPage.tsx`: tab "Tổng hợp công nợ" (cũ) và "Số ngày thu / trả tiền" (mới, đặt ở `DebtTurnoverTab.tsx`).
- Dùng lại `reportCommon.tsx` (chọn kỳ, xuất Excel, ghi chú, thẻ số tổng, phân trang, định dạng số). Bộ chọn kỳ và nút Xuất Excel thuộc tab đang mở. Tab mới chỉ gọi API khi được mở.

## 1. Vòng quay & ABC

`GET /reports/inventory/analysis` (xuất: `/export` cùng tham số, cần thêm `report.inventory.export`). Chỉ hiện tab khi có đủ `report.inventory.view`, `report.sales.view`, `sales.order.view_cost`, `inventory.stock.view_value`. Lỗi 403 (người chỉ xem dữ liệu của mình) thì hiện "Chỉ số tồn kho cần quyền xem dữ liệu toàn bộ hoặc theo kho".

Tham số: `from`, `to`, `warehouse_id`, `category_id`, `q`, `abc` (`A` / `B` / `C` / `N`), `idle_from` (số ngày), `sort` (`revenue` mặc định / `closing_value` / `days_of_stock` / `idle_days`), `page`, `page_size`.

Trả về `{ to, days, classes, idle, page, totals }`:
- `classes`: 4 phần tử `{ abc, count, net_revenue, closing_value, turnover, days_of_stock }`. Hiện 4 thẻ: "Nhóm A / B / C" và "Không bán trong kỳ" (`N`), mỗi thẻ gồm số SKU, doanh thu, giá trị tồn, số ngày tồn. Bấm thẻ để lọc theo nhóm, bấm lần nữa để bỏ lọc; dùng được bằng bàn phím (`button`, `aria-pressed`).
- `idle`: `{ days, count, value }`: dòng "N SKU còn tồn chưa bán từ 90 ngày, giá trị …" kèm nút lọc (`idle_from=90`).
- Dòng: `variant_id, sku, name, unit_name, abc, sold_qty, net_revenue, share, cumulative, cogs, average_value, turnover, days_of_stock, closing_qty, closing_value, last_sale, idle_days`. Cột nào `null` hiện "—". `abc` hiện bằng nhãn có chữ (không chỉ phân biệt bằng màu); `N` hiện "Không bán".
- Thứ tự cột: SKU, tên, nhóm, doanh thu thuần, tỷ trọng, luỹ kế, giá vốn, tồn bình quân, vòng quay, số ngày tồn, SL bán, tồn cuối (SL, giá trị), bán gần nhất, số ngày chưa bán, ĐVT.
- Bộ lọc: tìm SKU / tên, kho, danh mục, "Chưa bán từ" (30 / 60 / 90 / 180 ngày), "Sắp xếp theo" (Doanh thu, Giá trị tồn, Số ngày tồn, Số ngày chưa bán).
- Ghi chú: "Nhóm A là các SKU đứng đầu tạo ra 80% doanh thu, B là 15% tiếp theo, C là phần còn lại. Số ngày tồn = giá trị tồn bình quân × số ngày ÷ giá vốn hàng bán: tồn kho đủ bán trong bao nhiêu ngày." Khi `to` trong phản hồi sớm hơn ngày chọn thì thêm "Tính đến ngày dd/mm/yyyy (N ngày)".

## 2. Số ngày thu / trả tiền

`GET /reports/debt/turnover` (xuất: `/export`, cần `report.debt.export`). Quyền như báo cáo công nợ: `report.debt.view` và `debt.receivable.view` (AR) / `debt.payable.view` (AP); chỉ hiện phía có quyền.

Tham số: `side` (`AR` / `AP`), `from`, `to`, `q`, `owner_user_id`, `page`, `page_size`. Trả về `{ page, totals, to, days }`.

- 4 thẻ từ `totals`: "Số ngày thu tiền bình quân (DSO)" hoặc "Số ngày trả tiền bình quân (DPO)" (`days`), dư nợ bình quân (`average`), doanh số / giá trị mua trong kỳ (`flow`), vòng quay (`turnover`).
- Cột: mã, đối tác, NV phụ trách (`owner_name`), số ngày được nợ (`term_days`), đầu kỳ (`opening`), doanh số trong kỳ hoặc giá trị mua trong kỳ (`flow`), dư nợ bình quân, cuối kỳ (`closing`), vòng quay, số ngày (`days`); dòng tổng từ `totals`. Phía AR: `days` lớn hơn `term_days` khi `term_days` > 0 thì tô màu báo lỗi kèm chữ "quá hạn thoả thuận".
- Ghi chú AR: "DSO = phải thu bình quân × số ngày ÷ doanh số (gồm VAT, đã trừ hàng trả). Đơn thu hộ tính nợ cho đơn vị vận chuyển / sàn. Kỳ ngắn hoặc không phát sinh bán thì số ngày không có ý nghĩa hoặc hiện —." AP tương ứng: "DPO = phải trả bình quân × số ngày ÷ giá trị mua (gồm VAT, đã trừ hàng trả NCC)."

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
