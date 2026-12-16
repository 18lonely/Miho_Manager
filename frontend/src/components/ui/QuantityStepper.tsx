import { Minus, Plus } from '@phosphor-icons/react';

export interface QuantityStepperProps {
  value?: number;
  onChange?: (val: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  ariaLabel?: string;
}

/**
 * Ô chỉnh số lượng cảm ứng (tham chiếu Arc UI NumberField):
 * - Nút `-` / `+` đạt vùng chạm >= 44x44px trên Mobile.
 * - Hỗ trợ `Shift + ArrowUp/Down` để tăng giảm 10x bước.
 */
export default function QuantityStepper({
  value = 0,
  onChange,
  min = 0,
  max,
  step = 1,
  disabled = false,
  ariaLabel = 'Số lượng',
}: QuantityStepperProps) {
  const clamp = (n: number) => {
    let next = n;
    if (next < min) next = min;
    if (max !== undefined && next > max) next = max;
    return next;
  };

  const update = (delta: number) => {
    if (disabled || !onChange) return;
    onChange(clamp(value + delta));
  };

  return (
    <div className="miho-qty-stepper" role="group" aria-label={ariaLabel}>
      <button
        type="button"
        className="miho-qty-stepper-btn"
        disabled={disabled || value <= min}
        onClick={() => update(-step)}
        aria-label="Giảm số lượng"
      >
        <Minus size={14} weight="bold" aria-hidden="true" />
      </button>
      <input
        type="number"
        className="miho-qty-stepper-input tabular-nums"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' && e.shiftKey) {
            e.preventDefault();
            update(step * 10);
          } else if (e.key === 'ArrowDown' && e.shiftKey) {
            e.preventDefault();
            update(-step * 10);
          }
        }}
        onChange={(e) => {
          if (!onChange) return;
          const parsed = Number(e.target.value);
          onChange(Number.isFinite(parsed) ? clamp(parsed) : min);
        }}
      />
      <button
        type="button"
        className="miho-qty-stepper-btn"
        disabled={disabled || (max !== undefined && value >= max)}
        onClick={() => update(step)}
        aria-label="Tăng số lượng"
      >
        <Plus size={14} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}
