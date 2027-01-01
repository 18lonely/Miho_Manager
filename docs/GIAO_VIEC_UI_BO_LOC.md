# Giao việc giao diện: bộ lọc nâng cao và bộ lọc đã lưu

Chỉ sửa trong `frontend/src/`. Tuân thủ `docs/QUY_TAC_GIAO_DIEN.md`: không inline style, chỉ dùng token, popup dùng `CrudPopup`, chữ tiếng Việt. Không thêm thư viện. Không đụng hàm in, nút In, cột bảng, `tableKey`, nút Xuất Excel (ngoài `params`).

## 1. API (đã có)

`GET /list-filters/{module}` → `{ fields: Field[] }`

```ts
interface Field {
  key: string; label: string; nullable: boolean;
  kind: 'text' | 'number' | 'date' | 'bool' | 'option' | 'ref';
  options?: { value: string | number; label: string }[];   // kind = option
  catalog?: string; params?: Record<string, unknown>;        // kind = ref, truyền thẳng vào RefSelect
}
interface Condition { field: string; op: string; value?: unknown }
```

Phép lọc theo `kind` (ngoài ra `nullable` = true thì thêm `empty` "để trống" và `not_empty` "có giá trị", không có ô nhập):

| kind | op → nhãn | value |
|---|---|---|
| text | `contains` chứa, `eq` bằng | chuỗi |
| number | `between` trong khoảng, `eq` bằng | `[từ, đến]` (một đầu có thể `null`) / số |
| date | `preset` mốc thời gian, `between` trong khoảng | mã mốc / `['YYYY-MM-DD' \| null, 'YYYY-MM-DD' \| null]` |
| bool | `eq` là | `true` / `false` (Có / Không) |
| option, ref | `in` thuộc, `not_in` không thuộc | mảng giá trị (tối đa 50) |

Mốc thời gian: `today` Hôm nay, `yesterday` Hôm qua, `this_week` Tuần này, `this_month` Tháng này, `last_month` Tháng trước, `this_quarter` Quý này, `this_year` Năm nay, `last_7` 7 ngày qua, `last_30` 30 ngày qua, `last_90` 90 ngày qua, `next_7` 7 ngày tới, `before_today` Trước hôm nay (quá hạn).

Danh sách và `/export` của mỗi màn nhận thêm tham số `conditions` = `JSON.stringify(conditions)`; không có điều kiện thì bỏ tham số. Tối đa 20 điều kiện. Lỗi 400 có `errors.conditions[0]`.

`GET /saved-views?module=` → `{ can_share: boolean, items: View[] }`

```ts
interface View {
  id: number; name: string; mine: boolean; owner_name: string; is_default: boolean; can_delete: boolean; role_ids: number[];
  filters: { basic?: Record<string, unknown>; range?: { last_days: number } | { from: string; to: string } | null; conditions?: Condition[] };
  columns: TableSettings | null;   // kiểu trong components/DataTable.tsx
}
```

`POST /saved-views` `{ module, name, filters, columns, is_default, role_ids }`, `PUT /saved-views/{id}` (cùng body, bỏ `module`), `DELETE /saved-views/{id}`. `GET /saved-views/roles` → `{ items: { id, name }[] }`, chỉ gọi khi `can_share`.
`/options/partners` nay nhận `include=1,2,3`.

## 2. Thành phần mới, `components/filters/`

**`ListFilterTools.tsx`** đặt trong `FilterBar` (ngay sau các ô lọc, cả desktop và mobile), nhận:

```ts
{ module: string; tableKey: string;
  value: { basic: Record<string, unknown>; range?: [Dayjs, Dayjs] | null; conditions: Condition[] };
  onApply: (v: cùng dạng value) => void }
```

- Nút **"Bộ lọc nâng cao"** (badge số điều kiện) mở `CrudPopup` `variant="wide"` tiêu đề "Bộ lọc nâng cao": mỗi dòng gồm ô Trường (`aria-label="Trường"`, tìm được), ô Phép lọc (`aria-label="Phép lọc"`), ô giá trị theo `kind`, nút xoá dòng (`aria-label="Xoá điều kiện"`). Nút "Thêm điều kiện". Ghi chú "Các điều kiện phải cùng đúng." Footer: "Xoá hết", "Huỷ", "Áp dụng". Dòng chưa nhập giá trị thì báo ngay tại dòng, không áp dụng. Ô khoảng số có `aria-label` "Từ" và "Đến"; ô giá trị khác `aria-label="Giá trị"`. Chỉ tải `/list-filters` khi mở popup hoặc đang có điều kiện (để hiện chip).
- Nút **"Bộ lọc đã lưu"** mở danh sách thả xuống: bộ lọc của tôi, bộ lọc được chia sẻ (kèm tên người tạo), sao ở bộ lọc mặc định. Bấm tên là áp dụng. Cuối danh sách: "Lưu bộ lọc hiện tại…". Mỗi bộ lọc của tôi có nút Sửa (`aria-label="Sửa bộ lọc {tên}"`); `can_delete` thì có nút Xoá (`aria-label="Xoá bộ lọc {tên}"`) kèm hỏi lại.
- Popup **"Lưu bộ lọc"** / **"Sửa bộ lọc"**: Tên (bắt buộc), "Dùng làm mặc định khi mở màn này", "Lưu kèm cài đặt cột", và khi `can_share`: "Chia sẻ cho vai trò" (chọn nhiều). Khi sửa có thêm ô đánh dấu "Cập nhật theo bộ lọc đang dùng trên màn hình" (mặc định tắt: giữ `filters` cũ). Lỗi API hiện ở đúng ô (`applyFormErrors`) hoặc `message.error`.
- Lưu khoảng ngày: nếu ngày cuối là hôm nay thì lưu `{ last_days: số ngày tính cả hai đầu }`, khác thì `{ from, to }`, không có thì `null`.
- Áp dụng bộ lọc: thay toàn bộ `basic`, `range`, `conditions` rồi về trang 1. Có `columns` và người dùng tự bấm thì `PUT /me/table-settings/{tableKey}` và cập nhật cache `['table-settings']`. Màn không có khoảng ngày thì bỏ qua `range`.
- Bộ lọc mặc định tự áp dụng **một lần** khi mở màn, chỉ khi người dùng chưa đổi gì và URL không có `?open=`; lúc này không đụng cài đặt cột.
- Chip: mỗi điều kiện một chip trên `FilterBar` (dùng kiểu chip sẵn có `miho-filter-chip`), vd "Tổng tiền · từ 1.000.000", có nút xoá chip. Tên của `ref` lấy từ danh mục; `partners` gọi `/options/partners?include=ids`.

**`RefSelect` với `catalog="partners"` và `mode="multiple"`**: hỗ trợ chọn nhiều (hiện bỏ qua `mode`), tìm trên máy chủ, `include` gồm mọi id đang chọn. Giữ nguyên hành vi chọn một.

## 3. Gắn vào các màn

| File | `module` |
|---|---|
| `sales/SalesOrdersPage` | `sales-orders` |
| `purchase/PurchaseOrdersPage` | `purchase-orders` |
| `sales/ReturnsPage` | `returns-customer` / `returns-exchange` / `returns-supplier` theo loại phiếu |
| `partners/PartnersPage` | `partners-${kind}` |
| `products/ProductsPage` | `products` |
| `inventory/StockDocumentsPage` | `stock-documents-${kind}` |
| `inventory/StockPage` | `stock-balances` |
| `inventory/TransfersPage` | `stock-transfers` |
| `inventory/CountsPage` | `stock-counts` |
| `inventory/DamagesPage` | `damage-reports` |
| `cash/CashVouchersPage` | `cash-vouchers` |
| `expenses/ExpensesPage` | `expenses` |
| `purchase/LandedCostsPage` | `landed-costs` |
| `sales/CodSettlementsPage` | `cod-settlements` |

Ở mỗi màn:

1. Thêm state `conditions`, gửi `conditions` cho cả danh sách lẫn `exportParams`.
2. Mọi ô lọc nhanh đang chỉ có `onChange` phải nhận `value` từ state, để áp dụng bộ lọc đã lưu thì ô hiện đúng giá trị (trạng thái nhiều giá trị lưu dạng chuỗi cách dấu phẩy thì tách ra mảng). Ô tìm của `FilterBar` cũng phải đổi theo `search`; gõ tay vẫn như cũ (Enter mới tìm).
3. Màn dùng chung cho nhiều loại (`kind`): đổi loại thì xoá `conditions` và áp lại mặc định của loại mới.
4. Không đổi placeholder, nhãn, thứ tự ô, khoảng ngày mặc định.

## 4. Xong khi

- `npm run build` sạch (người giao việc tự chạy).
- Không lọc gì thì request gửi đi y như trước (không có `conditions`).
