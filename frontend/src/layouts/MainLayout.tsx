import { useMemo, useState } from 'react';
import { Avatar, Button, Dropdown, Layout, Menu, Result, Space, Tooltip, Typography, theme } from 'antd';
import { KeyOutlined, LogoutOutlined, MoonOutlined, SunOutlined, UserOutlined } from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { MENU, filterMenu, findPermission, type MenuNode } from './menu';
import NotificationBell from './NotificationBell';
import { useThemeMode } from '@/theme';

const { Header, Sider, Content } = Layout;

function toItems(nodes: MenuNode[]): NonNullable<React.ComponentProps<typeof Menu>['items']> {
  return nodes.map((n) => ({
    key: n.key,
    icon: n.icon,
    label: n.label,
    children: n.children ? toItems(n.children) : undefined,
  }));
}

export default function MainLayout() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const { token } = theme.useToken();
  const { mode, toggle } = useThemeMode();

  const menu = useMemo(() => filterMenu(MENU, can), [can]);
  const openKey = '/' + (location.pathname.split('/')[1] ?? '');
  const required = location.pathname === '/' ? undefined : findPermission(MENU, location.pathname);
  const allowed = !required || can(required);

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} width={232} theme="light"
        style={{ borderRight: `1px solid ${token.colorBorderSecondary}` }}>
        <div style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 18, color: token.colorPrimary }}>
          {collapsed ? 'M' : 'Miho Manager'}
        </div>
        <Menu
          mode="inline"
          selectedKeys={[location.pathname]}
          defaultOpenKeys={[openKey]}
          items={toItems(menu)}
          onClick={(e) => navigate(e.key)}
        />
      </Sider>
      <Layout>
        <Header style={{ background: token.colorBgContainer, padding: '0 24px', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 16, borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
          <Tooltip title={mode === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}>
            <Button type="text" shape="circle" icon={mode === 'dark' ? <SunOutlined /> : <MoonOutlined />} onClick={toggle} />
          </Tooltip>
          <NotificationBell />
          <Dropdown
            menu={{
              items: [
                { key: 'pw', icon: <KeyOutlined />, label: 'Đổi mật khẩu', onClick: () => navigate('/change-password') },
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: () => logout().then(() => navigate('/login')) },
              ],
            }}
          >
            <Space style={{ cursor: 'pointer' }}>
              <Avatar size="small" src={user?.avatar_url ?? undefined} icon={<UserOutlined />} />
              <Typography.Text>{user?.full_name}</Typography.Text>
            </Space>
          </Dropdown>
        </Header>
        <Content style={{ margin: 16 }}>
          {allowed ? <Outlet /> : <Result status="403" title="Không có quyền" subTitle="Bạn không có quyền xem chức năng này. Liên hệ quản trị nếu cần." />}
        </Content>
      </Layout>
    </Layout>
  );
}
