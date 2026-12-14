import { useEffect, useRef, useState } from 'react';
import { App, Button, Empty, List, Popover, Typography } from 'antd';
import { Bell } from '@phosphor-icons/react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, getAccessToken, refreshSession } from '@/api/client';
import { fmtDateTime } from '@/components/common';
import { useIsMobile } from '@/theme';
import { useAuth } from '@/auth/AuthContext';

interface Notice {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

interface NoticePage {
  items: Notice[];
  next_cursor: number | null;
  unread: number;
}

const KEY = ['notifications'];

/**
 * Nghe luồng SSE `/notifications/stream` (dùng fetch để gửi kèm access token, EventSource không gửi được header).
 * Có sự kiện thì gọi `onEvent`; mất kết nối thì nối lại sau 5 giây và tải lại phần có thể đã lỡ.
 */
async function listen(signal: AbortSignal, onEvent: () => void) {
  let first = true;
  while (!signal.aborted) {
    try {
      const res = await fetch('/api/v1/notifications/stream', {
        headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, Accept: 'text/event-stream' },
        credentials: 'include',
        signal,
      });
      if (res.status === 401) {
        if (!(await refreshSession())) return;
        continue;
      }
      // 4xx khác (vd 422 bắt buộc đổi mật khẩu, 403) gửi lại cũng không khỏi: dừng, không thử lại mỗi 5 giây.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) return;
      if (res.ok && res.body) {
        if (!first) onEvent();
        first = false;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (block.split('\n').includes('event: notification')) onEvent();
          }
        }
      }
    } catch {
      // mất kết nối hoặc đã huỷ: thử lại bên dưới
    }
    if (signal.aborted) return;
    await new Promise((r) => setTimeout(r, 5000));
  }
}

interface NotificationBellProps {
  onOpenChange?: (open: boolean) => void;
  onUnreadChange?: (unread: number) => void;
}

/**
 * Chuông thông báo. Tài khoản đang bắt buộc đổi mật khẩu thì API chặn `/notifications` (422), nên không dựng chuông;
 * đổi xong mật khẩu thì chuông tự hiện lại.
 */
export default function NotificationBell(props: NotificationBellProps = {}) {
  const { user } = useAuth();
  if (user?.must_change_password) return null;
  return <BellPanel {...props} />;
}

/** Chuông thông báo trên thanh đầu trang: số chưa đọc, danh sách gần nhất, hiện popup khi có thông báo mới. */
function BellPanel({ onOpenChange, onUnreadChange }: NotificationBellProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { notification } = App.useApp();
  const [open, setOpen] = useState(false);
  const seen = useRef<number | null>(null);

  const { data: pages, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: KEY,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) =>
      (await api.get<NoticePage>('/notifications', { params: { page_size: 20, before: pageParam } })).data,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const data = pages?.pages[0];
  const items = pages?.pages.flatMap((p) => p.items) ?? [];
  const reload = () => qc.invalidateQueries({ queryKey: KEY });

  useEffect(() => {
    const ctl = new AbortController();
    listen(ctl.signal, reload);
    return () => ctl.abort();
  }, []);

  const go = async (n: Notice) => {
    setOpen(false);
    notification.destroy(`n${n.id}`);
    if (!n.read_at) {
      await api.post(`/notifications/${n.id}/read`);
      reload();
    }
    if (n.link) navigate(n.link);
  };

  // Thông báo chưa đọc mới đến sau lần tải đầu thì hiện popup góc màn hình.
  useEffect(() => {
    if (!data) return;
    const last = seen.current;
    if (last !== null) {
      data.items
        .filter((n) => n.id > last && !n.read_at)
        .reverse()
        .forEach((n) => notification.info({
          key: `n${n.id}`,
          message: n.title,
          description: n.body,
          placement: 'bottomRight',
          style: n.link ? { cursor: 'pointer' } : undefined,
          onClick: () => go(n),
        }));
    }
    seen.current = Math.max(last ?? 0, data.items[0]?.id ?? 0);
  }, [data]);

  const readAll = async () => {
    await api.post('/notifications/read-all');
    reload();
  };

  const unread = data?.unread ?? 0;

  useEffect(() => {
    onUnreadChange?.(unread);
  }, [unread, onUnreadChange]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const content = (
    <div className="miho-notice-panel">
      <div className="miho-notice-head">
        <Typography.Text strong>
          Thông báo{unread > 0 ? ` (${unread})` : ''}
        </Typography.Text>
        <Button type="link" size="small" disabled={!unread} onClick={readAll}>
          Đánh dấu đã đọc tất cả
        </Button>
      </div>
      {items.length ? (
        <List
          size="small"
          className="miho-notice-list"
          dataSource={items}
          loadMore={hasNextPage && (
            <div className="miho-notice-more">
              <Button size="small" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
                Xem thêm
              </Button>
            </div>
          )}
          renderItem={(n) => (
            <List.Item className="miho-notice-item" onClick={() => go(n)}>
              <List.Item.Meta
                title={<Typography.Text strong={!n.read_at} type={n.read_at ? 'secondary' : undefined}>{n.title}</Typography.Text>}
                description={
                  <>
                    {n.body && <div>{n.body}</div>}
                    <Typography.Text type="secondary" className="miho-notice-time">
                      {fmtDateTime(n.created_at)}
                    </Typography.Text>
                  </>
                }
              />
              {!n.read_at && <span className="miho-notice-unread-dot" aria-hidden="true" />}
            </List.Item>
          )}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có thông báo" />
      )}
    </div>
  );

  return (
    <Popover
      trigger="click"
      placement={isMobile ? 'bottom' : 'bottomRight'}
      open={open}
      onOpenChange={handleOpenChange}
      content={content}
      arrow={false}
      zIndex={1060}
      getPopupContainer={() => document.body}
    >
      <Button
        type="text"
        shape="circle"
        className="miho-icon-btn-dot"
        icon={
          <span className="miho-status-icon">
            <Bell size={20} weight={open || unread > 0 ? 'fill' : 'regular'} />
            {unread > 0 && <span className="miho-icon-badge-dot miho-icon-badge-dot-danger" aria-hidden="true" />}
          </span>
        }
        aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : 'Thông báo'}
      />
    </Popover>
  );
}
