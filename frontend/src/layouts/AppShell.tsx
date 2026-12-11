import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Result } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import CommandPalette from '@/components/ui/CommandPalette';
const ChangePasswordPopup = lazy(() =>
  import('@/pages/ChangePassword').then((m) => ({ default: m.ChangePasswordPopup })),
);
import { useIsMobile, useIsTablet, useThemeMode } from '@/theme';
import MobileBottomNav from './MobileBottomNav';
import MobileTopIsland from './MobileTopIsland';
import ModuleWorkspace from './ModuleWorkspace';
import { IslandLayoutContext, type LeftIslandState } from './islandLayout';
import {
  filterModules,
  findModuleByPath,
  findPermissionByPath,
} from './navigation';
import TopNavIsland from './TopNavIsland';
import UtilityIsland from './UtilityIsland';

export default function AppShell() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { mode, toggle } = useThemeMode();
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [topDocked, setTopDocked] = useState(false);
  const [leftState, setLeftState] = useState<LeftIslandState>('none');
  const [rightDocked, setRightDocked] = useState(false);

  const islandLayoutValue = useMemo(
    () => ({ setTopDocked, setLeftState, setRightDocked }),
    [],
  );

  const modules = useMemo(() => filterModules(can), [can]);
  const activeModule = useMemo(
    () => findModuleByPath(modules, location.pathname),
    [modules, location.pathname],
  );
  const required = findPermissionByPath(location.pathname);
  const allowed = !required || can(required);

  const handleNavigate = useCallback((path: string) => navigate(path), [navigate]);
  const handleGoHome = useCallback(() => navigate('/'), [navigate]);
  const handleOpenPalette = useCallback(() => setPaletteOpen(true), []);
  const handleOpenPw = useCallback(() => setPwOpen(true), []);
  const handleLogout = useCallback(() => {
    logout().then(() => navigate('/login'));
  }, [logout, navigate]);

  // Phím tắt toàn cục Ctrl+K / ⌘K mở tìm nhanh
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <IslandLayoutContext.Provider value={islandLayoutValue}>
      <div
        className="miho-shell"
        data-top-docked={topDocked ? 'true' : 'false'}
        data-left-island={leftState}
        data-right-docked={rightDocked ? 'true' : 'false'}
      >
      {!isMobile ? (
        <>
          <TopNavIsland
            modules={modules}
            activeModuleId={activeModule?.id}
            isTablet={isTablet}
            onNavigate={handleNavigate}
          />
          <UtilityIsland
            mode={mode}
            userName={user?.full_name}
            userAvatar={user?.avatar_url}
            paletteOpen={paletteOpen}
            onToggleTheme={toggle}
            onOpenPalette={handleOpenPalette}
            onOpenChangePassword={handleOpenPw}
            onLogout={handleLogout}
          />
        </>
      ) : (
        <MobileTopIsland
          title={activeModule?.label ?? 'Miho Manager'}
          mode={mode}
          userAvatar={user?.avatar_url}
          paletteOpen={paletteOpen}
          onGoHome={handleGoHome}
          onToggleTheme={toggle}
          onOpenPalette={handleOpenPalette}
          onOpenChangePassword={handleOpenPw}
          onLogout={handleLogout}
        />
      )}

      <div className="miho-main">
        <main className="miho-content">
          {allowed ? (
            <ModuleWorkspace module={activeModule}>
              <Outlet />
            </ModuleWorkspace>
          ) : (
            <Result
              status="403"
              title="Không có quyền"
              subTitle="Bạn không có quyền xem chức năng này. Liên hệ quản trị nếu cần."
            />
          )}
        </main>
      </div>

      {isMobile && <MobileBottomNav modules={modules} activeModuleId={activeModule?.id} />}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} modules={modules} />
      {pwOpen && (
        <Suspense fallback={null}>
          <ChangePasswordPopup open={pwOpen} onClose={() => setPwOpen(false)} />
        </Suspense>
      )}
    </div>
    </IslandLayoutContext.Provider>
  );
}
