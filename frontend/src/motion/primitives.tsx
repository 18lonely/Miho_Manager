import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { useShouldReduceMotion } from './MotionProvider';
import { MOTION_SPRING, MOTION_STAGGER, MOTION_TRANSITION } from './tokens';

/** Hiệu ứng xuất hiện nhẹ khi chuyển phân hệ / tab con (opacity + y: 6px -> 0). */
export function AnimatedPage({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const reduced = useShouldReduceMotion();
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={MOTION_TRANSITION.panelIn}
      className={className}
      style={style}
    >
      {children}
    </motion.div>
  );
}

/** Thẻ có phản hồi nhấn nhẹ (scale 0.985) cho KPI hoặc Mobile Card. */
export function PressableCard({
  children,
  onClick,
  className,
  style,
  index = 0,
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  style?: CSSProperties;
  index?: number;
}) {
  const reduced = useShouldReduceMotion();
  const delay = Math.min(index, MOTION_STAGGER.maxItems) * MOTION_STAGGER.listDelay;
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...MOTION_TRANSITION.panelIn, delay }}
      whileTap={onClick && !reduced ? { scale: 0.985 } : undefined}
      onClick={onClick}
      className={className}
      style={style}
    >
      {children}
    </motion.div>
  );
}

/** Số đếm mượt cho các chỉ số KPI trên Dashboard (tôn trọng reduced motion). */
export function SlidingNumber({
  value,
  format = (n) => Math.round(n).toLocaleString('vi-VN'),
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduced = useShouldReduceMotion();
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    if (reduced || !Number.isFinite(value)) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const start = fromRef.current;
    const diff = value - start;
    if (Math.abs(diff) < 0.01) {
      setDisplay(value);
      return;
    }
    const duration = 420;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      // easeOutCubic — mượt, không overshoot
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(start + diff * eased);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        fromRef.current = value;
        setDisplay(value);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);

  return <span className={`tabular-nums ${className ?? ''}`}>{format(display)}</span>;
}

/** Nút nhấn có phản hồi spring.press */
export function Pressable({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const reduced = useShouldReduceMotion();
  return (
    <motion.div
      whileTap={reduced ? undefined : { scale: 0.97 }}
      transition={MOTION_SPRING.press}
      className={className}
      style={style}
    >
      {children}
    </motion.div>
  );
}
