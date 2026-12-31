# Giao việc giao diện: Biên bản đối chiếu công nợ

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/debt_reconciliations.rs` và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa trong `frontend/src/` và `frontend/e2e/specs/01-shell.spec.ts` (chuyển "Đối chiếu CN" từ `soon` sang `tabs`). Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token, `onError: (e) => void message.error(...)`. Không thêm thư viện.
- Tạo `frontend/src/pages/debts/DebtReconciliationsPage.tsx`, route lazy `/debts/reconciliations` trong `App.tsx`, gỡ `comingSoon` của tab "Đối chiếu CN".
- Thêm `DEBT_RECONCILIATION` vào kiểu của `AttachmentsPanel` và gắn vào popup chi tiết (bản ký / ảnh xác nhận của đối tác).
- Mẫu tham khảo: `pages/expenses/PayrollsPage.tsx` (popup, trạng thái), `pages/cash/CashVouchersPage.tsx` (in, `useCompany`), `components/common.tsx` `RefSelect` (`catalog="partners"`).

## API (gốc `/api/v1/debt-reconciliations`)

| Gọi | Quyền | Ghi chú |
|---|---|---|
| `GET /` | `debt.reconciliation.view` | Lọc `q`, `side` (`AR` / `AP`), `status`, `partner_id`; phân trang |
| `POST /` | `.create` | `{ side, partner_id, from_date, to_date, note }`; lập xong là nháp có đủ số liệu |
| `GET /{id}` | `.view` | Đầu biên bản, `lines`, `changed`, `current_closing`, `closing_in_words` |
| `PUT /{id}` | `.update` | `{ from_date, to_date, note, version }`; chỉ nháp; luôn lấy lại số liệu theo sổ |
| `DELETE /{id}` | `.delete` | Chỉ nháp |
| `POST /{id}/send` | `.post` | Nháp → Đã gửi. Lỗi `RECONCILIATION_OUTDATED` khi sổ đã đổi |
| `POST /{id}/confirm` | `.post` | `{ note? }`; từ Đã gửi / Có chênh lệch |
| `POST /{id}/dispute` | `.post` | `{ partner_balance, note? }`; từ Đã gửi / Có chênh lệch |
| `POST /{id}/reopen` | `.update`, thêm `.cancel` nếu đã xác nhận | `{ reason }` → về Nháp |
| `GET /{id}/export` | `.export` | File Excel (`responseType: 'blob'`) |

- Chỉ hiện phía người dùng có quyền: `debt.receivable.view` (AR), `debt.payable.view` (AP).
- `status`: `DRAFT` Nháp, `SENT` Đã gửi, `CONFIRMED` Đã xác nhận, `DISPUTED` Có chênh lệch.
- Dòng: `doc_type`, `doc_code`, `doc_date`, `description`, `increase`, `decrease`, `balance`. Số âm hiện bình thường. Số dư âm nghĩa là đối tác trả trước / trả thừa.
- Nút Xuất Excel dùng lại phần đọc lỗi Blob của `pages/reports/reportCommon.tsx` (`ReportExportButton`).

## Màn hình

1. Danh sách: số biên bản, phía, đối tác, kỳ, đầu kỳ, tăng, giảm, cuối kỳ, trạng thái, ngày gửi / xác nhận. Dòng Có chênh lệch hiện thêm phần lệch (`partner_balance` − `closing_balance`).
2. "Lập biên bản": chọn phía → đối tác (phía AP lọc `kind: 'supplier'`; phía AR không lọc) → khoảng ngày (mặc định tháng trước, có mốc chọn nhanh Tháng này / Tháng trước / Quý này / Năm nay, không quá hôm nay) → ghi chú → lập và mở luôn chi tiết.
3. Chi tiết: thông tin đối tác, 4 số tổng (đầu kỳ, tăng, giảm, cuối kỳ), bảng dòng phát sinh, ghi chú, ý kiến đối tác, file đính kèm.
4. `changed` = true: cảnh báo "Sổ công nợ đã thay đổi so với biên bản: số dư cuối kỳ theo sổ hiện tại là …". Nháp có nút "Cập nhật số liệu"; trạng thái khác thì gợi ý Mở lại để lập lại.
5. Nháp: sửa khoảng ngày và ghi chú, Cập nhật số liệu, Xoá, Đánh dấu đã gửi (xác nhận: "Hệ thống không tự gửi: hãy in hoặc xuất Excel gửi đối tác").
6. Đã gửi / Có chênh lệch: "Đối tác xác nhận" (ghi chú tuỳ chọn), "Báo chênh lệch" (số dư theo đối tác bắt buộc, cho nhập số âm, hiện ngay phần lệch), Mở lại (lý do bắt buộc).
7. In, Xuất Excel dùng được ở mọi trạng thái; bản in của Nháp có chữ "BẢN NHÁP".

## Mẫu in A4

- Tên, địa chỉ, MST đơn vị (từ `useCompany`); tiêu đề "BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ", số biên bản, kỳ đối chiếu.
- Bên A (đơn vị), Bên B (đối tác: tên, địa chỉ, MST, điện thoại).
- Bảng: ngày, số chứng từ, diễn giải, phát sinh tăng, phát sinh giảm, số dư; dòng đầu kỳ, dòng cộng phát sinh, dòng cuối kỳ.
- Câu kết luận theo số dư cuối kỳ: phía AR dương hoặc phía AP âm → "Bên B còn nợ Bên A"; phía AP dương hoặc phía AR âm → "Bên A còn nợ Bên B"; bằng 0 → "Hai bên không còn nợ nhau". Kèm số tiền và `closing_in_words`.
- Câu "Biên bản lập thành 02 bản, mỗi bên giữ 01 bản có giá trị như nhau." và chỗ ký của hai bên.
- Mọi chữ lấy từ dữ liệu phải thoát ký tự HTML như các mẫu in hiện có.

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
