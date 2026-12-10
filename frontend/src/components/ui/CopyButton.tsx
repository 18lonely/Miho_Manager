import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Tooltip, type ButtonProps } from 'antd';
import { Check, Copy } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useShouldReduceMotion } from '@/motion/MotionProvider';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';

export interface CopyButtonProps {
  /** Chuỗi cần sao chép vào clipboard. */
  text: string;
  /** Nhãn hiển thị trên nút (bỏ trống nếu dùng dạng nút chỉ có icon). */
  label?: string;
  /** Nhãn sau khi sao chép xong. Mặc định: "Đã chép". */
  copiedLabel?: string;
  /** Nội dung tooltip khi chưa bấm. Mặc định: "Sao chép". */
  tooltip?: string;
  size?: ButtonProps['size'];
  type?: ButtonProps['type'];
  className?: string;
}

/**
 * Nút sao chép có micro-interaction morph icon Copy -> Check xanh + đổi nhãn tại chỗ
 * (học từ DesignBookmark Copy Button, tôn trọng prefers-reduced-motion và 0 inline CSS).
 */
export default function CopyButton({
  text,
  label,
  copiedLabel = 'Đã chép',
  tooltip = 'Sao chép',
  size = 'small',
  type = 'text',
  className,
}: CopyButtonProps) {
  const reduced = useShouldReduceMotion();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // Bỏ qua nếu trình duyệt từ chối quyền clipboard
    }
  }, [text]);

  const iconNode = (
    <span className="miho-copy-icon-slot" aria-hidden="true">
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="check"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.45, filter: 'blur(3px)' }}
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            transition={reduced ? { duration: 0 } : MOTION_SPRING.pop}
          >
            <Check size={15} weight="bold" />
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.5, rotate: -30 }}
            transition={reduced ? { duration: 0 } : MOTION_TRANSITION.blurSwap}
          >
            <Copy size={15} weight="regular" />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );

  const btn = (
    <Button
      type={type}
      size={size}
      className={['miho-copy-btn', className].filter(Boolean).join(' ')}
      data-copied={copied ? 'true' : 'false'}
      icon={iconNode}
      aria-label={copied ? copiedLabel : tooltip}
      onClick={handleCopy}
    >
      {label ? (copied ? copiedLabel : label) : null}
    </Button>
  );

  return (
    <Tooltip title={copied ? copiedLabel : tooltip}>
      {btn}
    </Tooltip>
  );
}
