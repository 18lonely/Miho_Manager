import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Avatar, Button, Dropdown, Result, Space, Tooltip, Typography } from 'antd';
import {
  KeyOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SunOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { motion } from 'motion/react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import CommandPalette from '@/components/ui/CommandPalette';
import { MOTION_SPRING } from '@/motion/tokens';
const ChangePasswordPopup = lazy(() =>
  import('@/pages/ChangePassword').then((m) => ({ default: m.ChangePasswordPopup })),
);
import { useIsMobile, useIsTablet, useThemeMode } from '@/theme';
import MobileBottomNav from './MobileBottomNav';
import ModuleWorkspace from './ModuleWorkspace';
import {
  defaultPathOf,
  filterModules,
  findModuleByPath,
  findPermissionByPath,
  prefetchRoute,
} from './navigation';
import NotificationBell from './NotificationBell';

const COLLAPSED_KEY = 'miho_sidebar_collapsed';

export default function AppShell() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { mode, toggle } = useThemeMode();
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();

  const [userCollapsed, setUserCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const collapsed = isTablet || userCollapsed;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  const modules = useMemo(() => filterModules(can), [can]);
  const activeModule = useMemo(
    () => findModuleByPath(modules, location.pathname),
    [modules, location.pathname],
  );
  const required = findPermissionByPath(location.pathname);
  const allowed = !required || can(required);

  const toggleCollapsed = () =>
    setUserCollapsed((c) => {
      const next = !c;
      localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
      return next;
    });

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

  const userMenu = {
    items: [
      {
        key: 'pw',
        icon: <KeyOutlined />,
        label: 'Đổi mật khẩu',
        onClick: () => setPwOpen(true),
      },
      { type: 'divider' as const },
      {
        key: 'logout',
        icon: <LogoutOutlined />,
        label: 'Đăng xuất',
        danger: true,
        onClick: () => logout().then(() => navigate('/login')),
      },
    ],
  };

  return (
    <div className="miho-shell">
      {!isMobile && (
        <aside
          className="miho-sidebar miho-no-print"
          style={{ width: collapsed ? 'var(--sidebar-collapsed-width)' : 'var(--sidebar-width)' }}
          aria-label="Phân hệ chính"
        >
          <div
            style={{
              height: 'var(--header-height)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: collapsed ? 'center' : 'space-between',
              padding: collapsed ? '0 8px' : '0 14px',
              borderBottom: '1px solid var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => navigate('/')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                padding: 0,
                minHeight: 40,
              }}
            >
              <span
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--gradient-brand)',
                  color: '#ffffff',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 700,
                  fontSize: 16,
                  flexShrink: 0,
                }}
              >
                M
              </span>
              {!collapsed && (
                <span style={{ fontWeight: 700, fontSize: 16, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                  Miho Manager
                </span>
              )}
            </button>
            {!collapsed && (
              <Tooltip title="Thu gọn thanh bên">
                <Button
                  type="text"
                  size="small"
                  icon={<MenuFoldOutlined />}
                  aria-label="Thu gọn thanh bên"
                  onClick={toggleCollapsed}
                />
              </Tooltip>
            )}
          </div>

          <nav
            style={{ flex: 1, overflowY: 'auto', padding: '10px 8px', display: 'flex', flexDirection: 'column', gap: 4 }}
            onMouseLeave={() => setHoveredId(null)}
          >
            {modules.map((m) => {
              const active = activeModule?.id === m.id;
              const hovered = hoveredId === m.id && !active;
              const target = defaultPathOf(m);
              const btn = (
                <button
                  key={m.id}
                  type="button"
                  className="miho-nav-item"
                  data-active={active}
                  style={{ justifyContent: collapsed ? 'center' : 'flex-start' }}
                  onMouseEnter={() => {
                    setHoveredId(m.id);
                    prefetchRoute(target);
                  }}
                  onClick={() => navigate(target)}
                >
                  {hovered && (
                    <motion.span
                      layoutId="sidebar-hover-pill"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-hover)',
                        zIndex: 0,
                      }}
                      transition={MOTION_SPRING.highlight}
                    />
                  )}
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      className="miho-nav-indicator"
                      transition={MOTION_SPRING.selection}
                    />
                  )}
                  <span
                    className="miho-nav-content"
                    style={{ justifyContent: collapsed ? 'center' : 'flex-start' }}
                  >
                    <span style={{ fontSize: 17, display: 'inline-flex' }} aria-hidden="true">
                      {m.icon}
                    </span>
                    {!collapsed && (
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m.label}
                      </span>
                    )}
                  </span>
                </button>
              );
              return collapsed ? (
                <Tooltip key={m.id} title={m.label} placement="right">
                  {btn}
                </Tooltip>
              ) : (
                btn
              );
            })}
          </nav>

          {collapsed && (
            <div style={{ padding: 8, display: 'flex', justifyContent: 'center', borderTop: '1px solid var(--border-subtle)' }}>
              <Tooltip title="Mở rộng thanh bên" placement="right">
                <Button
                  type="text"
                  icon={<MenuUnfoldOutlined />}
                  aria-label="Mở rộng thanh bên"
                  onClick={toggleCollapsed}
                />
              </Tooltip>
            </div>
          )}
        </aside>
      )}

      <div className="miho-main">
        <header className="miho-topbar miho-no-print">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            {isMobile && (
              <span
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--gradient-brand)',
                  color: '#ffffff',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 700,
                  fontSize: 15,
                  flexShrink: 0,
                }}
              >
                M
              </span>
            )}
            <Typography.Text
              strong
              ellipsis
              style={{ fontSize: isMobile ? 16 : 17, color: 'var(--text-primary)' }}
            >
              {activeModule?.label ?? 'Miho Manager'}
            </Typography.Text>
          </div>

          <Space size={isMobile ? 4 : 10}>
            {isMobile ? (
              <Tooltip title="Tìm nhanh">
                <Button
                  type="text"
                  shape="circle"
                  icon={<SearchOutlined />}
                  aria-label="Tìm nhanh"
                  onClick={() => setPaletteOpen(true)}
                />
              </Tooltip>
            ) : (
              <Button
                icon={<SearchOutlined />}
                onClick={() => setPaletteOpen(true)}
                style={{
                  borderRadius: 'var(--radius-pill)',
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  minWidth: isTablet ? 140 : 200,
                  justifyContent: 'space-between',
                }}
              >
                <span>Tìm nhanh…</span>
                <kbd
                  style={{
                    fontSize: 11,
                    padding: '1px 6px',
                    borderRadius: 4,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-muted)',
                    marginLeft: 12,
                  }}
                >
                  Ctrl K
                </kbd>
              </Button>
            )}

            <Button
              type="text"
              shape="circle"
              icon={mode === 'dark' ? <SunOutlined /> : <MoonOutlined />}
              title={mode === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
              aria-label={mode === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              onClick={toggle}
            />

            <NotificationBell />

            <Dropdown menu={userMenu} trigger={['click']}>
              <button
                type="button"
                aria-label="Tài khoản"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '4px 8px',
                  minHeight: 40,
                  border: 'none',
                  borderRadius: 'var(--radius-pill)',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: 'var(--text-primary)',
                }}
              >
                <Avatar
                  size="small"
                  src={user?.avatar_url ?? undefined}
                  icon={<UserOutlined />}
                  style={{ background: 'var(--color-primary)' }}
                />
                {!isMobile && <Typography.Text style={{ fontWeight: 500 }}>{user?.full_name}</Typography.Text>}
              </button>
            </Dropdown>
          </Space>
        </header>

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
  );
}
