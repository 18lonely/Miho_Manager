import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Empty, Input, Modal, Tag, type InputRef } from 'antd';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import type { NavModule } from '@/layouts/navigation';
import { defaultPathOf } from '@/layouts/navigation';
import { useShouldReduceMotion } from '@/motion/MotionProvider';
import { MOTION_SPRING, MOTION_TRANSITION } from '@/motion/tokens';

interface PaletteItem {
  path: string;
  label: string;
  moduleLabel: string;
  Icon: NavModule['Icon'];
  haystack: string;
}

function normalize(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

const subscribeNoop = () => () => {};
function getIsMacSnapshot() {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}
function getIsMacServerSnapshot() {
  return false;
}

/** Tìm nhanh toàn cục (Ctrl+K / ⌘K) để nhảy thẳng tới bất kỳ Phân hệ / Tab nào được cấp quyền. */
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
  const isMac = useSyncExternalStore(subscribeNoop, getIsMacSnapshot, getIsMacServerSnapshot);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(0);
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const inputRef = useRef<InputRef>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    for (const m of modules) {
      if (m.tabs.length === 0) {
        list.push({
          path: defaultPathOf(m),
          label: m.label,
          moduleLabel: 'Trang chủ',
          Icon: m.Icon,
          haystack: normalize(`${m.label} tong quan dashboard`),
        });
      } else {
        for (const t of m.tabs) {
          list.push({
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

  const filtered = useMemo(() => {
    const nq = normalize(q.trim());
    if (!nq) return items;
    return items.filter((it) => it.haystack.includes(nq));
  }, [items, q]);

  useEffect(() => {
    if (open) {
      setQ('');
      setSelected(0);
      setPressedKey(null);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus({ cursor: 'all' });
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    setSelected(0);
  }, [q]);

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
      setSelected((s) => (filtered.length ? (s + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => (filtered.length ? (s - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[selected]) {
      e.preventDefault();
      go(filtered[selected].path);
    }
  };

  const onKeyUp = () => {
    setPressedKey(null);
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
          placeholder="Tìm nhanh chức năng (vd: đơn bán, phiếu thu, kiểm kê…)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          allowClear
          className="miho-palette-search"
        />
        <div className="miho-palette-list">
          <AnimatePresence mode="wait" initial={false}>
            {filtered.length ? (
              <motion.div
                key="results"
                initial={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(3px)' }}
                transition={reduced ? { duration: 0 } : MOTION_TRANSITION.blurSwap}
              >
                {filtered.map((it, idx) => {
                  const active = idx === selected;
                  return (
                    <button
                      key={it.path}
                      type="button"
                      className="miho-palette-item"
                      data-active={active ? 'true' : 'false'}
                      onClick={() => go(it.path)}
                      onMouseEnter={() => setSelected(idx)}
                    >
                      {active && (
                        <motion.span
                          layoutId="palette-active-pill"
                          transition={MOTION_SPRING.highlight}
                          className="miho-palette-active-pill"
                        />
                      )}
                      <span className="miho-palette-item-main">
                        <span aria-hidden="true">
                          <it.Icon size={18} weight={active ? 'fill' : 'regular'} />
                        </span>
                        <span>{it.label}</span>
                      </span>
                      <Tag className="miho-palette-tag">{it.moduleLabel}</Tag>
                    </button>
                  );
                })}
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                initial={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(4px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, filter: 'blur(4px)' }}
                transition={reduced ? { duration: 0 } : MOTION_TRANSITION.blurSwap}
              >
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy chức năng phù hợp" />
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
