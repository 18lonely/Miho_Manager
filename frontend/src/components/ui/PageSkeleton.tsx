import { Card } from 'antd';

/** Khung xương shimmer hiển thị trong lúc tải lazy chunk, giữ ổn định bố cục (CLS < 0.05). */
export default function PageSkeleton() {
  return (
    <Card className="miho-skeleton-card">
      <div className="miho-skeleton-bar">
        <div className="miho-shimmer miho-skeleton-pill miho-skeleton-pill--lg" />
        <div className="miho-shimmer miho-skeleton-pill miho-skeleton-pill--md" />
        <div className="miho-shimmer miho-skeleton-pill miho-skeleton-pill--sm" />
      </div>
      <div className="miho-skeleton-rows">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className={i === 0 ? 'miho-shimmer miho-skeleton-row miho-skeleton-row--head' : 'miho-shimmer miho-skeleton-row'}
          />
        ))}
      </div>
    </Card>
  );
}
