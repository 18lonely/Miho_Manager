import { type CSSProperties } from 'react';
import { Tag } from 'antd';

export interface UsageMeterSegment {
  key: string;
  label: string;
  value: number;
  color?: string;
}

export interface UsageMeterProps {
  title: string;
  limit: number;
  segments: UsageMeterSegment[];
  warnAt?: number;
  formatValue?: (v: number) => string;
}

const DEFAULT_SEG_COLORS = [
  'var(--color-primary)',
  'var(--color-danger)',
  'var(--color-triadic-amber)',
  'var(--color-triadic-azure)',
];

/**
 * Thanh đo hạn mức nhiều phân đoạn (tái hiện Arc UI UsageMeter theo màu Rose Berry):
 * - Hiển thị các phân đoạn nối tiếp so với hạn mức (`limit`).
 * - Khi vượt 100% hạn mức, hiện vùng sọc chéo cảnh báo (không phụ thuộc duy nhất vào màu sắc).
 */
export default function UsageMeter({
  title,
  limit,
  segments,
  warnAt = 0.85,
  formatValue = (v) => v.toLocaleString('vi-VN'),
}: UsageMeterProps) {
  const positive = segments.filter((s) => s.value > 0);
  const used = positive.reduce((acc, s) => acc + s.value, 0);
  const ratio = limit > 0 ? used / limit : 0;
  const pct = Math.round(ratio * 100);
  const isOver = limit > 0 && used > limit;
  const isWarn = !isOver && limit > 0 && ratio >= warnAt;

  const statusTag = isOver ? (
    <Tag color="error">Vượt hạn mức ({pct}%)</Tag>
  ) : isWarn ? (
    <Tag color="warning">Gần chạm hạn mức ({pct}%)</Tag>
  ) : (
    <Tag color="success">Trong hạn mức ({pct}%)</Tag>
  );

  const scaleMax = Math.max(limit, used, 1);

  return (
    <div className="miho-usage-meter" role="group" aria-label={title}>
      <div className="miho-usage-meter-head">
        <div className="miho-usage-meter-title-group">
          <span className="miho-usage-meter-title">{title}</span>
          {statusTag}
        </div>
        <div className="miho-usage-meter-readout tabular-nums">
          <strong>{formatValue(used)}</strong>
          <span className="miho-usage-meter-limit"> / {formatValue(limit)}</span>
        </div>
      </div>

      <div className="miho-usage-meter-track" role="img" aria-label={`${title}: ${formatValue(used)} trên ${formatValue(limit)}`}>
        {positive.map((seg, idx) => {
          const widthPct = (seg.value / scaleMax) * 100;
          const color = seg.color ?? DEFAULT_SEG_COLORS[idx % DEFAULT_SEG_COLORS.length];
          return (
            <div
              key={seg.key}
              className="miho-usage-meter-seg"
              style={{
                '--miho-meter-w': `${widthPct}%`,
                '--miho-meter-color': color,
              } as CSSProperties}
              title={`${seg.label}: ${formatValue(seg.value)}`}
            />
          );
        })}
        {isOver && (
          <div
            className="miho-usage-meter-overage"
            style={{
              '--miho-meter-limit-pos': `${(limit / scaleMax) * 100}%`,
            } as CSSProperties}
            aria-hidden="true"
          />
        )}
      </div>

      {positive.length > 0 && (
        <div className="miho-usage-meter-legend">
          {positive.map((seg, idx) => {
            const color = seg.color ?? DEFAULT_SEG_COLORS[idx % DEFAULT_SEG_COLORS.length];
            return (
              <span key={seg.key} className="miho-usage-meter-legend-item tabular-nums">
                <span
                  className="miho-splitbar-swatch"
                  style={{ '--miho-seg-color': color } as CSSProperties}
                  aria-hidden="true"
                />
                <span>{seg.label}:</span>
                <strong>{formatValue(seg.value)}</strong>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
