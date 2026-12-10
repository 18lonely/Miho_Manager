import { memo, useMemo, useState } from 'react';
import { Drawer } from 'antd';
import { CaretDown, CaretUp, SquaresFour } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';
import IslandEdgeTrigger, { ISLAND_ARROW_SIZE } from './IslandEdgeTrigger';
import { defaultPathOf, type NavModule } from './navigation';
import { useAutoHideIsland } from './useAutoHideIsland';

/** Thứ tự ưu tiên phân hệ trên Ốc đảo đáy Mobile (tối đa 4 mục + nút Thêm). */
const PREFERRED_IDS = ['dashboard', 'sales', 'inventory', 'finance', 'products', 'partners'];

const MobileBottomNav = memo(function MobileBottomNav({
  modules,
  activeModuleId,
}: {
  modules: NavModule[];
  activeModuleId?: string;
}) {
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);

  const { docked, reveal, dock, onInteract, containerProps } = useAutoHideIsland({
    paused: moreOpen,
  });

  const { primary, rest } = useMemo(() => {
    const sorted = [...modules].sort((a, b) => {
      const ia = PREFERRED_IDS.indexOf(a.id);
      const ib = PREFERRED_IDS.indexOf(b.id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return { primary: sorted.slice(0, 4), rest: sorted.slice(4) };
  }, [modules]);

  const inRest = rest.some((m) => m.id === activeModuleId);
  const moreActive = inRest || moreOpen;

  const go = (m: NavModule) => {
    setMoreOpen(false);
    navigate(defaultPathOf(m));
    onInteract();
  };

  return (
    <>
      <div className="miho-mobile-bottom-dock miho-no-print">
        <motion.nav
          className="miho-island-surface miho-mobile-bottom-island"
          data-docked={docked}
          aria-label="Điều hướng chính"
          aria-hidden={docked}
          initial={false}
          animate={
            docked
              ? { y: 92, opacity: 0, scale: 0.92 }
              : { y: 0, opacity: 1, scale: 1 }
          }
          transition={docked ? MOTION_TRANSITION.drawerOut : MOTION_SPRING.island}
          {...containerProps}
        >
          <div className="miho-mobile-bottom-grid">
            {primary.map((m) => {
              const active = m.id === activeModuleId;
              return (
                <button
                  key={m.id}
                  type="button"
                  className="miho-mobile-bottom-btn"
                  data-active={active}
                  tabIndex={docked ? -1 : 0}
                  onClick={() => go(m)}
                >
                  {active && (
                    <motion.span
                      layoutId="mobile-island-active-pill"
                      className="miho-island-active-bg"
                      transition={MOTION_SPRING.selection}
                    />
                  )}
                  <span className="miho-mobile-bottom-inner">
                    <span className="miho-bottom-nav-icon" aria-hidden="true">
                      <m.Icon size={20} weight={active ? 'fill' : 'regular'} />
                    </span>
                    <span className="miho-bottom-nav-label">{m.label}</span>
                  </span>
                </button>
              );
            })}

            {rest.length > 0 && (
              <button
                type="button"
                className="miho-mobile-bottom-btn"
                data-active={moreActive}
                tabIndex={docked ? -1 : 0}
                onClick={() => {
                  setMoreOpen(true);
                  onInteract();
                }}
              >
                {moreActive && (
                  <motion.span
                    layoutId="mobile-island-active-pill"
                    className="miho-island-active-bg"
                    transition={MOTION_SPRING.selection}
                  />
                )}
                <span className="miho-mobile-bottom-inner">
                  <span className="miho-bottom-nav-icon" aria-hidden="true">
                    <SquaresFour size={20} weight={moreActive ? 'fill' : 'regular'} />
                  </span>
                  <span className="miho-bottom-nav-label">Thêm</span>
                </span>
              </button>
            )}
          </div>

          <motion.button
            type="button"
            className="miho-mobile-bottom-hide"
            aria-label="Thu gọn thanh điều hướng xuống mép dưới"
            tabIndex={docked ? -1 : 0}
            whileHover={{ y: 3 }}
            whileTap={{ scale: 0.92 }}
            transition={MOTION_SPRING.press}
            onClick={dock}
          >
            <CaretDown size={ISLAND_ARROW_SIZE} weight="bold" />
          </motion.button>
        </motion.nav>
      </div>

      <IslandEdgeTrigger
        edge="bottom"
        visible={docked}
        label="Mở thanh điều hướng chính"
        icon={<CaretUp size={ISLAND_ARROW_SIZE} weight="bold" />}
        onReveal={reveal}
      />

      <Drawer
        placement="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        height="auto"
        closable={false}
        className="miho-more-drawer"
      >
        <div className="miho-sheet-handle" />
        <div className="miho-more-grid">
          {rest.map((m) => {
            const active = m.id === activeModuleId;
            return (
              <button
                key={m.id}
                type="button"
                className="miho-more-item"
                data-active={active}
                onClick={() => go(m)}
              >
                <span className="miho-more-icon" aria-hidden="true">
                  <m.Icon size={22} weight={active ? 'fill' : 'regular'} />
                </span>
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </Drawer>
    </>
  );
});

export default MobileBottomNav;
