import { memo, useCallback, useMemo, useState } from 'react';
import { Avatar, Button, Dropdown, Tooltip, Typography } from 'antd';
import {
  CaretDown,
  CaretUp,
  Key,
  MagnifyingGlass,
  Moon,
  SignOut,
  Sun,
  User,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';
import IslandEdgeTrigger, { ISLAND_ARROW_SIZE } from './IslandEdgeTrigger';
import NotificationBell from './NotificationBell';
import { useAutoHideIsland } from './useAutoHideIsland';

interface MobileTopIslandProps {
  title: string;
  mode: 'light' | 'dark';
  userAvatar?: string | null;
  paletteOpen: boolean;
  onGoHome: () => void;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

/**
 * Ốc đảo trên cùng dành cho Mobile (< 768px):
 * Bo tròn 2 đầu, nền kính xuyên thấu, nút chạm >= 44px, tự thu sau 10s thành mũi tên xổ xuống.
 */
const MobileTopIsland = memo(function MobileTopIsland({
  title,
  mode,
  userAvatar,
  paletteOpen,
  onGoHome,
  onToggleTheme,
  onOpenPalette,
  onOpenChangePassword,
  onLogout,
}: MobileTopIslandProps) {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const paused = noticeOpen || userMenuOpen || paletteOpen;
  const { docked, reveal, dock, onInteract, containerProps } = useAutoHideIsland({ paused });

  const handleNoticeOpen = useCallback((open: boolean) => setNoticeOpen(open), []);
  const handleUnreadChange = useCallback((unread: number) => setUnreadCount(unread), []);

  const userMenu = useMemo(
    () => ({
      items: [
        {
          key: 'pw',
          icon: <Key />,
          label: 'Đổi mật khẩu',
          onClick: onOpenChangePassword,
        },
        { type: 'divider' as const },
        {
          key: 'logout',
          icon: <SignOut />,
          label: 'Đăng xuất',
          danger: true,
          onClick: onLogout,
        },
      ],
    }),
    [onOpenChangePassword, onLogout],
  );

  return (
    <>
      <div className="miho-mobile-top-dock miho-no-print">
        <motion.header
          className="miho-island-surface miho-island-pill miho-mobile-top-island"
          data-docked={docked}
          aria-label="Thanh tiện ích trên cùng"
          aria-hidden={docked}
          initial={false}
          animate={
            docked
              ? { y: -80, opacity: 0, scale: 0.92 }
              : { y: 0, opacity: 1, scale: 1 }
          }
          transition={docked ? MOTION_TRANSITION.drawerOut : MOTION_SPRING.island}
          {...containerProps}
        >
          <button
            type="button"
            className="miho-mobile-top-brand"
            aria-label="Trang chủ Miho Manager"
            tabIndex={docked ? -1 : 0}
            onClick={() => {
              onGoHome();
              onInteract();
            }}
          >
            <span className="miho-brand-mark miho-brand-mark-sm">M</span>
            <Typography.Text strong ellipsis className="miho-mobile-top-title">
              {title}
            </Typography.Text>
          </button>

          <div className="miho-mobile-top-actions">
            <Tooltip title="Tìm nhanh">
              <Button
                type="text"
                shape="circle"
                icon={<MagnifyingGlass size={19} weight="regular" />}
                aria-label="Tìm nhanh"
                onClick={() => {
                  onOpenPalette();
                  onInteract();
                }}
              />
            </Tooltip>

            <Button
              type="text"
              shape="circle"
              icon={mode === 'dark' ? <Sun size={19} weight="regular" /> : <Moon size={19} weight="regular" />}
              aria-label={mode === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              onClick={() => {
                onToggleTheme();
                onInteract();
              }}
            />

            <NotificationBell onOpenChange={handleNoticeOpen} onUnreadChange={handleUnreadChange} />

            <Dropdown
              menu={userMenu}
              trigger={['click']}
              open={userMenuOpen}
              onOpenChange={setUserMenuOpen}
            >
              <button type="button" aria-label="Tài khoản" className="miho-user-btn miho-mobile-avatar-btn">
                <Avatar
                  size="small"
                  src={userAvatar ?? undefined}
                  icon={<User size={14} weight="regular" />}
                  className="miho-user-avatar"
                />
              </button>
            </Dropdown>

            <motion.button
              type="button"
              className="miho-island-action-btn"
              aria-label="Thu gọn thanh trên cùng"
              tabIndex={docked ? -1 : 0}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.92 }}
              transition={MOTION_SPRING.press}
              onClick={dock}
            >
              <CaretUp size={ISLAND_ARROW_SIZE} weight="bold" />
            </motion.button>
          </div>
        </motion.header>
      </div>

      <IslandEdgeTrigger
        edge="top"
        visible={docked}
        label={unreadCount > 0 ? `Mở thanh tiện ích (${unreadCount} thông báo chưa đọc)` : 'Mở thanh tiện ích'}
        icon={<CaretDown size={ISLAND_ARROW_SIZE} weight="bold" />}
        hasDot={unreadCount > 0}
        onReveal={reveal}
      />
    </>
  );
});

export default MobileTopIsland;
