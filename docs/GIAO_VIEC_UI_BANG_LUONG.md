# Giao việc giao diện: Bảng lương tháng

Dành cho Antigravity. API đã xong ở `backend/crates/miho-api/src/routes/payrolls.rs` và là nguồn đúng cho kiểu dữ liệu. Làm trên nhánh `feat/bao-cao-quan-tri`, sau khi xong [GIAO_VIEC_UI_BAO_CAO.md](GIAO_VIEC_UI_BAO_CAO.md).

## Phạm vi

- Chỉ sửa trong `frontend/`, tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md). API thiếu hoặc sai thì ghi lại để báo.
- Tạo `frontend/src/pages/expenses/PayrollsPage.tsx`, khai báo route lazy `/expenses/payrolls` trong `App.tsx`, gỡ `comingSoon` của tab "Bảng lương".
- `frontend/e2e/specs/01-shell.spec.ts`: chuyển "Bảng lương" từ `soon` sang `tabs`.
- Sổ nhật ký chung: bút toán có `source_type` = `PAYROLL` mở được bảng lương theo `source_id` (cách làm như `EXPENSE`).
- Mẫu tham khảo gần nhất: màn Chi phí hoạt động.

## API (gốc `/api/v1/payrolls`)

| Gọi | Quyền | Ghi chú |
|---|---|---|
| `GET /` | `expense.payroll.view` | Lọc `year`, `status`, `payment_status`; phân trang |
| `GET /suggest?month=YYYY-MM` | `.create` | Dòng gợi ý: lương, phụ cấp theo bảng lương đã ghi sổ gần nhất; `category_id` có thể null |
| `POST /` | `.create` | `{ month, note, lines }` |
| `GET /{id}` | `.view` | Đầu phiếu, `lines`, `paid_amount`, `journal_codes` |
| `PUT /{id}` | `.update` | `{ note, lines, version }`; chỉ nháp, không đổi được tháng; `lines` thay toàn bộ dòng cũ |
| `DELETE /{id}` | `.delete` | Chỉ nháp |
| `POST /{id}/post` | `.post` | Ghi sổ |
| `POST /{id}/pay` | `.post` + `cash.voucher.create` + `cash.voucher.post` | `{ cash_account_id, doc_date?, line_ids?, payment_method?, bank_reference? }`; bỏ `line_ids` là chi mọi dòng còn lại |
| `POST /{id}/cancel-payment` | `.cancel` + `cash.voucher.cancel` | `{ cash_voucher_id, reason }`; huỷ cả đợt chi của phiếu đó |
| `POST /{id}/cancel` | `.cancel` | `{ reason }`; chỉ khi chưa chi |

- Dòng gửi lên: `employee_id`, `category_id`, `base_salary`, `allowance`, `bonus`, `deduction`, `note`. Thực lĩnh = lương + phụ cấp + thưởng − khấu trừ; hiện tính tạm trên form, máy chủ tính lại. Bộ phận máy chủ tự lấy theo nhân viên.
- `category_id`: danh mục chi phí có `is_payroll` (`LUONG` vào 6421, `LUONG_BH` vào 6411).
- Trạng thái: `DRAFT`, `POSTED`, `CANCELLED`. Chi lương: `UNPAID`, `PARTIAL`, `PAID`. Dòng đã chi có `cash_voucher_id`, `voucher_code`, `paid_date`.
- Lỗi theo dòng có khoá `lines[i].truong`: hiện ngay tại ô của dòng đó. Thực lĩnh phải lớn hơn 0, nên dòng không trả lương thì xoá khỏi bảng.
- Lỗi nghiệp vụ: `PAYROLL_EXISTS` (tháng đã có bảng lương), `PAYROLL_PAID`, `PERIOD_CLOSED`, `VOUCHER_FROM_PAYROLL` (huỷ thẳng phiếu chi lương ở màn Phiếu chi).

## Luồng trên màn

1. "Lập bảng lương": chọn tháng → tự nạp dòng gợi ý → sửa nhanh ngay trong bảng, bỏ dòng thừa → Lưu nháp.
2. Nháp: Sửa, Xoá, Ghi sổ.
3. Đã ghi sổ: chọn dòng chưa chi hoặc tất cả → "Chi lương" (chọn quỹ, ngày). Mỗi đợt chi có nút huỷ.
4. Ghi sổ, chi và huỷ phải có bước xác nhận.

## Xong khi

1. `npm run build` không lỗi; xem được ở giao diện sáng, tối và mobile 390px.
2. Chạy trọn luồng: lập → ghi sổ → chi một phần → chi hết → huỷ từng đợt chi → huỷ bảng lương.
