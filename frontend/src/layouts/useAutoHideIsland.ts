import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_IDLE_MS = 10_000;

interface AutoHideOptions {
  /** Thời gian không tương tác trước khi tự thu gọn (mặc định 10 giây). */
  idleMs?: number;
  /** Tạm dừng tự thu gọn khi có popup/dropdown con đang mở. */
  paused?: boolean;
  /** Khi giá trị này đổi (vd chuyển phân hệ), tự mở lại ốc đảo và đếm lại 10s. */
  revealKey?: string;
}

/**
 * Hook quản lý tự thu gọn Ốc đảo sau 10s không tương tác.
 * Dùng ref cho hover/focus/timer để tránh re-render React không cần thiết.
 */
export function useAutoHideIsland({
  idleMs = DEFAULT_IDLE_MS,
  paused = false,
  revealKey,
}: AutoHideOptions = {}) {
  const [docked, setDocked] = useState(false);
  const timerRef = useRef<number | null>(null);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearTimer();
    if (pausedRef.current || hoveredRef.current || focusedRef.current) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!pausedRef.current && !hoveredRef.current && !focusedRef.current) {
        setDocked(true);
      }
    }, idleMs);
  }, [clearTimer, idleMs]);

  const reveal = useCallback(() => {
    setDocked(false);
    scheduleHide();
  }, [scheduleHide]);

  const dock = useCallback(() => {
    clearTimer();
    hoveredRef.current = false;
    focusedRef.current = false;
    setDocked(true);
  }, [clearTimer]);

  // Khởi động bộ đếm ban đầu & khi trạng thái paused thay đổi
  useEffect(() => {
    if (paused) {
      clearTimer();
      setDocked(false);
    } else {
      scheduleHide();
    }
    return clearTimer;
  }, [paused, clearTimer, scheduleHide]);

  // Mở lại khi đổi phân hệ (nếu có truyền revealKey)
  const prevRevealKey = useRef(revealKey);
  useEffect(() => {
    if (revealKey !== undefined && revealKey !== prevRevealKey.current) {
      prevRevealKey.current = revealKey;
      reveal();
    }
  }, [revealKey, reveal]);

  const onPointerEnter = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'mouse') return;
      hoveredRef.current = true;
      clearTimer();
    },
    [clearTimer],
  );

  const onPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'mouse') return;
      hoveredRef.current = false;
      scheduleHide();
    },
    [scheduleHide],
  );

  const onFocusCapture = useCallback(() => {
    focusedRef.current = true;
    clearTimer();
  }, [clearTimer]);

  const onBlurCapture = useCallback(
    (e: React.FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        focusedRef.current = false;
        scheduleHide();
      }
    },
    [scheduleHide],
  );

  const onInteract = useCallback(() => {
    setDocked(false);
    scheduleHide();
  }, [scheduleHide]);

  return {
    docked,
    reveal,
    dock,
    onInteract,
    containerProps: {
      onPointerEnter,
      onPointerLeave,
      onFocusCapture,
      onBlurCapture,
    },
  };
}
