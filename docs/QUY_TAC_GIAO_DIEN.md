# BỘ QUY TẮC GIAO DIỆN & TỐI ƯU HOÁ FRONTEND — MIHO MANAGER

Tài liệu quy chuẩn bắt buộc cho toàn bộ mã nguồn trong `frontend/src/` (React 18 + Vite 6 + TypeScript + Ant Design 5 + TanStack Query + Motion). Mọi tính năng mới, chỉnh sửa UI và rà soát code (`react-reviewer`) đều phải tuân thủ bộ quy tắc này.

Tài liệu liên quan: [KE_HOACH_FRONT.md](KE_HOACH_FRONT.md) · [tokens.css](../frontend/src/styles/tokens.css) · [global.css](../frontend/src/styles/global.css) · [antd-overrides.css](../frontend/src/styles/antd-overrides.css).

---

## 1. Cấm Inline CSS — Chỉ dùng Class & Design Tokens

### 1.1 Quy tắc tuyệt đối với `style={{ ... }}`
- **Cấm viết inline CSS (`style={{ ... }}`) trong file `.tsx`**. Không viết kiểu `style={{ marginBottom: 12, padding: '8px 16px', color: '#888', display: 'flex' }}`.
- **Chỉ được gắn `className`** để tạo kiểu: dùng các lớp tiện ích hoặc lớp ngữ nghĩa định nghĩa trong `frontend/src/styles/` (hoặc file `.css` đi kèm phân hệ).
- **Lý do kỹ thuật**:
  1. Đảm bảo đồng bộ tuyệt đối màu sắc, khoảng cách, responsive và chế độ Sáng/Tối (Light/Dark).
  2. Tránh tạo mới object literal ở mỗi lần render React (gây diff DOM và phá memoization của component con).
  3. Tận dụng cascade, `@media`, `:hover`, `:focus-visible`, `[data-theme='dark']` mà inline style không xử lý được.

### 1.2 Ngoại lệ duy nhất được phép
Chỉ được dùng thuộc tính `style` cho **giá trị tính toán động lúc chạy (runtime-dynamic)** không thể khai báo tĩnh trong CSS — ví dụ: độ rộng cột người dùng kéo trong `DataTable`, toạ độ kéo-thả, hoặc tỷ lệ phần trăm thanh tiến độ.
- Khi rơi vào ngoại lệ này, **ưu tiên truyền qua CSS Custom Property** thay vì gán trực tiếp nhiều thuộc tính CSS:
  ```tsx
  <div className="miho-progress-fill" style={{ '--miho-progress': `${percent}%` } as React.CSSProperties} />
  ```
- Mẫu HTML in giấy mở cửa sổ riêng (bản in chứng từ đen/trắng) được phép giữ `<style>` nội bộ cho bản in.

### 1.3 Quy ước viết CSS & đặt tên class
- Mọi class tự định nghĩa dùng tiền tố thống nhất `.miho-<nhóm>-<tên>` (vd `.miho-stack-md`, `.miho-row-between`, `.miho-card-pad`, `.miho-text-muted`).
- **Không lồng selector quá 3 cấp** để giữ độ đặc hiệu thấp và trình duyệt tính toán style nhanh.
- **Không dùng `!important`** trong CSS thường; chỉ được dùng có kiểm soát trong `antd-overrides.css` khi bắt buộc ghi đè style mặc định của Ant Design.
- Không viết CSS trùng lặp ở nhiều nơi: nếu một mẫu bố cục lặp lại từ 2 màn hình trở lên (thanh công cụ, hàng tổng kết, thẻ KPI, nhóm nút), gom thành class dùng chung trong `frontend/src/styles/`.

---

## 2. Đồng bộ 100% Màu sắc, Khoảng cách, Padding & Typography

**Nguyên tắc cốt lõi**: Không tự do đặt mỗi nơi một giá trị (No Magic Numbers / No Hardcoded Values). Mọi giá trị thị giác phải lấy từ hệ thống token tập trung trong `frontend/src/styles/tokens.css`.

### 2.1 Màu sắc (Color Tokens Only)
- **100% màu sắc** (nền, chữ, viền, trạng thái, biểu đồ, bóng đổ) phải đi qua biến CSS `:root` / `[data-theme='dark']` trong `tokens.css` hoặc `theme.useToken()` khi truyền prop màu cho Ant Design.
- **Cấm tuyệt đối** hardcode mã `#hex`, `rgb()`, `rgba()`, `hsl()` hay tên màu CSS (`red`, `gray`, `white`) trong file `.tsx` và các file `.css` ngoài `tokens.css`.
- Không dùng màu là dấu hiệu duy nhất cho trạng thái nghiệp vụ: luôn kết hợp **màu token + nhãn chữ tiếng Việt rõ ràng + icon**.

### 2.2 Thang khoảng cách, Margin, Padding & Gap (Nhịp 4px cố định)
Mọi `padding`, `margin`, `gap` bắt buộc dùng đúng các bậc trong thang chuẩn; **cấm dùng giá trị lẻ tự do** như `5px`, `7px`, `10px`, `13px`, `15px`, `18px`, `22px`:

| Token | Giá trị | Phạm vi sử dụng chuẩn |
|---|---|---|
| `--space-1` | `4px` | Khoảng hở nhỏ giữa icon và nhãn chữ, viền nội bộ |
| `--space-2` | `8px` | `gap` chuẩn giữa các nút, tag, mục liền kề, nút chạm mobile tối thiểu |
| `--space-3` | `12px` | `padding` khối gọn, khoảng cách giữa các trường form mật độ cao |
| `--space-4` | `16px` | `padding` chuẩn của Card, FilterBar, khung bảng; `gap` lưới mặc định |
| `--space-5` | `20px` | `padding` thân `CrudPopup` / Drawer, khoảng cách giữa các nhóm form |
| `--space-6` | `24px` | Khoảng cách giữa các khối nội dung cấp trang (Section gap) |
| `--space-8` | `32px` | Khoảng thở lớn ở màn Đăng nhập, Empty State |

> Khi dùng component Ant Design có prop `gutter` / `size` (`Row`, `Space`, `Flex`), chỉ truyền các giá trị khớp thang trên: `4`, `8`, `12`, `16`, `20`, `24`.

### 2.3 Bo góc, Bóng đổ, Typography & Z-index
- **Bo góc (Radius)**: chỉ dùng `--radius-sm` (`8px`), `--radius-md` (`12px`), `--radius-lg` (`16px`), `--radius-sheet` (`20px`), `--radius-pill` (`9999px`).
- **Bóng đổ (Elevation)**: chỉ dùng `--shadow-sm`, `--shadow-md`, `--shadow-popup`.
- **Typography**: duy nhất font `--font-sans` (`Roboto`). Kích thước cố định theo vai trò (`12.5px` chú thích, `14px` nội dung/bảng/nút, `16px` input mobile, `17px` tiêu đề section/popup, `22px` tiêu đề trang, `24px–28px` giá trị KPI). Mọi số tiền, số lượng, tỷ lệ phần trăm bắt buộc gắn class `.tabular-nums` để căn thẳng cột.
- **Z-index**: quản lý theo bậc tập trung (`--z-sticky`, `--z-header`, `--z-bottom-nav`, `--z-popup`, `--z-toast`), cấm tự đặt số ngẫu nhiên như `z-index: 9999`.

---

## 3. Quy chuẩn Component, Điều hướng & Icon

### 3.1 Chuẩn Component & UX cơ bản
1. **Bảng danh sách chính**: luôn dùng `components/DataTable.tsx` (không dùng `<Table>` gốc), giữ nguyên `tableKey` và mã cột `key`/`dataIndex`, dòng tổng dùng prop `totals`.
2. **Mọi thao tác CRUD**: luôn dùng `components/ui/CrudPopup.tsx` (không dùng `<Modal>`/`<Drawer>` rời rạc trong `pages/`), bật lazy mount nội dung và nối `isDirty` chống đóng nhầm với form nhiều dòng.
3. **Bộ lọc & Trạng thái trống**: dùng `FilterBar` và `EmptyState` (nêu rõ ngữ cảnh tiếng Việt + nút hành động tiếp theo).
4. **Không chồng thẻ vô nghĩa**: cấm lồng `Card` trong `Card`.
5. **Icon thống nhất**: chỉ dùng bộ icon SVG thống nhất (`@phosphor-icons/react`); cấm dùng Emoji làm icon điều hướng hoặc trạng thái. Nút chỉ có icon bắt buộc có `aria-label` và `Tooltip`.
6. **Responsive Mobile-First & Cảm ứng**:
   - Vùng chạm tối thiểu `44×44px`, khoảng cách giữa hai nút chạm liền kề tối thiểu `8px`.
   - Giữ `overflow-x: clip` trên `html, body`; mọi thanh cố định trên/dưới đều cộng `env(safe-area-inset-*)`.
   - Hiệu ứng hover chỉ áp trong `@media (hover: hover) and (pointer: fine)` để không bị dính trạng thái trên màn hình cảm ứng.
7. **Đầy đủ 7 trạng thái tương tác**: mọi nút, ô nhập, thẻ bấm được đều thể hiện rõ `default`, `hover`, `focus-visible`, `active`, `disabled`, `loading`, `error`.

### 3.2 Ngôn ngữ thiết kế điều hướng & Icon (tham chiếu Dribbble *Navigation Styles*, giữ nguyên bộ màu Rose Berry)
Áp dụng các kinh nghiệm thị giác từ mẫu tham chiếu [Dribbble — Navigation Styles](https://dribbble.com/shots/18191016-Navigation-Styles) cho cả Laptop và Mobile, **giữ nguyên 100% bảng màu Rose Berry (Light/Dark) trong `tokens.css`** (không mang màu xanh dương/tím rời rạc của ảnh mẫu vào app):

- **Hệ thống Icon (`@phosphor-icons/react`)**:
  - **Mặc định**: dùng icon outline nét mảnh bo tròn (`18–20px`, `weight="regular"` trên Sidebar Desktop; `weight="regular"` hoặc `weight="duotone"` dịu trên Mobile Bottom Bar).
  - **Khi Active**: chuyển đổi rõ ràng để tăng độ nhận diện — đổi sang `weight="fill"` màu `--color-primary` trên nền sáng/soft-tint, hoặc giữ nét trắng rõ (`#fff` qua token tương phản) khi nằm trên pill active nền `--color-primary`.
  - **Chấm trạng thái (Status Dot)**: gắn chấm tròn nhỏ ngay góc trên-phải icon (`--color-comp-emerald` cho cập nhật mới, `--color-danger` cho cảnh báo khẩn) cho thông báo/mục có hoạt động mới thay vì gắn badge đếm số cồng kềnh.
- **Bề mặt nổi & Tỷ lệ bo góc**:
  - Khối điều hướng (Sidebar, Toolbar, Bottom Bar, Card) nổi trên nền `--bg-canvas` bằng nền `--bg-surface` + bóng đổ mềm khuếch tán (`--shadow-sm`/`--shadow-md`) và viền mảnh `--border-subtle`.
  - Phân cấp bo góc nhất quán: khung Sidebar/Card/Bottom Bar `--radius-md`–`--radius-lg` (`12–16px`), mục active pill & nút CTA `--radius-sm` (`8px`), checkbox/indicator nhỏ `4–6px`, nút tròn/chấm trạng thái `--radius-pill`.
- **Thiết kế trên Laptop / Desktop**:
  - **Mật độ thoáng, dễ quét mắt**: chiều cao mỗi hàng điều hướng `40–44px`, padding khối Sidebar `--space-3`–`--space-4`, khoảng cách icon–nhãn cố định `--space-3` (`12px`), nhãn `14px` `font-weight: 500`.
  - **Trạng thái Active dứt khoát**: mục đang chọn dùng khối pill bo góc `--radius-sm` tương phản cao (nền `--color-primary` chữ/icon trắng hoặc nền `--color-primary-soft` + viền/chữ `--color-primary` đậm).
  - **Chế độ thu gọn (Icon-only Rail)**: khi thu gọn Sidebar (Laptop nhỏ / Tablet), mục active hiển thị thành ô vuông bo góc `--radius-sm` căn giữa icon nổi bật.
  - **Phân cấp con / cây danh mục (nếu có)**: nối trực quan bằng đường mảnh (`tree-line` bo góc L hoặc `stepper-line` với chấm tròn chuyển thành pill đặc khi active) màu `--border-strong` / `--color-primary`.
  - **Điều khiển phụ gọn nhẹ**: icon chevron mở/đóng, tay cầm sắp xếp (`drag-handle`) hay checkbox chọn nhiều giữ nét mảnh đồng nhất, căn thẳng mép trái/phải.
- **Thiết kế trên Mobile**:
  - **Bottom Navigation Bar chia đều (`equal-width`)**: tối đa 5 mục, icon `20–22px` đặt phía trên nhãn ngắn (`11–12px`, `font-weight: 500`), vùng chạm `>= 44×44px`.
  - **Trạng thái Active có điểm neo rõ**: kết hợp **thanh indicator ngang mảnh ở mép trên tab (`--color-primary`) + nền phủ nhẹ (`--color-primary-soft`) + icon `weight="fill"`** và nhãn màu `--color-primary`.
  - **Nút hành động nhanh trung tâm (Quick Action `+`)**: với luồng tạo chứng từ nhanh, có thể đặt nút `+` nổi bật ở chính giữa Bottom Bar (dạng nút bo góc `--radius-sm` cùng hàng hoặc nút tròn nổi nhẹ), dùng màu `--color-primary` / `--gradient-brand` của hệ Rose Berry.
  - **Phân tách tinh tế**: ngăn cách các tab ngang bằng khoảng thở đều hoặc đường chia dọc siêu mảnh `1px` (`--border-subtle`), không tạo cảm giác chật chội.

### 3.3 Ngôn ngữ thiết kế bảng dữ liệu (tham chiếu Dribbble *Modern Data Table UI*, giữ nguyên bộ màu Rose Berry)
Áp dụng cho toàn bộ `DataTable` và bảng phụ `<Table>` trên hệ thống, tham chiếu [Dribbble — Modern Data Table UI Design](https://dribbble.com/shots/27501424-Modern-Data-Table-UI-Design) nhưng giữ nguyên 100% bảng màu Rose Berry (Light/Dark):
- **Khung thẻ nổi tinh gọn**: bề mặt `--bg-surface`, viền mảnh `1px solid var(--table-frame-border)`, bo góc lớn `--radius-lg` (`16px`) cho khung bảng chính và `--radius-md` (`12px`) cho bảng phụ, đổ bóng khuếch tán `--table-shadow`.
- **Chỉ kẻ ngang siêu mảnh (không lưới dọc)**: bỏ đường chia cột dọc (`border-right: none`) ở cả header, body và summary; chỉ giữ vạch ngang `1px` (`--table-cell-border-h`) để bảng thoáng và dễ quét mắt; tay cầm kéo độ rộng cột `.miho-col-resizer` chỉ lộ nhẹ khi di chuột.
- **Tiêu đề & mật độ thoáng**: header nền cực dịu `--table-header-bg`, chữ `12.5px` `font-weight: 500` màu `--text-muted`, chiều cao mặc định `44px`; dòng dữ liệu cao `48px` (`40px` gọn / `56px` rộng), padding ngang `--space-4` (`16px`), hover nền `--table-row-hover` mềm mượt.
- **Status Pill & Nút hành động**: trạng thái dùng dạng pill pastel bo tròn `--radius-pill` không viền kèm chấm trạng thái `.miho-status-dot`; nút icon thao tác trong dòng dùng ô vuông bo góc `--radius-sm` có viền mảnh `--border-subtle`.
- **Footer & Phân trang đồng bộ**: chân bảng liền mạch trên nền `--table-footer-bg`, hiển thị dải bản ghi (`Hiển thị X–Y trên Z dòng`), pill đếm dòng chọn màu `--color-primary`, nút phân trang vuông bo góc `--radius-sm` với trang đang chọn tô đặc `--color-primary`.
- **Thanh lọc (`FilterBar`)**: ô tìm kiếm bo tròn `--radius-sm` kèm icon kính lúp bên trái (`prefix`), nút làm mới nền mềm `--color-primary-soft` chữ/icon `--color-primary`.

---

## 4. Phương án Tối ưu hoá Frontend toàn diện

### 4.1 Tối ưu Render React (Chống re-render thừa)
- **Ổn định tham chiếu props**: đưa mảng/object hằng số tĩnh ra ngoài thân component; dùng `useMemo` cho `columns` của `DataTable` hoặc phép tính tổng hợp nặng; dùng `useCallback` cho hàm xử lý truyền xuống component con có memo.
- **Đặt state đúng phạm vi (State Colocation)**: state của ô tìm kiếm, trạng thái đóng/mở popup, dòng đang sửa nằm ở component con gần nhất thay vì đẩy lên trang cha làm render lại cả bảng lớn.
- **Không dùng `useEffect` để tính state dẫn xuất**: tính trực tiếp trong lúc render (hoặc `useMemo` nếu nặng) để tránh render 2 lần liên tiếp.
- **Debounce & `useDeferredValue`**: mọi ô tìm kiếm/lọc gõ trực tiếp phải debounce (`250–300ms`) hoặc dùng `useDeferredValue` để giữ thao tác gõ phím mượt trên danh sách lớn.
- **Key ổn định**: cấm dùng `key={index}` cho danh sách thêm/xoá/sắp xếp động (dòng chi tiết đơn hàng, phiếu kho, bút toán).
- **Dùng `React.memo` có chọn lọc**: chỉ bọc ở component nặng lặp lại nhiều lần (thẻ KPI, dòng thẻ mobile, biểu đồ), không bọc tràn lan cho component nhẹ.

### 4.2 Tối ưu Dữ liệu & Mạng (TanStack Query + API)
- **Phân tầng `staleTime`**:
  - Danh mục nền ít biến động (`useOptions`, `useLookups`, kho, ĐVT, thuế suất): `staleTime` dài (`5–15 phút`).
  - Danh sách chứng từ, tồn kho, công nợ: `staleTime: 30_000` để chuyển tab qua lại tức thì không gọi trùng API.
- **Giữ dữ liệu cũ khi chuyển trang/lọc**: dùng `placeholderData: keepPreviousData` cho các bảng phân trang để tránh nháy trắng giao diện.
- **Tải theo nhu cầu (`enabled`)**: query chi tiết trong `CrudPopup` bắt buộc đặt `enabled: open && !!id` — không gọi API khi popup đang đóng.
- **Huỷ request cũ**: truyền `signal` của TanStack Query xuống `api/client.ts` ở các truy vấn tìm kiếm/lọc nhanh để tránh race condition và lãng phí băng thông.
- **`invalidateQueries` đúng phạm vi**: sau mutation chỉ làm mới đúng `queryKey` liên quan, tránh xoá sạch toàn bộ cache.
- **Chống gửi trùng**: mọi thao tác ghi giữ nguyên `Idempotency-Key` (từ `api/client.ts`), gắn trạng thái `loading`/`disabled` cho nút Lưu theo `mutation.isPending`, và gửi kèm `version` cho khoá lạc quan.

### 4.3 Tối ưu Bundle, Tải trang & Tài nguyên (Vite & Lazy Loading)
- **Code-splitting theo trang & phân hệ**: toàn bộ trang trong `App.tsx` nạp bằng `React.lazy()` + `Suspense` với `PageSkeleton` (không dùng `<Spin fullscreen />` gây nhảy bố cục).
- **Nạp động thư viện nặng**: `echarts` (`vendor-charts`) và các tiện ích ít dùng (xuất/nhập Excel, in mẫu phức tạp) phải tách chunk hoặc `import()` động khi người dùng mở đúng chức năng.
- **Prefetch thông minh**: prefetch chunk trang khi người dùng `onMouseEnter` / `onFocus` vào mục Sidebar hoặc Sub-Tab trên Desktop để chuyển màn hình gần như `0ms`.
- **Tree-shaking chặt chẽ**: import đích danh từng hàm/icon/plugin `dayjs`, không import nguyên gói lớn không cần thiết.
- **Tối ưu ảnh & media**: luôn dùng `LazyImage` (`loading="lazy"`, `decoding="async"`, cố định `aspect-ratio` chống CLS); danh sách/mobile dùng ảnh WebP thu nhỏ `?size=200`, chi tiết dùng `?size=600`, chỉ tải bản gốc khi người dùng bấm phóng to.
- **Font self-hosted tinh gọn**: chỉ đóng gói `@fontsource/roboto` các trọng lượng `400`, `500`, `700` (bộ ký tự `vietnamese` + `latin`), không tải font từ CDN ngoài.

### 4.4 Tối ưu DOM, Bảng dữ liệu & Bố cục
- **Phân trang và lọc ở phía máy chủ**: mọi danh sách chứng từ, sản phẩm, công nợ, nhật ký đều phân trang qua API (`PageQuery`), không kéo hàng nghìn bản ghi về trình duyệt để lọc phía client.
- **Ảo hoá (Virtualization)**: khi hiển thị danh sách chọn lớn (hàng trăm SKU/biến thể) hoặc bảng phụ nhiều dòng, bật chế độ virtual scroll của Ant Design (`virtual`) để giữ số node DOM nhỏ.
- **Tận dụng `content-visibility: auto`**: áp dụng (kèm `contain-intrinsic-size`) cho danh sách thẻ mobile dài hoặc màn báo cáo nhiều khối để trình duyệt bỏ qua render phần ngoài khung nhìn.
- **Tránh Layout Thrashing**: không đọc kích thước DOM (`offsetHeight`, `getBoundingClientRect`) xen kẽ với thao tác ghi style trong vòng lặp; dùng CSS (`flex`, `grid`, `100dvh`) hoặc `ResizeObserver` khi cần đo kích thước.

### 4.5 Tối ưu Animation (60fps) & Core Web Vitals
- **Chỉ animate thuộc tính GPU-composited**: chỉ dùng `transform`, `opacity`, và `filter` nhẹ (`<= 4px`).
- **Cấm animate thuộc tính gây reflow** (`width`, `height`, `top`, `left`, `margin`, `padding`) và **cấm `transition: all`** (luôn chỉ rõ thuộc tính cần chuyển, vd `transition: background-color 0.15s ease, transform 0.15s ease`).
- **Tôn trọng `prefers-reduced-motion: reduce`**: giữ bọc `<MotionConfig reducedMotion="user">` và tắt animation CSS trong `@media (prefers-reduced-motion: reduce)`.
- **Kiểm soát Core Web Vitals**:
  - **CLS = 0**: đặt sẵn kích thước khung cho Skeleton, ảnh (`aspect-ratio`), biểu đồ và thanh cố định.
  - **INP < 200ms**: giữ thao tác bấm nút, mở popup, chuyển tab phản hồi ngay; dùng `startTransition` cho cập nhật UI không khẩn cấp.
- **Dọn dẹp tài nguyên triệt để**: mọi `EventSource` (SSE), `ResizeObserver`, `IntersectionObserver`, `setTimeout`/`setInterval`, `window.addEventListener`, và instance ECharts (`chart.dispose()`) phải có cleanup trong `useEffect`.

---

## 5. Checklist kiểm chứng trước khi hoàn tất thay đổi Frontend

- [ ] **Không còn inline CSS** (`style={{ ... }}`) ngoài ngoại lệ giá trị runtime-dynamic qua CSS variable.
- [ ] **100% màu sắc, spacing, padding, radius, shadow** dùng token trong `tokens.css` (không có mã `#hex` hay `px` lẻ tự do).
- [ ] **Build sạch**: `cd frontend; npm run build` (`tsc -b && vite build`) qua với 0 lỗi TypeScript, không làm phình chunk chính `index.js`.
- [ ] **Kiểm tra đa trạng thái**: Light & Dark mode, Desktop (`1280px`), Tablet (`768px`), Mobile (`390px`), không tràn ngang, nút chạm `>= 44px`.
- [ ] **Soát code**: rà soát theo checklist `.claude/agents/react-reviewer.md` (hook, `queryKey`, cleanup, phân quyền, bảo mật).
