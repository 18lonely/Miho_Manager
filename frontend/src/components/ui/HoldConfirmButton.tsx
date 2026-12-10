import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check } from '@phosphor-icons/react';
import { useShouldReduceMotion } from '@/motion/MotionProvider';

export interface HoldConfirmButtonProps {
  /** Nhãn mặc định (vd: "Giữ để khoá kỳ"). */
  label: ReactNode;
  /** Nhãn trong lúc đang giữ (mặc định dùng `label`). */
  holdingLabel?: ReactNode;
  /** Nhãn khi hoàn tất xác nhận. Mặc định: "Đã xác nhận". */
  doneLabel?: ReactNode;
  /** Thời gian cần giữ (ms). Mặc định: 900ms. */
  holdDurationMs?: number;
  /** Biến thể màu (mặc định `danger` cho thao tác rủi ro cao). */
  tone?: 'danger' | 'primary';
  disabled?: boolean;
  loading?: boolean;
  block?: boolean;
  className?: string;
  onConfirm: () => void | Promise<void>;
}

/**
 * Nút nhấn giữ để xác nhận thao tác quan trọng (học từ DesignBookmark Hold-to-Publish):
 * - Thanh fill trượt mượt + lớp chữ đảo màu theo clip-path
 * - Rung ngang nhẹ nếu thả tay sớm
 * - Chuyển trạng thái Check xanh khi hoàn tất
 * - Hỗ trợ cả chuột, cảm ứng và bàn phím (giữ Space/Enter), tôn trọng prefers-reduced-motion.
 */
export default function HoldConfirmButton({
  label,
  holdingLabel,
  doneLabel = 'Đã xác nhận',
  holdDurationMs = 900,
  tone = 'danger',
  disabled = false,
  loading = false,
  block = false,
  className,
  onConfirm,
}: HoldConfirmButtonProps) {
  const reduced = useShouldReduceMotion();
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [done, setDone] = useState(false);
  const [shaking, setShaking] = useState(false);

  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);
  const doneTimerRef = useRef<number | null>(null);
  const shakeTimerRef = useRef<number | null>(null);
  const triggeredRef = useRef(false);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRaf();
      if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current);
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    };
  }, [stopRaf]);

  const finishConfirm = useCallback(async () => {
    triggeredRef.current = true;
    stopRaf();
    setHolding(false);
    setProgress(1);
    setDone(true);
    try {
      await onConfirm();
    } finally {
      if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = window.setTimeout(() => {
        setDone(false);
        setProgress(0);
        triggeredRef.current = false;
        doneTimerRef.current = null;
      }, 1200);
    }
  }, [onConfirm, stopRaf]);

  const startHold = useCallback(() => {
    if (disabled || loading || done || holding) return;
    triggeredRef.current = false;
    setShaking(false);

    if (reduced) {
      void finishConfirm();
      return;
    }

    setHolding(true);
    startRef.current = performance.now();

    const tick = (now: number) => {
      const p = Math.min(1, (now - startRef.current) / holdDurationMs);
      setProgress(p);
      if (p >= 1) {
        void finishConfirm();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, loading, done, holding, reduced, holdDurationMs, finishConfirm]);

  const cancelHold = useCallback(() => {
    if (!holding || triggeredRef.current) return;
    stopRaf();
    setHolding(false);
    setProgress((prev) => {
      if (prev > 0.08 && prev < 1 && !reduced) {
        setShaking(true);
        if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
        shakeTimerRef.current = window.setTimeout(() => {
          setShaking(false);
          shakeTimerRef.current = null;
        }, 320);
      }
      return 0;
    });
  }, [holding, reduced, stopRaf]);

  const activeLabel = done ? doneLabel : holding && holdingLabel ? holdingLabel : label;
  const progressStyle = { '--miho-hold-progress': progress } as CSSProperties;

  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={['miho-hold-btn', block ? 'miho-hold-btn--block' : '', className].filter(Boolean).join(' ')}
      data-tone={tone}
      data-holding={holding ? 'true' : 'false'}
      data-done={done ? 'true' : 'false'}
      data-shaking={shaking ? 'true' : 'false'}
      style={progressStyle}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onLostPointerCapture={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          cancelHold();
        }
      }}
      onBlur={cancelHold}
    >
      <span className="miho-hold-btn-fill" aria-hidden="true" />
      <span className="miho-hold-btn-label miho-hold-btn-label--base">
        {done && <Check size={16} weight="bold" aria-hidden="true" />}
        <span>{activeLabel}</span>
      </span>
      {!done && (
        <span className="miho-hold-btn-label miho-hold-btn-label--top" aria-hidden="true">
          <span>{activeLabel}</span>
        </span>
      )}
    </button>
  );
}
