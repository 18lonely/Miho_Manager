# Giao việc giao diện: File đính kèm trên chứng từ

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/attachments.rs` và là nguồn đúng cho kiểu dữ liệu.

## Phạm vi

- Chỉ sửa trong `frontend/src/`, tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md) (không inline style, dùng token, `onError: (e) => void message.error(...)`). Không thêm thư viện.
- Tạo một component dùng chung `frontend/src/components/AttachmentsPanel.tsx` với prop `entityType`, `entityId`; gắn vào popup chi tiết của các chứng từ ở bảng dưới. Không viết riêng cho từng màn.
- Dùng lại `components/FileUpload.tsx` (có sẵn dán Ctrl+V qua `pasteZone`, giới hạn 10 MB), `FormSection`, `EmptyState`.

| Màn | `entity_type` |
|---|---|
| Đơn bán hàng | `SALES_ORDER` |
| Đơn mua hàng | `PURCHASE_ORDER` |
| Phiếu nhập kho, Phiếu xuất kho | `STOCK_DOCUMENT` |
| Chuyển kho | `STOCK_TRANSFER` |
| Khách trả hàng, Khách đổi hàng, Trả hàng NCC | `RETURN_ORDER` |
| Chi phí mua hàng | `LANDED_COST` |
| Đối soát COD / sàn | `COD_SETTLEMENT` |
| Phiếu thu / chi / chuyển quỹ | `CASH_VOUCHER` |
| Chi phí hoạt động | `EXPENSE` |

## API (gốc `/api/v1/attachments`)

| Gọi | Ghi chú |
|---|---|
| `GET /?entity_type=&entity_id=` | `{ items, can_edit }` |
| `POST /` | `{ entity_type, entity_id, file_id }`, `file_id` lấy từ `POST /files` do chính người dùng vừa tải; trả lại danh sách mới |
| `DELETE /{id}` | Gỡ file khỏi chứng từ; trả lại danh sách mới |

- Dòng: `id`, `file_id`, `original_name`, `mime_type`, `size_bytes`, `created_by_name`, `created_at`, `url`, `thumb_url` (null nếu không phải ảnh).
- `url` hết hạn sau 1 giờ: không lưu lâu, đặt `staleTime` thấp hơn và tải lại khi mở lại popup.
- `can_edit` do máy chủ tính: chỉ dựa vào nó để hiện nút thêm / gỡ, không tự kiểm mã quyền.

## Hành vi

- Chỉ hiện khi chứng từ đã lưu (có id). Đang tạo mới thì không gọi API, hiện một dòng nhắc "Lưu chứng từ trước rồi mới đính kèm được".
- Thêm / gỡ được ở mọi trạng thái, kể cả đã ghi sổ (hoá đơn thường về sau). Không làm form của chứng từ bị coi là đang sửa dở, không đổi `version`.
- Danh sách: ảnh hiện bản thu nhỏ, file khác hiện icon theo loại; tên file, dung lượng, người tải, thời gian. Bấm vào mở ở tab mới.
- Gỡ phải xác nhận. Có trạng thái đang tải, trống, lỗi. Nút tải lên khoá trong lúc đang tải.
- Đặt cuối popup, tiêu đề "File đính kèm" kèm số lượng; không tải trước dữ liệu khi popup đang đóng.
- Màn Nhật ký hoạt động: nếu có bảng nhãn hành động / phân hệ thì thêm `ATTACH` "Đính kèm file", `DETACH` "Gỡ file đính kèm", phân hệ `attachments` "File đính kèm".

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
