import { Card } from 'antd';

/** Khung xương shimmer hiển thị trong lúc tải lazy chunk, giữ ổn định bố cục (CLS < 0.05). */
export default function PageSkeleton() {
  return (
    <Card
      styles={{ body: { padding: 16 } }}
      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
    >
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <div className="miho-shimmer" style={{ width: 240, height: 36, borderRadius: 'var(--radius-sm)' }} />
        <div className="miho-shimmer" style={{ width: 140, height: 36, borderRadius: 'var(--radius-sm)' }} />
        <div
          className="miho-shimmer"
          style={{ width: 110, height: 36, borderRadius: 'var(--radius-sm)', marginLeft: 'auto' }}
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="miho-shimmer"
            style={{
              height: i === 0 ? 40 : 48,
              borderRadius: 'var(--radius-sm)',
              opacity: i === 0 ? 0.9 : 0.7 - i * 0.08,
            }}
          />
        ))}
      </div>
    </Card>
  );
}
