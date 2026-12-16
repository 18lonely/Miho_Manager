import { InputNumber, type InputNumberProps } from 'antd';

export interface MoneyInputProps extends Omit<InputNumberProps<number>, 'formatter' | 'parser'> {
  /** Danh sách mệnh giá cộng nhanh (vd `[50_000, 100_000, 500_000]`) kiểu Arc UI MoneyInput. */
  quickAdd?: number[];
  /** Đơn vị hiển thị hậu tố (mặc định `₫`). */
  currencySuffix?: string;
}

const fmtVnd = (v?: number | string) => {
  if (v === undefined || v === null || v === '') return '';
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n.toLocaleString('vi-VN') : '';
};

const parseVnd = (v?: string): number => {
  if (!v) return 0;
  const cleaned = v.replace(/[^\d-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const fmtChip = (amount: number) => {
  if (amount >= 1_000_000) return `+${amount / 1_000_000}tr`;
  if (amount >= 1_000) return `+${amount / 1_000}k`;
  return `+${amount}`;
};

/**
 * Ô nhập tiền VND chuẩn hoá (tham chiếu Arc UI MoneyInput):
 * - Căn phải `.tabular-nums`, tách nhóm nghìn theo chuẩn Việt Nam.
 * - Hỗ trợ dải chip cộng nhanh (`quickAdd`) cho thu ngân / lập phiếu thu chi.
 */
export default function MoneyInput({
  quickAdd,
  currencySuffix = '₫',
  value,
  onChange,
  min = 0,
  max,
  disabled,
  className,
  ...rest
}: MoneyInputProps) {
  const handleQuickAdd = (delta: number) => {
    if (disabled || !onChange) return;
    const cur = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    let next = cur + delta;
    if (typeof max === 'number') next = Math.min(next, max);
    if (typeof min === 'number') next = Math.max(next, min);
    onChange(next);
  };

  return (
    <div className="miho-money-input-wrap">
      <InputNumber<number>
        {...rest}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        disabled={disabled}
        controls={false}
        suffix={currencySuffix}
        formatter={fmtVnd}
        parser={parseVnd}
        className={className ? `miho-money-input-field ${className}` : 'miho-money-input-field'}
      />
      {quickAdd && quickAdd.length > 0 && !disabled && (
        <div className="miho-money-quick-row">
          {quickAdd.map((amt) => (
            <button
              key={amt}
              type="button"
              className="miho-money-quick-chip tabular-nums"
              onClick={() => handleQuickAdd(amt)}
            >
              {fmtChip(amt)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
