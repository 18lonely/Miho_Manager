import { memo, useCallback, useEffect, useState } from 'react';
import { Tooltip } from 'antd';
import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  CaretDown,
  CaretUp,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';
import IslandEdgeTrigger, { ISLAND_ARROW_SIZE } from './IslandEdgeTrigger';
import IslandGlassShape from './IslandGlassShape';
import { defaultPathOf, prefetchRoute, type NavModule } from './navigation';
import { useIslandLayout } from './islandLayout';
import { useAutoHideIsland } from './useAutoHideIsland';

const COMPACT_KEY = 'miho_top_island_compact';

interface TopNavIslandProps {
  modules: NavModule[];
  activeModuleId?: string;
  isTablet: boolean;
  onNavigate: (path: string) => void;
}

/**
 * Ốc đảo 1 — Menu chính nổi ở CHÍNH GIỮA mép trên, không scrollbar.
 * Hiệu ứng thu phóng Animate UI spring; nút thu gọn lồi ở đáy đẩy nhẹ lên khi hover.
 */
const TopNavIsland = memo(function TopNavIsland({
  modules,
  activeModuleId,
  isTablet,
  onNavigate,
}: TopNavIslandProps) {
  const [userCompact, setUserCompact] = useState<boolean>(() => {
    const saved = localStorage.getItem(COMPACT_KEY);
    if (saved !== null) return saved === '1';
    return window.innerWidth < 1440;
  });

  const compact = isTablet || userCompact;
  const { docked, reveal, dock, onInteract, containerProps } = useAutoHideIsland();
  const { setTopDocked } = useIslandLayout();

  useEffect(() => {
    setTopDocked(docked);
    return () => setTopDocked(true);
  }, [docked, setTopDocked]);

  const toggleCompact = useCallback(() => {
    setUserCompact((prev) => {
      const next = !prev;
      localStorage.setItem(COMPACT_KEY, next ? '1' : '0');
      return next;
    });
    onInteract();
  }, [onInteract]);

  return (
    <>
      <div className="miho-island-dock-top miho-no-print">
        <motion.aside
          className="miho-island-surface miho-island-pill miho-island-top miho-island-shaped"
          data-docked={docked}
          aria-label="Phân hệ chính"
          aria-hidden={docked}
          initial={false}
          animate={
            docked
              ? { y: -96, opacity: 0, scale: 0.92 }
              : { y: 0, opacity: 1, scale: 1 }
          }
          transition={docked ? MOTION_TRANSITION.drawerOut : MOTION_SPRING.island}
          {...containerProps}
        >
          <IslandGlassShape edge="bottom" />

          <Tooltip title="Trang chủ" placement="bottom">
            <button
              type="button"
              className="miho-brand-btn"
              aria-label="Trang chủ Miho Manager"
              tabIndex={docked ? -1 : 0}
              onClick={() => {
                onNavigate('/');
                onInteract();
              }}
            >
              <span className="miho-brand-mark">M</span>
            </button>
          </Tooltip>

          <span className="miho-island-divider" aria-hidden="true" />

          <nav className="miho-island-top-nav" aria-label="Danh sách phân hệ">
            {modules.map((m) => {
              const active = activeModuleId === m.id;
              const target = defaultPathOf(m);
              const btn = (
                <button
                  key={m.id}
                  type="button"
                  className="miho-island-item"
                  data-active={active}
                  data-compact={compact}
                  aria-label={m.label}
                  aria-current={active ? 'page' : undefined}
                  tabIndex={docked ? -1 : 0}
                  onMouseEnter={() => prefetchRoute(target)}
                  onFocus={() => prefetchRoute(target)}
                  onClick={() => {
                    onNavigate(target);
                    onInteract();
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId="top-island-active-pill"
                      className="miho-island-active-bg"
                      transition={MOTION_SPRING.selection}
                    />
                  )}
                  <span className="miho-island-item-inner">
                    <span className="miho-nav-icon" aria-hidden="true">
                      <m.Icon size={18} weight={active ? 'fill' : 'regular'} />
                    </span>
                    {!compact && (
                      <motion.span
                        className="miho-nav-label"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={MOTION_TRANSITION.panelIn}
                      >
                        {m.label}
                      </motion.span>
                    )}
                  </span>
                </button>
              );

              return compact ? (
                <Tooltip key={m.id} title={m.label} placement="bottom">
                  {btn}
                </Tooltip>
              ) : (
                btn
              );
            })}
          </nav>

          {!isTablet && (
            <>
              <span className="miho-island-divider" aria-hidden="true" />
              <Tooltip title={compact ? 'Mở rộng hiện tên mục' : 'Thu gọn chỉ hiện icon'} placement="bottom">
                <motion.button
                  type="button"
                  className="miho-island-action-btn"
                  aria-label={compact ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
                  tabIndex={docked ? -1 : 0}
                  whileTap={{ scale: 0.92 }}
                  transition={MOTION_SPRING.press}
                  onClick={toggleCompact}
                >
                  {compact ? (
                    <ArrowsOutLineHorizontal size={16} weight="regular" />
                  ) : (
                    <ArrowsInLineHorizontal size={16} weight="regular" />
                  )}
                </motion.button>
              </Tooltip>
            </>
          )}

          <Tooltip title="Thu gọn lên viền trên" placement="bottom">
            <motion.button
              type="button"
              className="miho-island-edge-dock miho-island-edge-dock-bottom"
              aria-label="Thu gọn thanh điều hướng lên viền trên"
              tabIndex={docked ? -1 : 0}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.92 }}
              transition={MOTION_SPRING.press}
              onClick={dock}
            >
              <CaretUp size={ISLAND_ARROW_SIZE} weight="bold" />
            </motion.button>
          </Tooltip>
        </motion.aside>
      </div>

      <IslandEdgeTrigger
        edge="top"
        visible={docked}
        label="Mở thanh điều hướng chính"
        icon={<CaretDown size={ISLAND_ARROW_SIZE} weight="bold" />}
        onReveal={reveal}
      />
    </>
  );
});

export default TopNavIsland;
