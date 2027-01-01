import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  App, Button, Dropdown, Input, InputNumber, Popconfirm, Segmented, Select, Spin, Switch, Tag, Tooltip, Typography,
  type MenuProps,
} from 'antd';
import {
  ArrowCounterClockwise, ArrowClockwise, ArrowDown, ArrowUp, CaretDown, CaretRight, Copy, DotsSixVertical,
  FloppyDisk, Plus, Printer, Trash,
} from '@phosphor-icons/react';
import { Reorder, useDragControls } from 'motion/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useCompany, useLookups } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import CrudPopup from '@/components/ui/CrudPopup';
import { SELECT_SUFFIX_ICON } from '@/components/common';
import { latestDocument } from '@/print';
import {
  renderDocument, specOf, type Block, type DocSpec, type DocType, type Layout, type PaperSize, type PrintData,
} from '@/print/core';
import { useIsMobile } from '@/theme';
import BlockEditor from './BlockEditor';
import {
  BLOCK_TYPE_LABELS, cloneLayout, cloneSnapshot, createBlock, MAX_BLOCKS, moveItem, PAPER_OPTIONS,
  paperDimensionsPx, validateSnapshot, type EditorSnapshot, type TemplateRow,
} from './helpers';

export type EditorTarget =
  | { kind: 'original'; docType: DocType }
  | { kind: 'template'; row: TemplateRow };

interface TemplateEditorPopupProps {
  target: EditorTarget | null;
  onClose: () => void;
  onSaved: (updated: TemplateRow) => void;
  onRequestCopyOriginal: (spec: DocSpec) => void;
}

interface History {
  past: EditorSnapshot[];
  present: EditorSnapshot | null;
  future: EditorSnapshot[];
}

const EMPTY_HISTORY: History = { past: [], present: null, future: [] };
const MAX_HISTORY = 50;
const TYPING_COALESCE_MS = 500;
const PREVIEW_DEBOUNCE_MS = 150;

function SortableBlockItem({
  block,
  index,
  total,
  expanded,
  readOnly,
  spec,
  validVarKeys,
  onToggleExpand,
  onToggleVisible,
  onMove,
  onDelete,
  onChange,
}: {
  block: Block;
  index: number;
  total: number;
  expanded: boolean;
  readOnly: boolean;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  onToggleExpand: () => void;
  onToggleVisible: (visible: boolean) => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
  onChange: (next: Block, groupKey?: string) => void;
}) {
  const dragControls = useDragControls();
  const typeLabel = BLOCK_TYPE_LABELS[block.type];

  return (
    <Reorder.Item
      value={block}
      dragListener={false}
      dragControls={dragControls}
      className={`miho-pt-block ${expanded ? 'miho-pt-block--open' : ''} ${!block.visible ? 'miho-pt-block--hidden' : ''}`}
    >
      <div className="miho-pt-block-head">
        {!readOnly && (
          <button
            type="button"
            className="miho-pt-drag-handle"
            aria-label={`Kéo để đổi thứ tự khối ${block.name || typeLabel}`}
            onPointerDown={(e) => dragControls.start(e)}
          >
            <DotsSixVertical size={16} weight="bold" aria-hidden="true" />
          </button>
        )}

        <Switch
          size="small"
          disabled={readOnly}
          checked={block.visible}
          aria-label={`Hiện hoặc ẩn khối ${block.name || typeLabel}`}
          onChange={onToggleVisible}
        />

        <button
          type="button"
          className="miho-pt-block-trigger"
          aria-expanded={expanded}
          onClick={onToggleExpand}
        >
          <span className="miho-pt-block-caret" aria-hidden="true">
            {expanded ? <CaretDown size={14} weight="bold" /> : <CaretRight size={14} weight="bold" />}
          </span>
          <span className="miho-pt-block-name">{block.name || typeLabel}</span>
          <Tag className="miho-pt-block-tag">{typeLabel}</Tag>
        </button>

        {!readOnly && (
          <div className="miho-pt-icon-actions">
            <Tooltip title="Đưa lên">
              <Button
                size="small"
                type="text"
                icon={<ArrowUp size={14} />}
                aria-label={`Đưa khối ${block.name || typeLabel} lên`}
                disabled={index === 0}
                onClick={() => onMove(-1)}
              />
            </Tooltip>
            <Tooltip title="Đưa xuống">
              <Button
                size="small"
                type="text"
                icon={<ArrowDown size={14} />}
                aria-label={`Đưa khối ${block.name || typeLabel} xuống`}
                disabled={index === total - 1}
                onClick={() => onMove(1)}
              />
            </Tooltip>
            <Tooltip title={total <= 1 ? 'Mẫu in cần ít nhất 1 khối' : 'Xoá khối'}>
              <Button
                size="small"
                type="text"
                danger
                icon={<Trash size={14} />}
                aria-label={`Xoá khối ${block.name || typeLabel}`}
                disabled={total <= 1}
                onClick={onDelete}
              />
            </Tooltip>
          </div>
        )}
      </div>

      {expanded && (
        <BlockEditor
          block={block}
          spec={spec}
          validVarKeys={validVarKeys}
          readOnly={readOnly}
          onChange={onChange}
        />
      )}
    </Reorder.Item>
  );
}

/** Màn 2: Soạn mẫu in (cột trái xếp khối, cột phải xem trước iframe đúng tỷ lệ khổ giấy). */
export default function TemplateEditorPopup({
  target,
  onClose,
  onSaved,
  onRequestCopyOriginal,
}: TemplateEditorPopupProps) {
  const isMobile = useIsMobile();
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data: company } = useCompany();
  const { data: lookups } = useLookups();

  const isOriginal = target?.kind === 'original';
  const row = target?.kind === 'template' ? target.row : null;
  const docType = target ? (target.kind === 'original' ? target.docType : target.row.doc_type) : null;
  const spec = useMemo(() => (docType ? specOf(docType) : null), [docType]);
  const readOnly = isOriginal || !can('admin.print_template.update');
  const canCreate = can('admin.print_template.create');

  const initialSnapshot = useMemo<EditorSnapshot | null>(() => {
    if (!target || !spec) return null;
    if (target.kind === 'original') {
      return { name: 'Mẫu gốc', paper_size: spec.paper, layout: cloneLayout(spec.layout) };
    }
    return { name: target.row.name, paper_size: target.row.paper_size, layout: cloneLayout(target.row.layout) };
  }, [target, spec]);

  const [{ past, present, future }, setHistory] = useState<History>(EMPTY_HISTORY);
  const [baselineJson, setBaselineJson] = useState('');
  const [version, setVersion] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'layout' | 'preview'>('layout');

  // Dữ liệu xem trước: mẫu hoặc chứng từ gần nhất.
  const [dataSource, setDataSource] = useState<'sample' | 'latest'>('sample');
  const [latestCache, setLatestCache] = useState<{ type: DocType; data: PrintData } | null>(null);
  const [loadingLatest, setLoadingLatest] = useState(false);

  // Ghi nhận nhóm thao tác gần nhất để gộp undo khi gõ chữ liên tiếp.
  const lastEditRef = useRef<{ groupKey?: string; at: number }>({ at: 0 });

  // Khởi tạo lại trạng thái mỗi khi mở một mẫu khác (không reset lại khối đang mở khi chỉ vừa Lưu cùng mẫu).
  const targetIdentity = target
    ? (target.kind === 'original' ? `orig:${target.docType}` : `tpl:${target.row.id}`)
    : '';

  useEffect(() => {
    if (!initialSnapshot || !target) {
      setHistory(EMPTY_HISTORY);
      setDebouncedPreview(null);
      setBaselineJson('');
      setExpandedId(null);
      return;
    }
    const snap = cloneSnapshot(initialSnapshot);
    setHistory({ past: [], present: snap, future: [] });
    setDebouncedPreview(snap);
    setBaselineJson(JSON.stringify(snap));
    setVersion(target.kind === 'template' ? target.row.version : 0);
    setExpandedId(snap.layout.blocks[0]?.id ?? null);
    setMobileTab('layout');
    setDataSource('sample');
    setLatestCache((prev) => (prev?.type === docType ? prev : null));
    lastEditRef.current = { at: 0 };
  }, [targetIdentity]);

  // Debounce xem trước tối đa 150ms (trong giới hạn 200ms).
  const [debouncedPreview, setDebouncedPreview] = useState<EditorSnapshot | null>(null);
  useEffect(() => {
    if (!present) {
      setDebouncedPreview(null);
      return;
    }
    if (!debouncedPreview) {
      setDebouncedPreview(present);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedPreview(present), PREVIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [present]);

  // Đo bề rộng khung xem trước để thu phóng tờ giấy đúng tỷ lệ mm thật.
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(0);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setStageWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [target !== null, mobileTab, isMobile]);

  const validVarKeys = useMemo(() => new Set((spec?.vars ?? []).map(([k]) => k)), [spec]);

  /** Một thao tác sửa; `groupKey` gộp các lần gõ / kéo liên tiếp thành một bước hoàn tác. */
  const commit = useCallback((updater: (prev: EditorSnapshot) => EditorSnapshot, groupKey?: string) => {
    const now = Date.now();
    const last = lastEditRef.current;
    const coalesce = groupKey !== undefined && last.groupKey === groupKey && now - last.at < TYPING_COALESCE_MS;
    lastEditRef.current = { groupKey, at: now };
    setHistory((h) => (h.present ? {
      past: coalesce ? h.past : [...h.past.slice(-(MAX_HISTORY - 1)), h.present],
      present: updater(h.present),
      future: [],
    } : h));
  }, []);

  const handleUndo = useCallback(() => {
    lastEditRef.current = { at: 0 };
    setHistory((h) => (h.present && h.past.length ? {
      past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future],
    } : h));
  }, []);

  const handleRedo = useCallback(() => {
    lastEditRef.current = { at: 0 };
    setHistory((h) => (h.present && h.future.length ? {
      past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1),
    } : h));
  }, []);

  const handleResetToOriginal = useCallback(() => {
    if (!spec) return;
    commit((prev) => ({
      ...prev,
      paper_size: spec.paper,
      layout: cloneLayout(spec.layout),
    }));
    setExpandedId(spec.layout.blocks[0]?.id ?? null);
    void message.info('Đã khôi phục bố cục về Mẫu gốc (bấm Lưu để áp dụng)');
  }, [spec, commit, message]);

  const activeData = useMemo<PrintData | null>(() => {
    if (!spec) return null;
    if (dataSource === 'latest' && latestCache?.type === spec.type) return latestCache.data;
    return spec.sample;
  }, [spec, dataSource, latestCache]);

  const previewHtml = useMemo(() => {
    if (!debouncedPreview || !activeData) return '';
    return renderDocument(debouncedPreview.layout, debouncedPreview.paper_size, activeData, company, false);
  }, [debouncedPreview, activeData, company]);

  const handleSwitchDataSource = async (next: 'sample' | 'latest') => {
    if (next === 'sample' || !spec) {
      setDataSource('sample');
      return;
    }
    if (latestCache?.type === spec.type) {
      setDataSource('latest');
      return;
    }
    setLoadingLatest(true);
    try {
      const reasonType = spec.type === 'STOCK_RECEIPT' ? 'STOCK_IN_REASON' : 'STOCK_OUT_REASON';
      const reasonName = (id: number | null, doc: string) => (
        lookups?.[reasonType]?.find((x) => x.id === id)
        ?? lookups?.STOCK_DOC_TYPE?.find((x) => x.code === doc)
      )?.name ?? '';
      const doc = await latestDocument(spec.type, reasonName);
      if (!doc) {
        void message.info('Chưa có chứng từ nào của loại phiếu này, đang hiển thị dữ liệu mẫu');
        setDataSource('sample');
        return;
      }
      setLatestCache({ type: spec.type, data: doc });
      setDataSource('latest');
    } catch (e) {
      void message.warning(`${problemOf(e).title || 'Không tải được chứng từ gần nhất'} — đang hiển thị dữ liệu mẫu`);
      setDataSource('sample');
    } finally {
      setLoadingLatest(false);
    }
  };

  const handleTestPrint = () => {
    if (!present || !activeData) return;
    const w = window.open('', '_blank');
    if (!w) {
      void message.error('Trình duyệt đang chặn cửa sổ in, hãy cho phép mở cửa sổ mới rồi thử lại');
      return;
    }
    w.document.write(renderDocument(present.layout, present.paper_size, activeData, company, true));
    w.document.close();
  };

  const saveMutation = useMutation({
    mutationFn: async (snap: EditorSnapshot) => {
      if (!row) throw new Error('Không tìm thấy mẫu in');
      const res = await api.put<TemplateRow>(`/print-templates/${row.id}`, {
        doc_type: row.doc_type,
        name: snap.name.trim(),
        paper_size: snap.paper_size,
        layout: snap.layout,
        version,
      });
      return res.data;
    },
    onSuccess: (updated) => {
      const nextSnap: EditorSnapshot = {
        name: updated.name,
        paper_size: updated.paper_size,
        layout: cloneLayout(updated.layout),
      };
      setHistory((h) => ({ ...h, present: nextSnap }));
      setVersion(updated.version);
      setBaselineJson(JSON.stringify(nextSnap));
      void qc.invalidateQueries({ queryKey: ['print-templates'] });
      onSaved(updated);
      void message.success('Đã lưu mẫu in');
    },
    onError: (e) => {
      const p = problemOf(e);
      const firstFieldErr = p.errors ? Object.values(p.errors).flat()[0] : undefined;
      void message.error(firstFieldErr ?? p.title);
    },
  });

  const handleSave = () => {
    if (!present) return;
    const err = validateSnapshot(present);
    if (err) {
      void message.error(err);
      return;
    }
    saveMutation.mutate(present);
  };

  const isDirty = useMemo(() => {
    if (readOnly || !present || !baselineJson) return false;
    return JSON.stringify(present) !== baselineJson;
  }, [readOnly, present, baselineJson]);

  const addBlockMenu = useMemo<MenuProps>(() => {
    if (!spec || !present) return { items: [] };
    const types: Block['type'][] = [
      'text',
      'fields',
      'divider',
      'sign',
      'company',
      ...(spec.columns.length > 0 ? (['lines'] as const) : []),
      ...(spec.totals.length > 0 ? (['totals'] as const) : []),
    ];
    return {
      items: types.map((t) => ({ key: t, label: BLOCK_TYPE_LABELS[t] })),
      onClick: ({ key }) => {
        const blockType = key as Block['type'];
        if (present.layout.blocks.length >= MAX_BLOCKS) return;
        const b = createBlock(blockType, spec, present.layout.blocks.map((x) => x.id));
        commit((prev) => ({ ...prev, layout: { ...prev.layout, blocks: [...prev.layout.blocks, b] } }));
        setExpandedId(b.id);
      },
    };
  }, [spec, present, commit]);

  // Tính kích thước và hệ số thu phóng tờ giấy xem trước qua CSS custom properties.
  const paperVars = useMemo<CSSProperties>(() => {
    if (!present) return {};
    const { width, height, isReceipt } = paperDimensionsPx(present.paper_size, present.layout.orientation);
    const available = Math.max(240, stageWidth - 32);
    const scale = Math.min(1, available / width);
    const scaledW = Math.round(width * scale);
    const scaledH = Math.round(height * scale);
    return {
      '--miho-pt-paper-w': `${width}px`,
      '--miho-pt-paper-h': `${height}px`,
      '--miho-pt-scale': String(scale),
      '--miho-pt-frame-w': `${scaledW}px`,
      '--miho-pt-frame-h': `${isReceipt ? Math.max(420, scaledH) : scaledH}px`,
    } as CSSProperties;
  }, [present?.paper_size, present?.layout.orientation, stageWidth]);

  const title = !spec
    ? ''
    : isOriginal
      ? `${spec.label} — Mẫu gốc (chỉ xem)`
      : readOnly
        ? `${spec.label} — ${row?.name ?? ''} (chỉ xem)`
        : `Soạn mẫu in — ${spec.label}`;

  const footer = (
    <div className="miho-pt-footer">
      <div className="miho-pt-footer-left">
        {!readOnly && (
          <>
            <Tooltip title="Hoàn tác">
              <Button
                icon={<ArrowCounterClockwise size={16} />}
                aria-label="Hoàn tác"
                disabled={past.length === 0 || saveMutation.isPending}
                onClick={handleUndo}
              >
                {!isMobile && 'Hoàn tác'}
              </Button>
            </Tooltip>
            <Tooltip title="Làm lại">
              <Button
                icon={<ArrowClockwise size={16} />}
                aria-label="Làm lại"
                disabled={future.length === 0 || saveMutation.isPending}
                onClick={handleRedo}
              >
                {!isMobile && 'Làm lại'}
              </Button>
            </Tooltip>
            <Popconfirm
              title="Khôi phục bố cục về Mẫu gốc?"
              description="Các thay đổi hiện tại sẽ được thay bằng Mẫu gốc (bạn vẫn có thể Hoàn tác)."
              okText="Khôi phục"
              cancelText="Không"
              onConfirm={handleResetToOriginal}
            >
              <Button disabled={saveMutation.isPending}>Khôi phục mẫu gốc</Button>
            </Popconfirm>
          </>
        )}
      </div>

      <div className="miho-pt-footer-right">
        <Button icon={<Printer size={16} />} onClick={handleTestPrint} disabled={!present || !activeData}>
          In thử
        </Button>
        {isOriginal && canCreate && spec && (
          <Button
            type="primary"
            icon={<Copy size={16} />}
            onClick={() => onRequestCopyOriginal(spec)}
          >
            Sao chép thành mẫu mới
          </Button>
        )}
        {!readOnly && (
          <Button
            type="primary"
            icon={<FloppyDisk size={16} />}
            loading={saveMutation.isPending}
            onClick={handleSave}
          >
            Lưu
          </Button>
        )}
      </div>
    </div>
  );

  const settingsBar = present && (
    <div className="miho-pt-settings">
      <div className="miho-pt-setting-field miho-pt-setting-field--name">
        <span className="miho-pt-field-label">Tên mẫu</span>
        <Input
          maxLength={255}
          disabled={readOnly}
          value={present.name}
          placeholder="Nhập tên mẫu in"
          status={!readOnly && !present.name.trim() ? 'error' : undefined}
          onChange={(e) => commit((p) => ({ ...p, name: e.target.value }), 'meta:name')}
        />
      </div>

      <div className="miho-pt-setting-field">
        <span className="miho-pt-field-label">Khổ giấy</span>
        <Select<PaperSize>
          disabled={readOnly}
          value={present.paper_size}
          suffixIcon={SELECT_SUFFIX_ICON}
          options={PAPER_OPTIONS}
          className="miho-w-full"
          onChange={(paper_size) => commit((p) => ({ ...p, paper_size }))}
        />
      </div>

      {present.paper_size !== 'K80' && (
        <div className="miho-pt-setting-field">
          <span className="miho-pt-field-label">Hướng giấy</span>
          <Select<Layout['orientation']>
            disabled={readOnly}
            value={present.layout.orientation}
            suffixIcon={SELECT_SUFFIX_ICON}
            options={[
              { value: 'portrait', label: 'Dọc' },
              { value: 'landscape', label: 'Ngang' },
            ]}
            className="miho-w-full"
            onChange={(orientation) => commit((p) => ({ ...p, layout: { ...p.layout, orientation } }))}
          />
        </div>
      )}

      <div className="miho-pt-setting-field">
        <span className="miho-pt-field-label">Kiểu chữ</span>
        <Select<Layout['font']>
          disabled={readOnly}
          value={present.layout.font}
          suffixIcon={SELECT_SUFFIX_ICON}
          options={[
            { value: 'sans', label: 'Không chân' },
            { value: 'serif', label: 'Có chân' },
          ]}
          className="miho-w-full"
          onChange={(font) => commit((p) => ({ ...p, layout: { ...p.layout, font } }))}
        />
      </div>

      <div className="miho-pt-setting-field miho-pt-setting-field--num">
        <span className="miho-pt-field-label">Cỡ chữ (8–24)</span>
        <InputNumber<number>
          min={8}
          max={24}
          precision={0}
          addonAfter="px"
          disabled={readOnly}
          value={present.layout.font_size}
          className="miho-w-full tabular-nums"
          onChange={(v) => commit((p) => ({
            ...p,
            layout: { ...p.layout, font_size: Math.max(8, Math.min(24, Math.trunc(v ?? 13))) },
          }))}
        />
      </div>

      <div className="miho-pt-setting-field miho-pt-setting-field--num">
        <span className="miho-pt-field-label">Lề (0–40)</span>
        <InputNumber<number>
          min={0}
          max={40}
          step={1}
          addonAfter="mm"
          disabled={readOnly}
          value={present.layout.margin}
          className="miho-w-full tabular-nums"
          onChange={(v) => commit((p) => ({
            ...p,
            layout: { ...p.layout, margin: Math.max(0, Math.min(40, v ?? 0)) },
          }))}
        />
      </div>
    </div>
  );

  const blocksPane = present && spec && (
    <div className="miho-pt-left">
      <div className="miho-pt-pane-head">
        <Typography.Text strong>
          Danh sách khối ({present.layout.blocks.length})
        </Typography.Text>
        {!readOnly && (
          <Dropdown
            menu={addBlockMenu}
            trigger={['click']}
            disabled={present.layout.blocks.length >= MAX_BLOCKS}
          >
            <Button size="small" type="primary" ghost icon={<Plus size={14} />}>
              Thêm khối
            </Button>
          </Dropdown>
        )}
      </div>

      <Reorder.Group
        axis="y"
        values={present.layout.blocks}
        onReorder={(blocks) => {
          if (readOnly) return;
          commit((p) => ({ ...p, layout: { ...p.layout, blocks } }), 'reorder');
        }}
        className="miho-pt-block-list"
      >
        {present.layout.blocks.map((block, index) => (
          <SortableBlockItem
            key={block.id}
            block={block}
            index={index}
            total={present.layout.blocks.length}
            expanded={expandedId === block.id}
            readOnly={readOnly}
            spec={spec}
            validVarKeys={validVarKeys}
            onToggleExpand={() => setExpandedId((cur) => (cur === block.id ? null : block.id))}
            onToggleVisible={(visible) => commit((p) => ({
              ...p,
              layout: {
                ...p.layout,
                blocks: p.layout.blocks.map((b) => (b.id === block.id ? { ...b, visible } : b)),
              },
            }))}
            onMove={(delta) => commit((p) => ({
              ...p,
              layout: { ...p.layout, blocks: moveItem(p.layout.blocks, index, index + delta) },
            }))}
            onDelete={() => {
              if (present.layout.blocks.length <= 1) return;
              commit((p) => ({
                ...p,
                layout: { ...p.layout, blocks: p.layout.blocks.filter((b) => b.id !== block.id) },
              }));
              setExpandedId((cur) => (cur === block.id ? null : cur));
            }}
            onChange={(nextBlock, groupKey) => commit((p) => ({
              ...p,
              layout: {
                ...p.layout,
                blocks: p.layout.blocks.map((b) => (b.id === block.id ? nextBlock : b)),
              },
            }), groupKey)}
          />
        ))}
      </Reorder.Group>
    </div>
  );

  const previewPane = present && spec && (
    <div className="miho-pt-right">
      <div className="miho-pt-pane-head">
        <Typography.Text strong>Xem trước</Typography.Text>
        <div className="miho-pt-preview-controls">
          <Segmented
            size="small"
            disabled={loadingLatest}
            value={dataSource}
            options={[
              { value: 'sample', label: 'Dữ liệu mẫu' },
              { value: 'latest', label: 'Chứng từ gần nhất' },
            ]}
            onChange={(v) => void handleSwitchDataSource(v as 'sample' | 'latest')}
          />
        </div>
      </div>

      <div ref={stageRef} className="miho-pt-preview-stage">
        {loadingLatest && (
          <div className="miho-pt-preview-loading">
            <Spin size="small" />
            <span>Đang tải chứng từ gần nhất...</span>
          </div>
        )}
        <div className="miho-pt-paper-frame" style={paperVars}>
          <iframe
            sandbox=""
            srcDoc={previewHtml}
            title="Xem trước mẫu in"
            className="miho-pt-iframe"
          />
        </div>
      </div>
    </div>
  );

  return (
    <CrudPopup
      open={target !== null}
      variant="wide"
      width={1400}
      title={title}
      isDirty={isDirty}
      confirmLoading={saveMutation.isPending}
      onClose={onClose}
      footer={footer}
    >
      {present && spec && (
        <div className="miho-pt-editor">
          {isMobile && (
            <Segmented
              block
              value={mobileTab}
              options={[
                { value: 'layout', label: 'Bố cục' },
                { value: 'preview', label: 'Xem trước' },
              ]}
              onChange={(v) => setMobileTab(v as 'layout' | 'preview')}
            />
          )}

          {(!isMobile || mobileTab === 'layout') && settingsBar}

          {isMobile ? (
            mobileTab === 'layout' ? blocksPane : previewPane
          ) : (
            <div className="miho-pt-split">
              {blocksPane}
              {previewPane}
            </div>
          )}
        </div>
      )}
    </CrudPopup>
  );
}
