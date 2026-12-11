# GEMINI.md

Tài liệu hướng dẫn cho Antigravity / Gemini khi làm việc trong repository **Miho Manager**.

## Tổng quan dự án

- **Miho Manager**: Web app nội bộ quản lý bán hàng, kho, mua hàng, thu chi, công nợ và kế toán quản trị (TT99/2025).
- **Tài liệu & quy ước chính**: Xem đầy đủ trong [CLAUDE.md](CLAUDE.md), đặc tả nghiệp vụ trong [docs/KE_HOACH_DU_AN.md](docs/KE_HOACH_DU_AN.md), tiến độ triển khai trong [docs/KE_HOACH_TRIEN_KHAI.md](docs/KE_HOACH_TRIEN_KHAI.md) và bộ quy tắc giao diện trong [docs/QUY_TAC_GIAO_DIEN.md](docs/QUY_TAC_GIAO_DIEN.md).
- **Ngôn ngữ**: Toàn bộ chuỗi giao diện, thông báo lỗi và comment đều bằng tiếng Việt; giữ nguyên quy ước đó. Luôn trả lời người dùng bằng tiếng Việt.
- **Stack hiện tại**: Backend Rust (`backend/` — `miho-core`, `miho-api` dùng Axum + SQLx/MySQL + Redis + MinIO), Frontend React 18 + Vite + Ant Design 5 + TanStack Query (`frontend/`).

## Nguyên tắc làm việc & viết code (luôn áp dụng cho mọi việc)

Luôn áp dụng [karpathy-guidelines](.agents/skills/karpathy-guidelines/SKILL.md) (từ [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills)) cho mọi tác vụ viết code, sửa lỗi, review và refactor. Các nguyên tắc này thiên về thận trọng hơn tốc độ; việc quá nhỏ thì tự cân nhắc.

**1. Nghĩ trước khi code (Think Before Coding): không tự giả định, không giấu chỗ chưa rõ, nêu đánh đổi.**
- Nói rõ giả định. Chưa chắc thì hỏi.
- Có nhiều cách hiểu thì trình bày ra, không lặng lẽ chọn một.
- Có cách đơn giản hơn thì nói. Phản biện khi cần.
- Có gì chưa rõ thì dừng lại, chỉ ra chỗ chưa rõ và hỏi.

**2. Đơn giản trước (Simplicity First): code tối thiểu để giải quyết vấn đề, không viết phòng xa.**
- Không thêm tính năng ngoài yêu cầu.
- Không tạo abstraction cho code chỉ dùng một lần.
- Không thêm "linh hoạt" hay "cấu hình được" khi không ai yêu cầu.
- Không xử lý lỗi cho tình huống không thể xảy ra.
- Viết 200 dòng mà 50 dòng là đủ thì viết lại.
- Tự hỏi: "Một kỹ sư senior có thấy cái này phức tạp quá không?" Nếu có thì đơn giản hoá.

**3. Sửa đúng chỗ (Surgical Changes): chỉ động vào những gì phải động, chỉ dọn rác do mình tạo ra.**
- Không "cải thiện" code, comment hay định dạng bên cạnh.
- Không refactor thứ đang chạy tốt.
- Theo đúng style hiện có, kể cả khi mình thích cách khác.
- Thấy code chết không liên quan thì báo, không tự xoá.
- Xoá import/biến/hàm mà chính thay đổi của mình làm thừa; không xoá code chết có sẵn nếu không được yêu cầu.
- Phép thử: mọi dòng thay đổi phải truy được về yêu cầu của người dùng.

**4. Làm theo mục tiêu (Goal-Driven Execution): đặt tiêu chí thành công, lặp đến khi kiểm chứng được.**
- "Thêm validate" → "Viết test cho đầu vào sai rồi làm cho test qua".
- "Sửa bug" → "Viết test tái hiện bug rồi làm cho test qua".
- "Refactor X" → "Đảm bảo test qua trước và sau".
- Việc nhiều bước thì nêu kế hoạch ngắn, mỗi bước kèm cách kiểm tra (`1. [Bước] → kiểm tra: [cách]`).

## Quy tắc giao diện & Tối ưu hoá Frontend (bắt buộc cho `frontend/src/`)

Đọc đầy đủ trong [docs/QUY_TAC_GIAO_DIEN.md](docs/QUY_TAC_GIAO_DIEN.md). Các quy tắc không thể thương lượng:

1. **Cấm Inline CSS — Chỉ dùng Class**: Không viết `style={{ ... }}` trong `.tsx`. Chỉ gắn `className` (tiền tố `.miho-*` định nghĩa trong `frontend/src/styles/` hoặc file `.css` của phân hệ). Ngoại lệ duy nhất là giá trị tính toán động lúc chạy (runtime-dynamic như độ rộng cột kéo-thả, phần trăm tiến độ), và phải truyền qua CSS custom property (`--miho-*`).
2. **Đồng bộ 100% Design Tokens (không tự do mỗi nơi 1 giá trị)**:
   - **Màu sắc**: 100% đi qua biến `:root` / `[data-theme='dark']` trong `frontend/src/styles/tokens.css` (hoặc `theme.useToken()`). Cấm hardcode `#hex`, `rgb()`, `rgba()`, tên màu.
   - **Khoảng cách, margin, padding, gap**: bắt buộc theo thang nhịp `4px` cố định (`--space-1`: `4px`, `--space-2`: `8px`, `--space-3`: `12px`, `--space-4`: `16px`, `--space-5`: `20px`, `--space-6`: `24px`, `--space-8`: `32px`). Cấm dùng giá trị lẻ tự do (`5px`, `7px`, `10px`, `13px`, `15px`, `18px`, `22px`).
   - **Bo góc, bóng đổ, typography, z-index**: chỉ dùng biến token đã định nghĩa, font duy nhất `Roboto`, số liệu tài chính gắn `.tabular-nums`.
3. **Tối ưu hoá Frontend toàn diện**:
   - **Render**: ổn định `columns`/object/callback truyền vào component nặng, đặt state đúng phạm vi (state colocation), tính giá trị dẫn xuất khi render (không dùng `useEffect` + `setState`), debounce / `useDeferredValue` cho tìm kiếm, cấm `key={index}` trên danh sách động.
   - **Dữ liệu & Mạng (TanStack Query)**: phân tầng `staleTime`, giữ dữ liệu cũ khi chuyển trang (`placeholderData: keepPreviousData`), chỉ fetch chi tiết popup khi mở (`enabled: open && !!id`), truyền `signal` huỷ request cũ, `invalidateQueries` đúng phạm vi.
   - **Bundle & Tài nguyên**: `React.lazy()` + `PageSkeleton`, tách/nạp động thư viện nặng (`echarts`, export Excel), prefetch khi hover tab/menu, dùng `LazyImage` + WebP (`?size=200`/`?size=600`) + `aspect-ratio` cố định.
   - **DOM, Animation & Core Web Vitals**: phân trang phía máy chủ, `virtual` cho danh sách chọn lớn, `content-visibility: auto` cho danh sách dài, chỉ animate `transform`/`opacity`/`filter` nhẹ (cấm `transition: all` và animate thuộc tính gây reflow), tôn trọng `prefers-reduced-motion`, cleanup đầy đủ mọi listener/observer/SSE/ECharts.
4. **Ngôn ngữ thiết kế điều hướng & Icon (tham chiếu Dribbble *Navigation Styles*, giữ nguyên bộ màu Rose Berry)**:
   - **Icon (`@phosphor-icons/react`)**: mặc định dùng icon outline nét mảnh bo tròn (`18–20px`, `weight="regular"`, hoặc `duotone` nhẹ trên Mobile); khi **Active** chuyển sang `weight="fill"` (màu `--color-primary` trên nền sáng/soft-tint, hoặc nét trắng trên pill active nền `--color-primary`); dùng chấm tròn nhỏ (`Status Dot` màu `--color-comp-emerald`/`--color-danger`) gắn góc trên-phải icon thay vì badge cồng kềnh.
   - **Bề mặt & Bo góc**: panel điều hướng nổi trên `--bg-canvas` bằng nền `--bg-surface` + bóng đổ mềm khuếch tán (`--shadow-sm`/`--shadow-md`), bo góc phân cấp nhất quán (khung lớn `12–16px`, mục active pill & CTA `8px`, checkbox/indicator nhỏ `4–6px`).
   - **Laptop / Desktop**: hàng điều hướng cao `40–44px`, khoảng cách icon–nhãn `--space-3` (`12px`), mục active dạng pill tương phản cao; khi thu gọn thành **Icon-only Rail** giữ ô vuông bo góc `--radius-sm` nổi bật cho mục active; phân cấp con (nếu có) dùng đường nối mảnh (`tree-line` / `stepper-line`) thay vì thụt lề trống.
   - **Mobile**: Bottom Navigation Bar chia đều (`equal-width`, tối đa 5 mục, vùng chạm `>= 44×44px`), mục active kết hợp **thanh indicator ngang mảnh ở mép trên (`--color-primary`) + nền `--color-primary-soft` + icon `weight="fill"`**; nếu có nút hành động nhanh `+` ở trung tâm thì dùng `--color-primary`/`--gradient-brand` của hệ Rose Berry (giữ nguyên bảng màu hiện tại).

## Skills đã cài (`.agents/skills/`)

Các skill đã được cài đặt tại `.agents/skills/` để Antigravity tự động phát hiện và nạp khi cần:

- `karpathy-guidelines` ([SKILL.md](.agents/skills/karpathy-guidelines/SKILL.md)): 4 nguyên tắc viết code của Andrej Karpathy (nghĩ trước khi code, đơn giản trước, sửa đúng chỗ, làm theo mục tiêu) — **luôn áp dụng cho mọi việc** (đã khai báo trực tiếp ở mục trên).

- `ui-ux-pro-max` ([SKILL.md](.agents/skills/ui-ux-pro-max/SKILL.md)): Hệ thống tri thức UI/UX (bảng màu, typography, layout, UX guidelines, biểu đồ, stack-specific). Dùng khi thiết kế, xây dựng, rà soát hoặc sửa giao diện, chọn màu/font/layout hoặc tạo design system (`scripts/search.py`).
- `impeccable` ([SKILL.md](.agents/skills/impeccable/SKILL.md)): Chuẩn mực thiết kế frontend chuyên sâu (hỗ trợ audit, critique, polish, animate, harden, clarify, distill...). Dùng khi hoàn thiện chất lượng thẩm mỹ, tương tác, khả năng truy cập và tinh chỉnh UI.
- `hallmark` ([SKILL.md](.agents/skills/hallmark/SKILL.md)): Thiết kế trang web/page mới có dấu ấn riêng, tránh mẫu mặc định chung chung (hỗ trợ redesign, audit). Chỉ dùng khi tạo trang/giao diện mới hoặc khi được chỉ định rõ trên giao diện sẵn có.
- `astryx` ([SKILL.md](.agents/skills/astryx/SKILL.md)): Hệ thống thiết kế & thư viện UI Astryx qua CLI `astryx` (cần cài `@astryxdesign/cli` nếu chưa có; giữ nguyên stack Ant Design hiện tại của dự án trừ khi có yêu cầu dùng Astryx).
- `animate-ui` ([SKILL.md](.agents/skills/animate-ui/SKILL.md)): Chuyển động và animation cho React/Vue (Motion primitives, quy tắc spring/easing, audit animation, animated icons). Dùng khi thêm hoặc tối ưu hiệu ứng chuyển động UI.
- `gsap-skills` (từ [greensock/gsap-skills](https://github.com/greensock/gsap-skills), gồm 8 skill: [`gsap-core`](.agents/skills/gsap-core/SKILL.md), [`gsap-timeline`](.agents/skills/gsap-timeline/SKILL.md), [`gsap-scrolltrigger`](.agents/skills/gsap-scrolltrigger/SKILL.md), [`gsap-plugins`](.agents/skills/gsap-plugins/SKILL.md), [`gsap-utils`](.agents/skills/gsap-utils/SKILL.md), [`gsap-react`](.agents/skills/gsap-react/SKILL.md), [`gsap-performance`](.agents/skills/gsap-performance/SKILL.md), [`gsap-frameworks`](.agents/skills/gsap-frameworks/SKILL.md)): Bộ skill chính thức cho GSAP (tweens, timeline, ScrollTrigger, plugin, `useGSAP` trong React và tối ưu 60fps). Dùng khi cần animation phức tạp, timeline nhiều bước hoặc chuyển động theo cuộn trang.
- `unslop` (từ [heydamir/unslop](https://github.com/heydamir/unslop), [SKILL.md](.agents/skills/unslop/SKILL.md)): Rà soát và loại bỏ dấu hiệu giao diện AI/vibecoded ("slop" như gradient loè loẹt, glow, emoji làm icon, nhãn in hoa giãn chữ, câu chữ phô trương, khoảng cách lệch nhịp) theo 9 lượt redline (spacing, color, icons, copy, type, layout, details, visuals, motion) và định hướng thẩm mỹ riêng theo sản phẩm. Dùng khi đánh giá, tinh chỉnh hoặc thiết kế lại màn hình để thoát cảm giác mẫu AI.
