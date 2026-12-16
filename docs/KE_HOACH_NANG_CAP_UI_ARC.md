# KẾ HOẠCH NÂNG CẤP GIAO DIỆN MIHO MANAGER × ARC UI

Tài liệu theo dõi tiến độ rà soát, dọn nợ kỹ thuật CSS và áp dụng các pattern UI/UX chọn lọc từ **Arc UI (`uiarc.dev`)** vào **Miho Manager**, giữ nguyên 100% bảng màu **Rose Berry (Light/Dark)** và tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md).

---

## Giai đoạn 1 — Dọn nền CSS, Design Tokens & Sửa lỗi quy tắc UI (HOÀN THÀNH)

- [x] Bổ sung token phân tầng bề mặt `--bg-surface-raised`, viền `--border-hover` (Light & Dark) và `--z-selection-bar`, `--z-popup`, `--z-toast` trong `frontend/src/styles/tokens.css`.
- [x] Dọn bỏ ~270 dòng dead CSS điều hướng cũ trong `frontend/src/styles/navigation.css`, chuẩn hoá `z-index` và spacing theo `--space-*`.
- [x] Chuẩn hoá spacing lẻ (`14px`, `10px`) và `z-index` trong `frontend/src/styles/table.css`.
- [x] Gỡ bỏ inline CSS tại `frontend/src/pages/accounting/LedgerPage.tsx` (chuyển sang `.miho-tree-indent` + `--miho-tree-depth`).
- [x] Sửa `<Space size={6}>` → `size={8}` tại `StockDocumentsPage.tsx`, `ProfitPage.tsx` và sửa `key={i}` tại `DebtsPage.tsx`.
- [x] Bổ sung phản hồi nhấn nút `scale(0.97)` tôn trọng `prefers-reduced-motion` trong `frontend/src/styles/utilities.css`.

## Đợt P0 — Core Controls & ERP Inputs (HOÀN THÀNH)

- [x] Nâng cấp `FilterBar.tsx`: hỗ trợ **Active Filter Chips** (`activeFilters`) có nút xoá lẻ / `Xoá tất cả` và phím `Esc` xoá nhanh ô tìm kiếm.
- [x] Nâng cấp `DataTable.tsx`: hỗ trợ **Floating Selection Toolbar** (`selectionActions`, `selectionSummary`) và phím `Esc` bỏ chọn nhanh.
- [x] Nâng cấp `CrudPopup.tsx`: bổ sung chế độ `desktopMode="drawer"` (Slide-over Drawer cạnh phải trên Desktop).
- [x] Nâng cấp `FileUpload.tsx`: hỗ trợ dán ảnh/file trực tiếp từ clipboard (`Ctrl+V`) kèm tùy chọn `pasteZone`.
- [x] Tạo mới `MoneyInput.tsx` (ô nhập tiền VND `.tabular-nums` + chip cộng nhanh `quickAdd`).
- [x] Tạo mới `QuantityStepper.tsx` (ô chỉnh số lượng `−`/`+` chạm `>= 44×44px` trên Mobile, `Shift+↑/↓` nhảy 10x).
- [x] Tạo mới `SplitBar.tsx` (tái hiện Arc UI `split-bar` Pro theo màu Rose Berry, hover cập nhật readout, click legend tính lại 100%).
- [x] Nâng cấp `DashboardPage.tsx` bước đầu: thay `<Empty>` bằng `<EmptyState>`, thêm `Segmented` chọn nhanh kỳ (`7 ngày / 30 ngày / Tháng này / Quý này`) và tích hợp `SplitBar` cơ cấu nguồn tiền theo quỹ.
- [x] Build sạch (`tsc -b && vite build`), dựng Docker stack, tạo tài khoản QA `qa_admin` và kiểm thử trực quan PASS trên Desktop Light/Dark & Mobile `390×844`.

---

## Đợt P1 — Nâng cấp Dashboard, Báo cáo Tài chính & Đồng bộ FilterBar (ĐÃ HOÀN THÀNH CỐT LÕI)

- [x] **P1.1 — Biểu đồ Cầu nối Lợi nhuận & Donut tổng ở tâm (`OverviewCharts.tsx`)**: nâng cấp biểu đồ hiệu quả kinh doanh thành **Waterfall Bridge** (tái hiện `mrr-waterfall` Pro bằng ECharts 6 với 5 bước `Doanh thu thuần → Giá vốn → Lãi gộp → Chi phí HĐ → LN trước thuế`) và thêm tổng số quỹ ở tâm biểu đồ Donut.
- [x] **P1.2 — Thanh hạn mức & Slide-over Drawer Đối tác (`UsageMeter.tsx` + `PartnerDetail.tsx`)**: tái hiện `usage-meter` (nhiều phân đoạn nợ trong hạn/quá hạn + sọc chéo cảnh báo khi vượt hạn mức + tag trạng thái) gắn ngay đầu tab Công nợ của `PartnerDetail`, đồng thời nâng cấp `PartnerDetail` sang `desktopMode="drawer"` trượt cạnh phải.
- [x] **P1.3 — Đồng bộ `FilterBar` cho phân hệ Kế toán & Tài chính**: chuyển toàn bộ các trang còn dùng thanh lọc rời (`JournalPage.tsx` kèm Active Filter Chips, `AccountsPage.tsx`, `CashBookPage.tsx`) sang `<FilterBar>` chuẩn hoá (có Mobile Filter Sheet + phím `Esc` xoá nhanh).
- [x] **P1.4 — Cập nhật `docs/QUY_TAC_GIAO_DIEN.md`** đồng bộ kiến trúc 3 Ốc đảo nổi (Floating Islands) và phân tầng bề mặt `--bg-surface-raised`.
- [x] **P1.5 — Kiểm chứng Build (`npm run build`)** qua sạch 0 lỗi TypeScript (`tsc -b && vite build`) và kiểm thử trực quan trên Docker.

---

## Đợt P2 — Mở rộng Phân tích Nâng cao (HOÀN THÀNH)

- [x] Biểu đồ `Sunburst` (cơ cấu chi phí đa cấp TK 6xx/8xx, bấm cung drilldown) và `SankeyFlow` (luồng phân bổ Doanh thu → Giá vốn / Chi phí / Lợi nhuận với `focus: 'trajectory'`) bằng ECharts 6 tải lười trong `frontend/src/pages/reports/ProfitAnalytics.tsx`.
- [x] Bảng phân tích tỷ trọng **Bullet Scale** (tham chiếu Arc UI `budget-variance`) tích hợp ngay trên `ProfitPage.tsx` qua `Segmented` chuyển chế độ `Bảng Lãi lỗ | Biểu đồ & Tỷ trọng`.
- [x] Tạo component `InlineEdit.tsx` (sửa tại chỗ không nhảy layout, `Enter` lưu / `Esc` huỷ, rollback khi lỗi) sẵn sàng dùng cho các biểu mẫu/bảng quản trị.
- [x] Hỗ trợ `ContextMenu` chuột phải trên từng dòng `DataTable` (`rowContextMenu`, tích hợp mẫu trên `PriceListsPage.tsx`) và tạo `JsonViewer.tsx` (cây JSON đóng/mở có tìm kiếm & copy) tích hợp trong tab `Dữ liệu gốc (JSON)` của `ActivityPage.tsx`.
