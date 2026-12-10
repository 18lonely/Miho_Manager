import { useEffect, useRef, useState } from 'react';
import { App, Badge, Button, Empty, List, Popover, Typography } from 'antd';
import { BellOutlined } from '@ant-design/icons';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, getAccessToken, refreshSession } from '@/api/client';
import { fmtDateTime } from '@/components/common';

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

/** Chuông thông báo trên thanh đầu trang: số chưa đọc, danh sách gần nhất, hiện popup khi có thông báo mới. */
export default function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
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

  const content = (
    <div style={{ width: 'min(380px, calc(100vw - 32px))' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Typography.Text strong>Thông báo</Typography.Text>
        <Button type="link" size="small" disabled={!data?.unread} onClick={readAll}>Đánh dấu đã đọc tất cả</Button>
      </div>
      {items.length ? (
        <List
          size="small"
          style={{ maxHeight: 420, overflowY: 'auto' }}
          dataSource={items}
          loadMore={hasNextPage && (
            <div style={{ textAlign: 'center', marginTop: 8 }}>
              <Button size="small" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>Xem thêm</Button>
            </div>
          )}
          renderItem={(n) => (
            <List.Item style={{ cursor: 'pointer', paddingInline: 4 }} onClick={() => go(n)}>
              <List.Item.Meta
                title={<Typography.Text strong={!n.read_at} type={n.read_at ? 'secondary' : undefined}>{n.title}</Typography.Text>}
                description={
                  <>
                    {n.body && <div>{n.body}</div>}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>{fmtDateTime(n.created_at)}</Typography.Text>
                  </>
                }
              />
              {!n.read_at && <Badge status="processing" />}
            </List.Item>
          )}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có thông báo" />
      )}
    </div>
  );

  return (
    <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen} content={content} arrow={false}>
      <Badge count={data?.unread ?? 0} size="small" offset={[-2, 2]}>
        <Button type="text" shape="circle" icon={<BellOutlined style={{ fontSize: 18 }} />} aria-label="Thông báo" />
      </Badge>
    </Popover>
  );
}
