import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';

interface IslandGlassShapeProps {
  /** Cạnh có phần bụng lồi cong S-curve chứa nút mũi tên thu gọn. */
  edge: 'bottom' | 'right';
}

const BULGE = 22;
const HALF_SPAN = 48;

function buildBottomPath(w: number, h: number): string {
  const r = Math.min(h / 2, w / 2);
  const cx = w / 2;
  const span = Math.min(HALF_SPAN, Math.max(24, cx - r - 4));
  const xR = cx + span;
  const xL = cx - span;
  const c1 = span * 0.56;
  const c2 = span * 0.44;
  const yB = h + BULGE;

  return [
    `M ${r} 0`,
    `L ${w - r} 0`,
    `A ${r} ${r} 0 0 1 ${w - r} ${h}`,
    `L ${xR} ${h}`,
    `C ${cx + c1} ${h} ${cx + c2} ${yB} ${cx} ${yB}`,
    `C ${cx - c2} ${yB} ${cx - c1} ${h} ${xL} ${h}`,
    `L ${r} ${h}`,
    `A ${r} ${r} 0 0 1 ${r} 0`,
    'Z',
  ].join(' ');
}

function buildRightPath(w: number, h: number): string {
  const r = Math.min(24, w / 2, h / 2);
  const cy = h / 2;
  const span = Math.min(HALF_SPAN, Math.max(24, cy - r - 4));
  const yT = cy - span;
  const yB = cy + span;
  const c1 = span * 0.56;
  const c2 = span * 0.44;
  const xR = w + BULGE;

  return [
    `M ${r} 0`,
    `L ${w - r} 0`,
    `A ${r} ${r} 0 0 1 ${w} ${r}`,
    `L ${w} ${yT}`,
    `C ${w} ${cy - c1} ${xR} ${cy - c2} ${xR} ${cy}`,
    `C ${xR} ${cy + c2} ${w} ${cy + c1} ${w} ${yB}`,
    `L ${w} ${h - r}`,
    `A ${r} ${r} 0 0 1 ${w - r} ${h}`,
    `L ${r} ${h}`,
    `A ${r} ${r} 0 0 1 0 ${h - r}`,
    `L 0 ${r}`,
    `A ${r} ${r} 0 0 1 ${r} 0`,
    'Z',
  ].join(' ');
}

/**
 * Vẽ nền kính mờ xuyên thấu + viền + bóng đổ thành ĐÚNG 1 KHỐI DUY NHẤT
 * có đường cong S-curve lồi ra mượt mà chứa nút mũi tên (0 vết nối, 100% đồng màu).
 * Tự lấy parentElement qua anchorRef trong useEffect để không bị lỗi thứ tự gán ref của React.
 */
const IslandGlassShape = memo(function IslandGlassShape({ edge }: IslandGlassShapeProps) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const prevRef = useRef({ w: 0, h: 0 });

  useEffect(() => {
    const el = anchorRef.current?.parentElement;
    if (!el) return;

    const update = () => {
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (w > 0 && h > 0 && (w !== prevRef.current.w || h !== prevRef.current.h)) {
        prevRef.current = { w, h };
        setSize({ w, h });
      }
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ready = size.w > 0 && size.h > 0;
  const path = ready
    ? edge === 'bottom'
      ? buildBottomPath(size.w, size.h)
      : buildRightPath(size.w, size.h)
    : '';
  const svgW = edge === 'right' ? size.w + BULGE : size.w;
  const svgH = edge === 'bottom' ? size.h + BULGE : size.h;

  const layerVars = ready
    ? ({
        '--miho-shape-w': `${svgW}px`,
        '--miho-shape-h': `${svgH}px`,
        '--miho-shape-clip': `path('${path}')`,
      } as CSSProperties)
    : undefined;

  return (
    <div ref={anchorRef} className="miho-island-glass-host" aria-hidden="true">
      {ready && (
        <>
          <div className="miho-island-glass-blur" style={layerVars} />
          <svg
            className="miho-island-glass-svg"
            width={svgW}
            height={svgH}
            viewBox={`0 0 ${svgW} ${svgH}`}
          >
            <path d={path} className="miho-island-glass-path" />
          </svg>
        </>
      )}
    </div>
  );
});

export default IslandGlassShape;
