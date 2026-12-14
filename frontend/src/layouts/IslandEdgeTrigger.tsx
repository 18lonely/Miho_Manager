import { memo, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';

export type IslandEdge = 'top' | 'left' | 'right' | 'bottom';

/** Kích thước icon mũi tên đồng bộ tuyệt đối trên tất cả 3 ốc đảo Desktop & Mobile. */
export const ISLAND_ARROW_SIZE = 18;

interface IslandEdgeTriggerProps {
  edge: IslandEdge;
  visible: boolean;
  label: string;
  icon: ReactNode;
  hasDot?: boolean;
  onReveal: () => void;
}

const SPAN = 104;
const DEPTH = 28;
/** Phần chân ẩn 6px ngoài mép màn hình để khi hover đẩy ra 4px vẫn khít mép, không hở và không méo icon. */
const BLEED = 6;

function buildTriggerPath(edge: IslandEdge): { path: string; w: number; h: number } {
  const half = SPAN / 2;
  const c1 = half * 0.56;
  const c2 = half * 0.44;
  const total = DEPTH + BLEED;

  if (edge === 'top') {
    return {
      w: SPAN,
      h: total,
      path: [
        `M 0 0 L ${SPAN} 0 L ${SPAN} ${BLEED}`,
        `C ${half + c1} ${BLEED} ${half + c2} ${total} ${half} ${total}`,
        `C ${half - c2} ${total} ${half - c1} ${BLEED} 0 ${BLEED} Z`,
      ].join(' '),
    };
  }
  if (edge === 'bottom') {
    return {
      w: SPAN,
      h: total,
      path: [
        `M 0 ${total} L ${SPAN} ${total} L ${SPAN} ${DEPTH}`,
        `C ${half + c1} ${DEPTH} ${half + c2} 0 ${half} 0`,
        `C ${half - c2} 0 ${half - c1} ${DEPTH} 0 ${DEPTH} Z`,
      ].join(' '),
    };
  }
  if (edge === 'left') {
    return {
      w: total,
      h: SPAN,
      path: [
        `M 0 0 L ${BLEED} 0`,
        `C ${BLEED} ${half - c1} ${total} ${half - c2} ${total} ${half}`,
        `C ${total} ${half + c2} ${BLEED} ${half + c1} ${BLEED} ${SPAN}`,
        `L 0 ${SPAN} Z`,
      ].join(' '),
    };
  }
  // edge === 'right'
  return {
    w: total,
    h: SPAN,
    path: [
      `M ${total} 0 L ${DEPTH} 0`,
      `C ${DEPTH} ${half - c1} 0 ${half - c2} 0 ${half}`,
      `C 0 ${half + c2} ${DEPTH} ${half + c1} ${DEPTH} ${SPAN}`,
      `L ${total} ${SPAN} Z`,
    ].join(' '),
  };
}

const HIDDEN_OFFSET: Record<IslandEdge, { x: number; y: number }> = {
  top: { x: 0, y: -38 },
  bottom: { x: 0, y: 38 },
  left: { x: -38, y: 0 },
  right: { x: 38, y: 0 },
};

const HOVER_PUSH: Record<IslandEdge, { x: number; y: number }> = {
  top: { x: 0, y: 4 },
  bottom: { x: 0, y: -4 },
  left: { x: 4, y: 0 },
  right: { x: -4, y: 0 },
};

/**
 * Cụm mũi tên mở lại vát tròn 2 cạnh (S-curve) đồng bộ kích thước mũi tên 18×18px:
 * - Có phần chân ẩn 6px ngoài mép màn hình nên khi hover đẩy ra 4px theo hướng mở
 *   vẫn bám khít mép màn hình và giữ icon vuông 18×18px tuyệt đối.
 */
const IslandEdgeTrigger = memo(function IslandEdgeTrigger({
  edge,
  visible,
  label,
  icon,
  hasDot = false,
  onReveal,
}: IslandEdgeTriggerProps) {
  const { path, w, h } = buildTriggerPath(edge);
  const hidden = HIDDEN_OFFSET[edge];
  const push = HOVER_PUSH[edge];
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!visible) setHovered(false);
  }, [visible]);

  const layerVars = {
    '--miho-shape-w': `${w}px`,
    '--miho-shape-h': `${h}px`,
    '--miho-shape-clip': `path('${path}')`,
  } as CSSProperties;

  return (
    <div className={`miho-edge-trigger-anchor miho-edge-trigger-anchor-${edge} miho-no-print`}>
      <motion.button
        type="button"
        className={`miho-edge-trigger miho-edge-trigger-${edge}`}
        aria-label={label}
        aria-hidden={!visible}
        tabIndex={visible ? 0 : -1}
        initial={false}
        animate={
          visible
            ? { x: hovered ? push.x : 0, y: hovered ? push.y : 0, opacity: 1 }
            : { x: hidden.x, y: hidden.y, opacity: 0 }
        }
        whileTap={visible ? { scale: 0.95 } : undefined}
        transition={visible ? MOTION_SPRING.press : MOTION_TRANSITION.drawerOut}
        data-visible={visible}
        onPointerEnter={(e) => {
          if (visible && e.pointerType === 'mouse') setHovered(true);
        }}
        onPointerLeave={() => setHovered(false)}
        onClick={(e) => {
          setHovered(false);
          // Nút sắp bị ẩn (aria-hidden) nên thả focus trước, tránh trình duyệt chặn và cảnh báo.
          e.currentTarget.blur();
          onReveal();
        }}
      >
        <span className="miho-island-glass-host" aria-hidden="true">
          <span className="miho-island-glass-blur" style={layerVars} />
          <svg className="miho-island-glass-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
            <path d={path} className="miho-island-glass-path" />
          </svg>
        </span>

        <span className="miho-edge-trigger-content">
          {icon}
          {hasDot && <span className="miho-island-trigger-dot" aria-hidden="true" />}
        </span>
      </motion.button>
    </div>
  );
});

export default IslandEdgeTrigger;
