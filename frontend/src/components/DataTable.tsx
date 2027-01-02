import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';
import {
  App,
  Button,
  Checkbox,
  Dropdown,
  Pagination,
  Popover,
  Segmented,
  Select,
  Spin,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { MenuProps, TablePaginationConfig, TableProps } from 'antd';
import type { ColumnGroupType, ColumnType } from 'antd/es/table';
import {
  ArrowDown,
  ArrowUp,
  SlidersHorizontal,
  SquaresFour,
  Table as TableIcon,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useListFilterMeta } from '@/components/filters/useListFilterMeta';
import EmptyState from '@/components/ui/EmptyState';
import { PressableCard } from '@/motion/primitives';
import { useIsMobile } from '@/theme';

type Pin = 'left' | 'right' | 'none';
type Density = 'small' | 'middle' | 'large';
type MobileView = 'card' | 'table';
type AnyCol<T> = ColumnType<T> | ColumnGroupType<T>;

/** Cài đặt cột của một bảng, lưu theo người dùng (`/me/table-settings`). */
export interface TableSettings {
  order?: string[];
  hidden?: string[];
  fixed?: Record<string, Pin>;
  widths?: Record<string, number>;
  size?: Density;
}

/** Một dòng tổng: giá trị theo mã cột; nhãn nằm ở dải cột trống đầu tiên. */
export interface TotalRow {
  label: ReactNode;
  values: Record<string, ReactNode>;
}

/** Cấu hình sắp xếp phía máy chủ cho bảng dữ liệu. */
export interface DataTableSorting {
  module: string;
  value?: string;
  onChange: (sort: string | undefined) => void;
}

export interface DataTableProps<T extends object> extends TableProps<T> {
  tableKey: string;
  totals?: TotalRow[];
  /** Danh sách mã cột (`dataIndex`/`key`) ẩn mặc định khi người dùng chưa tuỳ chỉnh cột. */
  defaultHidden?: string[];
  /**
   * Khóa chiều cao bảng vừa khít 1 màn hình (100dvh) trên Desktop, không cuộn cả trang,
   * footer luôn ghim dưới đáy khung bảng. Đặt `false` cho bảng con trong popup hoặc trang nhiều khối.
   */
  fillViewport?: boolean;
  /** Sắp xếp theo cột phía máy chủ (dựa trên danh sách cột cho phép từ `/list-filters/{module}`). */
  sorting?: DataTableSorting;
  /** Các nút thao tác hàng loạt hiển thị trong Floating Selection Toolbar khi chọn >= 1 dòng. */
  selectionActions?: ReactNode;
  /** Tóm tắt nhanh các dòng đang chọn (vd tổng tiền / tổng số lượng kiểu Arc UI DataGrid). */
  selectionSummary?: ReactNode;
  /** Menu chuột phải trên từng dòng bảng (tham chiếu Arc UI ContextMenu). */
  rowContextMenu?: (record: T) => MenuProps['items'];
}

const QKEY = ['table-settings'];
const DEFAULT_COL_WIDTH = 160;
const MIN_COL_WIDTH = 48;
const MAX_COL_WIDTH = 1000;

function useAllSettings() {
  return useQuery({
    queryKey: QKEY,
    queryFn: async () => (await api.get<Record<string, TableSettings>>('/me/table-settings')).data,
    staleTime: Infinity,
  });
}

/** Mã cột: `key`, không có thì `dataIndex`, cuối cùng là vị trí cột. */
function colId<T>(c: AnyCol<T>, i: number): string {
  if (c.key != null) return String(c.key);
  if ('dataIndex' in c) {
    if (Array.isArray(c.dataIndex)) return c.dataIndex.join('.');
    if (c.dataIndex != null) return String(c.dataIndex);
  }
  return `#${i}`;
}

function colLabel<T>(c: AnyCol<T>, id: string): string {
  return typeof c.title === 'string' ? c.title : id.startsWith('#') ? `Cột ${Number(id.slice(1)) + 1}` : id;
}

function numericWidth(w: number | string | undefined, fallback = DEFAULT_COL_WIDTH): number {
  if (typeof w === 'number' && Number.isFinite(w)) return w;
  if (typeof w === 'string') {
    const parsed = parseFloat(w);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function getValueByDataIndex<T>(record: T, dataIndex: ColumnType<T>['dataIndex']): unknown {
  if (dataIndex == null) return undefined;
  const path = Array.isArray(dataIndex) ? dataIndex : [dataIndex];
  let cur: unknown = record;
  for (const key of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[String(key)];
  }
  return cur;
}

function renderCell<T>(col: ColumnType<T>, record: T, index: number): ReactNode {
  const val = getValueByDataIndex(record, col.dataIndex);
  if (col.render) return col.render(val, record, index) as ReactNode;
  if (val == null || val === '') return null;
  return String(val);
}

function isActionCol<T>(col: ColumnType<T>, id: string): boolean {
  if (id === 'actions' || id === 'action' || id === 'a') return true;
  return col.title === '' || col.title == null;
}

type ResizableHeaderProps = ThHTMLAttributes<HTMLTableCellElement> & {
  onResizeStart?: (clientX: number, startWidth: number, thEl: HTMLTableCellElement | null) => void;
  onResizeReset?: () => void;
};

/** Ô tiêu đề cột có tay cầm kéo trực quan + double-click để đưa về độ rộng mặc định. */
function ResizableTitle({ onResizeStart, onResizeReset, title, ...rest }: ResizableHeaderProps) {
  const ref = useRef<HTMLTableCellElement>(null);
  const suppressClickRef = useRef(false);
  const [active, setActive] = useState(false);

  const handleMouseEnter = (e: ReactMouseEvent<HTMLTableCellElement>) => {
    rest.onMouseEnter?.(e);
    const el = e.currentTarget;
    if (el.scrollWidth > el.clientWidth + 1) {
      const txt = el.innerText?.trim();
      if (txt) el.title = txt;
    } else if (!title) {
      el.removeAttribute('title');
    }
  };

  if (!onResizeStart) {
    return <th {...rest} title={title} onMouseEnter={handleMouseEnter} />;
  }

  const start = (e: ReactMouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = true;
    setActive(true);
    const w0 = ref.current?.getBoundingClientRect().width ?? DEFAULT_COL_WIDTH;
    onResizeStart(e.clientX, w0, ref.current);
    const clear = () => {
      setActive(false);
      window.removeEventListener('mouseup', clear);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };
    window.addEventListener('mouseup', clear);
  };

  const handleClick = (e: ReactMouseEvent<HTMLTableCellElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    rest.onClick?.(e);
  };

  return (
    <th
      {...rest}
      ref={ref}
      title={title}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
    >
      {rest.children}
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label="Kéo để đổi độ rộng cột"
        className="miho-col-resizer"
        data-active={active}
        onMouseDown={start}
        onDoubleClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          suppressClickRef.current = true;
          onResizeReset?.();
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
        }}
        onClick={(e) => e.stopPropagation()}
      />
    </th>
  );
}

/** Ô dữ liệu tự động hiển thị tooltip khi nội dung bị cắt dấu 3 chấm (...). */
function EllipsisBodyCell({ title, onMouseEnter, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  const handleEnter = (e: ReactMouseEvent<HTMLTableCellElement>) => {
    onMouseEnter?.(e);
    const el = e.currentTarget;
    if (title) return;
    // Kiểm tra tràn trên chính td hoặc phần tử con trực tiếp (a / span / tag)
    let overflowed = el.scrollWidth > el.clientWidth + 1;
    if (!overflowed && el.firstElementChild instanceof HTMLElement) {
      const child = el.firstElementChild;
      overflowed = child.scrollWidth > child.clientWidth + 1;
    }
    if (overflowed) {
      const txt = el.innerText?.replace(/\s+/g, ' ').trim();
      if (txt) el.title = txt;
    } else {
      el.removeAttribute('title');
    }
  };

  return <td {...rest} title={title} onMouseEnter={handleEnter} />;
}

/**
 * Nút mở Popover "Cài đặt bảng" có state `open` cục bộ theo từng instance.
 * Tránh lỗi đóng Popover khi Ant Design Table (`scroll.y`) nhân bản `title` vào `.ant-table-measure-row`.
 */
function TableSettingsTrigger({ content }: { content: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title="Cài đặt bảng"
      content={open ? content : null}
      open={open}
      onOpenChange={setOpen}
    >
      <Tooltip title="Cài đặt cột & mật độ" open={open ? false : undefined}>
        <Button
          type="text"
          size="small"
          className="miho-dt-settings-btn"
          icon={<SlidersHorizontal />}
          aria-label="Cài đặt cột"
        />
      </Tooltip>
    </Popover>
  );
}

/**
 * Bảng dữ liệu dùng chung của Miho Manager:
 * - Desktop: khung phân cấp rõ Heading/Value/Summary/Footer, kéo kích thước cột tự do có đường gióng 60fps,
 *   cố định 1 dòng + cắt dấu 3 chấm (...) kèm tooltip khi tràn, khóa đúng 1 màn hình với footer luôn ghim đáy.
 * - Mobile (< 768px): tự chuyển sang Chế độ Thẻ (Mobile Card List) dễ đọc, kèm nút chuyển nhanh sang xem Bảng ngang.
 */
export default function DataTable<T extends object>({
  tableKey,
  columns = [],
  totals,
  defaultHidden,
  fillViewport = true,
  sorting,
  selectionActions,
  selectionSummary,
  rowContextMenu,
  pagination,
  footer,
  scroll,
  size: sizeProp,
  ...props
}: DataTableProps<T>) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<MobileView>('card');
  const all = useAllSettings();
  const saved: TableSettings = all.data?.[tableKey] ?? {};

  const filterMeta = useListFilterMeta(sorting?.module, Boolean(sorting));
  const sortableSet = useMemo(
    () => new Set(sorting ? (filterMeta.data?.sorts ?? []) : []),
    [sorting, filterMeta.data?.sorts],
  );
  const activeSortCol = sorting?.value
    ? sorting.value.startsWith('-')
      ? sorting.value.slice(1)
      : sorting.value
    : undefined;
  const activeSortOrder: 'ascend' | 'descend' | null = sorting?.value
    ? sorting.value.startsWith('-')
      ? 'descend'
      : 'ascend'
    : null;

  const frameRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [bodyHeight, setBodyHeight] = useState<number>(360);
  const [scrolled, setScrolled] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ open: boolean; x: number; y: number; items: MenuProps['items'] }>({
    open: false,
    x: 0,
    y: 0,
    items: [],
  });

  // Phân trang nội bộ khi caller truyền pagination={undefined} (client-side) nhưng vẫn cần hiển thị trên footer cố định
  const [localPage, setLocalPage] = useState(1);
  const [localPageSize, setLocalPageSize] = useState(20);

  const activeFill = fillViewport && !isMobile;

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

  const update = useCallback(
    (patch: Partial<TableSettings>) => save.mutate({ ...saved, ...patch }),
    [save, saved],
  );

  // Đo chính xác chiều cao khả dụng cho vùng body của bảng khi khóa 1 màn hình
  useLayoutEffect(() => {
    if (!activeFill) return;
    const slot = slotRef.current;
    if (!slot) return;

    const measure = () => {
      const slotH = slot.getBoundingClientRect().height;
      if (slotH <= 0) return;
      const theadH = slot.querySelector('.ant-table-thead')?.getBoundingClientRect().height ?? 40;
      const summaryH = slot.querySelector('.ant-table-summary')?.getBoundingClientRect().height ?? 0;
      const next = Math.max(120, Math.floor(slotH - theadH - summaryH));
      setBodyHeight((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(slot);
    return () => ro.disconnect();
  }, [activeFill, totals?.length, saved.size, sizeProp]);

  // Theo dõi cuộn dọc bên trong .ant-table-body để bật đổ bóng nhẹ dưới Heading
  useEffect(() => {
    if (isMobile && mobileView === 'card') return;
    const slot = slotRef.current;
    if (!slot) return;
    const body = slot.querySelector('.ant-table-body');
    if (!body) {
      setScrolled(false);
      return;
    }
    const onScroll = () => setScrolled(body.scrollTop > 2);
    onScroll();
    body.addEventListener('scroll', onScroll, { passive: true });
    return () => body.removeEventListener('scroll', onScroll);
  }, [isMobile, mobileView, activeFill, bodyHeight, props.dataSource?.length]);

  // Kéo cột 60fps bằng đường gióng DOM trực tiếp, chỉ commit state khi thả chuột
  const startColumnResize = useCallback(
    (id: string, startClientX: number, startWidth: number, thEl: HTMLTableCellElement | null) => {
      const frame = frameRef.current;
      const guide = guideRef.current;
      const frameLeft = frame?.getBoundingClientRect().left ?? 0;
      const thRight = thEl ? thEl.getBoundingClientRect().right : startClientX;
      const clampW = (clientX: number) =>
        Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, Math.round(startWidth + (clientX - startClientX))));

      const updateGuide = (clientX: number) => {
        if (!guide || !frame) return;
        const w = clampW(clientX);
        const delta = w - startWidth;
        const x = Math.max(0, Math.min(frame.clientWidth - 2, thRight - frameLeft + delta));
        guide.style.left = `${x}px`;
        guide.dataset.visible = 'true';
      };

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      updateGuide(startClientX);

      const onMove = (ev: MouseEvent) => updateGuide(ev.clientX);
      const onUp = (ev: MouseEvent) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (guide) guide.dataset.visible = 'false';
        const finalWidth = clampW(ev.clientX);
        if (finalWidth !== Math.round(startWidth)) {
          update({ widths: { ...saved.widths, [id]: finalWidth } });
        }
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [saved.widths, update],
  );

  const resetColumnWidth = useCallback(
    (id: string) => {
      if (!saved.widths || !(id in saved.widths)) return;
      const next = { ...saved.widths };
      delete next[id];
      update({ widths: next });
    },
    [saved.widths, update],
  );

  // Cột gốc kèm mã; sắp theo thứ tự đã lưu, cột mới (chưa có trong thứ tự) giữ thứ tự gốc ở cuối.
  const base = (columns as AnyCol<T>[]).map((c, i) => ({ id: colId(c, i), col: c }));
  const order = saved.order ?? [];
  const pos = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const ordered = base
    .map((b, i) => ({ ...b, i }))
    .sort((a, b) => pos(a.id) - pos(b.id) || a.i - b.i);
  const hidden = new Set(saved.hidden ?? defaultHidden ?? []);
  const pinOf = (id: string, c: AnyCol<T>): Pin => {
    const p = saved.fixed?.[id];
    if (p) return p;
    return c.fixed === 'left' || c.fixed === true ? 'left' : c.fixed === 'right' ? 'right' : 'none';
  };

  const visible = ordered.filter((b) => !hidden.has(b.id));

  const shown: AnyCol<T>[] = visible.map(({ id, col }) => {
    const pin = pinOf(id, col);
    // Cột nhóm (có cột con): áp ellipsis cho từng cột con và cho phép kéo từng cột con.
    if ('children' in col && Array.isArray(col.children)) {
      const groupChildren: ColumnType<T>[] = (col.children as ColumnType<T>[]).map((ch, j) => {
        const cid = colId(ch, j);
        const cw = saved.widths?.[cid] ?? numericWidth(ch.width, 120);
        const canSort = Boolean(sorting && sortableSet.has(cid));
        return {
          ...ch,
          key: cid,
          width: cw,
          ellipsis: ch.ellipsis === false ? false : { showTitle: false },
          ...(canSort
            ? {
                sorter: true,
                sortOrder: activeSortCol === cid ? activeSortOrder : null,
                sortDirections: ['ascend', 'descend'] as ('ascend' | 'descend')[],
              }
            : {}),
          onHeaderCell: (c) => ({
            ...ch.onHeaderCell?.(c),
            onResizeStart: (clientX: number, w0: number, el: HTMLTableCellElement | null) =>
              startColumnResize(cid, clientX, w0, el),
            onResizeReset: () => resetColumnWidth(cid),
          } as HTMLAttributes<HTMLElement>),
        };
      });
      return { ...col, key: id, fixed: pin === 'none' ? undefined : pin, children: groupChildren };
    }

    const leaf = col as ColumnType<T>;
    const width = saved.widths?.[id] ?? numericWidth(leaf.width, DEFAULT_COL_WIDTH);
    const canSort = Boolean(sorting && sortableSet.has(id));
    return {
      ...leaf,
      key: id,
      width,
      fixed: pin === 'none' ? undefined : pin,
      ellipsis: leaf.ellipsis === false ? false : { showTitle: false },
      ...(canSort
        ? {
            sorter: true,
            sortOrder: activeSortCol === id ? activeSortOrder : null,
            sortDirections: ['ascend', 'descend'] as ('ascend' | 'descend')[],
          }
        : {}),
      onHeaderCell: (c) => ({
        ...leaf.onHeaderCell?.(c),
        onResizeStart: (clientX: number, w0: number, el: HTMLTableCellElement | null) =>
          startColumnResize(id, clientX, w0, el),
        onResizeReset: () => resetColumnWidth(id),
      } as HTMLAttributes<HTMLElement>),
    };
  });

  // Cột ghim trái phải đứng đầu, ghim phải đứng cuối thì Ant Design mới hiển thị đúng.
  const rank = (c: AnyCol<T>) => (c.fixed === 'left' ? 0 : c.fixed === 'right' ? 2 : 1);
  shown.sort((a, b) => rank(a) - rank(b));
  const pinnedRight = shown.some((c) => c.fixed === 'right');

  // Tính tổng chiều rộng các cột để scroll.x ổn định khi kéo cột (không co bóp cột kế bên)
  const totalWidth = useMemo(() => {
    let sum = 48; // cột cài đặt
    if (props.rowSelection) sum += 48;
    if (props.expandable) sum += 48;
    for (const c of shown) {
      if ('children' in c && Array.isArray(c.children)) {
        for (const ch of c.children as ColumnType<T>[]) {
          sum += numericWidth(ch.width, 120);
        }
      } else {
        sum += numericWidth(c.width, DEFAULT_COL_WIDTH);
      }
    }
    return sum;
  }, [shown, props.rowSelection, props.expandable]);

  const pinRank = (p: Pin) => (p === 'left' ? 0 : p === 'right' ? 2 : 1);
  const panelItems = [...ordered].sort(
    (a, b) => pinRank(pinOf(a.id, a.col)) - pinRank(pinOf(b.id, b.col)),
  );
  const move = (id: string, d: -1 | 1) => {
    const next = panelItems.map((b) => b.id);
    const i = next.indexOf(id);
    const j = i + d;
    if (i < 0 || j < 0 || j >= next.length) return;
    if (pinOf(panelItems[i].id, panelItems[i].col) !== pinOf(panelItems[j].id, panelItems[j].col)) return;
    [next[i], next[j]] = [next[j], next[i]];
    update({ order: next });
  };
  const toggle = (id: string, show: boolean) => {
    const h = new Set(hidden);
    if (show) h.delete(id);
    else h.add(id);
    update({ hidden: [...h] });
  };

  const resolvedSize: Density = saved.size ?? (sizeProp as Density | undefined) ?? 'middle';

  const panel = (
    <div ref={panelRef} className="miho-dt-settings-panel">
      <div className="miho-dt-settings-head">
        <Segmented<Density>
          size="small"
          value={resolvedSize}
          options={[
            { value: 'small', label: 'Gọn' },
            { value: 'middle', label: 'Vừa' },
            { value: 'large', label: 'Rộng' },
          ]}
          onChange={(size) => update({ size })}
        />
        <Button size="small" type="link" onClick={() => save.mutate(null)}>
          Về mặc định
        </Button>
      </div>
      <div className="miho-dt-settings-list">
        {panelItems.map(({ id, col }, i) => {
          const pin = pinOf(id, col);
          const canMoveUp = i > 0 && pinOf(panelItems[i - 1].id, panelItems[i - 1].col) === pin;
          const canMoveDown = i < panelItems.length - 1 && pinOf(panelItems[i + 1].id, panelItems[i + 1].col) === pin;
          return (
            <div key={id} className="miho-dt-settings-row">
              <Checkbox
                checked={!hidden.has(id)}
                disabled={!hidden.has(id) && visible.length <= 1}
                onChange={(e) => toggle(id, e.target.checked)}
              />
              <Typography.Text ellipsis className="miho-dt-settings-label">
                {colLabel(col, id)}
              </Typography.Text>
              <Button
                size="small"
                type="text"
                icon={<ArrowUp />}
                aria-label="Di chuyển lên"
                disabled={!canMoveUp}
                onClick={() => move(id, -1)}
              />
              <Button
                size="small"
                type="text"
                icon={<ArrowDown />}
                aria-label="Di chuyển xuống"
                disabled={!canMoveDown}
                onClick={() => move(id, 1)}
              />
              <Select<Pin>
                size="small"
                className="miho-dt-settings-pin"
                value={pin}
                options={[
                  { value: 'none', label: 'Không ghim' },
                  { value: 'left', label: 'Ghim trái' },
                  { value: 'right', label: 'Ghim phải' },
                ]}
                popupMatchSelectWidth={false}
                getPopupContainer={() => panelRef.current ?? document.body}
                onChange={(p) => update({ fixed: { ...saved.fixed, [id]: p } })}
              />
            </div>
          );
        })}
      </div>
      <span className="miho-dt-settings-hint">
        Kéo cạnh phải tiêu đề cột để đổi độ rộng; nhấp đúp để đặt lại.
      </span>
    </div>
  );

  const settingsCol: ColumnType<T> = {
    key: '__settings',
    width: 48,
    align: 'center',
    className: 'miho-dt-settings-col',
    fixed: pinnedRight ? 'right' : undefined,
    ellipsis: false,
    title: <TableSettingsTrigger content={panel} />,
    render: () => null,
  };

  // Cột lá theo đúng thứ tự hiển thị (cột nhóm trải ra các cột con), cộng cột chọn dòng nếu có.
  const leaves = shown.flatMap((c) =>
    'children' in c && Array.isArray(c.children)
      ? (c.children as ColumnType<T>[]).map((ch, j) => ({ id: colId(ch, j), align: ch.align }))
      : [{ id: String(c.key), align: (c as ColumnType<T>).align }],
  );
  const lead = props.rowSelection ? 1 : 0;
  const summary = totals
    ? () => (
        <Table.Summary fixed="bottom">
          {totals.map((t, r) => {
            const cells: ReactNode[] = lead ? [<Table.Summary.Cell key="sel" index={0} />] : [];
            let labelled = false;
            for (let i = 0; i < leaves.length; ) {
              const { id, align } = leaves[i];
              if (t.values[id] !== undefined) {
                cells.push(
                  <Table.Summary.Cell key={id} index={lead + i} align={align}>
                    <span className={align === 'right' ? 'tabular-nums' : undefined}>{t.values[id]}</span>
                  </Table.Summary.Cell>,
                );
                i += 1;
                continue;
              }
              let j = i;
              while (j < leaves.length && t.values[leaves[j].id] === undefined) j += 1;
              cells.push(
                <Table.Summary.Cell key={id} index={lead + i} colSpan={j - i}>
                  {!labelled && t.label}
                </Table.Summary.Cell>,
              );
              labelled = true;
              i = j;
            }
            cells.push(<Table.Summary.Cell key="__settings" index={lead + leaves.length} />);
            return <Table.Summary.Row key={r}>{cells}</Table.Summary.Row>;
          })}
        </Table.Summary>
      )
    : props.summary;

  // Chuẩn hoá dữ liệu và cấu hình phân trang cho Footer cố định
  const rawRows = (props.dataSource ?? []) as T[];
  const pagConfig: TablePaginationConfig | null =
    pagination === false
      ? null
      : pagination && typeof pagination === 'object'
        ? pagination
        : null;

  // Nếu caller truyền pagination kiểu client-side (không truyền total/onChange server-side)
  const isClientPaginated = Boolean(pagConfig && pagConfig.total === undefined && !pagConfig.onChange);
  const effectiveCurrent = isClientPaginated ? localPage : (pagConfig?.current ?? 1);
  const effectivePageSize = isClientPaginated ? localPageSize : (pagConfig?.pageSize ?? 20);
  const effectiveTotal = pagConfig?.total ?? rawRows.length;

  const displayedRows = useMemo(() => {
    if (!isClientPaginated) return rawRows;
    const start = (effectiveCurrent - 1) * effectivePageSize;
    return rawRows.slice(start, start + effectivePageSize);
  }, [isClientPaginated, rawRows, effectiveCurrent, effectivePageSize]);

  const selectedCount = props.rowSelection?.selectedRowKeys?.length ?? 0;

  const clearSelection = useCallback(() => {
    props.rowSelection?.onChange?.([], [], { type: 'none' });
  }, [props.rowSelection]);

  useEffect(() => {
    if (selectedCount === 0 || !props.rowSelection?.onChange) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCount, props.rowSelection?.onChange, clearSelection]);

  // Danh sách cột có thể sắp xếp ở chế độ thẻ di động (gồm cả cột đang ẩn).
  const mobileSortableCols: { value: string; label: string }[] = sorting
    ? ordered.flatMap(({ id, col }) => {
        if ('children' in col && Array.isArray(col.children)) {
          const groupTitle = typeof col.title === 'string' ? col.title : '';
          return (col.children as ColumnType<T>[])
            .map((ch, j) => {
              const cid = colId(ch, j);
              const childTitle = colLabel(ch, cid);
              return {
                value: cid,
                label: groupTitle ? `${groupTitle} · ${childTitle}` : childTitle,
              };
            })
            .filter((item) => sortableSet.has(item.value));
        }
        return sortableSet.has(id) ? [{ value: id, label: colLabel(col, id) }] : [];
      })
    : [];
  const activeMobileSortCol =
    activeSortCol && mobileSortableCols.some((c) => c.value === activeSortCol) ? activeSortCol : '';
  const showMobileSort =
    isMobile && mobileView === 'card' && !props.rowSelection && Boolean(sorting) && mobileSortableCols.length > 0;

  const mobileSwitcher = isMobile && (
    <div className="miho-dt-mobile-switcher">
      {showMobileSort && sorting && (
        <div className="miho-dt-mobile-sort">
          <Select<string>
            size="small"
            aria-label="Sắp xếp"
            className="miho-dt-mobile-sort-select"
            value={activeMobileSortCol}
            options={[{ value: '', label: 'Mặc định' }, ...mobileSortableCols]}
            onChange={(colKey) => {
              if (!colKey) sorting.onChange(undefined);
              else sorting.onChange(colKey);
            }}
          />
          {activeMobileSortCol && (
            <Button
              size="small"
              className="miho-dt-mobile-sort-dir"
              aria-label="Đổi chiều sắp xếp"
              title={activeSortOrder === 'descend' ? 'Đang sắp xếp giảm dần' : 'Đang sắp xếp tăng dần'}
              icon={activeSortOrder === 'descend' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
              onClick={() =>
                sorting.onChange(
                  activeSortOrder === 'descend' ? activeMobileSortCol : `-${activeMobileSortCol}`,
                )
              }
            />
          )}
        </div>
      )}
      <Segmented<MobileView>
        size="small"
        value={mobileView}
        onChange={setMobileView}
        options={[
          { value: 'card', icon: <SquaresFour />, label: 'Thẻ' },
          { value: 'table', icon: <TableIcon />, label: 'Bảng' },
        ]}
      />
    </div>
  );

  // Mobile Card View (< 768px) khi không có rowSelection phức tạp
  if (isMobile && mobileView === 'card' && !props.rowSelection) {
    // Làm phẳng cả cột nhóm (ColumnGroupType) để không mất số liệu con (vd Bảng cân đối phát sinh)
    const flatCols: { id: string; col: ColumnType<T>; label: string }[] = visible.flatMap(({ id, col }) => {
      if ('children' in col && Array.isArray(col.children)) {
        const groupTitle = typeof col.title === 'string' ? col.title : '';
        return (col.children as ColumnType<T>[]).map((ch, j) => {
          const cid = colId(ch, j);
          const childTitle = colLabel(ch, cid);
          return {
            id: cid,
            col: ch,
            label: groupTitle ? `${groupTitle} · ${childTitle}` : childTitle,
          };
        });
      }
      return [{ id, col: col as ColumnType<T>, label: colLabel(col, id) }];
    });
    const actionCols = flatCols.filter(({ id, col }) => isActionCol(col, id));
    const dataCols = flatCols.filter(({ id, col }) => !isActionCol(col, id));
    const headCol = dataCols[0];
    const statusCol = dataCols.find(({ id }) => id === 'status' || id === 'is_active');
    const bodyCols = dataCols.filter((c) => c !== headCol && c !== statusCol);

    const keyOf = (r: T, idx: number) => {
      if (typeof props.rowKey === 'function') return String(props.rowKey(r));
      if (typeof props.rowKey === 'string') return String((r as Record<string, unknown>)[props.rowKey] ?? idx);
      return String(idx);
    };

    return (
      <div>
        {mobileSwitcher}
        <Spin spinning={Boolean(props.loading)}>
          {displayedRows.length === 0 ? (
            <EmptyState description="Không có dữ liệu phù hợp" />
          ) : (
            <div className="miho-dt-mobile-list">
              {displayedRows.map((row, idx) => {
                const rowEvents = props.onRow?.(row, idx);
                const onCardClick = rowEvents?.onClick as (() => void) | undefined;
                return (
                  <PressableCard
                    key={keyOf(row, idx)}
                    index={idx}
                    className={`miho-mobile-card${onCardClick ? ' miho-mobile-card-clickable' : ''}`}
                    onClick={onCardClick}
                  >
                    <div className="miho-mobile-card-head">
                      <div className="miho-mobile-card-title">
                        {headCol ? renderCell(headCol.col, row, idx) : `#${idx + 1}`}
                      </div>
                      {statusCol && <div>{renderCell(statusCol.col, row, idx)}</div>}
                    </div>

                    {bodyCols.map(({ id, col, label }) => {
                      const rendered = renderCell(col, row, idx);
                      if (rendered == null || rendered === '' || rendered === false) return null;
                      return (
                        <div key={id} className="miho-mobile-card-row">
                          <span className="miho-mobile-card-label">{label}</span>
                          <span
                            className={`miho-mobile-card-val${col.align === 'right' ? ' tabular-nums miho-mobile-card-val-num' : ''}`}
                          >
                            {rendered}
                          </span>
                        </div>
                      );
                    })}

                    {actionCols.length > 0 && (
                      <div
                        className="miho-mobile-card-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {actionCols.map(({ id, col }) => (
                          <div key={id}>{renderCell(col, row, idx)}</div>
                        ))}
                      </div>
                    )}
                  </PressableCard>
                );
              })}

              {totals && totals.length > 0 && (
                <div className="miho-mobile-card miho-mobile-card-total">
                  {totals.map((t, i) => (
                    <div key={i} className="miho-mobile-card-total-group">
                      <Typography.Text strong>{t.label}</Typography.Text>
                      {Object.entries(t.values).map(([k, val]) => {
                        const found = dataCols.find((c) => c.id === k);
                        return (
                          <div key={k} className="miho-mobile-card-row">
                            <span className="miho-mobile-card-label">{found ? found.label : k}</span>
                            <span className="miho-mobile-card-val tabular-nums miho-mobile-card-val-total">
                              {val}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Spin>

        {pagConfig && effectiveTotal > effectivePageSize && (
          <div className="miho-dt-mobile-pag">
            <Pagination
              size="small"
              current={effectiveCurrent}
              pageSize={effectivePageSize}
              total={effectiveTotal}
              onChange={(p, s) => {
                if (isClientPaginated) {
                  setLocalPage(p);
                  setLocalPageSize(s);
                } else {
                  pagConfig.onChange?.(p, s);
                }
              }}
              showSizeChanger={false}
            />
          </div>
        )}
      </div>
    );
  }

  // Tính nhãn tổng số dòng cho thanh Footer cố định (phong cách "Hiển thị 1–20 trên 1.248 dòng")
  const rangeStart = effectiveTotal === 0 ? 0 : (effectiveCurrent - 1) * effectivePageSize + 1;
  const rangeEnd = Math.min(effectiveTotal, effectiveCurrent * effectivePageSize);
  const totalText: ReactNode = pagConfig?.showTotal
    ? pagConfig.showTotal(effectiveTotal, [rangeStart, rangeEnd])
    : effectiveTotal > 0
      ? `Hiển thị ${rangeStart.toLocaleString('vi-VN')}–${rangeEnd.toLocaleString('vi-VN')} trên ${effectiveTotal.toLocaleString('vi-VN')} dòng`
      : '0 dòng';

  const resolvedScroll = {
    ...scroll,
    x: scroll?.x ?? totalWidth,
    ...(activeFill ? { y: bodyHeight } : {}),
  };

  const showSelectionBar = selectedCount > 0 && Boolean(selectionActions || selectionSummary);

  const mergedOnRow: TableProps<T>['onRow'] = rowContextMenu
    ? (record, index) => {
      const base = props.onRow?.(record, index) ?? {};
      return {
        ...base,
        onContextMenu: (e) => {
          base.onContextMenu?.(e);
          const items = rowContextMenu(record);
          if (!items || items.length === 0) return;
          e.preventDefault();
          setCtxMenu({ open: true, x: e.clientX, y: e.clientY, items });
        },
      };
    }
    : props.onRow;

  const mergedLocale = {
    ...props.locale,
    triggerAsc: props.locale?.triggerAsc ?? 'Bấm để sắp xếp tăng dần',
    triggerDesc: props.locale?.triggerDesc ?? 'Bấm để sắp xếp giảm dần',
    cancelSort: props.locale?.cancelSort ?? 'Bấm để bỏ sắp xếp',
  };

  const handleTableChange: TableProps<T>['onChange'] = (pag, filters, sorter, extra) => {
    props.onChange?.(pag, filters, sorter, extra);
    if (!sorting || extra.action !== 'sort') return;
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (!s || !s.order) {
      sorting.onChange(undefined);
      return;
    }
    const key =
      s.columnKey != null
        ? String(s.columnKey)
        : Array.isArray(s.field)
          ? s.field.join('.')
          : s.field != null
            ? String(s.field)
            : undefined;
    if (!key || !sortableSet.has(key)) return;
    sorting.onChange(s.order === 'descend' ? `-${key}` : key);
  };

  return (
    <div className={`miho-dt-root${activeFill ? ' miho-dt-viewport' : ''}`} data-size={resolvedSize}>
      {mobileSwitcher}
      <div ref={frameRef} className="miho-dt-frame" data-scrolled={scrolled}>
        <div ref={slotRef} className="miho-dt-body-slot">
          <Table<T>
            {...props}
            locale={mergedLocale}
            onChange={handleTableChange}
            onRow={mergedOnRow}
            className={`miho-dt-inner${props.className ? ` ${props.className}` : ''}`}
            dataSource={displayedRows}
            pagination={false}
            footer={undefined}
            tableLayout="fixed"
            summary={summary}
            size={resolvedSize}
            scroll={resolvedScroll}
            components={{
              ...props.components,
              header: { ...props.components?.header, cell: ResizableTitle },
              body: { ...props.components?.body, cell: EllipsisBodyCell },
            }}
            columns={[...shown, settingsCol]}
          />
        </div>

        {/* Đường gióng dọc hiện lên khi kéo đổi độ rộng cột */}
        <div ref={guideRef} className="miho-dt-guide" data-visible="false" />

        {/* Thanh thao tác nổi khi chọn nhiều dòng (Arc UI Floating Selection Toolbar) */}
        {showSelectionBar && (
          <div className="miho-selection-bar" role="toolbar" aria-label="Thao tác cho các dòng đã chọn">
            <div className="miho-selection-bar-info">
              <span className="miho-selection-bar-count tabular-nums">{selectedCount}</span>
              <span>dòng đã chọn</span>
              {selectionSummary && (
                <span className="miho-selection-bar-summary tabular-nums">{selectionSummary}</span>
              )}
            </div>
            <div className="miho-selection-bar-actions">
              {selectionActions}
              {props.rowSelection?.onChange && (
                <Button size="small" type="text" onClick={clearSelection}>
                  Bỏ chọn (Esc)
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Thanh Footer luôn ghim cố định ở đáy khung bảng */}
        <div className="miho-dt-footer">
          {footer ? (
            <div className="miho-dt-footer-custom">{footer(displayedRows)}</div>
          ) : (
            <>
              <div className="miho-dt-footer-left">
                {selectedCount > 0 && (
                  <span className="miho-dt-selected-pill tabular-nums">
                    Đã chọn {selectedCount} dòng
                  </span>
                )}
                <span className="tabular-nums">{totalText}</span>
              </div>
              <div className="miho-dt-footer-right">
                {pagConfig && (
                  <Pagination
                    size="small"
                    current={effectiveCurrent}
                    pageSize={effectivePageSize}
                    total={effectiveTotal}
                    showSizeChanger={pagConfig.showSizeChanger ?? false}
                    pageSizeOptions={pagConfig.pageSizeOptions ?? ['20', '50', '100']}
                    showQuickJumper={pagConfig.showQuickJumper}
                    disabled={Boolean(props.loading)}
                    onChange={(p, s) => {
                      if (isClientPaginated) {
                        setLocalPage(p);
                        setLocalPageSize(s);
                      } else {
                        pagConfig.onChange?.(p, s);
                      }
                    }}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {rowContextMenu && (
        <Dropdown
          open={ctxMenu.open}
          onOpenChange={(open) => {
            if (!open) setCtxMenu((prev) => ({ ...prev, open: false }));
          }}
          menu={{
            items: ctxMenu.items,
            onClick: () => setCtxMenu((prev) => ({ ...prev, open: false })),
          }}
          trigger={['contextMenu']}
        >
          <span
            className="miho-ctx-anchor"
            style={{ '--miho-ctx-x': `${ctxMenu.x}px`, '--miho-ctx-y': `${ctxMenu.y}px` } as React.CSSProperties}
            aria-hidden="true"
          />
        </Dropdown>
      )}
    </div>
  );
}
