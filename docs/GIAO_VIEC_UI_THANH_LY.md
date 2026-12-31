# Giao việc giao diện: Bán thanh lý hàng lỗi trên đơn bán

Dành cho Antigravity. API đã xong; nguồn đúng cho kiểu dữ liệu là `routes/sales_orders.rs`, `returns.rs`, `options.rs` trong `backend/crates/miho-api/src/`.

## Phạm vi

- Chỉ sửa trong `frontend/src/` (không sửa `frontend/e2e`), tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md). Không thêm thư viện, không tạo màn mới.
- Sửa `pages/sales/SalesOrdersPage.tsx`, `pages/sales/ReturnsPage.tsx`, popup chọn sản phẩm dùng cho đơn bán.

## API

- Dòng đơn gửi lên và trả về có `stock_status`: `GOOD` (mặc định) hoặc `DEFECTIVE`.
- Chi tiết đơn nháp / chờ duyệt: mỗi dòng có `available_qty` (khả dụng hàng Tốt) và `defective_qty` (khả dụng hàng Lỗi). `GET /options/variants/picker` có `warehouse_id` cũng trả hai trường này.
- Chọn lô / serial khi xuất: `/inventory/lots`, `/inventory/serials` nhận `stock_status` (`GOOD` / `DEFECTIVE`).
- Đơn có dòng Lỗi luôn chuyển Chờ duyệt khi xác nhận, lý do `DEFECTIVE_SALE`.
- Dòng gốc khi lập phiếu khách trả / đổi (`GET /returns/origin`) có `stock_status`: hàng đã bán thanh lý chỉ nhập lại được `DEFECTIVE` (gửi `GOOD` bị từ chối).

## Đơn bán

1. Bảng dòng hàng khi sửa: thêm ô chọn "Tình trạng" (Tốt / Lỗi) cho từng dòng, mặc định Tốt. Mọi chỗ dựng dữ liệu gửi lên (lưu nháp, lưu và xác nhận, sao chép đơn nếu có) phải gửi kèm `stock_status`; mở lại nháp phải giữ đúng lựa chọn.
2. Số khả dụng và cảnh báo thiếu hàng của dòng tính theo tình trạng đang chọn. Đổi kho thì cập nhật cả hai số.
3. Cùng một SKU + ĐVT được có hai dòng khác tình trạng. Nếu màn đang gộp hoặc chặn dòng trùng thì tính trùng theo SKU + ĐVT + tình trạng.
4. Có ít nhất một dòng Lỗi: hiện một dòng nhắc trên form "Đơn có hàng lỗi bán thanh lý nên phải được duyệt trước khi giữ hàng."
5. Chế độ xem: dòng Lỗi có nhãn "Lỗi" cạnh tên hàng. Dòng Tốt không cần nhãn. Bản in A4 / A5 / K80: thêm "(hàng thanh lý)" sau tên hàng của dòng Lỗi.
6. Popup "Xuất kho": dòng Lỗi hiện nhãn "Lỗi" và tải lô / serial với `stock_status=DEFECTIVE`.
7. Popup chọn sản phẩm của đơn bán: khi `defective_qty` > 0 thì hiện thêm số "Lỗi: n" cạnh khả dụng. Thêm vào đơn vẫn mặc định là Tốt.

## Khách trả hàng / đổi hàng

- Dòng gốc `DEFECTIVE`: ô tình trạng nhập lại đặt sẵn Lỗi và khoá, kèm chú thích "Hàng đã bán thanh lý".

## Xong khi

1. `npm run build` không lỗi.
2. Bảng dòng hàng không vỡ ở 1440px và mobile 390px, sáng và tối.
