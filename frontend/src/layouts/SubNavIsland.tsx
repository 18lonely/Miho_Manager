import { memo, useCallback, useEffect, useState } from 'react';
import { Tooltip } from 'antd';
import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  CaretLeft,
  CaretRight,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';
import IslandEdgeTrigger, { ISLAND_ARROW_SIZE } from './IslandEdgeTrigger';
import IslandGlassShape from './IslandGlassShape';
import { prefetchRoute, tabMatchesPath, type NavModule } from './navigation';
import { useIslandLayout } from './islandLayout';
import { useAutoHideIsland } from './useAutoHideIsland';

const SUB_COMPACT_KEY = 'miho_sub_island_compact';

interface SubNavIslandProps {
  module: NavModule;
  pathname: string;
  onNavigate: (path: string) => void;
}

/**
 * Ốc đảo 2 — Menu cấp 2 nổi dọc bên trái, không scrollbar.
 * Hiệu ứng thu phóng Animate UI spring; nút thu gọn lồi cạnh phải đẩy nhẹ sang trái khi hover.
 */
const SubNavIsland = memo(function SubNavIsland({
  module,
  pathname,
  onNavigate,
}: SubNavIslandProps) {
  const [compact, setCompact] = useState<boolean>(() => localStorage.getItem(SUB_COMPACT_KEY) === '1');

  const { docked, reveal, dock, onInteract, containerProps } = useAutoHideIsland({
    revealKey: module.id,
  });
  const { setLeftState } = useIslandLayout();

  useEffect(() => {
    setLeftState(docked ? 'docked' : compact ? 'compact' : 'expanded');
    return () => setLeftState('none');
  }, [docked, compact, setLeftState]);

  const toggleCompact = useCallback(() => {
    setCompact((prev) => {
      const next = !prev;
      localStorage.setItem(SUB_COMPACT_KEY, next ? '1' : '0');
      return next;
    });
    onInteract();
  }, [onInteract]);

  return (
    <>
      <div className="miho-island-dock-left miho-no-print">
        <motion.nav
          className="miho-island-surface miho-island-left miho-island-shaped"
          data-docked={docked}
          data-compact={compact}
          role="tablist"
          aria-orientation="vertical"
          aria-label={`Menu con ${module.label}`}
          aria-hidden={docked}
          initial={false}
          animate={
            docked
              ? { x: -264, opacity: 0, scale: 0.92 }
              : { x: 0, opacity: 1, scale: 1 }
          }
          transition={docked ? MOTION_TRANSITION.drawerOut : MOTION_SPRING.island}
          {...containerProps}
        >
          <IslandGlassShape edge="right" />

          <div className="miho-island-left-head">
            {!compact && <span className="miho-island-left-title">{module.label}</span>}
            <Tooltip title={compact ? 'Mở rộng hiện tên mục' : 'Thu gọn chỉ hiện icon'} placement="right">
              <motion.button
                type="button"
                className="miho-island-action-btn"
                aria-label={compact ? 'Mở rộng menu cấp 2' : 'Thu gọn menu cấp 2 thành icon'}
                tabIndex={docked ? -1 : 0}
                whileTap={{ scale: 0.92 }}
                transition={MOTION_SPRING.press}
                onClick={toggleCompact}
              >
                {compact ? (
                  <ArrowsOutLineHorizontal size={15} weight="regular" />
                ) : (
                  <ArrowsInLineHorizontal size={15} weight="regular" />
                )}
              </motion.button>
            </Tooltip>
          </div>

          {module.tabs.map((tab) => {
            const active = tabMatchesPath(tab, pathname);
            const btn = (
              <button
                key={tab.path}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tab.label}
                data-active={active}
                tabIndex={docked ? -1 : 0}
                className="miho-island-subitem"
                onMouseEnter={() => prefetchRoute(tab.path)}
                onFocus={() => prefetchRoute(tab.path)}
                onClick={() => {
                  onNavigate(tab.path);
                  onInteract();
                }}
              >
                {active && (
                  <motion.span
                    layoutId={`subnav-island-${module.id}`}
                    className="miho-island-active-bg"
                    transition={MOTION_SPRING.selection}
                  />
                )}
                <span className="miho-island-subitem-inner">
                  <span className="miho-island-subitem-lead">
                    <span className="miho-nav-icon" aria-hidden="true">
                      <tab.Icon size={17} weight={active ? 'fill' : 'regular'} />
                    </span>
                    {!compact && (
                      <motion.span
                        className="miho-island-subitem-text"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={MOTION_TRANSITION.panelIn}
                      >
                        {tab.label}
                      </motion.span>
                    )}
                  </span>
                  {!compact && tab.comingSoon && <span className="miho-subtab-soon">Sắp có</span>}
                </span>
              </button>
            );

            return compact ? (
              <Tooltip
                key={tab.path}
                title={tab.comingSoon ? `${tab.label} (Sắp có)` : tab.label}
                placement="right"
              >
                {btn}
              </Tooltip>
            ) : (
              btn
            );
          })}

          <Tooltip title="Thu gọn vào viền trái" placement="right">
            <motion.button
              type="button"
              className="miho-island-edge-dock miho-island-edge-dock-right"
              aria-label="Thu gọn menu cấp 2 vào viền trái"
              tabIndex={docked ? -1 : 0}
              whileHover={{ x: -3 }}
              whileTap={{ scale: 0.92 }}
              transition={MOTION_SPRING.press}
              onClick={dock}
            >
              <CaretLeft size={ISLAND_ARROW_SIZE} weight="bold" />
            </motion.button>
          </Tooltip>
        </motion.nav>
      </div>

      <IslandEdgeTrigger
        edge="left"
        visible={docked}
        label={`Mở menu ${module.label}`}
        icon={<CaretRight size={ISLAND_ARROW_SIZE} weight="bold" />}
        onReveal={reveal}
      />
    </>
  );
});

export default SubNavIsland;
