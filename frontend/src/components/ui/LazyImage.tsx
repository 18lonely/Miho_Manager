import { useState, type CSSProperties } from 'react';
import { Image } from '@phosphor-icons/react';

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

  const toCssSize = (v?: number | string) => (typeof v === 'number' ? `${v}px` : v);
  const dynamicVars = {
    '--miho-img-w': toCssSize(width),
    '--miho-img-h': toCssSize(height),
    '--miho-img-ratio': height ? undefined : aspectRatio,
    '--miho-img-radius': toCssSize(radius),
    ...style,
  } as CSSProperties;

  return (
    <div
      onClick={onClick}
      className={onClick ? 'miho-lazy-image miho-lazy-image--clickable' : 'miho-lazy-image'}
      style={dynamicVars}
    >
      {resolvedSrc && !failed ? (
        <>
          {!loaded && (
            <div
              className="miho-shimmer miho-lazy-image-shimmer"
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
            className={loaded ? 'miho-lazy-image-img miho-lazy-image-img--loaded' : 'miho-lazy-image-img'}
          />
        </>
      ) : (
        <Image size={20} className="miho-text-muted" aria-hidden="true" />
      )}
    </div>
  );
}
