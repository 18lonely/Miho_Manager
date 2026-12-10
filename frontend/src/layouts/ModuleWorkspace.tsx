import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatedPage } from '@/motion/primitives';
import { MOTION_SPRING } from '@/motion/tokens';
import { prefetchRoute, type NavModule } from './navigation';

/**
 * Khung phân hệ: hiển thị thanh Sub-Tab ngang dạng Pill có hiệu ứng trượt (`layoutId`)
 * cho các tính năng con bên trong phân hệ, đồng bộ URL 100% qua React Router.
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
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [pathname]);

  const showTabs = module && module.tabs.length > 1;

  return (
    <div>
      {showTabs && (
        <div className="miho-subtabs miho-scroll-x miho-no-print" role="tablist" aria-label={module.label}>
          {module.tabs.map((tab) => {
            const active = pathname === tab.path;
            return (
              <button
                key={tab.path}
                ref={active ? activeRef : undefined}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                className="miho-subtab-btn"
                onMouseEnter={() => prefetchRoute(tab.path)}
                onClick={() => navigate(tab.path)}
              >
                {active && (
                  <motion.span
                    layoutId={`subtab-${module.id}`}
                    className="miho-subtab-pill"
                    transition={MOTION_SPRING.selection}
                  />
                )}
                <span className="miho-subtab-label">{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <AnimatedPage key={pathname}>{children}</AnimatedPage>
    </div>
  );
}
