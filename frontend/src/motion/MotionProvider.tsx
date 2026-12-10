import type { ReactNode } from 'react';
import { MotionConfig, useReducedMotion } from 'motion/react';

/** Bọc ứng dụng để tự động tôn trọng `prefers-reduced-motion: reduce` của hệ điều hành. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** Hook kiểm tra người dùng có bật chế độ giảm chuyển động hay không. */
export function useShouldReduceMotion(): boolean {
  return !!useReducedMotion();
}
