import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar, Button, Dropdown, Tooltip } from 'antd';
import {
  CaretLeft,
  CaretRight,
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
import { useIslandLayout } from './islandLayout';
import { useAutoHideIsland } from './useAutoHideIsland';

interface UtilityIslandProps {
  mode: 'light' | 'dark';
  userName?: string | null;
  userAvatar?: string | null;
  paletteOpen: boolean;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

/**
 * Ốc đảo 3 — Thanh tiện ích & Avatar xếp DỌC ở góc trên-phải.
 * Nút thu gọn ở dưới cùng đồng cỡ mũi tên, đẩy nhẹ sang phải khi hover; giữ nguyên DOM để không ngắt SSE.
 */
const UtilityIsland = memo(function UtilityIsland({
  mode,
  userName,
  userAvatar,
  paletteOpen,
  onToggleTheme,
  onOpenPalette,
  onOpenChangePassword,
  onLogout,
}: UtilityIslandProps) {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const paused = noticeOpen || userMenuOpen || paletteOpen;
  const { docked, reveal, dock, onInteract, containerProps } = useAutoHideIsland({ paused });
  const { setRightDocked } = useIslandLayout();

  useEffect(() => {
    setRightDocked(docked);
    return () => setRightDocked(true);
  }, [docked, setRightDocked]);

  const handleNoticeOpen = useCallback((open: boolean) => setNoticeOpen(open), []);
  const handleUnreadChange = useCallback((unread: number) => setUnreadCount(unread), []);

  const userMenu = useMemo(
    () => ({
      items: [
        ...(userName
          ? [
              {
                key: 'name',
                label: userName,
                disabled: true,
              },
              { type: 'divider' as const },
            ]
          : []),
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
    [userName, onOpenChangePassword, onLogout],
  );

  return (
    <>
      <div className="miho-island-dock-right miho-no-print">
        <motion.div
          className="miho-island-surface miho-island-utility-vertical"
          data-docked={docked}
          aria-label="Tiện ích nhanh"
          aria-hidden={docked}
          initial={false}
          animate={
            docked
              ? { x: 88, opacity: 0, scale: 0.92 }
              : { x: 0, opacity: 1, scale: 1 }
          }
          transition={docked ? MOTION_TRANSITION.drawerOut : MOTION_TRANSITION.panelIn}
          {...containerProps}
        >
          <Tooltip title="Tìm nhanh (Ctrl K)" placement="left">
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

          <Tooltip title={mode === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'} placement="left">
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
          </Tooltip>

          <NotificationBell onOpenChange={handleNoticeOpen} onUnreadChange={handleUnreadChange} />

          <Dropdown
            menu={userMenu}
            trigger={['click']}
            placement="bottomLeft"
            open={userMenuOpen}
            onOpenChange={setUserMenuOpen}
          >
            <Tooltip title={userName || 'Tài khoản'} placement="left" open={userMenuOpen ? false : undefined}>
              <button type="button" aria-label="Tài khoản" className="miho-user-btn">
                <Avatar
                  size="small"
                  src={userAvatar ?? undefined}
                  icon={<User size={14} weight="regular" />}
                  className="miho-user-avatar"
                />
              </button>
            </Tooltip>
          </Dropdown>

          <span className="miho-island-divider-h" aria-hidden="true" />

          <Tooltip title="Thu gọn vào viền phải" placement="left">
            <motion.button
              type="button"
              className="miho-island-action-btn"
              aria-label="Thu gọn thanh tiện ích vào viền phải"
              tabIndex={docked ? -1 : 0}
              whileHover={{ x: 3 }}
              whileTap={{ scale: 0.92 }}
              transition={MOTION_SPRING.press}
              onClick={dock}
            >
              <CaretRight size={ISLAND_ARROW_SIZE} weight="bold" />
            </motion.button>
          </Tooltip>
        </motion.div>
      </div>

      <IslandEdgeTrigger
        edge="right"
        visible={docked}
        label={unreadCount > 0 ? `Mở thanh tiện ích (${unreadCount} thông báo chưa đọc)` : 'Mở thanh tiện ích'}
        icon={<CaretLeft size={ISLAND_ARROW_SIZE} weight="bold" />}
        hasDot={unreadCount > 0}
        onReveal={reveal}
      />
    </>
  );
});

export default UtilityIsland;
