# KẾ HOẠCH THIẾT KẾ LẠI FRONTEND — MIHO MANAGER

| Mục | Nội dung |
|---|---|
| Ngày lập | 10/12/2026 |
| Phạm vi | Thiết kế lại toàn bộ giao diện (UI/UX), hệ thống màu sắc, typography, kiến trúc điều hướng 1 cấp, chuẩn hoá CRUD Popup, tối ưu Mobile Responsive, hiệu ứng Motion và Lazy Loading |
| Tài liệu gốc | [KE_HOACH_DU_AN.md](KE_HOACH_DU_AN.md) · [KE_HOACH_TRIEN_KHAI.md](KE_HOACH_TRIEN_KHAI.md) |
| Stack lõi | React 18 + Vite 6 + TypeScript + Ant Design 5 + TanStack Query + Motion (`motion` / `@animate-ui/react`) |
| Nguyên tắc thiết kế tổng hợp | `ui-ux-pro-max` · `impeccable` (Operate mode) · `hallmark` (The Floor) · `astryx` (Token-first discipline) · `animate-ui` (Motion tokens — mức *More*) |

---

## Mục lục
1. [Tóm tắt quyết định & Hiện trạng](#1-tóm-tắt-quyết-định--hiện-trạng)
2. [Hệ thống thiết kế màu sắc — Rose Berry Palette](#2-hệ-thống-thiết-kế-màu-sắc--rose-berry-palette)
3. [Typography — Duy nhất font Roboto](#3-typography--duy-nhất-font-roboto)
4. [Kiến trúc giao diện 1 cấp & Điều hướng JS (SPA)](#4-kiến-trúc-giao-diện-1-cấp--điều-hướng-js-spa)
5. [Chuẩn hoá toàn bộ CRUD bằng Popup (`CrudPopup`)](#5-chuẩn-hoá-toàn-bộ-crud-bằng-popup-crudpopup)
6. [Tối ưu Responsive Mobile-First](#6-tối-ưu-responsive-mobile-first)
7. [Hệ thống hiệu ứng mượt mà (Motion & Animate UI)](#7-hệ-thống-hiệu-ứng-mượt-mà-motion--animate-ui)
8. [Kiến trúc Lazy Loading 4 tầng & Tối ưu hiệu năng](#8-kiến-trúc-lazy-loading-4-tầng--tối-ưu-hiệu-năng)
9. [Tiêu chuẩn chất lượng & Quy tắc bắt buộc (The Floor)](#9-tiêu-chuẩn-chất-lượng--quy-tắc-bắt-buộc-the-floor)
10. [Cấu trúc thư mục Frontend mới](#10-cấu-trúc-thư-mục-frontend-mới)
11. [Lộ trình triển khai & Kiểm chứng](#11-lộ-trình-triển-khai--kiểm-chứng)

---

## 1. Tóm tắt quyết định & Hiện trạng

### 1.1 Các quyết định đã chốt
- **Nền tảng kỹ thuật**: Giữ nguyên **Ant Design 5** làm lõi cho toàn bộ ~37 màn hình nghiệp vụ hiện có (không đập bỏ logic nghiệp vụ đã kiểm thử), nâng cấp toàn diện bằng hệ thống **CSS Design Tokens**, custom Ant Design `ConfigProvider`, và bổ sung **Motion** (`motion` + bộ token chuẩn của `animate-ui`).
- **Tông màu chủ đạo**: **Rose Berry hiện đại (`#E11D48` / `#EC4899`)**, hỗ trợ đầy đủ cả **Chế độ Sáng (Light)** và **Chế độ Tối (Dark)**, bổ sung có chủ đích các màu **tương đồng**, **cùng cấp**, và **đối đỉnh** theo vòng tròn màu sắc.
- **Typography**: Duy nhất **1 font chữ `Roboto`** trên toàn bộ ứng dụng (từ tiêu đề, nội dung, nhãn, nút bấm đến số liệu tài chính với `tabular-nums`).
- **Điều hướng 1 cấp**: Menu chính chỉ còn **1 cấp duy nhất** theo phân hệ; toàn bộ việc chuyển đổi phân hệ và tính năng con bên trong xử lý mượt mà bằng JS (SPA + thanh Tab ngang có hiệu ứng trượt), đồng bộ URL để F5 / gửi link / bấm thông báo vẫn mở đúng màn hình.
- **CRUD Popup**: Mọi thao tác Tạo / Xem chi tiết / Sửa / Duyệt / Huỷ đều thao tác qua **Popup thống nhất** (Modal / Drawer trên Desktop, tự động chuyển thành Bottom Sheet / Full-screen Sheet trên Mobile).
- **Mức độ hiệu ứng**: **Sinh động vừa phải (`More`)** — spring mượt, sliding indicator, stagger nhẹ cho thẻ/KPI, số đếm động trên Dashboard, popup mượt mà nhưng **không gây trễ** cho nhân viên nhập liệu 200 đơn/ngày.
- **Lazy Loading**: Áp dụng 4 tầng (Route code-splitting, Popup/Tab lazy mounting, Ảnh WebP lazy load, Bundle chunking).

### 1.2 Đánh giá hiện trạng `frontend/src`
| Hạng mục | Hiện trạng | Vấn đề cần khắc phục |
|---|---|---|
| Giao diện & Theme | `theme.tsx` chỉ đặt `borderRadius: 6`, màu xanh mặc định AntD | Thiếu nhận diện thương hiệu Miho, thiếu token CSS, chưa có font Roboto |
| Điều hướng | `MainLayout.tsx` dùng `<Sider>` 2 cấp (13 nhóm, ~48 mục con) | Quá sâu, chiếm diện tích ngang, không có menu mobile / bottom bar |
| Responsive Mobile | Bảng ngang tràn màn hình, header không co gọn, không có safe-area | Khó thao tác bằng 1 tay trên điện thoại, nút nhỏ < 44px |
| Lazy Loading | `App.tsx` import tĩnh (eager) toàn bộ 37+ trang cùng lúc | Gói JS tải lần đầu lớn, chậm mở trên mạng 4G mobile |
| CRUD Popup | Đã dùng Modal/Drawer rải rác nhưng không đồng nhất; `ChangePassword`, `WarehousesPage` inline | Thiếu chuẩn chung, trên mobile Modal bị chật/che bàn phím |
| Hiệu ứng | Gần như không có animation chuyển cảnh, tải trang dùng `<Spin>` | Cảm giác khô cứng, thiếu phản hồi xúc giác khi bấm/chuyển tab |

---

## 2. Hệ thống thiết kế màu sắc — Rose Berry Palette

Áp dụng nguyên tắc **WCAG 2.1 AA (tương phản chữ >= 4.5:1, icon/control >= 3:1)** của `ui-ux-pro-max`, độ tinh gọn **Operate Mode** của `impeccable`, và quy tắc **100% qua biến `:root`** của `hallmark` & `astryx`.

### 2.1 Vòng màu phối hợp (Color Harmony)

| Vai trò màu | Tên & Vị trí vòng màu | Light Mode | Dark Mode | Mục đích sử dụng trong Miho Manager |
|---|---|---|---|---|
| **Chủ đạo (Primary)** | **Rose Berry** (Hue ~347°) | `#E11D48` (hover `#BE123C`) | `#FB7185` (hover `#FDA4AF`) | Nút hành động chính (CTA), mục menu/tab đang chọn, đường viền focus, tiêu đề thương hiệu |
| **Chủ đạo rực rỡ (Primary Glow)** | **Blossom Pink** (Hue ~330°) | `#EC4899` (nền nhạt `#FCE7F3`) | `#F472B6` (nền nhạt `rgba(244,114,182,0.16)`) | Điểm nhấn icon active, badge đếm thông báo, đường highlight biểu đồ, ánh sáng viền nhẹ |
| **Tương đồng ấm (Analogous +25°)** | **Coral Apricot** (Hue ~15°) | `#EA580C` (nền nhạt `#FFF7ED`) | `#FB923C` (nền nhạt `rgba(251,146,60,0.16)`) | Trạng thái Cảnh báo (Warning), đơn chờ duyệt, tồn dưới tối thiểu, hàng cận date |
| **Tương đồng lạnh (Analogous −35°)** | **Orchid Plum** (Hue ~295°) | `#9333EA` (nền nhạt `#FAF5FF`) | `#C084FC` (nền nhạt `rgba(192,132,252,0.16)`) | Nhãn phân hệ Kế toán / Kiểm kê / Bút toán tay, series phụ trên biểu đồ |
| **Cùng cấp 1 (Triadic — Warm)** | **Amber Gold** (Hue ~38°) | `#D97706` (nền nhạt `#FFFBEB`) | `#FBBF24` (nền nhạt `rgba(251,191,36,0.16)`) | Sổ quỹ tiền mặt, trạng thái Đang xử lý / Chờ thanh toán, công nợ sắp đến hạn |
| **Cùng cấp 2 (Triadic — Cool)** | **Cobalt Azure** (Hue ~215°) | `#2563EB` (nền nhạt `#EFF6FF`) | `#60A5FA` (nền nhạt `rgba(96,165,250,0.16)`) | Trạng thái Thông tin (Info), Đang giao hàng / Đang chuyển kho, liên kết chứng từ gốc |
| **Đối đỉnh (Complementary 180°)** | **Emerald Mint** (Hue ~162°) | `#0D9488` / `#059669` (nền nhạt `#ECFDF5`) | `#2DD4BF` / `#34D399` (nền nhạt `rgba(52,211,153,0.16)`) | Trạng thái Thành công (Success), Đơn hoàn tất, Đã thu đủ, Lãi gộp/ròng dương, Duyệt chứng từ |
| **Báo lỗi (Danger)** | **Crimson Red** (Hue ~0°) | `#DC2626` (nền nhạt `#FEF2F2`) | `#F87171` (nền nhạt `rgba(248,113,113,0.16)`) | Huỷ đơn, nợ quá hạn, hàng hết hạn/hỏng, lỗi validate, thao tác xoá |

> **Lưu ý thẩm mỹ (Hallmark Floor)**:
> - Tuyệt đối **không dùng gradient tím–xanh** (`purple-to-blue`). Nếu dùng gradient trang trí tinh tế (như banner chào mừng màn Đăng nhập hoặc viền KPI nổi bật), chỉ dùng **gradient đồng tông ấm Rose → Coral nhẹ** (`linear-gradient(135deg, #E11D48 0%, #EC4899 60%, #FB7185 100%)`) với độ phủ tiết chế.
> - **Không dùng màu là dấu hiệu duy nhất**: mọi trạng thái đơn/kho/công nợ luôn kèm **nhãn chữ rõ ràng + icon** bên cạnh màu nền.

### 2.2 Bề mặt & Màu trung tính pha ánh hồng (Rose-Tinted Neutrals)

Thay vì xám lạnh mặc định của AntD, dùng thang trung tính pha sắc hồng cực nhẹ tạo cảm giác hiện đại, mềm mại và dịu mắt suốt 8 giờ làm việc:

```css
/* tokens.css — Khai báo tập trung, cấm hardcode hex trong component */
:root {
  /* Surfaces (Light) */
  --bg-canvas: #fff8fa;         /* Nền tổng thể ấm hồng phấn rất nhẹ */
  --bg-surface: #ffffff;        /* Nền Card, Table, Popup */
  --bg-subtle: #fdf2f6;         /* Nền Sidebar, Toolbar, Header bảng */
  --bg-hover: #fce7f3;          /* Nền hover dòng bảng / nút ghost */
  --bg-glass: rgba(255, 255, 255, 0.82); /* Header & Bottom Bar kính mờ */

  /* Borders */
  --border-subtle: #f3dce5;
  --border-strong: #e8c2d2;
  --border-focus: #e11d48;

  /* Text */
  --text-primary: #1f1319;      /* Tương phản > 15:1 trên nền trắng */
  --text-secondary: #644a56;    /* Tương phản > 6.5:1 */
  --text-muted: #8c6d7b;        /* Tương phản >= 4.5:1 trên trắng */

  /* Brand & Harmony */
  --color-primary: #e11d48;
  --color-primary-hover: #be123c;
  --color-primary-soft: #ffe4ec;
  --color-accent-pink: #ec4899;
  --color-analog-coral: #ea580c;
  --color-analog-orchid: #9333ea;
  --color-triadic-amber: #d97706;
  --color-triadic-azure: #2563eb;
  --color-comp-emerald: #059669;
  --color-danger: #dc2626;

  /* Elevation (bóng đổ mềm pha ánh hồng nhẹ) */
  --shadow-sm: 0 1px 2px rgba(31, 19, 25, 0.05);
  --shadow-md: 0 6px 20px -4px rgba(225, 29, 72, 0.08), 0 2px 6px rgba(31, 19, 25, 0.04);
  --shadow-popup: 0 20px 48px -12px rgba(31, 19, 25, 0.18), 0 0 0 1px var(--border-subtle);

  /* Radius & Spacing (nhịp 4/8px) */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-pill: 9999px;
}

[data-theme="dark"] {
  /* Surfaces (Dark — Warm Plum Charcoal) */
  --bg-canvas: #120d11;
  --bg-surface: #1c141a;
  --bg-subtle: #261b23;
  --bg-hover: rgba(251, 113, 133, 0.12);
  --bg-glass: rgba(28, 20, 26, 0.84);

  /* Borders */
  --border-subtle: #382734;
  --border-strong: #52394c;
  --border-focus: #fb7185;

  /* Text */
  --text-primary: #fceff4;
  --text-secondary: #c9b2be;
  --text-muted: #9c8290;

  /* Brand & Harmony (Dark) */
  --color-primary: #fb7185;
  --color-primary-hover: #fda4af;
  --color-primary-soft: rgba(251, 113, 133, 0.16);
  --color-accent-pink: #f472b6;
  --color-analog-coral: #fb923c;
  --color-analog-orchid: #c084fc;
  --color-triadic-amber: #fbbf24;
  --color-triadic-azure: #60a5fa;
  --color-comp-emerald: #34d399;
  --color-danger: #f87171;

  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
  --shadow-md: 0 8px 24px -4px rgba(0, 0, 0, 0.45);
  --shadow-popup: 0 24px 56px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px var(--border-subtle);
}
```

### 2.3 Ánh xạ vào Ant Design 5 `ConfigProvider`
- `token.colorPrimary`: `var` tương ứng `#E11D48` (Light) / `#FB7185` (Dark).
- `token.colorSuccess`: `#059669` / `#34D399` (màu đối đỉnh Emerald Mint).
- `token.colorWarning`: `#EA580C` / `#FB923C` (màu tương đồng Coral).
- `token.colorInfo`: `#2563EB` / `#60A5FA` (màu cùng cấp Azure).
- `token.colorError`: `#DC2626` / `#F87171`.
- `token.colorBgLayout`: `#FFF8FA` / `#120D11`.
- `token.colorBgContainer`: `#FFFFFF` / `#1C141A`.
- `token.borderRadius`: `10`, `token.borderRadiusLG`: `14`, `token.controlHeight`: `38` (desktop) / `44` (mobile).

---

## 3. Typography — Duy nhất font Roboto

- **Đóng gói tự chủ (Self-hosted)**: Cài `@fontsource/roboto` (weights `400`, `500`, `700`, bao gồm bộ ký tự `vietnamese`) và import ngay trong `src/main.tsx`. Cách này giúp tải font tức thì từ server nội bộ/Nginx mà không phụ thuộc Google CDN, không bị nhấp nháy font (FOUT/FOIT) và đạt CLS = 0.
- **Khai báo duy nhất 1 font-family**:
  ```css
  :root {
    --font-sans: 'Roboto', -apple-system, BlinkMacSystemFont, sans-serif;
  }
  ```
  Áp đồng bộ cho `body`, `ConfigProvider.theme.token.fontFamily`, nút bấm, input, bảng, biểu đồ và mẫu in.
- **Thang kích thước cố định (Fixed rem scale, tỷ lệ 1.15–1.2 chuẩn Operate Mode)**:

| Vai trò | Kích thước | Trọng lượng | Line-height | Ghi chú |
|---|---|---|---|---|
| Tiêu đề phân hệ (Page Title) | `22px` (`1.375rem`) | `700` | `1.3` | Không viết hoa toàn bộ, không tracked-caps |
| Tiêu đề thẻ / Popup (Section / Modal Title) | `17px` (`1.0625rem`) | `700` | `1.35` | Căn trái nhất quán |
| Giá trị KPI lớn | `24px–28px` | `700` | `1.2` | Bắt buộc `font-variant-numeric: tabular-nums` |
| Nội dung chính / Ô nhập / Bảng | `14px` (Desktop) · `15px–16px` (Mobile input) | `400` | `1.5` | Input mobile >= `16px` để iOS Safari không tự zoom |
| Nhãn bảng / Tab / Nút bấm | `14px` | `500` | `1.4` | Sentence case, dễ đọc dấu tiếng Việt |
| Chú thích / Meta / Sub-label | `12.5px` | `400` | `1.4` | Không nhỏ hơn `12px` |

---

## 4. Kiến trúc giao diện 1 cấp & Điều hướng JS (SPA)

### 4.1 Nguyên lý "1 cấp ngoài — Tab JS trong"
Thay thế hoàn toàn cây menu xổ xuống 2 cấp (13 nhóm × 48 mục con) bằng **Điều hướng 1 cấp phẳng** (Flat Navigation):
- **Desktop**: Thanh Sidebar trái gọn đẹp (có thể thu gọn thành thanh icon `72px`) chỉ hiển thị **tối đa 10 phân hệ cấp 1** (lọc tự động theo quyền `can(...)`).
- **Mobile**: Ẩn Sidebar, thay bằng **Bottom Navigation Bar** cố định đáy màn hình gồm **4 phân hệ hay dùng nhất + nút "Thêm"** mở Bottom Sheet chọn các phân hệ còn lại.
- **Bên trong mỗi phân hệ**: Một **Workspace Shell** dùng JS (`React state` + đồng bộ URL) hiển thị **thanh Tab ngang dạng Pill trượt mượt (`layoutId`)** cho các tính năng con. Chuyển tab không reload trang, không dựng lại layout khung, chỉ hoán đổi vùng nội dung bên dưới.

```mermaid
flowchart LR
    U["Người dùng"] --> NAV["Điều hướng 1 cấp<br/>(Desktop: Sidebar phẳng | Mobile: Bottom Nav)"]
    NAV -->|"Chọn phân hệ (JS)"| WS["ModuleWorkspace<br/>(Header + Thanh Sub-Tab ngang)"]
    WS -->|"Chọn Tab con (JS + Sync URL)"| VIEW["Vùng Nội dung Lazy<br/>(DataTable / Mobile Cards / Dashboard)"]
    VIEW -->|"Tạo / Xem / Sửa / Duyệt / Huỷ"| POP["CrudPopup Thống Nhất<br/>(Desktop: Modal/Drawer | Mobile: Bottom Sheet)"]
```

### 4.2 Bản đồ gom 13 nhóm cũ thành 10 Phân hệ 1 cấp

| # | Phân hệ 1 cấp | Đường dẫn gốc | Các Tab con xử lý bằng JS (đồng bộ URL cũ 100%) |
|---|---|---|---|
| 1 | **Tổng quan** | `/` | *(Không cần tab con — Dashboard KPI, biểu đồ, cảnh báo bấm nhảy thẳng vào phân hệ)* |
| 2 | **Bán hàng** | `/sales` | Đơn bán (`/sales/orders`) · Khách trả (`/sales/returns`) · Khách đổi (`/sales/exchanges`) · Đối soát COD (`/sales/cod`) · Bảng giá (`/sales/price-lists`) |
| 3 | **Đối tác** | `/partners` | Khách hàng (`/partners/customers`) · Nhà cung cấp (`/partners/suppliers`) · ĐVVC & Sàn (`/partners/collectors`) |
| 4 | **Mua hàng** | `/purchase` | Đơn mua PO (`/purchase/orders`) · Chi phí mua hàng (`/purchase/landed-costs`) · Trả hàng NCC (`/purchase/returns`) |
| 5 | **Sản phẩm** | `/products` | Danh sách SP (`/products/list`) · Danh mục SP (`/products/categories`) |
| 6 | **Kho vận** | `/inventory` | Tồn kho (`/inventory/stock`) · Phiếu nhập (`/inventory/receipts`) · Phiếu xuất (`/inventory/issues`) · Chuyển kho (`/inventory/transfers`) · Hàng lỗi (`/inventory/damages`) · Kiểm kê (`/inventory/counts`) · Kho & Vị trí (`/inventory/warehouses`) |
| 7 | **Tài chính** | `/finance` | Phiếu thu/chi (`/cash/vouchers`) · Sổ quỹ (`/cash/book`) · Tài khoản quỹ (`/cash/accounts`) · Phải thu (`/debts/receivable`) · Phải trả (`/debts/payable`) · Chi phí HĐ (`/expenses/list`) · Đối chiếu CN · Phân bổ & Lương *(ẩn/badge sắp ra mắt nếu chưa có)* |
| 8 | **Kế toán** | `/accounting` | Sổ NKC (`/accounting/journal`) · Bút toán tay (`/accounting/manual-entries`) · Kỳ kế toán (`/accounting/periods`) · Hệ thống TK (`/accounting/accounts`) · Định khoản tự động (`/accounting/mappings`) · Số dư đầu kỳ (`/accounting/opening`) |
| 9 | **Báo cáo** | `/reports` | Lãi lỗ (`/reports/profit`) · Sổ cái & CĐPS (`/reports/ledger`) · Đối chiếu sổ (`/reports/reconciliation`) · Báo cáo mở rộng |
| 10 | **Hệ thống** | `/system` | Người dùng (`/admin/users`) · Vai trò (`/admin/roles`) · Danh mục nền (Kênh bán, ĐVVC, ĐVT, Thuế, DM chi phí, Phòng ban — gom vào sub-selector gọn) · Lookup (`/admin/lookups`) · Cấu hình (`/admin/settings`) · Nhật ký HĐ (`/monitor/activity`) · Sao lưu (`/monitor/backups`) · Quy tắc IP (`/monitor/ip-rules`) |

> **Tương thích ngược URL**: Khi người dùng bấm thông báo SSE (ví dụ `/sales/orders?open=123`) hoặc F5 trình duyệt tại `/inventory/transfers`, router tự nhận diện phân hệ **Kho vận** và active sẵn tab **Chuyển kho**.

### 4.3 Thanh tìm kiếm nhanh toàn cục (`⌘K` / `Ctrl+K`)
- Đặt 1 nút tìm kiếm gọn trên Top Header (Desktop & Mobile).
- Mở **Command Palette Popup** cho phép gõ tên bất kỳ tính năng nào (vd *"phiếu thu"*, *"kiểm kê"*, *"đối soát"*) để nhảy thẳng tới đúng Phân hệ + Tab chỉ bằng bàn phím hoặc 1 chạm.

---

## 5. Chuẩn hoá toàn bộ CRUD bằng Popup (`CrudPopup`)

### 5.1 Xây dựng component dùng chung `CrudPopup`
Thay vì mỗi màn hình tự cấu hình `Modal` / `Drawer` rời rạc với style và hành vi khác nhau, tạo 1 bộ component thống nhất trong `src/components/ui/CrudPopup.tsx`:

| Biến thể | Desktop (`>= 768px`) | Mobile (`< 768px`) | Dùng cho |
|---|---|---|---|
| `variant="compact"` | `Modal` căn giữa (`width: 520px–600px`), bo góc `16px`, scrim mờ `backdrop-filter: blur(4px)` | **Bottom Sheet** trượt từ dưới lên, bo góc trên `20px`, có thanh kéo (`drag handle`), cao tối đa `90dvh` | Form ngắn: Danh mục nền, Lookup, ĐVT, Thuế, Quy tắc IP, Đổi mật khẩu, Thu/Chi nhanh, Duyệt/Từ chối |
| `variant="wide"` | `Drawer` trượt bên phải (`width: 720px–960px`) hoặc `Modal` lớn (`width: 920px`) | **Full-screen Sheet** (`height: 95dvh`), header dính trên + footer nút Lưu dính đáy (`safe-area-inset-bottom`) | Chứng từ nhiều dòng: Đơn bán hàng, Đơn mua PO, Phiếu nhập/xuất kho, Chuyển kho, Kiểm kê, Đổi trả, Đối soát COD, Bút toán tay, Sản phẩm + Biến thể, Chi tiết Đối tác, Vai trò & Ma trận quyền |
| `variant="confirm"` | `Modal` xác nhận gọn (`width: 420px`) có icon trạng thái rõ ràng | Bottom Sheet xác nhận nhanh, nút hành động xếp dọc full-width dễ bấm | Xoá, Huỷ chứng từ, Đóng/Mở kỳ kế toán, Buộc đăng xuất mọi phiên |

**Quy tắc bắt buộc của `CrudPopup`:**
- **Lazy render nội dung**: Luôn bật `destroyOnHidden` (AntD 5.22+) hoặc chỉ mount body khi `open === true` để tránh gọi API thừa và tránh giữ rác DOM.
- **Chống đóng nhầm khi đang nhập dở**: Nếu form bị chỉnh sửa (`isDirty`), khi bấm ngoài vùng mờ hoặc bấm `Esc` sẽ hiện xác nhận nhẹ tránh mất dữ liệu.
- **Sticky Header & Footer**: Phần tiêu đề và thanh nút `Huỷ / Lưu` luôn cố định, chỉ cuộn phần thân form (`overscroll-behavior: contain`).
- **Tích hợp Idempotency & Loading**: Nút Lưu tự động chuyển trạng thái loading + disable khi đang gửi API (chống double-click).

### 5.2 Danh sách rà soát nâng cấp Popup cho các màn hình hiện có
- **Chuyển từ trang riêng / inline sang Popup**:
  - `ChangePassword.tsx` → chuyển thành **Popup Đổi mật khẩu** mở trực tiếp từ menu Avatar trên Header (vẫn giữ route `/change-password` riêng chỉ khi `must_change_password === true` lần đăng nhập đầu).
  - `WarehousesPage.tsx` → chuẩn hoá thao tác Thêm/Sửa kho và Vị trí kho vào `CrudPopup`.
  - `PartnerDetail.tsx` → có thể mở dạng `CrudPopup (wide)` ngay từ bất kỳ danh sách nào có tên KH/NCC (Đơn bán, Công nợ, Đơn mua) mà không rời trang hiện tại.
  - `SettingsPage.tsx` & `BackupsPage.tsx` → giữ layout thẻ cấu hình sạch sẽ, các thao tác nhạy cảm (Sao lưu ngay, Kiểm tra khôi phục, Thay đổi ngưỡng) dùng `CrudPopup (compact/confirm)`.
- **Chuẩn hoá toàn bộ 28+ màn hình đã có Modal/Drawer** (`SalesOrdersPage`, `PurchaseOrdersPage`, `ProductsPage`, `StockDocumentsPage`, `CashVouchersPage`, `DebtsPage`, `ExpensesPage`, `ReturnsPage`, `CodSettlementsPage`, `CatalogPage`, `UsersPage`, `RolesPage`, `ManualEntriesPage`...) sang dùng `CrudPopup` để đồng bộ giao diện, animation và hành vi mobile.

---

## 6. Tối ưu Responsive Mobile-First

Áp dụng đầy đủ checklist Mobile của `ui-ux-pro-max` (`pro-rules.md`) và breakpoints chuẩn.

### 6.1 Breakpoints chuẩn
- `xs`: `< 576px` (Điện thoại nhỏ, kiểm thử chuẩn ở `375px` và `390px`)
- `sm`: `576px – 767px` (Điện thoại lớn / ngang)
- `md`: `768px – 1023px` (Tablet dọc)
- `lg`: `1024px – 1279px` (Tablet ngang / Laptop nhỏ)
- `xl`: `>= 1280px` (Desktop tiêu chuẩn, container tối đa `1600px` căn giữa trên màn `1920px+`)

### 6.2 Thiết kế khung màn hình Mobile (`< 768px`)
1. **Top Header gọn (`56px` + `env(safe-area-inset-top)`)**:
   - Trái: Logo chữ M nhỏ + Tên phân hệ hiện tại.
   - Phải: Nút Tìm nhanh (`Search`), Chuông thông báo (`NotificationBell`), Nút Đổi Sáng/Tối & Avatar (vùng chạm tối thiểu `44×44px`).
2. **Thanh Sub-Tab ngang cuộn mượt**:
   - Dạng Pill bo tròn, trượt ngang bằng ngón tay (`overflow-x: auto; scrollbar-width: none; scroll-snap-type: x proximity`), tự động cuộn tab đang chọn vào giữa màn hình.
3. **Bottom Navigation Bar cố định đáy (`64px` + `env(safe-area-inset-bottom)`)**:
   - Nền kính mờ (`backdrop-filter: blur(12px)`, `background: var(--bg-glass)`), viền trên `1px solid var(--border-subtle)`.
   - Tối đa **5 mục**: `Tổng quan` · `Bán hàng` · `Kho vận` · `Tài chính` · `Thêm` (tự động điều chỉnh theo quyền user — ví dụ Thủ kho ưu tiên `Tổng quan · Kho vận · Sản phẩm · Bán hàng · Thêm`).
   - Nội dung trang luôn có `padding-bottom: calc(80px + env(safe-area-inset-bottom))` để không bao giờ bị Bottom Bar che khuất dòng cuối.
4. **Nút Tạo mới nổi (Floating Action Button — FAB) hoặc Sticky Action**:
   - Trên các màn hình danh sách có quyền `*.create`, hiển thị nút **+ Tạo mới** màu Rose Berry rõ ràng, dễ bấm bằng ngón cái.

### 6.3 Bảng dữ liệu thông minh trên Mobile (`ResponsiveDataTable`)
Nâng cấp trực tiếp `src/components/DataTable.tsx` (giữ nguyên 100% tính năng cài đặt cột `/me/table-settings` và dòng `totals` trên Desktop):
- **Desktop (`>= 768px`)**: Hiển thị bảng dữ liệu đầy đủ với kéo độ rộng cột, ghim cột, ẩn/hiện cột, dòng tổng cuối bảng.
- **Mobile (`< 768px`)**: Tự động chuyển sang **Chế độ Thẻ (Mobile Card List)** (có nút chuyển nhanh sang xem dạng Bảng cuộn ngang khi người dùng cần đối chiếu nhiều cột):
  - Mỗi dòng dữ liệu hiển thị như 1 thẻ gọn gàng: **Dòng 1**: Mã chứng từ (bold) + Badge trạng thái; **Dòng 2**: Tên đối tác / Sản phẩm chính; **Dòng 3**: Số tiền lớn (`tabular-nums`, màu nổi bật) + Ngày giờ; **Góc phải / Chân thẻ**: Nút thao tác nhanh (`44×44px`).
  - Bấm vào thẻ mở ngay `CrudPopup` chi tiết.
- **Bộ lọc Mobile (Filter Sheet)**:
  - Trên Desktop: thanh lọc gọn 1 hàng ngang.
  - Trên Mobile: chỉ giữ **Ô tìm kiếm + Nút "Bộ lọc (n)"** (hiện badge số bộ lọc đang bật); bấm vào mở Bottom Sheet chứa DateRange, Kho, Trạng thái, Kênh bán với nút *Đặt lại* và *Áp dụng*.

### 6.4 Tiêu chuẩn cảm ứng (Touch & Ergonomics)
- Mọi nút bấm, tab, item menu, ô checkbox có vùng chạm tối thiểu **`44×44px`**.
- Khoảng cách giữa các nút chạm cạnh nhau tối thiểu **`8px`**.
- Mọi ô `<input>` / `<select>` trên mobile dùng `font-size: 16px` để tránh iOS Safari phóng to màn hình ngoài ý muốn.
- Đặt `overflow-x: clip` trên `html` và `body` (theo Hallmark Floor) để tuyệt đối không bao giờ xảy ra lỗi cuộn ngang ngoài ý muốn.

---

## 7. Hệ thống hiệu ứng mượt mà (Motion & Animate UI)

Sử dụng thư viện **`motion`** kết hợp bộ quy tắc & token chuẩn của **`animate-ui`** (nhánh C cho Ant Design 5), ở mức **More (Sinh động vừa phải)**.

### 7.1 Bảng Motion Tokens (`src/motion/tokens.ts`)

| Vai trò hiệu ứng | Token | Thông số kỹ thuật | Áp dụng tại |
|---|---|---|---|
| Phản hồi bấm (Press) | `spring.press` | `stiffness: 550, damping: 30` · `scale: 0.97` (nút), `0.985` (thẻ) | Mọi nút CTA, thẻ KPI, thẻ danh sách mobile |
| Chuyển Tab / Menu active | `spring.selection` | `stiffness: 300, damping: 30` (`layoutId`) | Thanh gạch/pill trượt giữa các Tab phân hệ & mục Sidebar/Bottom Nav |
| Highlight di chuột | `spring.highlight` | `stiffness: 500, damping: 40` | Nền trượt mượt theo con trỏ trên Sidebar & Command Palette |
| Mở Popup (Modal) | `spring.dialog` | `stiffness: 150, damping: 25` (hoặc fade + scale từ `0.96`) | `CrudPopup` dạng compact/confirm |
| Đóng Popup nhanh | `transition.dismiss` | `duration: 0.18, ease: [0.33, 0.17, 0.67, 0.5]` | Thoát nhanh hơn lúc mở, không gây chờ |
| Trượt Drawer / Bottom Sheet | `transition.drawer` / `drawerOut` | Vào: `0.36s [0.34, 1.2, 0.64, 1]` · Ra: `0.16s [0.4, 0, 1, 1]` | `CrudPopup` wide trên Desktop & Bottom Sheet trên Mobile |
| Chuyển nội dung Tab/Trang | `transition.panelIn` / `panelOut` | Ra: `0.14s` · Vào: `0.24s` (opacity + `y: 6px -> 0`) | Chuyển qua lại giữa các phân hệ & tab con |
| Đếm số KPI (Dashboard) | `spring.number` | `stiffness: 90, damping: 50` (không overshoot) | Số Doanh thu, Lãi gộp, Số đơn, Tồn quỹ trên Tổng quan |
| Stagger danh sách / thẻ | `stagger.list` | `0.03s` mỗi item (tối đa 8 item đầu, tránh trễ danh sách dài) | Các thẻ KPI Tổng quan, Mobile Card List khi tải mới |
| Thu gọn Sidebar | `transition.collapse` | `duration: 0.26, ease: [0.77, 0, 0.175, 1]` | Đóng/mở Sidebar Desktop |

### 7.2 Các quy tắc chất lượng bắt buộc của Motion
1. **Chỉ animate GPU-accelerated properties**: chỉ dùng `transform`, `opacity`, và `filter` (blur nhẹ `<= 4px`). **Cấm tuyệt đối** animate `width`, `height`, `top`, `left`, `margin` và cấm `transition: all`.
2. **Hỗ trợ `prefers-reduced-motion: reduce`**: Bọc toàn bộ ứng dụng trong `<MotionConfig reducedMotion="user">` + hook `useShouldReduceMotion()`; khi người dùng bật giảm chuyển động trên OS, giữ fade nhẹ và tắt toàn bộ dịch chuyển/scale.
3. **Không gây cản trở nhập liệu**: Form mở ra là focus sẵn ô đầu tiên; thao tác phím tắt (`⌘K`, `Esc`) phản hồi tức thì (`<= 160ms`).
4. **Hover chỉ áp trên thiết bị có chuột**: Dùng `@media (hover: hover) and (pointer: fine)` cho hiệu ứng hover để không bị dính trạng thái hover trên màn hình cảm ứng mobile.

---

## 8. Kiến trúc Lazy Loading 4 tầng & Tối ưu hiệu năng

### 8.1 Tầng 1 — Route & Module Code-Splitting (`React.lazy` + `Suspense`)
- Chuyển toàn bộ 37+ trang trong `src/App.tsx` từ static import sang `React.lazy(() => import('@/pages/...'))`.
- Nhóm các màn hình ít dùng (Kế toán, Quản trị, Giám sát, Báo cáo) thành chunk riêng để **nhân viên Sales/Thủ kho trên mobile chỉ tải đúng chunk cần dùng**.
- Fallback khi tải chunk: dùng **PageSkeleton** (khung xương shimmer mô phỏng Toolbar + 5 dòng bảng hoặc lưới KPI) thay cho `<Spin fullscreen />` để giữ ổn định bố cục (CLS < 0.05).

### 8.2 Tầng 2 — Lazy Mounting cho Popup CRUD & Tab con
- **Tab con trong `ModuleWorkspace`**: Chỉ mount component của Tab đang active; giữ cache dữ liệu bằng TanStack Query (`staleTime: 30_000`) nên chuyển qua lại giữa các tab vẫn hiển thị tức thì.
- **Prefetch thông minh (Desktop)**: Khi di chuột (`onMouseEnter`) vào 1 mục phân hệ hoặc Tab con, tự động gọi trước `import()` chunk JS tương ứng trong nền → lúc bấm vào gần như mở **0ms**.
- **Popup CRUD**: Nội dung form phức tạp (như `SalesOrderForm`, `ProductForm`, `PartnerDetail`) chỉ load và gọi API chi tiết (`enabled: open && !!id`) khi Popup thực sự mở.

### 8.3 Tầng 3 — Lazy Loading Hình ảnh & Media
- Mọi ảnh sản phẩm, ảnh biến thể, ảnh minh chứng hàng lỗi, avatar người dùng dùng component `LazyImage`:
  - `loading="lazy" decoding="async"`.
  - Danh sách và thẻ mobile luôn ưu tiên ảnh WebP thu nhỏ `?size=200` (đã có sẵn ở backend), chi tiết dùng `?size=600`, chỉ tải bản gốc khi bấm phóng to.
  - Khung ảnh luôn có sẵn `aspect-ratio: 1/1` và nền shimmer `--bg-subtle` để không bị nhảy khung trang.

### 8.4 Tầng 4 — Vite Build Chunking (`vite.config.ts`)
Cấu hình `build.rollupOptions.output.manualChunks` tách rõ các thư viện ít thay đổi để trình duyệt cache lâu dài:
- `vendor-react`: `react`, `react-dom`, `react-router-dom`
- `vendor-antd`: `antd`
- `vendor-query`: `@tanstack/react-query`, `axios`, `dayjs`
- `vendor-motion`: `motion`
- `vendor-charts`: `echarts` (chỉ tải khi vào Báo cáo / Tổng quan có biểu đồ)

---

## 9. Tiêu chuẩn chất lượng & Quy tắc bắt buộc (The Floor)

Tổng hợp các quy tắc không thể thương lượng từ cả 5 skill để kiểm soát chất lượng xuyên suốt quá trình code (bản quy chuẩn đầy đủ kèm các phương án tối ưu hoá frontend xem tại [QUY_TAC_GIAO_DIEN.md](QUY_TAC_GIAO_DIEN.md)):

1. **Cấm Inline CSS — Chỉ dùng Class**: Không viết `style={{ ... }}` trong `.tsx`; chỉ gắn `className` (tiền tố `.miho-*`). Ngoại lệ duy nhất là giá trị runtime-dynamic truyền qua CSS custom property.
2. **Token-only & Đồng bộ khoảng cách/padding**: 100% màu sắc, khoảng cách (`margin`/`padding`/`gap` theo thang nhịp 4px: `4/8/12/16/20/24/32`), font chữ, bo góc, bóng đổ đi qua biến `:root` (`tokens.css`) hoặc `theme.useToken()`. Cấm hardcode mã màu `#hex`, `font-family` hay `px` tự do mỗi nơi một giá trị.
3. **Icon thống nhất**: Dùng 1 bộ icon SVG nhất quán (`@phosphor-icons/react`, mặc định `weight="regular"` và `weight="fill"` khi active), **tuyệt đối không dùng Emoji** (`🎨`, `🚀`, `📦`) làm icon điều hướng hay trạng thái. Icon trang trí cạnh chữ gắn `aria-hidden="true"`; nút chỉ có icon bắt buộc có `aria-label` và `Tooltip`.
4. **Đầy đủ 7 trạng thái tương tác**: Mọi thành phần tương tác phải thể hiện rõ: `default`, `hover`, `focus-visible` (hiện viền hồng tức thì), `active`, `disabled`, `loading`, `error`.
5. **Không chồng thẻ vô nghĩa**: Cấm lồng `Card` trong `Card` gây rối mắt và tốn diện tích trên mobile.
6. **Empty State & Error State có ích**: Khi bảng trống, hiển thị minh hoạ nhẹ + câu giải thích tiếng Việt rõ ràng + nút hành động trực tiếp (vd *"Chưa có đơn hàng nào trong 90 ngày qua"* + nút *"Tạo đơn đầu tiên"*).
7. **Chống tràn ngang & Safe Area**: `overflow-x: clip` trên `html, body`; mọi thanh cố định trên/dưới đều tính `env(safe-area-inset-*)`.
8. **Bảo toàn 100% nghiệp vụ & phân quyền**: Giữ nguyên mọi mã quyền `module.feature.action`, khoá `tableKey` của `DataTable` (không đổi `key`/`dataIndex` làm mất cài đặt cột của người dùng), và giữ nguyên `Idempotency-Key` + `version` optimistic locking.

---

## 10. Cấu trúc thư mục Frontend mới

```text
frontend/src/
├─ styles/
│  ├─ tokens.css              # Biến :root (Light/Dark Rose Berry, spacing, shadow, radius)
│  ├─ global.css              # Reset nhẹ, font Roboto, overflow-x: clip, focus-visible, safe-area
│  └─ antd-overrides.css      # Tinh chỉnh mịn cho Table, Modal, Drawer, Segmented, Tabs
├─ motion/
│  ├─ tokens.ts               # Bộ spring, transition, ease, stagger chuẩn animate-ui
│  ├─ MotionProvider.tsx      # MotionConfig (reducedMotion="user") + tempo context
│  └─ primitives.tsx          # AnimatedPage, SlidingNumber, PressableCard, StaggerList
├─ components/
│  ├─ ui/
│  │  ├─ CrudPopup.tsx        # Popup chuẩn (Modal / Drawer Desktop <-> Bottom Sheet Mobile)
│  │  ├─ CommandPalette.tsx   # Tìm nhanh toàn cục Ctrl+K / ⌘K
│  │  ├─ PageSkeleton.tsx     # Skeleton shimmer thay Spin khi lazy load
│  │  ├─ LazyImage.tsx        # Ảnh WebP lazy + aspect-ratio + placeholder
│  │  ├─ FilterBar.tsx        # Thanh lọc Desktop <-> Filter Bottom Sheet Mobile
│  │  └─ EmptyState.tsx       # Trạng thái trống có nút hành động
│  ├─ DataTable.tsx           # Nâng cấp hỗ trợ Mobile Card View + giữ nguyên /me/table-settings
│  └─ ... (giữ nguyên common.tsx, FileUpload.tsx, ImportExcel.tsx, VariantSelect.tsx)
├─ layouts/
│  ├─ AppShell.tsx            # Khung ứng dụng 1 cấp (Desktop Sidebar phẳng + Mobile Bottom Nav)
│  ├─ ModuleWorkspace.tsx     # Khung chứa thanh Sub-Tab JS (layoutId) + Outlet/Tab Lazy
│  ├─ navigation.ts           # Định nghĩa 10 phân hệ 1 cấp + ánh xạ tab con & quyền + URL cũ
│  ├─ MobileBottomNav.tsx     # Thanh điều hướng đáy + Sheet "Thêm" cho mobile
│  └─ NotificationBell.tsx    # Nâng cấp badge động & popup thông báo gọn đẹp
├─ pages/                     # Giữ nguyên cấu trúc 37+ trang, nâng cấp dần sang CrudPopup & FilterBar
├─ theme.tsx                  # ThemeProvider kết nối Rose Berry palette + Roboto + data-theme
└─ App.tsx                    # React.lazy() toàn bộ route + Suspense(PageSkeleton) + mapping URL
```

---

## 11. Lộ trình triển khai & Kiểm chứng

Chia làm **5 giai đoạn cuốn chiếu**, mỗi giai đoạn đều build sạch (`npm run build` / `tsc -b`) và chạy ổn định ngay trên hệ thống thật, không làm gián đoạn vận hành:

### Giai đoạn 1 — Nền tảng Design System, Font Roboto & Motion Core ✅
- [x] Cài đặt `@fontsource/roboto` và `motion`.
- [x] Xây dựng `styles/tokens.css`, `styles/global.css`, `styles/antd-overrides.css`.
- [x] Nâng cấp `src/theme.tsx` áp bảng màu **Rose Berry + Analogous/Triadic/Complementary** cho cả Light & Dark mode, font duy nhất **Roboto**.
- [x] Tạo `src/motion/tokens.ts`, `MotionProvider.tsx`, `primitives.tsx`.
- [x] **Kiểm chứng**: `npm run build` (`tsc -b && vite build`) qua 0 lỗi; đóng gói đủ font `roboto-vietnamese` (`400/500/700`); chuyển Sáng/Tối qua `data-theme`.

### Giai đoạn 2 — Kiến trúc 1 cấp, Lazy Loading & Mobile Navigation ✅
- [x] Xây dựng `navigation.tsx` (10 phân hệ 1 cấp + ánh xạ tab con & URL cũ + prefetch khi di chuột).
- [x] Xây dựng `AppShell.tsx`, `ModuleWorkspace.tsx` (Sub-tab trượt `layoutId`), `MobileBottomNav.tsx` (Bottom Nav 5 mục + Sheet "Thêm"), `CommandPalette.tsx` (`Ctrl+K` / `⌘K`).
- [x] Chuyển toàn bộ `src/App.tsx` sang `React.lazy()` + `Suspense` với `PageSkeleton`, cấu hình `vite.config.ts` `manualChunks` (`vendor-react`, `vendor-antd`, `vendor-query`, `vendor-motion`).
- [x] **Kiểm chứng**: Build tách riêng 37+ chunk trang (bundle chính `index.js` giảm từ ~1.97 MB xuống ~80 kB / 27 kB gzip); giữ nguyên 100% URL cũ để F5 / thông báo SSE mở đúng Phân hệ + Tab; dọn file thừa `MainLayout.tsx` & `menu.tsx`.

### Giai đoạn 3 — Chuẩn hoá `CrudPopup`, `FilterBar` & `ResponsiveDataTable` ✅
- [x] Xây dựng `CrudPopup.tsx` (Desktop Modal/Drawer ↔ Mobile Bottom Sheet/Full-screen Sheet, chống đóng nhầm `isDirty`, safe-area), `FilterBar.tsx` (Desktop hàng ngang ↔ Mobile Bottom Sheet), `LazyImage.tsx`, `EmptyState.tsx`.
- [x] Nâng cấp `DataTable.tsx` hỗ trợ chuyển đổi thông minh sang **Mobile Card View** dưới `768px` (có nút chuyển nhanh `Thẻ | Bảng`), giữ nguyên toàn bộ `tableKey` và `/me/table-settings` trên Desktop.
- [x] Chuyển `ChangePassword` (Popup từ Topbar + fallback route bắt buộc đổi MK), `CatalogPage` / `WarehousesPage`, `PartnerDetail` sang chuẩn `CrudPopup`; nâng cấp `NotificationBell` responsive mobile.
- [x] **Kiểm chứng**: `npm run build` qua 0 lỗi; `FilterBar` re-export qua `components/common.tsx` áp dụng đồng bộ cho toàn bộ trang danh sách.

### Giai đoạn 4 — Thiết kế lại Dashboard, Login & Chuẩn hoá toàn bộ 37+ màn hình nghiệp vụ ✅
- [x] **Màn Đăng nhập (`Login.tsx`)**: Thiết kế lại hiện đại với nền ánh hồng nhẹ (`--gradient-surface`), biểu trưng thương hiệu, nút chuyển Sáng/Tối, hiệu ứng vào mượt, modal Quên mật khẩu chuẩn `CrudPopup`.
- [x] **Tổng quan (`DashboardPage.tsx` + `OverviewCharts.tsx`)**: Lưới KPI Bento với `SlidingNumber`, icon vector phân màu theo hệ Rose/Emerald/Amber/Azure/Orchid/Coral, thẻ Cảnh báo có nút xử lý nhanh, và biểu đồ ECharts lazy-load (tách chunk `vendor-charts`) đồng bộ Light/Dark.
- [x] **Chuẩn hoá `CrudPopup` cho 100% màn hình nghiệp vụ (25/25 file)**: Toàn bộ `SalesOrdersPage`, `PurchaseOrdersPage`, `ProductsPage`, `StockDocumentsPage`, `StockPage`, `TransfersPage`, `DamagesPage`, `CountsPage`, `CashVouchersPage`, `CashAccountsPage`, `DebtsPage`, `ExpensesPage`, `LandedCostsPage`, `ReturnsPage`, `CodSettlementsPage`, `PriceListsPage`, `PartnersPage`, `UsersPage`, `RolesPage`, `LookupsPage`, `AccountsPage`, `MappingsPage`, `PeriodsPage`, `ManualEntriesPage`, `IpRulesPage` đã chuyển sang `CrudPopup` (0 `<Modal>`/`<Drawer>` gốc còn sót trong `pages/`).
- [x] **Tinh chỉnh trải nghiệm & điều hướng hoàn thiện**:
  - Mở nhanh `PartnerDetail` (`CrudPopup`) trực tiếp từ tên KH/NCC trong `SalesOrdersPage`, `PurchaseOrdersPage`, `DebtsPage`.
  - Gom 6 danh mục nền trong phân hệ Hệ thống vào `BaseCatalogsPage` (`Segmented` sub-selector, giữ nguyên 100% URL cũ); gắn badge *"Sắp có"* cho các tab Placeholder.
  - Bổ sung hiệu ứng nền trượt `spring.highlight` cho Sidebar & Command Palette; `FilterBar` mobile tự đếm badge số bộ lọc đang bật + nút Đặt lại; tích hợp `LazyImage` vào `ProductsPage`.
  - Xoá toàn bộ mã màu hex hardcode trong UI chuyển sang CSS tokens.

### Giai đoạn 5 — Audit & Kiểm chứng thực tế ✅
- [x] Kiểm chứng tĩnh: `npm run build` (`tsc -b && vite build`) **0 lỗi TypeScript**, 0 cảnh báo chunk conflict.
- [x] Kiểm chứng token & accessibility: 100% font `Roboto`, `overflow-x: clip`, `env(safe-area-inset-*)`, `MotionConfig reducedMotion="user"`, `@media (hover: hover)`, không hardcode màu UI ngoài `tokens.css` (chỉ giữ màu đen/trắng trong mẫu HTML in giấy).
- [x] Rà soát theo `karpathy-guidelines` & hoàn thiện còn sót: nối cảnh báo chống đóng nhầm (`isDirty`) trên `CrudPopup` cho 5 form chứng từ nhiều dòng (`SalesOrdersPage`, `PurchaseOrdersPage`, `StockDocumentsPage`, `ProductsPage`, `CountsPage`); chuẩn hoá vùng chạm Mobile tối thiểu `44px` (`controlHeight: 44`, `.miho-subtab-btn: 44px`). *(Cố ý giữ đơn giản `Popconfirm`/`modal.confirm` sẵn có ở `BackupsPage`/`UsersPage` và `<Image preview>` ở `ProductsPage`/`SettingsPage` để tránh over-engineering).*
- [x] Kiểm thử thực tế trên trình duyệt với stack Docker (`deploy/loadtest` sạch + `miho-web:latest`):
  - Đa viewport `375px` / `390px` / `768px` / `1280px` / `1920px`: 0 lỗi JS console, không tràn ngang; đã sửa và kiểm chứng lại 4 điểm phát hiện khi QA (tự thu gọn Sidebar `72px` ở Tablet `768px–1023px`, responsive cột form `Tạo đơn` trên Mobile `390px`, nền đục + padding đáy Bottom Sheet, và bỏ bọc `<Tooltip>` quanh nút chuyển Light/Dark mode).
  - Light/Dark mode đồng bộ 2 chiều, `CrudPopup` + cảnh báo `isDirty`, Mobile Bottom Nav + Card View + Filter Bottom Sheet, và phân quyền hiển thị menu/KPI (kiểm chứng giữa `ADMIN` và tài khoản tạm `SALES_MGR`).
  - **Lighthouse Mobile** (`/login`, mô phỏng 4G): **Accessibility 98**, **Best Practices 96**, **Performance 76** (`CLS = 0`, `TBT = 140 ms`).
