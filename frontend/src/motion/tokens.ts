import type { Transition } from 'motion/react';

/**
 * Bộ Motion Tokens chuẩn Animate UI (mức More — sinh động vừa phải, không gây trễ nhập liệu).
 * Chỉ animate GPU-accelerated properties: transform, opacity, filter.
 */
export const MOTION_SPRING = {
  /** Phản hồi bấm nút, thẻ KPI, thẻ danh sách mobile */
  press: { type: 'spring', stiffness: 550, damping: 30 } as const,
  /** Phản hồi nhấn cực nhanh (zero-overshoot, học từ Command Button) */
  pressFast: { type: 'spring', stiffness: 520, damping: 34, mass: 0.6 } as const,
  /** Bật gọn không overshoot cho icon, checkbox, badge xác nhận */
  pop: { type: 'spring', stiffness: 460, damping: 32 } as const,
  /** Thanh pill/indicator trượt giữa các Tab và mục Sidebar/Bottom Nav */
  selection: { type: 'spring', stiffness: 300, damping: 30 } as const,
  /** Highlight nền trượt theo con trỏ trên Sidebar & Command Palette */
  highlight: { type: 'spring', stiffness: 500, damping: 40 } as const,
  /** Mở Popup dạng compact/confirm */
  dialog: { type: 'spring', stiffness: 260, damping: 26 } as const,
  /** Thu phóng / bung mở Ốc đảo nổi (Animate UI spring mượt, nảy nhẹ) */
  island: { type: 'spring', stiffness: 360, damping: 28, mass: 0.9 } as const,
  /** Đếm số KPI trên Dashboard (không overshoot) */
  number: { type: 'spring', stiffness: 90, damping: 50 } as const,
} as const;

export const MOTION_TRANSITION: Record<string, Transition> = {
  dismiss: { duration: 0.18, ease: [0.33, 0.17, 0.67, 0.5] },
  drawer: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
  drawerOut: { duration: 0.16, ease: [0.4, 0, 1, 1] },
  panelIn: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  panelOut: { duration: 0.14, ease: [0.4, 0, 1, 1] },
  blurSwap: { duration: 0.18, ease: [0.23, 1, 0.32, 1] },
  collapse: { duration: 0.26, ease: [0.77, 0, 0.175, 1] },
};

export const MOTION_STAGGER = {
  /** Stagger tối đa 8 phần tử đầu tiên để không làm chậm danh sách dài */
  listDelay: 0.03,
  maxItems: 8,
} as const;
