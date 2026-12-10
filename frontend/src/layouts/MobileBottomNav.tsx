import { useState } from 'react';
import { Drawer } from 'antd';
import { AppstoreOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { defaultPathOf, type NavModule } from './navigation';

/** Thứ tự ưu tiên phân hệ trên thanh Bottom Nav Mobile (tối đa 4 mục + nút Thêm). */
const PREFERRED_IDS = ['dashboard', 'sales', 'inventory', 'finance', 'products', 'partners'];

export default function MobileBottomNav({
  modules,
  activeModuleId,
}: {
  modules: NavModule[];
  activeModuleId?: string;
}) {
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);

  const sorted = [...modules].sort((a, b) => {
    const ia = PREFERRED_IDS.indexOf(a.id);
    const ib = PREFERRED_IDS.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const primary = sorted.slice(0, 4);
  const rest = sorted.slice(4);
  const inRest = rest.some((m) => m.id === activeModuleId);

  const go = (m: NavModule) => {
    setMoreOpen(false);
    navigate(defaultPathOf(m));
  };

  return (
    <>
      <nav className="miho-bottom-nav miho-no-print" aria-label="Điều hướng chính">
        {primary.map((m) => {
          const active = m.id === activeModuleId;
          return (
            <button
              key={m.id}
              type="button"
              className="miho-bottom-nav-btn"
              data-active={active}
              onClick={() => go(m)}
            >
              <span style={{ fontSize: 19 }} aria-hidden="true">
                {m.icon}
              </span>
              <span>{m.label}</span>
            </button>
          );
        })}
        {rest.length > 0 && (
          <button
            type="button"
            className="miho-bottom-nav-btn"
            data-active={inRest || moreOpen}
            onClick={() => setMoreOpen(true)}
          >
            <span style={{ fontSize: 19 }} aria-hidden="true">
              <AppstoreOutlined />
            </span>
            <span>Thêm</span>
          </button>
        )}
      </nav>

      <Drawer
        placement="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        height="auto"
        closable={false}
        styles={{
          wrapper: { height: 'auto', maxHeight: '75dvh' },
          content: { background: 'var(--bg-surface)' },
          body: { padding: '10px 16px calc(28px + env(safe-area-inset-bottom, 0px))' },
        }}
      >
        <div className="miho-sheet-handle" />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 10,
            marginTop: 12,
          }}
        >
          {rest.map((m) => {
            const active = m.id === activeModuleId;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => go(m)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  minHeight: 74,
                  padding: 10,
                  borderRadius: 'var(--radius-md)',
                  border: `1px solid ${active ? 'var(--color-primary)' : 'var(--border-subtle)'}`,
                  background: active ? 'var(--color-primary-soft)' : 'var(--bg-subtle)',
                  color: active ? 'var(--color-primary)' : 'var(--text-primary)',
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                <span style={{ fontSize: 20 }} aria-hidden="true">
                  {m.icon}
                </span>
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </Drawer>
    </>
  );
}
