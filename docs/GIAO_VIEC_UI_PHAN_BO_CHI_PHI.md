# Giao việc giao diện: Phân bổ chi phí quản trị

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/allocations.rs` và là nguồn đúng cho kiểu dữ liệu. Nghiệp vụ: §5.10 của [KE_HOACH_DU_AN.md](KE_HOACH_DU_AN.md).

## Phạm vi

- Chỉ sửa trong `frontend/src/` và `frontend/e2e/specs/01-shell.spec.ts` (chuyển "Phân bổ CP" từ `soon` sang `tabs`). Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token, `onError: (e) => void message.error(...)`. Không thêm thư viện.
- Tạo `frontend/src/pages/expenses/AllocationsPage.tsx`, route lazy `/expenses/allocations` trong `App.tsx`, thêm preload và gỡ `comingSoon` của tab "Phân bổ CP" trong `layouts/navigation.tsx`.
- Mẫu tham khảo: `pages/expenses/PayrollsPage.tsx` (popup), `pages/reports/reportCommon.tsx` (xuất Excel, thẻ số tổng), `pages/reports/SalesReportPage.tsx` (bảng báo cáo).

## API (gốc `/api/v1/allocations`)

| Gọi | Quyền | Ghi chú |
|---|---|---|
| `GET /rules` | `expense.allocation.view` | `{ items: Rule[] }`, đã xếp theo ưu tiên |
| `POST /rules`, `PUT /rules/{id}` | `.create` / `.update` | `{ code, name, target_type, basis, target_ids, category_ids, department_ids, priority, is_active, version }` (`version` khi sửa) |
| `DELETE /rules/{id}` | `.delete` | Chỉ khi `run_count` = 0 |
| `GET /periods` | `.view` | `{ items: [{ id, code, start_date, end_date, status }] }`, mới nhất trước |
| `GET /periods/{id}` | `.view` | `{ period, items: [{ rule, pool_amount, basis_total, target_count, issue, run, changed, warnings }], reversed: Run[] }` |
| `GET /preview?period_id=&rule_id=` | `.view` | `{ period, rule, pool, pool_amount, basis_total, results, issue }` |
| `POST /runs` | `.run` | `{ period_id, items: [{ rule_id, pool_amount, basis_total }] }`: gửi lại đúng hai số đã hiện |
| `GET /runs/{id}` | `.view` | `{ run, period, rule_code, rule_name, results }`; nguồn chi phí ở `run.snapshot.pool` |
| `POST /runs/{id}/reverse` | `.run` | `{ reason }` bắt buộc |
| `GET /report?from=YYYY-MM&to=YYYY-MM&target_type=` | `report.profit.view` + `sales.order.view_cost` | `{ page, totals, summary }`, phân trang `page`, `page_size` |
| `GET /report/export` | `report.profit.export` + `sales.order.view_cost` | File Excel |

- `target_type`: `CHANNEL` Kênh bán, `PRODUCT` Sản phẩm (SKU). `basis`: `REVENUE` Doanh thu thuần, `QTY` Số lượng bán thuần.
- `target_ids`: id kênh bán (CHANNEL) hoặc id danh mục sản phẩm (PRODUCT); trống = tất cả. Đổi loại đích thì xoá lựa chọn này.
- `ratio` từ 0 đến 1, hiện dạng %. Số tiền là chuỗi số thập phân; gửi lại `pool_amount`, `basis_total` nguyên chuỗi, không qua `Number`.
- `run.status`: `CONFIRMED` Đã phân bổ, `REVERSED` Đã đảo. `period.status` khác `OPEN` là kỳ đã đóng: ẩn nút chạy và đảo.

## Màn hình: một trang, 3 tab

1. **Theo kỳ** (mặc định). Ô chọn kỳ (mặc định kỳ mới nhất). Bảng quy tắc: mã, tên, đích, tiêu thức, chi phí nguồn, số đích, trạng thái, người chạy / lúc chạy, thao tác.
   - Trạng thái: chưa chạy; đã phân bổ; `changed` → "Cần chạy lại" kèm giải thích "Chi phí, doanh thu hoặc quy tắc đã đổi sau khi phân bổ: đảo rồi chạy lại". Có `issue` → hiện `issue.message`, không cho chạy.
   - `warnings`: hiện cảnh báo ngay tại dòng, đọc được trên điện thoại (không chỉ nằm trong tooltip).
   - Bấm "Xem trước" → popup: tổng chi phí nguồn, bảng nguồn (danh mục, bộ phận, số tiền), bảng kết quả (mã, tên đích, tiêu thức, tỷ lệ, số tiền, dòng tổng), nút "Xác nhận phân bổ".
   - Nút "Chạy tất cả" cho các quy tắc đang dùng, chưa chạy, không có `issue`; hỏi lại trước khi chạy và liệt kê tên quy tắc. Có `warnings` thì nhắc trong hộp hỏi.
   - Lượt đã chạy: "Xem kết quả" (từ `GET /runs/{id}`), "Đảo" (popup lý do bắt buộc).
   - Lỗi `ALLOCATION_OUTDATED`: báo lỗi và tải lại bản xem trước.
   - Bảng nhỏ "Lượt đã đảo" (chỉ khi có): quy tắc, số tiền, người / lúc đảo, lý do.
   - Kỳ đã đóng: thông báo "Kỳ đã đóng, chỉ xem".
2. **Quy tắc**. Bảng và popup thêm / sửa: mã, tên, đích, tiêu thức, danh mục chi phí (nhiều, dạng cây), bộ phận (nhiều), phạm vi đích, ưu tiên, đang dùng. Ghi chú trong popup: "Chọn cả danh mục và bộ phận thì chỉ lấy chi phí khớp cả hai. Chọn mục cha là gồm mọi mục con." Quy tắc đã có lượt chạy thì không hiện nút xoá.
3. **Lãi lỗ sau phân bổ** (chỉ hiện khi có đủ hai quyền). Chọn Kênh bán / Sản phẩm, tháng đầu, tháng cuối (mặc định tháng này), nút Xuất Excel.
   - 4 số tổng từ `summary`: tổng chi phí 641 / 642, chi phí đơn hàng, đã phân bổ, chưa phân bổ. `unallocated` âm → cảnh báo "Đã phân bổ nhiều hơn chi phí thực tế: có quy tắc trùng nguồn hoặc cần chạy lại".
   - Cột: mã, tên, `net_qty`, `net_revenue`, `cogs`, `gross_profit`, `shipping_revenue`, `order_costs`, `allocated`, `profit`, `margin` (%); dòng tổng từ `totals`. Phía Sản phẩm bỏ hai cột phí ship thu khách và chi phí đơn hàng, thêm ghi chú: "Phí ship và chi phí đơn hàng gắn theo đơn nên không chia cho từng sản phẩm; chọn Kênh bán để xem đủ."
   - Lãi âm dùng màu báo lỗi của token.

Ghi một dòng ở đầu trang: "Phân bổ chỉ phục vụ báo cáo quản trị, không sinh bút toán."

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
