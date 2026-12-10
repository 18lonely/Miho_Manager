import { useState, type CSSProperties } from 'react';
import { PictureOutlined } from '@ant-design/icons';

/**
 * Ảnh tải lười chuẩn WebP (`loading="lazy" decoding="async"`), giữ khung `aspect-ratio`
 * chống nhảy bố cục và có nền shimmer trong lúc tải.
 */
export default function LazyImage({
  src,
  alt,
  size,
  width,
  height,
  aspectRatio = '1 / 1',
  radius = 'var(--radius-sm)',
  style,
  onClick,
}: {
  src?: string | null;
  alt: string;
  /** Nếu URL ảnh sản phẩm hỗ trợ `?size=200` hoặc `600`, tự nối tham số. */
  size?: 200 | 600;
  width?: number | string;
  height?: number | string;
  aspectRatio?: string;
  radius?: string | number;
  style?: CSSProperties;
  onClick?: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const resolvedSrc = (() => {
    if (!src) return null;
    if (!size || src.includes('size=')) return src;
    return `${src}${src.includes('?') ? '&' : '?'}size=${size}`;
  })();

  return (
    <div
      onClick={onClick}
      style={{
        position: 'relative',
        overflow: 'hidden',
        width,
        height,
        aspectRatio: height ? undefined : aspectRatio,
        borderRadius: radius,
        background: 'var(--bg-subtle)',
        border: '1px solid var(--border-subtle)',
        display: 'grid',
        placeItems: 'center',
        cursor: onClick ? 'pointer' : undefined,
        flexShrink: 0,
        ...style,
      }}
    >
      {resolvedSrc && !failed ? (
        <>
          {!loaded && (
            <div
              className="miho-shimmer"
              style={{ position: 'absolute', inset: 0 }}
              aria-hidden="true"
            />
          )}
          <img
            src={resolvedSrc}
            alt={alt}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: loaded ? 1 : 0,
              transition: 'opacity 0.2s ease',
            }}
          />
        </>
      ) : (
        <PictureOutlined style={{ fontSize: 20, color: 'var(--text-muted)' }} aria-hidden="true" />
      )}
    </div>
  );
}
