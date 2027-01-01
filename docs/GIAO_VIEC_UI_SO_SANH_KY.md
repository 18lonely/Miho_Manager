# Giao việc giao diện: So sánh với kỳ trước / cùng kỳ năm trước

Dành cho Antigravity. API đã xong (`routes/reports.rs`, `report_tables.rs`, `report_finance.rs`) và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa trong `frontend/src/`. Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token. Không thêm thư viện, không thêm mục menu.
- Năm màn: `DashboardPage.tsx` (Tổng quan), `ProfitPage.tsx` (Lãi lỗ), `SalesReportPage.tsx`, `CashReportPage.tsx`, `ExpenseReportPage.tsx`. Không đổi `tableKey` và mã cột đang có.
- Mặc định **không so sánh**: màn hình và số liệu như hiện nay, không gửi tham số.

## API

- Tổng quan, Bán hàng, Dòng tiền, Chi phí (và `/export` của ba báo cáo sau) nhận `compare=previous` (kỳ liền trước) hoặc `compare=last_year` (cùng kỳ năm trước). Phản hồi có `compare: { from, to } | null`.
- Tổng quan: `previous: { profit?, orders? }` cùng cấu trúc với `profit`, `orders` ở ngoài. Phần "Tài chính & Tồn kho hiện tại" là số hiện tại nên không so sánh.
- Bán hàng: mỗi dòng và `totals` có `previous: { net_revenue, gross_profit, net_revenue_change, gross_profit_change } | null` (`gross_profit*` null khi không có quyền xem giá vốn).
- Dòng tiền: `previous: { receipts, payments, receipts_change, payments_change } | null`.
- Chi phí: `previous: { amount, change } | null`.
- Nhóm theo ngày / tháng: `previous` của từng dòng là null, chỉ dòng tổng có số.
- Lãi lỗ: `GET /reports/pnl?year=&compare=true` → mỗi dòng có thêm `previous` (số năm trước), `change`; `compare: { from, to }`. Năm đang chạy thì năm trước chỉ tính tới cùng ngày hôm nay.
- `*_change` là % (chuỗi, có thể âm); null khi kỳ trước bằng 0.

## Giao diện

1. Phần dùng chung trong `reportCommon.tsx`:
   - `ComparePicker`: ô chọn "Không so sánh" / "So với kỳ trước" / "So với cùng kỳ năm trước", `aria-label="So sánh"`, đặt cạnh bộ chọn kỳ.
   - `ChangeCell`: mũi tên lên / xuống + % (ví dụ "+12,5%", "−8%"); null mà kỳ trước bằng 0 và kỳ này khác 0 hiện "Mới", cả hai bằng 0 hiện "—". Không chỉ dùng màu: luôn có dấu hoặc mũi tên. Màu theo ý nghĩa: doanh thu, lãi, thu tăng là tốt; chi phí, chi tiền, tỷ lệ huỷ tăng là xấu (prop `goodWhen="up" | "down"`).
   - Dòng ghi chú "So với 01/12/2026 – 15/12/2026" lấy từ `compare`.
2. Ba báo cáo dạng bảng: khi so sánh thì thêm cột ngay sau cột chính, kèm dòng tổng:
   - Bán hàng: "DT thuần kỳ trước", "Tăng / giảm" sau Doanh thu thuần; "Lãi gộp kỳ trước", "Tăng / giảm" sau Lãi gộp (khi có quyền xem giá vốn).
   - Dòng tiền: "Thu kỳ trước", "Tăng / giảm" sau Thu; "Chi kỳ trước", "Tăng / giảm" sau Chi.
   - Chi phí: "Kỳ trước", "Tăng / giảm" sau Tổng chi phí.
   - Chọn cùng kỳ năm trước thì chữ "kỳ trước" trong tiêu đề cột đổi thành "năm trước". Nhóm theo ngày / tháng: cột hiện "—" ở từng dòng, dòng tổng vẫn có số, ghi chú thêm "Nhóm theo ngày / tháng chỉ so sánh ở dòng tổng".
   - Nút Xuất Excel gửi kèm `compare`.
3. Tổng quan: bốn thẻ Kinh doanh trong kỳ thêm một dòng tăng / giảm dưới số chính (doanh thu thuần, lãi gộp, số đơn: %; tỷ lệ huỷ / trả: số của kỳ so sánh, không tính %). Tính % từ số trong phản hồi bằng cùng công thức (kỳ này − kỳ trước) / |kỳ trước|.
4. Lãi lỗ: công tắc "So với năm trước" ở chế độ bảng; bật thì thêm cột "Năm trước" và "Tăng / giảm" ngay trước cột "Cả năm" (ghim phải cùng). Dòng giảm trừ, giá vốn, chi phí (`deductions`, `cogs`, `selling`, `admin`, `fin_expense`, `other_expense` và TK con 521, 632, 641, 642, 635, 811) tăng là xấu. Ghi chú khoảng ngày của năm trước. Bản in giữ nguyên.

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
