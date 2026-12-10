import { useEffect, useMemo, useState } from 'react';
import { Empty, Input, Modal, Tag, Typography } from 'antd';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import type { NavModule } from '@/layouts/navigation';
import { defaultPathOf } from '@/layouts/navigation';
import { MOTION_SPRING } from '@/motion/tokens';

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
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(0);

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

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={540}
      destroyOnHidden
      styles={{ body: { padding: 12 } }}
    >
      <div onKeyDown={onKeyDown}>
        <Input
          autoFocus
          size="large"
          prefix={<MagnifyingGlass style={{ color: 'var(--text-muted)' }} />}
          placeholder="Tìm nhanh chức năng (vd: đơn bán, phiếu thu, kiểm kê…)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          allowClear
          style={{ marginBottom: 10 }}
        />
        <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filtered.length ? (
            filtered.map((it, idx) => {
              const active = idx === selected;
              return (
                <button
                  key={it.path}
                  type="button"
                  onClick={() => go(it.path)}
                  onMouseEnter={() => setSelected(idx)}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    minHeight: 44,
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    background: 'transparent',
                    color: active ? 'var(--color-primary)' : 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%',
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId="palette-active-pill"
                      transition={MOTION_SPRING.highlight}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--color-primary-soft)',
                        zIndex: 0,
                      }}
                    />
                  )}
                  <span style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 10, fontWeight: active ? 600 : 500 }}>
                    <span aria-hidden="true">
                      <it.Icon size={18} weight={active ? 'fill' : 'regular'} />
                    </span>
                    <span>{it.label}</span>
                  </span>
                  <Tag style={{ position: 'relative', zIndex: 1, marginInlineEnd: 0 }}>{it.moduleLabel}</Tag>
                </button>
              );
            })
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy chức năng phù hợp" />
          )}
        </div>
        <div
          style={{
            marginTop: 8,
            paddingTop: 8,
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            ↑ ↓ di chuyển · Enter mở · Esc đóng
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Ctrl+K / ⌘K
          </Typography.Text>
        </div>
      </div>
    </Modal>
  );
}
