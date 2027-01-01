# Giao việc giao diện: nút Xuất Excel trên các màn danh sách

Dành cho Antigravity. API đã xong; phần dùng chung ở `backend/crates/miho-api/src/routes/list_export.rs`, mỗi danh sách có hàm `export` trong file route của nó.

## Phạm vi

- Chỉ sửa các file màn hình liệt kê dưới đây trong `frontend/src/pages/`. Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, không thêm CSS mới nếu không thật cần, không thêm thư viện.
- Dùng lại `ReportExportButton` trong `pages/reports/reportCommon.tsx` (import, **không sửa** file này: phiên khác đang sửa). Nút tự tải file, báo lỗi và hiện trạng thái đang chạy.
- Không đổi bộ lọc, cột, `tableKey`, nút hay luồng đang có.

## Nút

Mỗi màn thêm một nút, đặt cạnh nút "Import Excel" nếu có, nếu không thì trong nhóm nút của tiêu đề / thanh lọc, **trước** nút chính (Thêm / Tạo), để nút chính vẫn ở cuối.

- `params` = đúng bộ lọc đang áp cho danh sách (giá trị gửi lên API danh sách), **bỏ `page` và `page_size`**. Bộ lọc đổi thì file đổi theo.
- `allowed` = có cả quyền `.view` và `.export` của màn.

| Màn | File | `url` | Quyền xuất | `fallbackFilename` |
|---|---|---|---|---|
| Đơn bán hàng | `sales/SalesOrdersPage.tsx` | `/sales-orders/export` | `sales.order.export` | `don-ban-hang.xlsx` |
| Khách trả hàng, Khách đổi hàng, Trả hàng NCC | `sales/ReturnsPage.tsx` | `/returns/export` (có `return_type`) | `sales.return.export` / `purchase.return.export` (theo `TEXT[kind].perm`) | `tra-doi-hang.xlsx` |
| Đơn mua hàng | `purchase/PurchaseOrdersPage.tsx` | `/purchase-orders/export` | `purchase.order.export` | `don-mua-hang.xlsx` |
| Khách hàng, NCC, ĐVVC & sàn | `partners/PartnersPage.tsx` | `/partners/export` (có `kind`) | `partner.customer.export` / `partner.supplier.export` / `partner.collector.export` | `doi-tac.xlsx` |
| Sản phẩm | `products/ProductsPage.tsx` | `/products/export` | `product.product.export` | `san-pham.xlsx` |
| Tồn kho & vị trí | `inventory/StockPage.tsx` | `/inventory/balances/export` | `inventory.stock.export` | `ton-kho.xlsx` |
| Phiếu nhập kho, Phiếu xuất kho | `inventory/StockDocumentsPage.tsx` | `/stock-documents/export` (có `kind`) | `inventory.receipt.export` / `inventory.issue.export` | `phieu-kho.xlsx` |
| Phiếu thu chi | `cash/CashVouchersPage.tsx` | `/cash-vouchers/export` | `cash.voucher.export` | `phieu-thu-chi.xlsx` |
| Chi phí hoạt động | `expenses/ExpensesPage.tsx` | `/expenses/export` | `expense.expense.export` | `chi-phi-hoat-dong.xlsx` |
| Công nợ phải thu, phải trả | `debts/DebtsPage.tsx` | `/debts/summary/export` (có `side`) | `debt.receivable.export` / `debt.payable.export` | `cong-no.xlsx` |

Quá 20.000 dòng thì API trả lỗi `EXPORT_TOO_LARGE` kèm câu hướng dẫn thu hẹp bộ lọc; nút đã tự hiện câu này.

## Xong khi

1. `npm run build` không lỗi.
2. Hàng nút không tràn ngang ở mobile 390px, đúng ở giao diện sáng và tối.
