import { useCallback, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatedPage } from '@/motion/primitives';
import { MOTION_SPRING } from '@/motion/tokens';
import { useIsMobile } from '@/theme';
import { tabMatchesPath, type NavModule } from './navigation';
import SubNavIsland from './SubNavIsland';

/**
 * Khung phân hệ:
 * - Desktop & Tablet: hiển thị Ốc đảo menu cấp 2 nổi ở cạnh trái (tự ẩn sau 10s).
 * - Mobile: hiển thị thanh Sub-Tab ngang cuộn được dạng Pill.
 */
export default function ModuleWorkspace({
  module,
  children,
}: {
  module?: NavModule;
  children: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const handleNavigate = useCallback((path: string) => navigate(path), [navigate]);

  useEffect(() => {
    if (isMobile) {
      activeRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [pathname, isMobile]);

  const showTabs = !!module && module.tabs.length > 1;

  return (
    <div className="miho-workspace">
      {showTabs && !isMobile && (
        <SubNavIsland module={module} pathname={pathname} onNavigate={handleNavigate} />
      )}

      {showTabs && isMobile && (
        <div
          className="miho-mobile-subtabs-island miho-scroll-x miho-no-print"
          role="tablist"
          aria-label={module.label}
        >
          {module.tabs.map((tab) => {
            const active = tabMatchesPath(tab, pathname);
            return (
              <button
                key={tab.path}
                ref={active ? activeRef : undefined}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                className="miho-mobile-subtab-btn"
                onClick={() => navigate(tab.path)}
              >
                {active && (
                  <motion.span
                    layoutId={`subtab-${module.id}`}
                    className="miho-island-active-bg"
                    transition={MOTION_SPRING.selection}
                  />
                )}
                <span className="miho-subtab-label">
                  <tab.Icon size={16} weight={active ? 'fill' : 'regular'} aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.comingSoon && <span className="miho-subtab-soon">Sắp có</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <AnimatedPage key={pathname} className="miho-page">{children}</AnimatedPage>
    </div>
  );
}
