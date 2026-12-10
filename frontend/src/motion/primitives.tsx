import type { CSSProperties, ReactNode } from 'react';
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

const ODOMETER_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Số đếm kiểu Odometer cho các chỉ số KPI trên Dashboard (mask mờ mép + carry stagger, tôn trọng reduced motion). */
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
  const safeVal = Number.isFinite(value) ? value : 0;
  const formatted = format(safeVal);

  if (reduced) {
    return <span className={`tabular-nums ${className ?? ''}`}>{formatted}</span>;
  }

  const chars = Array.from(formatted);
  const totalDigits = chars.filter((ch) => ch >= '0' && ch <= '9').length;
  let digitSeen = 0;

  return (
    <span className={`miho-odometer tabular-nums ${className ?? ''}`} aria-label={formatted}>
      {chars.map((ch, idx) => {
        if (ch >= '0' && ch <= '9') {
          const digit = Number(ch);
          const posFromRight = totalDigits - 1 - digitSeen;
          digitSeen += 1;
          const digitStyle = {
            '--miho-digit': digit,
            '--miho-digit-delay': `${Math.min(posFromRight, 5) * 35}ms`,
          } as CSSProperties;
          return (
            <span key={`d-${posFromRight}`} className="miho-odometer-digit" aria-hidden="true">
              <span className="miho-odometer-track" style={digitStyle}>
                {ODOMETER_DIGITS.map((d) => (
                  <span key={d} className="miho-odometer-cell">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        }
        return (
          <span key={`s-${idx}-${ch}`} className="miho-odometer-static" aria-hidden="true">
            {ch}
          </span>
        );
      })}
    </span>
  );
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
