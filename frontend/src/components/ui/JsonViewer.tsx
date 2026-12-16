import { useMemo, useState } from 'react';
import { App, Button, Input, Tooltip } from 'antd';
import { CaretDown, CaretRight, Copy, MagnifyingGlass } from '@phosphor-icons/react';

export interface JsonViewerProps {
  data: unknown;
  title?: string;
  defaultExpandDepth?: number;
}

function matchesQuery(val: unknown, key: string, q: string): boolean {
  if (!q) return true;
  if (key.toLowerCase().includes(q)) return true;
  if (val === null || val === undefined) return 'null'.includes(q);
  if (typeof val !== 'object') return String(val).toLowerCase().includes(q);
  if (Array.isArray(val)) return val.some((v, idx) => matchesQuery(v, String(idx), q));
  return Object.entries(val as Record<string, unknown>).some(([k, v]) => matchesQuery(v, k, q));
}

function JsonNode({
  name,
  value,
  depth,
  defaultExpandDepth,
  query,
}: {
  name?: string;
  value: unknown;
  depth: number;
  defaultExpandDepth: number;
  query: string;
}) {
  const isObj = value !== null && typeof value === 'object';
  const entries = useMemo(() => {
    if (!isObj) return [];
    if (Array.isArray(value)) return value.map((v, idx) => [String(idx), v] as const);
    return Object.entries(value as Record<string, unknown>);
  }, [isObj, value]);

  const [expanded, setExpanded] = useState(depth < defaultExpandDepth);
  const isOpen = query ? true : expanded;

  if (query && !matchesQuery(value, name ?? '', query)) return null;

  if (!isObj) {
    const valClass =
      value === null || value === undefined
        ? 'miho-json-null'
        : typeof value === 'number'
          ? 'miho-json-number tabular-nums'
          : typeof value === 'boolean'
            ? 'miho-json-bool'
            : 'miho-json-string';

    return (
      <div className="miho-json-line">
        {name !== undefined && <span className="miho-json-key">{name}: </span>}
        <span className={valClass}>
          {typeof value === 'string' ? `"${value}"` : String(value)}
        </span>
      </div>
    );
  }

  const isArr = Array.isArray(value);
  const summary = isArr ? `[${entries.length}]` : `{${entries.length}}`;

  return (
    <div className="miho-json-branch">
      <button
        type="button"
        className="miho-json-toggle"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={isOpen}
      >
        {isOpen ? <CaretDown size={12} weight="bold" aria-hidden="true" /> : <CaretRight size={12} weight="bold" aria-hidden="true" />}
        {name !== undefined && <span className="miho-json-key">{name}:</span>}
        <span className="miho-json-meta tabular-nums">{summary}</span>
      </button>
      {isOpen && (
        <div className="miho-json-children">
          {entries.length === 0 ? (
            <div className="miho-json-null">(trống)</div>
          ) : (
            entries.map(([k, v]) => (
              <JsonNode
                key={k}
                name={k}
                value={v}
                depth={depth + 1}
                defaultExpandDepth={defaultExpandDepth}
                query={query}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Trình xem cây JSON tương tác (tham chiếu Arc UI JsonViewer, bảng màu Rose Berry):
 * - Tô màu theo kiểu dữ liệu, đóng/mở nhánh, tìm kiếm lọc nhanh key/value và sao chép toàn bộ JSON.
 */
export default function JsonViewer({ data, title, defaultExpandDepth = 2 }: JsonViewerProps) {
  const { message } = App.useApp();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      message.success('Đã sao chép JSON');
    } catch {
      message.error('Không thể sao chép vào clipboard');
    }
  };

  return (
    <div className="miho-json-viewer">
      <div className="miho-json-head">
        <span className="miho-json-title">{title ?? 'Dữ liệu JSON'}</span>
        <div className="miho-json-tools">
          <Input
            size="small"
            allowClear
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm key hoặc giá trị…"
            prefix={<MagnifyingGlass size={13} aria-hidden="true" />}
            className="miho-json-search"
          />
          <Tooltip title="Sao chép JSON">
            <Button size="small" type="text" icon={<Copy size={14} />} onClick={handleCopy} aria-label="Sao chép JSON" />
          </Tooltip>
        </div>
      </div>
      <div className="miho-json-body">
        {data == null ? (
          <span className="miho-json-null">null</span>
        ) : (
          <JsonNode value={data} depth={0} defaultExpandDepth={defaultExpandDepth} query={q} />
        )}
      </div>
    </div>
  );
}
