# Giao việc giao diện: Thiết kế mẫu in

Dành cho Antigravity. Phần lõi đã xong và là nguồn đúng, **không sửa**: `frontend/src/print/` (kiểu `Layout`, danh mục `DOC_SPECS`, `renderDocument`, `latestDocument`) và API `backend/crates/miho-api/src/routes/print_templates.rs`.

## Phạm vi

- Tạo `frontend/src/pages/admin/PrintTemplatesPage.tsx` (có thể tách phần soạn mẫu sang `frontend/src/pages/admin/printTemplates/`), route lazy `/admin/print-templates` trong `App.tsx`, thêm prefetcher và gỡ `comingSoon` của "Mẫu in" trong `layouts/navigation.tsx`, CSS trong `styles/utilities.css`.
- Sửa `frontend/e2e/specs/01-shell.spec.ts`: chuyển "Mẫu in" từ `soon` sang `tabs` của nhóm Hệ thống.
- Không sửa màn nào khác (phiên khác đang sửa `FilterBar` và các màn danh sách). Tuân thủ [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md): không inline style, dùng token, `onError: (e) => void message.error(...)`. Không thêm thư viện: kéo thả dùng `Reorder` của `motion/react` (đã có trong dự án).

## API (gốc `/api/v1/print-templates`)

| Gọi | Quyền | Ghi chú |
|---|---|---|
| `GET /` | `admin.print_template.view` | `{ items: [{ id, doc_type, name, paper_size, layout, is_default, version, updated_at }] }` |
| `POST /` | `.create` | `{ doc_type, name, paper_size, layout }` → mẫu vừa tạo |
| `PUT /{id}` | `.update` | Như trên kèm `version` |
| `DELETE /{id}` | `.delete` | Xoá mẫu mặc định thì loại phiếu quay về mẫu gốc |
| `POST /{id}/default` | `.update` | Đặt mặc định |
| `POST /reset-default` | `.update` | `{ doc_type }`: in lại bằng mẫu gốc |

Loại phiếu, tên, khổ giấy, mẫu gốc, biến, cột, dữ liệu mẫu đều lấy từ `DOC_SPECS`. Giới hạn: cỡ chữ 8–24, lề 0–40 mm, chữ trong khối 6–60 (0 = theo cỡ chung), logo 5–60 mm, chỗ ký 0–60 mm, tối đa 6 chữ ký.

## Màn 1: danh sách mẫu

- Mỗi loại phiếu trong `DOC_SPECS` là một nhóm: tên, khổ giấy, và các mẫu của nó. Dòng đầu luôn là "Mẫu gốc" (không có trong CSDL, không sửa / xoá được).
- Mẫu đang dùng có nhãn "Đang dùng khi in": mẫu có `is_default`, không có thì là Mẫu gốc.
- Thao tác: Mẫu gốc: Xem, Sao chép thành mẫu mới, Dùng mẫu này (gọi `reset-default`, chỉ khi đang dùng mẫu khác). Mẫu khác: Sửa, Sao chép, Dùng mẫu này, Xoá (hỏi lại). Ẩn nút theo quyền.
- Sao chép: hỏi tên mẫu, tạo xong mở luôn màn soạn.

## Màn 2: soạn mẫu (popup rộng hoặc toàn màn hình)

- Trái: danh sách khối. Kéo để đổi thứ tự; có thêm nút Lên / Xuống cho bàn phím và điện thoại. Mỗi khối có công tắc hiện / ẩn, tên khối, bấm để mở phần sửa ngay bên dưới. Nút "Thêm khối": Chữ, Thông tin, Đường kẻ, Chữ ký, Đơn vị & logo; và Bảng hàng, Tổng tiền khi `DocSpec` có `columns` / `totals`. Xoá được khối (không cần hỏi lại vì có Hoàn tác).
- Phần sửa theo loại khối (xem chú thích từng trường trong `print/layout.ts`):
  - Chữ: nội dung nhiều dòng, căn lề, cỡ chữ, đậm, nghiêng, "Ẩn khi không có dữ liệu".
  - Thông tin: 1 hoặc 2 cột; các dòng nhãn + nội dung, chiếm cả hàng, ẩn khi trống; thêm / xoá / đổi thứ tự dòng.
  - Bảng hàng: kiểu Bảng hoặc Bill; hiện lô / serial / ghi chú dưới tên hàng; danh sách cột bật tắt, sửa tên cột, đổi thứ tự.
  - Tổng tiền: bật tắt dòng, sửa tên, in đậm, đổi thứ tự.
  - Chữ ký: thêm / xoá người ký, chức danh, ghi chú, tên in sẵn, khoảng trống để ký.
  - Đơn vị & logo: hiện logo, chiều cao logo, địa chỉ, MST, điện thoại, email, chữ góc phải. Ghi chú: "Logo và thông tin đơn vị lấy từ Cấu hình hệ thống".
- Ô chữ nào dùng được biến thì có nút "Chèn dữ liệu" mở danh sách `vars` (tên tiếng Việt, tìm được), chèn `{ma}` vào đúng vị trí con trỏ. Chữ giữa `**` in đậm: có dòng hướng dẫn. Gõ biến không có trong `vars` thì cảnh báo ngay dưới ô.
- Trên cùng: tên mẫu, khổ giấy (A4 / A5 / K80), hướng giấy (ẩn với K80), kiểu chữ (Không chân / Có chân), cỡ chữ, lề.
- Phải: xem trước bằng `<iframe sandbox="" srcDoc={renderDocument(layout, paper, data, company, false)} title="Xem trước mẫu in">`, cập nhật ngay khi sửa (trễ tối đa 200 ms), nền xám, tờ giấy đúng tỷ lệ khổ giấy. Chọn dữ liệu: "Dữ liệu mẫu" (`spec.sample`) hoặc "Chứng từ gần nhất" (`latestDocument`, tên lý do phiếu kho tra từ `useLookups` như cách `StockDocumentsPage` đang làm; chưa có chứng từ hoặc không có quyền thì báo và giữ dữ liệu mẫu). `company` lấy từ `useCompany`.
- Nút: Hoàn tác / Làm lại (lịch sử trong lần mở), "Khôi phục mẫu gốc" (đưa bố cục về `spec.layout`, hỏi lại), In thử (mở cửa sổ in với dữ liệu đang xem), Lưu. Đóng khi chưa lưu thì hỏi lại.
- Mẫu gốc mở ở chế độ chỉ xem: không sửa được, có nút "Sao chép thành mẫu mới".
- Mobile 390px: hai tab "Bố cục" và "Xem trước" thay cho chia đôi.

## Xong khi

1. `npm run build` không lỗi.
2. Xem được ở giao diện sáng, tối và mobile 390px.
