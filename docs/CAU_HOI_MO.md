# PHIẾU CÂU HỎI MỞ — MIHO MANAGER (đi kèm KE_HOACH_DU_AN.md v0.1)

> ✅ **Đã trả lời ngày 07/12/2026** — câu trả lời đã cập nhật vào KE_HOACH_DU_AN.md v0.2 (§2.2). Câu hỏi còn lại xem §15 của kế hoạch.

**Cách trả lời nhanh:** mỗi câu có sẵn phương án A/B/C, ⭐ là phương án khuyến nghị.
- Bạn có thể trả lời gọn trong chat, ví dụ: `Q11: B · Q12: A · Q31: 4 cấp, 1 SKU nhiều vị trí`
- Hoặc: `Đồng ý mọi ⭐, trừ Q11: B, Q36: A`
- Hoặc điền thẳng vào dòng **Trả lời:** trong file này.
- Câu có 🔴 ảnh hưởng lớn đến thiết kế CSDL/nghiệp vụ — nên ưu tiên trả lời.

---

## 1. Phạm vi & nền tảng

**Q01. App di động**
- A. Chỉ web responsive (dùng tốt trên máy tính bảng/điện thoại) ⭐
- B. Web + PWA (cài lên màn hình điện thoại như app)
- C. Cần app native riêng (giai đoạn sau)

Trả lời:

**Q56. Đội phát triển & thời hạn** — bao nhiêu người, có hạn go-live mong muốn không?

Trả lời:

**Q57. 🔴 Dữ liệu cũ** — hiện đang dùng phần mềm/Excel nào? Cần chuyển những gì?
- A. Chỉ danh mục (SP, KH, NCC) + số dư đầu (tồn, công nợ, quỹ) ⭐
- B. A + lịch sử đơn hàng
- C. Bắt đầu trắng

Trả lời (kèm tên phần mềm đang dùng):

**Q58. Tên miền** cho app và MCP (vd `app.miho.vn`, `mcp.miho.vn`)?

Trả lời:

**Q63. 🔴 Quy mô thực tế**
- 1.000 người đồng thời là: A. Nhân viên nội bộ · B. Có cả khách/đối tác truy cập
- Ước tính: số đơn/ngày, số SKU, số kho, số nhân viên dùng hệ thống?

Trả lời:

---

## 2. Đơn hàng

**Q11. 🔴 Thời điểm ghi nhận doanh thu & công nợ phải thu**
- A. Khi **Đã xuất hàng** (đơn giản, phổ biến với SME)
- B. Khi **Đã giao** (đúng chuẩn mực hơn; lúc xuất hàng ghi qua TK 157 hàng gửi đi bán) ⭐

Trả lời:

**Q12. Điều kiện "Hoàn tất" đơn**
- A. Tự động khi Đã giao + đã thanh toán đủ ⭐
- B. Người dùng bấm tay
- C. Tự động khi Đã giao (đơn còn nợ vẫn Hoàn tất, công nợ theo dõi riêng)

Trả lời:

**Q13. Phí vận chuyển thu của khách**
- Chịu VAT? A. Không · B. Có, thuế suất ___%
- Hạch toán: A. Doanh thu dịch vụ 5113 ⭐ · B. Ghi giảm chi phí vận chuyển

Trả lời:

**Q14. Làm tròn tiền**
- A. Làm tròn đến đồng ở từng dòng, tổng = cộng các dòng ⭐
- B. Chỉ làm tròn ở tổng đơn
- C. Như A và làm tròn tổng thanh toán đến hàng nghìn

Trả lời:

**Q15. 🔴 Quy tắc bắt buộc duyệt đơn** (chọn nhiều, điền ngưỡng)
- [ ] CK dòng hoặc CK toàn đơn vượt ___%
- [ ] Vượt hạn mức công nợ của KH
- [ ] Giá bán thấp hơn giá vốn
- [ ] Tổng đơn trên ___ đồng
- Người duyệt: vai trò ___ · Duyệt nhiều cấp? A. Không ⭐ · B. Có

Trả lời:

**Q16. Hạn thanh toán của đơn tính từ**
- A. Ngày đặt · B. Ngày xuất hàng · C. Ngày giao ⭐

Trả lời:

**Q17. 🔴 Khi tồn khả dụng không đủ**
- A. Chặn, không cho xác nhận ⭐
- B. Cho xác nhận một phần, phần thiếu chờ hàng (backorder)
- C. Chỉ cảnh báo, vẫn cho xác nhận (cho phép giữ hàng âm)

Trả lời:

**Q18. Chọn lô/serial**
- A. Thủ kho chọn khi xuất (hệ thống gợi ý lô hạn gần nhất) ⭐
- B. Sales được chỉ định lô/serial ngay khi tạo đơn (tuỳ chọn)

Trả lời:

**Q19. Giao thất bại / hoàn về**
- Phí ship chiều về: A. Công ty chịu, ghi vào chi phí đơn ⭐ · B. Thu của khách
- Sau khi hàng về: A. Cho giao lại trên cùng đơn ⭐ · B. Bắt buộc huỷ, tạo đơn mới

Trả lời:

**Q55. Huỷ đơn đã thu tiền (cọc)**
- A. Người dùng chọn: hoàn tiền (phiếu chi) hoặc giữ làm tiền khách trả trước ⭐
- B. Luôn hoàn tiền

Trả lời:

**Q38. Mẫu in cần có** (chọn nhiều; nếu có mẫu sẵn vui lòng gửi)
- [ ] Đơn hàng A4 · [ ] Phiếu giao hàng A5 · [ ] Bill K80 · [ ] Phiếu xuất/nhập kho · [ ] Phiếu thu/chi (01-TT, 02-TT) · [ ] Tem barcode · [ ] PO gửi NCC · [ ] Biên bản đối chiếu công nợ

Trả lời:

---

## 3. Khách hàng / Nhà cung cấp

**Q20. Địa chỉ**
- A. 2 cấp mới: Tỉnh/TP – Phường/Xã (theo sắp xếp hành chính từ 01/07/2025) ⭐
- B. 3 cấp cũ: Tỉnh – Quận/Huyện – Phường/Xã

Trả lời:

**Q21. SĐT khách hàng**
- Duy nhất? A. Bắt buộc duy nhất ⭐ · B. Cho trùng, chỉ cảnh báo
- Nhiều SĐT/KH? A. 1 SĐT chính + người liên hệ có SĐT riêng ⭐ · B. Nhiều SĐT ngang hàng

Trả lời:

**Q22. Loại khách hàng ban đầu** (vd: Lẻ, Sỉ, Đại lý, Doanh nghiệp…) — liệt kê:

Trả lời:

**Q23. Đối tác vừa là KH vừa là NCC — bù trừ công nợ**
- A. Có chứng từ bù trừ phải thu – phải trả ⭐
- B. Không cần

Trả lời:

---

## 4. Mua hàng

**Q24. Nhận hàng vượt SL trên PO**
- A. Không cho phép · B. Cho vượt tối đa ___% ⭐ · C. Không giới hạn

Trả lời:

**Q25. 🔴 Công nợ NCC ghi nhận khi**
- A. Nhập kho (theo SL thực nhận × giá PO) ⭐
- B. Khi nhận hoá đơn NCC (cần đối chiếu PO – phiếu nhập – hoá đơn)

Trả lời:

**Q26. Chi phí mua hàng (landed cost) về sau khi hàng đã bán một phần**
- Phần của hàng đã bán: A. Ghi vào giá vốn kỳ hiện tại ⭐ · B. Cách khác: ___
- Hạch toán: A. Gộp vào giá hàng TK 1561 ⭐ · B. Tách TK 1562 (đúng TT200, cuối kỳ phân bổ)

Trả lời:

---

## 5. Đổi trả

**Q27. Đổi hàng**
- Giá hàng mới: A. Giá hiện hành theo bảng giá ⭐ · B. Giá trên đơn gốc (nếu cùng SKU)
- Hàng giao mới: A. Đi qua giao vận như đơn thường (ĐVVC, trạng thái) ⭐ · B. Giao tại chỗ, xuất kho ngay

Trả lời:

**Q28. Trả hàng NCC có bắt buộc gắn phiếu nhập gốc?**
- A. Bắt buộc (để lấy đúng giá & lô) ⭐ · B. Không bắt buộc

Trả lời:

**Q29. Trả hàng không có đơn gốc**
- A. Không cho phép ⭐ · B. Cho phép, giá trả nhập tay, cần duyệt

Trả lời:

---

## 6. Sản phẩm & kho

**Q30. Tồn kho tối thiểu đặt theo**
- A. SKU toàn công ty · B. SKU × từng kho ⭐

Trả lời:

**Q31. 🔴 Cấu trúc vị trí kho**
- Số cấp: A. Kho – Khu – Kệ – Tầng – Ô ⭐ (linh hoạt số cấp) · B. Chỉ 1 cấp mã vị trí
- 1 SKU nằm nhiều vị trí trong 1 kho? A. Có ⭐ · B. Không

Trả lời:

**Q32. Chuyển kho**
- A. 2 bước: xuất – đang chuyển – nhận (kiểm soát hàng trên đường) ⭐
- B. 1 bước: chuyển tức thời

Trả lời:

**Q33. 🔴 Hàng lỗi/hỏng**
- Quản lý: A. Tình trạng "Lỗi" trong cùng kho ⭐ · B. Kho lỗi riêng
- Huỷ hàng lỗi hạch toán: A. 632 Giá vốn ⭐ · B. 811 Chi phí khác
- Cần duyệt trước khi huỷ/thanh lý? A. Có ⭐ · B. Không

Trả lời:

**Q34. Trong lúc kiểm kê**
- A. Không khoá, hệ thống tự tính biến động phát sinh sau thời điểm chụp sổ ⭐
- B. Khoá nhập/xuất khu vực đang kiểm

Trả lời:

**Q35. Tồn âm**
- A. Tuyệt đối cấm ⭐ · B. Cho phép tạm thời, cảnh báo

Trả lời:

**Q36. 🔴 Giá vốn tính**
- A. Chung toàn công ty (chuyển kho không đổi giá vốn) ⭐
- B. Riêng từng kho

Trả lời:

**Q37. 🔴 Hàng có lô/serial khi dùng FIFO**
- A. Giá vốn = giá nhập của chính lô/serial được xuất (sát thực tế) ⭐
- B. Theo lớp FIFO, không phụ thuộc lô nào được xuất

Trả lời:

**Q59. Hàng cận date / hết hạn**
- Hết hạn: A. Chặn bán & xuất (trừ xuất huỷ/trả NCC) ⭐ · B. Chỉ cảnh báo
- Ngưỡng cảnh báo mặc định: ___ ngày (đặt riêng từng SP được)

Trả lời:

---

## 7. Sổ quỹ, chi phí, phân bổ

**Q39. Duyệt phiếu thu/chi**
- A. Không duyệt, ghi sổ ngay
- B. Phiếu chi trên ___ đồng cần duyệt, phiếu thu không cần ⭐
- C. Mọi phiếu đều cần duyệt

Trả lời:

**Q46. Chi phí lương**
- A. Nhập tổng theo bộ phận ⭐ · B. Chi tiết từng nhân viên

Trả lời:

**Q47. Phân bổ chi phí quản trị (vào kênh/đơn/SP/bộ phận)**
- A. Chỉ phục vụ báo cáo, không sinh bút toán ⭐ · B. Có sinh bút toán

Trả lời:

**Q47-a. 🔴 Cách phân bổ**
- A. Mỗi quy tắc độc lập (vd marketing → kênh; thuê kho → sản phẩm) ⭐
- B. Phân tầng: chi phí → kênh → đơn trong kênh → SP trong đơn

Trả lời:

**Q47-b. Phân bổ cho bộ phận / nhân viên** — dùng những khoản chi phí nào và tiêu thức gì?
- Tiêu thức: A. Doanh thu do NV phụ trách ⭐ · B. Số lượng bán · C. Số đơn

Trả lời (kèm loại chi phí):

**Q48. Ngoại tệ**
- A. Chỉ VND ⭐ · B. Có giao dịch ngoại tệ (USD/CNY…), cần tỷ giá

Trả lời:

**Q60. 🔴 Tiền COD & tiền sàn giữ hộ**
- A. Quản lý như công nợ phải thu với ĐVVC/sàn + màn hình đối soát nhập tay ⭐
- B. Không cần, khách trả thẳng cho công ty
- C. Để giai đoạn sau (cùng tích hợp API)

Trả lời:

---

## 8. Kế toán

**Q49. Kỳ kế toán**
- Kỳ theo tháng? A. Có ⭐ · B. Quý
- Năm tài chính bắt đầu tháng: ___ (mặc định tháng 1)

Trả lời:

**Q50. Chế độ kế toán** — TT200 đã được thay bằng TT99/2025 (từ 01/01/2026). Vui lòng hỏi lại kế toán:
- A. Giữ TT200 như đã chọn, hệ thống tài khoản cấu hình được để chuyển sau
- B. Theo TT99/2025 ⭐

Trả lời:

**Q61. Sổ & báo cáo kế toán**
- A. Chỉ Sổ nhật ký chung
- B. Thêm Sổ cái + Bảng cân đối phát sinh ⭐
- C. Như B + Báo cáo tài chính (B01, B02)

Trả lời:

**Q62. Kết chuyển cuối kỳ (911)**
- A. Tự động khi đóng kỳ ⭐ · B. Kế toán làm tay · C. Không cần

Trả lời:

---

## 9. Hệ thống & bảo mật

**Q40. Xác thực 2 lớp (OTP qua app)**
- A. Bắt buộc với Admin, Kế toán, Giám đốc; tuỳ chọn với người khác ⭐
- B. Bắt buộc tất cả · C. Không dùng

Trả lời:

**Q41. Thư viện giao diện**
- A. Ant Design (sẵn bảng/form/bộ lọc cho app quản trị) ⭐ · B. shadcn/ui (tuỳ biến cao, tự làm nhiều hơn)

Trả lời:

**Q42. 🔴 IP văn phòng**
- Nhân viên có dùng chung 1 IP văn phòng không? A. Có, khoảng ___ người/IP · B. Không, mỗi người mạng riêng

Trả lời:

**Q43. Quét virus file upload (ClamAV)**
- A. Có ⭐ · B. Không

Trả lời:

**Q44. Cấu hình VPS** — CPU, RAM, ổ đĩa (SSD/NVMe, dung lượng), băng thông?

Trả lời:

**Q45. Nơi lưu bản sao lưu ngoài VPS**
- A. Cloudflare R2 ⭐ (đã dùng Cloudflare, rẻ) · B. AWS S3 · C. Google Drive · D. NAS tại văn phòng

Trả lời:

**Q51. 🔴 Phạm vi dữ liệu theo vai trò** (đánh dấu cái đúng)
- [ ] Sales chỉ thấy KH và đơn mình phụ trách ⭐
- [ ] Quản lý bán hàng thấy dữ liệu cả bộ phận
- [ ] Thủ kho chỉ thấy kho được gán ⭐
- [ ] Vai trò khác: ___

Trả lời:

**Q52. Thời gian lưu log**
- Nhật ký hoạt động: A. Vĩnh viễn ⭐ · B. ___ năm
- Log kỹ thuật: A. 30 ngày ⭐ · B. ___ ngày

Trả lời:

**Q53. Thông báo ngoài app**
- A. Chỉ trong app (GĐ1) ⭐ · B. + Email · C. + Telegram · D. + Zalo OA

Trả lời:

**Q54. Ngôn ngữ**
- A. Chỉ tiếng Việt ⭐ · B. Việt + Anh

Trả lời:

---

## 10. MCP

**Q64. AI agent kết nối**
- Agent nào: A. Claude Desktop/Claude Code · B. Agent tự xây · C. Cả hai
- Từ đâu: A. Qua Internet (tunnel + token) ⭐ · B. Chỉ mạng nội bộ

Trả lời:

**Q65. Dữ liệu cho AI agent**
- Danh sách dataset ở §5.17 kế hoạch đã đủ? A. Đủ ⭐ · B. Thêm: ___
- Agent được thấy giá vốn & lãi? A. Có ⭐ · B. Không

Trả lời:

---

## 11. Xác nhận các đề xuất 💡 trong kế hoạch

Các đề xuất chính đang chờ bạn đồng ý:
- Mã chứng từ dạng `DH{YYMM}{#####}`, `PT…`, `PC…` (cấu hình được)
- Rate limit mặc định (§3.3), whitelist định dạng file upload (§3.4)
- Gợi ý xuất lô theo hạn gần nhất (FEFO)
- Hàng khách trả nhập lại với giá vốn = giá vốn lúc xuất
- Nhóm tuổi nợ: Chưa đến hạn · 1–30 · 31–60 · 61–90 · > 90 ngày
- Danh sách danh mục nền (§5.14), vai trò mặc định (§4.2), menu (§8.13)
- Bổ sung: chuyển quỹ nội bộ, bút toán thủ công, thùng rác khôi phục, bộ lọc đã lưu, import Excel

- A. Đồng ý tất cả ⭐ · B. Đồng ý, trừ: ___

Trả lời:
