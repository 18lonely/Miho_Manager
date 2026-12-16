import { useMemo, useState, type CSSProperties } from 'react';

export interface SplitBarItem {
  key: string;
  label: string;
  value: number;
  /** CSS color token (vd `var(--color-primary)`, `var(--color-comp-emerald)`). */
  color?: string;
}

export interface SplitBarProps {
  title: string;
  items: SplitBarItem[];
  formatValue?: (v: number) => string;
  totalLabel?: string;
}

const DEFAULT_COLORS = [
  'var(--color-primary)',
  'var(--color-triadic-azure)',
  'var(--color-comp-emerald)',
  'var(--color-analog-orchid)',
  'var(--color-triadic-amber)',
  'var(--color-analog-coral)',
];

/**
 * Thanh tỷ trọng 100% tương tác (tái hiện Arc UI SplitBar Pro theo bảng màu Rose Berry):
 * - Hover/focus từng phân đoạn cập nhật inline readout ở góc trên phải (không che thanh).
 * - Click mục trong legend để ẩn/hiện phân đoạn và tự động tính lại tỷ lệ 100% cho phần còn lại.
 */
export default function SplitBar({
  title,
  items,
  formatValue = (v) => v.toLocaleString('vi-VN'),
  totalLabel = 'Tổng',
}: SplitBarProps) {
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const visibleItems = useMemo(
    () => items.filter((it) => it.value > 0 && !hiddenKeys[it.key]),
    [items, hiddenKeys],
  );

  const total = useMemo(
    () => visibleItems.reduce((sum, it) => sum + it.value, 0),
    [visibleItems],
  );

  const activeItem = activeKey ? visibleItems.find((it) => it.key === activeKey) : undefined;
  const activePct = activeItem && total > 0 ? ((activeItem.value / total) * 100).toFixed(1) : null;

  const toggleKey = (key: string) => {
    const currentlyHidden = Boolean(hiddenKeys[key]);
    if (!currentlyHidden && visibleItems.length <= 1) return;
    setHiddenKeys((prev) => ({ ...prev, [key]: !prev[key] }));
    if (activeKey === key) setActiveKey(null);
  };

  if (items.every((it) => it.value <= 0)) return null;

  return (
    <div className="miho-splitbar">
      <div className="miho-splitbar-head">
        <span className="miho-splitbar-title">{title}</span>
        <div className="miho-splitbar-readout tabular-nums" aria-live="polite">
          {activeItem && activePct ? (
            <>
              <span>{activeItem.label}</span>
              <span className="miho-splitbar-readout-val">
                {formatValue(activeItem.value)} ({activePct}%)
              </span>
            </>
          ) : (
            <>
              <span>{totalLabel}</span>
              <span className="miho-splitbar-readout-val">{formatValue(total)}</span>
            </>
          )}
        </div>
      </div>

      <div className="miho-splitbar-track" role="img" aria-label={title}>
        {visibleItems.map((it, idx) => {
          const pct = total > 0 ? (it.value / total) * 100 : 0;
          const color = it.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
          return (
            <button
              key={it.key}
              type="button"
              className="miho-splitbar-seg tabular-nums"
              data-dimmed={activeKey !== null && activeKey !== it.key ? 'true' : 'false'}
              style={{
                '--miho-seg-flex': pct,
                '--miho-seg-color': color,
              } as CSSProperties}
              onMouseEnter={() => setActiveKey(it.key)}
              onMouseLeave={() => setActiveKey(null)}
              onFocus={() => setActiveKey(it.key)}
              onBlur={() => setActiveKey(null)}
              aria-label={`${it.label}: ${formatValue(it.value)} (${pct.toFixed(1)}%)`}
            >
              {pct >= 14 ? `${pct.toFixed(0)}%` : ''}
            </button>
          );
        })}
      </div>

      <div className="miho-splitbar-legend">
        {items.map((it, idx) => {
          if (it.value <= 0) return null;
          const isHidden = Boolean(hiddenKeys[it.key]);
          const pct = !isHidden && total > 0 ? ((it.value / total) * 100).toFixed(1) : '0.0';
          const color = it.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
          return (
            <button
              key={it.key}
              type="button"
              className="miho-splitbar-legend-btn tabular-nums"
              data-hidden={isHidden ? 'true' : 'false'}
              aria-pressed={!isHidden}
              onClick={() => toggleKey(it.key)}
              onMouseEnter={() => !isHidden && setActiveKey(it.key)}
              onMouseLeave={() => setActiveKey(null)}
            >
              <span
                className="miho-splitbar-swatch"
                style={{ '--miho-seg-color': color } as CSSProperties}
                aria-hidden="true"
              />
              <span>{it.label}</span>
              <span>{pct}%</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
