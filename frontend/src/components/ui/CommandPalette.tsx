import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Empty, Input, Modal, Tag, type InputRef } from 'antd';
import {
  ArrowBendUpLeft,
  ArrowCircleDown,
  ArrowCircleUp,
  ArrowsLeftRight,
  Buildings,
  CircleNotch,
  ClipboardText,
  Coins,
  Cube,
  FileText,
  type Icon,
  ListChecks,
  MagnifyingGlass,
  Receipt,
  Scales,
  ShoppingBag,
  Truck,
  UserCircle,
  WarningCircle,
} from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import type { NavModule } from '@/layouts/navigation';
import { defaultPathOf } from '@/layouts/navigation';
import { useShouldReduceMotion } from '@/motion/MotionProvider';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';

interface PageItem {
  type: 'page';
  uid: string;
  kind: 'page';
  path: string;
  label: string;
  moduleLabel: string;
  Icon: Icon;
  haystack: string;
}

interface SearchHit {
  id: number;
  code: string;
  name: string | null;
  sub: string | null;
  date: string | null;
  path: string;
}

interface SearchGroup {
  key: string;
  label: string;
  items: SearchHit[];
}

interface SearchResponse {
  groups: SearchGroup[];
}

interface DataItem {
  type: 'data';
  uid: string;
  kind: string;
  path: string;
  code: string;
  name: string | null;
  subLine: string | null;
  Icon: Icon;
}

type PaletteRow = PageItem | DataItem;

interface PaletteGroup {
  key: string;
  label: string;
  rows: PaletteRow[];
}

const GROUP_ICONS: Record<string, Icon> = {
  sales_order: ShoppingBag,
  purchase_order: ClipboardText,
  receipt: ArrowCircleDown,
  issue: ArrowCircleUp,
  transfer: ArrowsLeftRight,
  damage: WarningCircle,
  count: ListChecks,
  customer_return: ArrowBendUpLeft,
  exchange: ArrowsLeftRight,
  supplier_return: ArrowBendUpLeft,
  landed_cost: Coins,
  cod_settlement: Scales,
  cash_voucher: Receipt,
  expense: Coins,
  customer: UserCircle,
  supplier: Buildings,
  collector: Truck,
  product: Cube,
};

function normalize(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

function formatSearchDate(iso: string | null): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatSubLine(sub: string | null, date: string | null): string | null {
  const parts = [sub?.trim() || null, formatSearchDate(date)].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

const subscribeNoop = () => () => {};
function getIsMacSnapshot() {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}
function getIsMacServerSnapshot() {
  return false;
}

/** Tìm nhanh toàn cục (Ctrl+K / ⌘K) cho chức năng, đối tác, sản phẩm và chứng từ theo quyền. */
export default function CommandPalette({
  open,
  onClose,
  modules,
}: {
  open: boolean;
  onClose: () => void;
  modules: NavModule[];
}) {
  const navigate = useNavigate();
  const reduced = useShouldReduceMotion();
  const idPrefix = useId();
  const isMac = useSyncExternalStore(subscribeNoop, getIsMacSnapshot, getIsMacServerSnapshot);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const inputRef = useRef<InputRef>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const navByKeyboardRef = useRef(false);

  const pageItems = useMemo<PageItem[]>(() => {
    const list: PageItem[] = [];
    for (const m of modules) {
      if (m.tabs.length === 0) {
        const path = defaultPathOf(m);
        list.push({
          type: 'page',
          uid: `page:${path}`,
          kind: 'page',
          path,
          label: m.label,
          moduleLabel: 'Trang chủ',
          Icon: m.Icon,
          haystack: normalize(`${m.label} tong quan dashboard`),
        });
      } else {
        for (const t of m.tabs) {
          list.push({
            type: 'page',
            uid: `page:${t.path}`,
            kind: 'page',
            path: t.path,
            label: t.label,
            moduleLabel: m.label,
            Icon: m.Icon,
            haystack: normalize(`${m.label} ${t.label} ${t.keywords ?? ''}`),
          });
        }
      }
    }
    return list;
  }, [modules]);

  const trimmedQ = q.trim();
  const hasQuery = trimmedQ.length > 0;
  const canSearchData = trimmedQ.length >= 2;

  const filteredPages = useMemo(() => {
    const nq = normalize(trimmedQ);
    if (!nq) return pageItems;
    return pageItems.filter((it) => it.haystack.includes(nq));
  }, [pageItems, trimmedQ]);

  useEffect(() => {
    if (open) {
      setQ('');
      setDebouncedQ('');
      setSelectedKey(null);
      setPressedKey(null);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus({ cursor: 'all' });
      }, 60);
      return () => window.clearTimeout(timer);
    }
    setDebouncedQ('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (trimmedQ.length < 2) {
      setDebouncedQ('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQ(trimmedQ), 250);
    return () => window.clearTimeout(timer);
  }, [open, trimmedQ]);

  const searchQuery = useQuery({
    queryKey: ['global-search', debouncedQ],
    enabled: open && debouncedQ.length >= 2,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<SearchResponse>('/search', { params: { q: debouncedQ }, signal })).data,
  });

  const isPendingDebounce = open && canSearchData && debouncedQ !== trimmedQ;
  const isSearchingData = isPendingDebounce || (canSearchData && searchQuery.isFetching);
  const isSearchError = canSearchData && !isSearchingData && searchQuery.isError;

  const groups = useMemo<PaletteGroup[]>(() => {
    const result: PaletteGroup[] = [];
    if (filteredPages.length > 0) {
      result.push({ key: 'page', label: 'Chức năng', rows: filteredPages });
    }
    if (canSearchData && !searchQuery.isError && searchQuery.data?.groups?.length) {
      for (const g of searchQuery.data.groups) {
        if (!g.items.length) continue;
        const GroupIcon = GROUP_ICONS[g.key] ?? FileText;
        result.push({
          key: g.key,
          label: g.label,
          rows: g.items.map<DataItem>((hit) => ({
            type: 'data',
            uid: `${g.key}:${hit.id}`,
            kind: g.key,
            path: hit.path,
            code: hit.code,
            name: hit.name,
            subLine: formatSubLine(hit.sub, hit.date),
            Icon: GroupIcon,
          })),
        });
      }
    }
    return result;
  }, [filteredPages, canSearchData, searchQuery.isError, searchQuery.data]);

  const flatRows = useMemo<PaletteRow[]>(
    () => groups.flatMap((g) => g.rows),
    [groups],
  );

  // Giữ đúng dòng người dùng đang chọn theo uid khi kết quả API về sau, tránh nhảy dòng.
  const activeIndex = useMemo(() => {
    if (flatRows.length === 0) return -1;
    if (selectedKey !== null) {
      const idx = flatRows.findIndex((r) => r.uid === selectedKey);
      if (idx !== -1) return idx;
    }
    return 0;
  }, [flatRows, selectedKey]);

  const activeUid = activeIndex >= 0 ? flatRows[activeIndex].uid : null;

  useEffect(() => {
    if (!navByKeyboardRef.current || !activeUid) return;
    navByKeyboardRef.current = false;
    itemRefs.current.get(activeUid)?.scrollIntoView({ block: 'nearest' });
  }, [activeUid]);

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Escape') {
      setPressedKey(e.key);
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatRows.length === 0) return;
      const next = (activeIndex + 1) % flatRows.length;
      navByKeyboardRef.current = true;
      setSelectedKey(flatRows[next].uid);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatRows.length === 0) return;
      const prev = (activeIndex - 1 + flatRows.length) % flatRows.length;
      navByKeyboardRef.current = true;
      setSelectedKey(flatRows[prev].uid);
    } else if (e.key === 'Enter' && activeIndex >= 0 && flatRows[activeIndex]) {
      e.preventDefault();
      // Kết quả đang hiện có thể của từ khoá trước: chờ kết quả mới, không mở nhầm chứng từ
      if (flatRows[activeIndex].type === 'data' && isSearchingData) return;
      go(flatRows[activeIndex].path);
    }
  };

  const onKeyUp = () => {
    setPressedKey(null);
  };

  const showEmpty = flatRows.length === 0 && !isSearchingData && !isSearchError;

  const renderRow = (row: PaletteRow) => {
    const active = row.uid === activeUid;
    return (
      <button
        key={row.uid}
        ref={(el) => {
          if (el) itemRefs.current.set(row.uid, el);
          else itemRefs.current.delete(row.uid);
        }}
        type="button"
        role="option"
        aria-selected={active}
        className="miho-palette-item"
        data-kind={row.kind}
        data-active={active ? 'true' : 'false'}
        onClick={() => go(row.path)}
        onMouseEnter={() => setSelectedKey(row.uid)}
      >
        {active && (
          <motion.span
            layoutId="palette-active-pill"
            transition={reduced ? { duration: 0 } : MOTION_SPRING.highlight}
            className="miho-palette-active-pill"
          />
        )}
        {row.type === 'page' ? (
          <>
            <span className="miho-palette-item-main">
              <span className="miho-palette-item-icon" aria-hidden="true">
                <row.Icon size={18} weight={active ? 'fill' : 'regular'} />
              </span>
              <span className="miho-palette-item-label">{row.label}</span>
            </span>
            <Tag className="miho-palette-tag">{row.moduleLabel}</Tag>
          </>
        ) : (
          <span className="miho-palette-item-main">
            <span className="miho-palette-item-icon" aria-hidden="true">
              <row.Icon size={18} weight={active ? 'fill' : 'regular'} />
            </span>
            <span className="miho-palette-item-body">
              <span className="miho-palette-item-primary">
                <span className="miho-palette-item-code tabular-nums">{row.code}</span>
                {row.name && <span className="miho-palette-item-name">{row.name}</span>}
              </span>
              {row.subLine && (
                <span className="miho-palette-item-sub tabular-nums">{row.subLine}</span>
              )}
            </span>
          </span>
        )}
      </button>
    );
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={540}
      destroyOnHidden
      className="miho-palette-modal"
    >
      <div onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
        <Input
          ref={inputRef}
          autoFocus
          size="large"
          prefix={<MagnifyingGlass className="miho-palette-search-icon" aria-hidden="true" />}
          placeholder="Tìm chức năng, khách hàng, sản phẩm, số phiếu, SĐT…"
          aria-label="Tìm nhanh"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSelectedKey(null);
          }}
          allowClear
          className="miho-palette-search"
        />
        <div className="miho-palette-list" role="listbox" aria-label="Kết quả tìm kiếm">
          <AnimatePresence mode="wait" initial={false}>
            {!showEmpty ? (
              <motion.div
                key="results"
                className="miho-palette-results"
                initial={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
                transition={reduced ? { duration: 0 } : MOTION_TRANSITION.blurSwap}
              >
                {hasQuery
                  ? groups.map((g) => {
                      const headingId = `${idPrefix}-group-${g.key}`;
                      return (
                        <div key={g.key} className="miho-palette-group" role="group" aria-labelledby={headingId}>
                          <div id={headingId} className="miho-palette-group-title" role="presentation">
                            {g.label}
                          </div>
                          {g.rows.map(renderRow)}
                        </div>
                      );
                    })
                  : flatRows.map(renderRow)}
                {isSearchingData && (
                  <div className="miho-palette-status" role="status" aria-live="polite">
                    <span className="miho-palette-spinner" aria-hidden="true">
                      <CircleNotch size={16} weight="regular" />
                    </span>
                    <span>Đang tìm dữ liệu…</span>
                  </div>
                )}
                {isSearchError && (
                  <button
                    type="button"
                    className="miho-palette-status miho-palette-status--error"
                    onClick={() => void searchQuery.refetch()}
                  >
                    <WarningCircle size={16} weight="regular" aria-hidden="true" />
                    <span>Không tìm được dữ liệu, thử lại</span>
                  </button>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                initial={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(4px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(4px)' }}
                transition={reduced ? { duration: 0 } : MOTION_TRANSITION.blurSwap}
              >
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy kết quả phù hợp" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="miho-palette-footer">
          <div className="miho-palette-hints">
            <span className="miho-palette-hint">
              <kbd className="miho-palette-kbd" data-pressed={pressedKey === 'ArrowUp' ? 'true' : 'false'}>↑</kbd>
              <kbd className="miho-palette-kbd" data-pressed={pressedKey === 'ArrowDown' ? 'true' : 'false'}>↓</kbd>
              <span>di chuyển</span>
            </span>
            <span className="miho-palette-hint">
              <kbd className="miho-palette-kbd" data-pressed={pressedKey === 'Enter' ? 'true' : 'false'}>↵</kbd>
              <span>mở</span>
            </span>
            <span className="miho-palette-hint">
              <kbd className="miho-palette-kbd" data-pressed={pressedKey === 'Escape' ? 'true' : 'false'}>Esc</kbd>
              <span>đóng</span>
            </span>
          </div>
          <span className="miho-palette-hint">
            <kbd className="miho-palette-kbd">{isMac ? '⌘' : 'Ctrl'}</kbd>
            <kbd className="miho-palette-kbd">K</kbd>
          </span>
        </div>
      </div>
    </Modal>
  );
}
