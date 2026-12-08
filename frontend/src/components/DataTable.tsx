import { useRef, useState, type ThHTMLAttributes } from 'react';
import { App, Button, Checkbox, Popover, Segmented, Select, Space, Table, Tooltip, Typography } from 'antd';
import type { TableProps } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ArrowDownOutlined, ArrowUpOutlined, SettingOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';

type Pin = 'left' | 'right' | 'none';
type Density = 'small' | 'middle' | 'large';

/** Cài đặt cột của một bảng, lưu theo người dùng (`/me/table-settings`). */
export interface TableSettings {
  order?: string[];
  hidden?: string[];
  fixed?: Record<string, Pin>;
  widths?: Record<string, number>;
  size?: Density;
}

const QKEY = ['table-settings'];

function useAllSettings() {
  return useQuery({
    queryKey: QKEY,
    queryFn: async () => (await api.get<Record<string, TableSettings>>('/me/table-settings')).data,
    staleTime: Infinity,
  });
}

/** Mã cột: `key`, không có thì `dataIndex`, cuối cùng là vị trí cột. */
function colId<T>(c: ColumnType<T>, i: number): string {
  if (c.key != null) return String(c.key);
  if (Array.isArray(c.dataIndex)) return c.dataIndex.join('.');
  if (c.dataIndex != null) return String(c.dataIndex);
  return `#${i}`;
}

function colLabel<T>(c: ColumnType<T>, id: string): string {
  return typeof c.title === 'string' ? c.title : id.startsWith('#') ? `Cột ${Number(id.slice(1)) + 1}` : id;
}

type ResizableProps = ThHTMLAttributes<HTMLTableCellElement> & { onResizeEnd?: (w: number) => void; onResizing?: (w: number) => void };

/** Ô tiêu đề kéo cạnh phải để đổi độ rộng cột. */
function ResizableTitle({ onResizeEnd, onResizing, ...rest }: ResizableProps) {
  const ref = useRef<HTMLTableCellElement>(null);
  if (!onResizeEnd) return <th {...rest} />;
  const start = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = ref.current?.offsetWidth ?? 100;
    const width = (ev: MouseEvent) => Math.min(1200, Math.max(40, Math.round(w0 + ev.clientX - x0)));
    const move = (ev: MouseEvent) => onResizing?.(width(ev));
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onResizeEnd(width(ev));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <th {...rest} ref={ref} style={{ ...rest.style, position: 'relative' }}>
      {rest.children}
      <span
        onMouseDown={start}
        onClick={(e) => e.stopPropagation()}
        style={{ position: 'absolute', top: 0, right: -4, width: 8, height: '100%', cursor: 'col-resize', zIndex: 1 }}
      />
    </th>
  );
}

/**
 * Bảng dữ liệu dùng chung: như `Table` của Ant Design, thêm nút cài đặt ở cuối dòng tiêu đề
 * (ẩn / hiện, sắp xếp, ghim cột, mật độ hiển thị) và kéo cạnh tiêu đề để đổi độ rộng cột.
 * Cài đặt lưu theo người dùng với khoá `tableKey`.
 */
export default function DataTable<T extends object>({ tableKey, columns = [], ...props }: TableProps<T> & { tableKey: string }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const all = useAllSettings();
  const saved: TableSettings = all.data?.[tableKey] ?? {};
  const [dragging, setDragging] = useState<{ id: string; w: number } | null>(null);

  const save = useMutation({
    mutationFn: (s: TableSettings | null) =>
      s ? api.put(`/me/table-settings/${tableKey}`, s) : api.delete(`/me/table-settings/${tableKey}`),
    onMutate: (s) => {
      qc.setQueryData<Record<string, TableSettings>>(QKEY, (old) => {
        const next = { ...(old ?? {}) };
        if (s) next[tableKey] = s;
        else delete next[tableKey];
        return next;
      });
    },
    onError: (e) => {
      message.error(problemOf(e).title);
      qc.invalidateQueries({ queryKey: QKEY });
    },
  });
  const update = (patch: Partial<TableSettings>) => save.mutate({ ...saved, ...patch });

  // Cột gốc kèm mã; sắp theo thứ tự đã lưu, cột mới (chưa có trong thứ tự) giữ thứ tự gốc ở cuối.
  const base = (columns as ColumnType<T>[]).map((c, i) => ({ id: colId(c, i), col: c }));
  const order = saved.order ?? [];
  const pos = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const ordered = base
    .map((b, i) => ({ ...b, i }))
    .sort((a, b) => pos(a.id) - pos(b.id) || a.i - b.i);
  const hidden = new Set(saved.hidden ?? []);
  const pinOf = (id: string, c: ColumnType<T>): Pin => {
    const p = saved.fixed?.[id];
    if (p) return p;
    return c.fixed === 'left' || c.fixed === true ? 'left' : c.fixed === 'right' ? 'right' : 'none';
  };

  const visible = ordered.filter((b) => !hidden.has(b.id));
  const shown: ColumnType<T>[] = visible.map(({ id, col }) => {
    const pin = pinOf(id, col);
    const width = dragging?.id === id ? dragging.w : saved.widths?.[id] ?? col.width;
    return {
      ...col,
      key: id,
      width,
      fixed: pin === 'none' ? undefined : pin,
      onHeaderCell: (c) => ({
        ...col.onHeaderCell?.(c),
        onResizing: (w: number) => setDragging({ id, w }),
        onResizeEnd: (w: number) => {
          setDragging(null);
          update({ widths: { ...saved.widths, [id]: w } });
        },
      } as React.HTMLAttributes<HTMLElement>),
    };
  });
  // Cột ghim trái phải đứng đầu, ghim phải đứng cuối thì Ant Design mới hiển thị đúng.
  const rank = (c: ColumnType<T>) => (c.fixed === 'left' ? 0 : c.fixed === 'right' ? 2 : 1);
  shown.sort((a, b) => rank(a) - rank(b));
  const anyPinned = shown.some((c) => c.fixed);
  const pinnedRight = shown.some((c) => c.fixed === 'right');

  const ids = ordered.map((b) => b.id);
  const move = (id: string, d: -1 | 1) => {
    const next = [...ids];
    const i = next.indexOf(id);
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    update({ order: next });
  };
  const toggle = (id: string, show: boolean) => {
    const h = new Set(hidden);
    if (show) h.delete(id);
    else h.add(id);
    update({ hidden: [...h] });
  };

  const panel = (
    <div style={{ width: 340 }}>
      <Space style={{ marginBottom: 8, width: '100%', justifyContent: 'space-between' }}>
        <Segmented<Density>
          size="small"
          value={saved.size ?? (props.size as Density | undefined) ?? 'middle'}
          options={[{ value: 'small', label: 'Gọn' }, { value: 'middle', label: 'Vừa' }, { value: 'large', label: 'Rộng' }]}
          onChange={(size) => update({ size })}
        />
        <Button size="small" type="link" onClick={() => save.mutate(null)}>Về mặc định</Button>
      </Space>
      <div style={{ maxHeight: 360, overflowY: 'auto' }}>
        {ordered.map(({ id, col }, i) => (
          <Space key={id} style={{ display: 'flex', padding: '2px 0' }}>
            <Checkbox
              checked={!hidden.has(id)}
              disabled={!hidden.has(id) && visible.length <= 1}
              onChange={(e) => toggle(id, e.target.checked)}
            />
            <Typography.Text ellipsis style={{ width: 150 }}>{colLabel(col, id)}</Typography.Text>
            <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={i === 0} onClick={() => move(id, -1)} />
            <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={i === ordered.length - 1} onClick={() => move(id, 1)} />
            <Select<Pin>
              size="small"
              style={{ width: 80 }}
              value={pinOf(id, col)}
              options={[{ value: 'none', label: 'Không ghim' }, { value: 'left', label: 'Ghim trái' }, { value: 'right', label: 'Ghim phải' }]}
              popupMatchSelectWidth={false}
              onChange={(p) => update({ fixed: { ...saved.fixed, [id]: p } })}
            />
          </Space>
        ))}
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>Kéo cạnh phải tiêu đề cột để đổi độ rộng.</Typography.Text>
    </div>
  );

  const settingsCol: ColumnType<T> = {
    key: '__settings',
    width: 44,
    align: 'center',
    fixed: pinnedRight ? 'right' : undefined,
    title: (
      <Popover trigger="click" placement="bottomRight" title="Cột hiển thị" content={panel}>
        <Tooltip title="Cài đặt cột">
          <Button type="text" size="small" icon={<SettingOutlined />} />
        </Tooltip>
      </Popover>
    ),
    render: () => null,
  };

  return (
    <Table<T>
      {...props}
      size={saved.size ?? props.size}
      scroll={anyPinned && !props.scroll?.x ? { ...props.scroll, x: 'max-content' } : props.scroll}
      components={{ ...props.components, header: { ...props.components?.header, cell: ResizableTitle } }}
      columns={[...shown, settingsCol]}
    />
  );
}
