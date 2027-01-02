import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  App,
  Badge,
  Button,
  Checkbox,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Popover,
  Select,
  Spin,
  Tooltip,
} from 'antd';
import {
  BookmarkSimple,
  CaretDown,
  FloppyDisk,
  Funnel,
  PencilSimple,
  Plus,
  Star,
  Trash,
  X,
} from '@phosphor-icons/react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { optionsUrl, type OptionItem } from '@/api/hooks';
import {
  DATE_SUFFIX_ICON,
  RefSelect,
  SELECT_SUFFIX_ICON,
  applyFormErrors,
  fmtNumber,
} from '@/components/common';
import type { TableSettings } from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import { FilterBarChipsContext } from '@/components/ui/FilterBar';
import { useListFilterMeta, type FieldKind, type FilterField } from './useListFilterMeta';
import './filters.css';

export type { FieldKind, FilterField };

export interface Condition {
  field: string;
  op: string;
  value?: unknown;
}

export type SavedRange = { last_days: number } | { from: string; to: string } | null;

export interface SavedViewFilters {
  basic?: Record<string, unknown>;
  range?: SavedRange;
  conditions?: Condition[];
  sort?: string;
}

export interface SavedView {
  id: number;
  name: string;
  mine: boolean;
  owner_name: string;
  is_default: boolean;
  can_delete: boolean;
  role_ids: number[];
  filters: SavedViewFilters;
  columns: TableSettings | null;
}

interface SavedViewsRes {
  can_share: boolean;
  items: SavedView[];
}

export interface FilterValue {
  basic: Record<string, unknown>;
  range?: [Dayjs, Dayjs] | null;
  conditions: Condition[];
  sort?: string;
}

export interface ListFilterToolsProps {
  module: string;
  tableKey: string;
  value: FilterValue;
  onApply: (v: FilterValue) => void;
}

interface DraftRow {
  uid: string;
  field: string;
  op: string;
  value?: unknown;
  error?: string;
}

interface SaveFormValues {
  name: string;
  is_default: boolean;
  include_columns: boolean;
  update_filters?: boolean;
  role_ids?: number[];
}

const DATE_FMT = 'YYYY-MM-DD';
const MAX_CONDITIONS = 20;
const MAX_VALUES = 50;
/** Giới hạn của máy chủ, tính theo byte UTF-8 (chữ có dấu chiếm 2–3 byte). */
const MAX_JSON_LEN = 2000;

const DATE_PRESETS: { value: string; label: string }[] = [
  { value: 'today', label: 'Hôm nay' },
  { value: 'yesterday', label: 'Hôm qua' },
  { value: 'this_week', label: 'Tuần này' },
  { value: 'this_month', label: 'Tháng này' },
  { value: 'last_month', label: 'Tháng trước' },
  { value: 'this_quarter', label: 'Quý này' },
  { value: 'this_year', label: 'Năm nay' },
  { value: 'last_7', label: '7 ngày qua' },
  { value: 'last_30', label: '30 ngày qua' },
  { value: 'last_90', label: '90 ngày qua' },
  { value: 'next_7', label: '7 ngày tới' },
  { value: 'before_today', label: 'Trước hôm nay (quá hạn)' },
];

const DATE_PRESET_MAP = new Map(DATE_PRESETS.map((p) => [p.value, p.label]));

const OPS_BY_KIND: Record<FieldKind, { value: string; label: string }[]> = {
  text: [
    { value: 'contains', label: 'chứa' },
    { value: 'eq', label: 'bằng' },
  ],
  number: [
    { value: 'between', label: 'trong khoảng' },
    { value: 'eq', label: 'bằng' },
  ],
  date: [
    { value: 'preset', label: 'mốc thời gian' },
    { value: 'between', label: 'trong khoảng' },
  ],
  bool: [{ value: 'eq', label: 'là' }],
  option: [
    { value: 'in', label: 'thuộc' },
    { value: 'not_in', label: 'không thuộc' },
  ],
  ref: [
    { value: 'in', label: 'thuộc' },
    { value: 'not_in', label: 'không thuộc' },
  ],
};

const NULLABLE_OPS = [
  { value: 'empty', label: 'để trống' },
  { value: 'not_empty', label: 'có giá trị' },
];

const BOOL_OPTIONS: { value: boolean; label: string }[] = [
  { value: true, label: 'Có' },
  { value: false, label: 'Không' },
];

const EMPTY_FIELDS: FilterField[] = [];
const EMPTY_VIEWS: SavedView[] = [];

function opsForField(field: FilterField | undefined): { value: string; label: string }[] {
  if (!field) return [];
  const base = OPS_BY_KIND[field.kind] ?? [];
  return field.nullable ? [...base, ...NULLABLE_OPS] : base;
}

function defaultValueFor(field: FilterField | undefined, op: string): unknown {
  if (!field || op === 'empty' || op === 'not_empty') return undefined;
  switch (field.kind) {
    case 'text':
      return '';
    case 'number':
      return op === 'between' ? [null, null] : null;
    case 'date':
      return op === 'between' ? [null, null] : undefined;
    case 'bool':
      return undefined;
    case 'option':
    case 'ref':
      return [];
  }
}

/** Tham số `conditions` gửi lên API danh sách và `/export`; rỗng thì bỏ qua. */
export function conditionsQuery(conditions: Condition[]): string | undefined {
  return conditions.length > 0 ? JSON.stringify(conditions) : undefined;
}

/** Tách chuỗi cách nhau bởi dấu phẩy (hoặc mảng) thành mảng chuỗi cho ô Select multiple. */
export function splitCsv(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string' && v) return v.split(',').filter(Boolean);
  return [];
}

function cleanBasic(basic: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(basic)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

function serializeRange(range?: [Dayjs, Dayjs] | null): SavedRange {
  if (!range?.[0] || !range[1]) return null;
  const [start, end] = range;
  if (end.isSame(dayjs(), 'day')) {
    const days = end.startOf('day').diff(start.startOf('day'), 'day') + 1;
    if (days >= 1 && days <= 3660) {
      return { last_days: days };
    }
  }
  return { from: start.format(DATE_FMT), to: end.format(DATE_FMT) };
}

function deserializeRange(saved?: SavedRange): [Dayjs, Dayjs] | null {
  if (!saved) return null;
  if ('last_days' in saved && typeof saved.last_days === 'number') {
    const days = Math.max(1, Math.min(3660, Math.round(saved.last_days)));
    const today = dayjs();
    return [today.subtract(days - 1, 'day'), today];
  }
  if ('from' in saved && 'to' in saved && saved.from && saved.to) {
    return [dayjs(saved.from), dayjs(saved.to)];
  }
  return null;
}

function snapshotValue(v: FilterValue): string {
  const hasRange = 'range' in v;
  return JSON.stringify({
    basic: cleanBasic(v.basic),
    range: hasRange ? serializeRange(v.range) : undefined,
    conditions: v.conditions,
    sort: v.sort || undefined,
  });
}

function validateAndNormalizeRow(
  row: DraftRow,
  field: FilterField | undefined,
): { condition?: Condition; error?: string } {
  if (!row.field || !field) return { error: 'Vui lòng chọn trường' };
  const validOps = opsForField(field);
  if (!row.op || !validOps.some((o) => o.value === row.op)) {
    return { error: 'Vui lòng chọn phép lọc' };
  }
  if (row.op === 'empty' || row.op === 'not_empty') {
    return { condition: { field: row.field, op: row.op } };
  }

  switch (field.kind) {
    case 'text': {
      const s = typeof row.value === 'string' ? row.value.trim() : '';
      if (!s) return { error: 'Vui lòng nhập giá trị' };
      return { condition: { field: row.field, op: row.op, value: s } };
    }
    case 'number': {
      if (row.op === 'eq') {
        if (typeof row.value !== 'number' || !Number.isFinite(row.value)) {
          return { error: 'Vui lòng nhập giá trị' };
        }
        return { condition: { field: row.field, op: 'eq', value: row.value } };
      }
      const pair = Array.isArray(row.value) ? row.value : [null, null];
      const a = typeof pair[0] === 'number' && Number.isFinite(pair[0]) ? pair[0] : null;
      const b = typeof pair[1] === 'number' && Number.isFinite(pair[1]) ? pair[1] : null;
      if (a === null && b === null) return { error: 'Nhập ít nhất một đầu khoảng' };
      if (a !== null && b !== null && a > b) return { error: 'Giá trị từ phải nhỏ hơn hoặc bằng giá trị đến' };
      return { condition: { field: row.field, op: 'between', value: [a, b] } };
    }
    case 'date': {
      if (row.op === 'preset') {
        if (typeof row.value !== 'string' || !DATE_PRESET_MAP.has(row.value)) {
          return { error: 'Vui lòng chọn mốc thời gian' };
        }
        return { condition: { field: row.field, op: 'preset', value: row.value } };
      }
      const pair = Array.isArray(row.value) ? row.value : [null, null];
      const a = typeof pair[0] === 'string' && pair[0] ? pair[0] : null;
      const b = typeof pair[1] === 'string' && pair[1] ? pair[1] : null;
      if (!a && !b) return { error: 'Chọn ít nhất một đầu ngày' };
      if (a && b && a > b) return { error: 'Ngày từ phải nhỏ hơn hoặc bằng ngày đến' };
      return { condition: { field: row.field, op: 'between', value: [a, b] } };
    }
    case 'bool': {
      if (typeof row.value !== 'boolean') return { error: 'Vui lòng chọn Có hoặc Không' };
      return { condition: { field: row.field, op: 'eq', value: row.value } };
    }
    case 'option':
    case 'ref': {
      const arr = Array.isArray(row.value) ? row.value : [];
      if (arr.length === 0) return { error: 'Vui lòng chọn ít nhất một giá trị' };
      if (arr.length > MAX_VALUES) return { error: `Chọn tối đa ${MAX_VALUES} giá trị` };
      return { condition: { field: row.field, op: row.op, value: arr } };
    }
  }
}

function fmtShortDate(iso: string): string {
  const d = dayjs(iso);
  return d.isValid() ? d.format('DD/MM/YYYY') : iso;
}

function formatList(labels: string[]): string {
  if (labels.length <= 3) return labels.join(', ');
  return `${labels.slice(0, 3).join(', ')} (+${labels.length - 3})`;
}

function formatConditionValue(
  c: Condition,
  field: FilterField | undefined,
  refLabelMap: Map<string, Map<number, string>>,
): string {
  if (c.op === 'empty') return 'để trống';
  if (c.op === 'not_empty') return 'có giá trị';
  if (!field) return String(c.value ?? '');

  switch (field.kind) {
    case 'text':
      return c.op === 'eq' ? `bằng "${String(c.value ?? '')}"` : `chứa "${String(c.value ?? '')}"`;
    case 'number': {
      if (c.op === 'eq') return `bằng ${fmtNumber(c.value as number | string)}`;
      const [a, b] = Array.isArray(c.value) ? c.value : [null, null];
      if (a != null && b != null) return `${fmtNumber(a as number | string)} – ${fmtNumber(b as number | string)}`;
      if (a != null) return `từ ${fmtNumber(a as number | string)}`;
      if (b != null) return `đến ${fmtNumber(b as number | string)}`;
      return '';
    }
    case 'date': {
      if (c.op === 'preset') {
        const key = String(c.value ?? '');
        return DATE_PRESET_MAP.get(key) ?? key;
      }
      const [a, b] = Array.isArray(c.value) ? c.value : [null, null];
      if (a && b) return `${fmtShortDate(String(a))} – ${fmtShortDate(String(b))}`;
      if (a) return `từ ${fmtShortDate(String(a))}`;
      if (b) return `đến ${fmtShortDate(String(b))}`;
      return '';
    }
    case 'bool':
      return c.value === true ? 'Có' : 'Không';
    case 'option': {
      const vals = Array.isArray(c.value) ? c.value : [];
      const labels = vals.map((v) => field.options?.find((o) => o.value === v)?.label ?? String(v));
      const text = formatList(labels);
      return c.op === 'not_in' ? `không thuộc ${text}` : text;
    }
    case 'ref': {
      const vals = Array.isArray(c.value) ? c.value : [];
      const catKey = field.catalog === 'partners'
        ? 'partners'
        : `${field.catalog ?? ''}:${JSON.stringify(field.params ?? null)}`;
      const map = refLabelMap.get(catKey);
      const labels = vals.map((v) => {
        const id = Number(v);
        return map?.get(id) ?? `#${id}`;
      });
      const text = formatList(labels);
      return c.op === 'not_in' ? `không thuộc ${text}` : text;
    }
  }
}

export default function ListFilterTools({ module, tableKey, value, onApply }: ListFilterToolsProps) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const location = useLocation();
  const chipsHost = useContext(FilterBarChipsContext);
  const [saveForm] = Form.useForm<SaveFormValues>();

  const [advOpen, setAdvOpen] = useState(false);
  const [draftRows, setDraftRows] = useState<DraftRow[]>([]);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [editingView, setEditingView] = useState<SavedView | null>(null);
  const uidSeqRef = useRef(0);
  const nextUid = () => {
    uidSeqRef.current += 1;
    return `r-${uidSeqRef.current}`;
  };

  const viewsQuery = useQuery({
    queryKey: ['saved-views', module],
    staleTime: 60_000,
    queryFn: async () => (await api.get<SavedViewsRes>('/saved-views', { params: { module } })).data,
  });

  const canShare = Boolean(viewsQuery.data?.can_share);
  const views = viewsQuery.data?.items ?? EMPTY_VIEWS;
  const myViews = useMemo(() => views.filter((v) => v.mine), [views]);
  const sharedViews = useMemo(() => views.filter((v) => !v.mine), [views]);

  // Dùng chung hook & queryKey ['list-filters', module] với DataTable để không tải hai lần.
  const needsMeta =
    advOpen
    || value.conditions.length > 0
    || Boolean(value.sort)
    || views.some((v) => Boolean(v.filters?.sort));
  const metaQuery = useListFilterMeta(module, needsMeta);

  const fields = metaQuery.data?.fields ?? EMPTY_FIELDS;
  const allowedSorts = metaQuery.data?.sorts;
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const fieldOptions = useMemo(() => fields.map((f) => ({ value: f.key, label: f.label })), [fields]);

  const rolesQuery = useQuery({
    queryKey: ['saved-views-roles'],
    enabled: saveOpen && canShare,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await api.get<{ items: { id: number; name: string }[] }>('/saved-views/roles')).data.items,
  });

  // Lấy nhãn cho chip kiểu ref (partners gọi /options/partners?include=ids; danh mục khác dùng cache options).
  const { partnerIdsCsv, otherRefCatalogs } = useMemo(() => {
    const pIds = new Set<number>();
    const catMap = new Map<string, { catalog: string; params?: Record<string, unknown> }>();
    for (const c of value.conditions) {
      if (c.op === 'empty' || c.op === 'not_empty') continue;
      const f = fieldMap.get(c.field);
      if (!f || f.kind !== 'ref' || !f.catalog) continue;
      if (f.catalog === 'partners') {
        if (Array.isArray(c.value)) {
          for (const x of c.value) {
            const n = Number(x);
            if (Number.isFinite(n) && n > 0) pIds.add(n);
          }
        }
      } else {
        const key = `${f.catalog}:${JSON.stringify(f.params ?? null)}`;
        if (!catMap.has(key)) catMap.set(key, { catalog: f.catalog, params: f.params });
      }
    }
    const sorted = [...pIds].sort((a, b) => a - b);
    return {
      partnerIdsCsv: sorted.length > 0 ? sorted.join(',') : '',
      otherRefCatalogs: [...catMap.entries()].map(([key, cfg]) => ({ key, ...cfg })),
    };
  }, [value.conditions, fieldMap]);

  const partnerChipQuery = useQuery({
    queryKey: ['options', 'partners', 'chip-labels', partnerIdsCsv],
    enabled: partnerIdsCsv.length > 0,
    staleTime: 60_000,
    queryFn: async () =>
      (await api.get<{ items: OptionItem[] }>(optionsUrl('partners'), { params: { include: partnerIdsCsv } })).data.items,
  });

  const otherRefQueries = useQueries({
    queries: otherRefCatalogs.map((rc) => ({
      queryKey: ['options', rc.catalog, rc.params],
      staleTime: 60_000,
      queryFn: async () =>
        (await api.get<{ items: OptionItem[] }>(optionsUrl(rc.catalog), { params: rc.params })).data.items,
    })),
  });

  const refLabelMap = useMemo(() => {
    const out = new Map<string, Map<number, string>>();
    if (partnerChipQuery.data) {
      out.set(
        'partners',
        new Map(partnerChipQuery.data.map((o) => [o.id, o.name || o.code])),
      );
    }
    otherRefCatalogs.forEach((rc, idx) => {
      const items = otherRefQueries[idx]?.data;
      if (items) {
        out.set(
          rc.key,
          new Map(items.map((o) => [o.id, o.name || o.code])),
        );
      }
    });
    return out;
  }, [partnerChipQuery.data, otherRefCatalogs, otherRefQueries]);

  const hasRange = 'range' in value;

  const resolveAllowedSort = useCallback(
    (raw: unknown): string | undefined => {
      if (typeof raw !== 'string' || !raw) return undefined;
      const col = raw.startsWith('-') ? raw.slice(1) : raw;
      if (!col || !allowedSorts || !allowedSorts.includes(col)) return undefined;
      return raw;
    },
    [allowedSorts],
  );

  const applySavedView = useCallback(
    (view: SavedView, withColumns: boolean) => {
      const next: FilterValue = {
        basic: { ...(view.filters?.basic ?? {}) },
        conditions: Array.isArray(view.filters?.conditions) ? view.filters.conditions : [],
        sort: resolveAllowedSort(view.filters?.sort),
        ...(hasRange ? { range: deserializeRange(view.filters?.range) } : {}),
      };
      onApply(next);
      if (withColumns && view.columns) {
        const cols = view.columns;
        qc.setQueryData<Record<string, TableSettings>>(['table-settings'], (old) => ({
          ...(old ?? {}),
          [tableKey]: cols,
        }));
        api.put(`/me/table-settings/${tableKey}`, cols).catch((e) => {
          message.error(problemOf(e).title);
          qc.invalidateQueries({ queryKey: ['table-settings'] });
        });
      }
    },
    [hasRange, message, onApply, qc, resolveAllowedSort, tableKey],
  );

  // Áp bộ lọc mặc định đúng một lần khi mở màn (hoặc khi đổi module), chỉ khi người dùng chưa đổi gì và không có ?open=.
  const valueSnap = useMemo(() => snapshotValue(value), [value]);
  const prevModuleRef = useRef<string>(module);
  const initialSnapRef = useRef<string>(valueSnap);
  const hadOpenRef = useRef<boolean>(new URLSearchParams(location.search).has('open'));
  const appliedModuleRef = useRef<string | null>(null);
  const userChangedRef = useRef<boolean>(false);

  if (prevModuleRef.current !== module) {
    prevModuleRef.current = module;
    initialSnapRef.current = valueSnap;
    hadOpenRef.current = new URLSearchParams(location.search).has('open');
    appliedModuleRef.current = null;
    userChangedRef.current = false;
  } else if (appliedModuleRef.current !== module && valueSnap !== initialSnapRef.current) {
    userChangedRef.current = true;
  }

  useEffect(() => {
    if (appliedModuleRef.current === module) return;
    if (!viewsQuery.isSuccess || !viewsQuery.data) return;
    const def = viewsQuery.data.items.find((v) => v.mine && v.is_default);
    if (def?.filters?.sort && !metaQuery.isFetched) return;
    appliedModuleRef.current = module;
    if (hadOpenRef.current || userChangedRef.current) return;
    if (!def) return;
    applySavedView(def, false);
  }, [module, viewsQuery.isSuccess, viewsQuery.data, metaQuery.isFetched, applySavedView]);

  // --- Popup Bộ lọc nâng cao ---
  const openAdvPopup = () => {
    setDraftRows(
      value.conditions.map((c) => ({
        uid: nextUid(),
        field: c.field,
        op: c.op,
        value: c.value,
      })),
    );
    setAdvOpen(true);
  };

  const addDraftRow = () => {
    if (draftRows.length >= MAX_CONDITIONS) return;
    setDraftRows((rows) => [...rows, { uid: nextUid(), field: '', op: '', value: undefined }]);
  };

  const removeDraftRow = (uid: string) => {
    setDraftRows((rows) => rows.filter((r) => r.uid !== uid));
  };

  const changeRowField = (uid: string, fieldKey: string) => {
    const f = fieldMap.get(fieldKey);
    const firstOp = opsForField(f)[0]?.value ?? '';
    setDraftRows((rows) =>
      rows.map((r) =>
        r.uid === uid
          ? { ...r, field: fieldKey, op: firstOp, value: defaultValueFor(f, firstOp), error: undefined }
          : r,
      ),
    );
  };

  const changeRowOp = (uid: string, nextOp: string) => {
    setDraftRows((rows) =>
      rows.map((r) => {
        if (r.uid !== uid) return r;
        const f = fieldMap.get(r.field);
        const keepValue =
          (f?.kind === 'text' && (nextOp === 'contains' || nextOp === 'eq') && (r.op === 'contains' || r.op === 'eq'))
          || ((f?.kind === 'option' || f?.kind === 'ref') && (nextOp === 'in' || nextOp === 'not_in') && (r.op === 'in' || r.op === 'not_in'));
        return {
          ...r,
          op: nextOp,
          value: keepValue ? r.value : defaultValueFor(f, nextOp),
          error: undefined,
        };
      }),
    );
  };

  const changeRowValue = (uid: string, nextVal: unknown) => {
    setDraftRows((rows) =>
      rows.map((r) => (r.uid === uid ? { ...r, value: nextVal, error: undefined } : r)),
    );
  };

  const applyDraft = () => {
    if (draftRows.length > MAX_CONDITIONS) {
      message.error(`Tối đa ${MAX_CONDITIONS} điều kiện`);
      return;
    }
    let hasError = false;
    const normalized: Condition[] = [];
    const checked = draftRows.map((row) => {
      const res = validateAndNormalizeRow(row, fieldMap.get(row.field));
      if (res.error) {
        hasError = true;
        return { ...row, error: res.error };
      }
      normalized.push(res.condition!);
      return { ...row, error: undefined };
    });
    if (hasError) {
      setDraftRows(checked);
      return;
    }
    if (normalized.length > 0 && new TextEncoder().encode(JSON.stringify(normalized)).length > MAX_JSON_LEN) {
      message.error('Bộ lọc quá dài, vui lòng bớt điều kiện hoặc giá trị');
      return;
    }
    onApply({ ...value, conditions: normalized });
    setAdvOpen(false);
  };

  const clearAllDraft = () => {
    setDraftRows([]);
    onApply({ ...value, conditions: [] });
    setAdvOpen(false);
  };

  // --- Popup Lưu / Sửa bộ lọc ---
  const openSaveCreate = () => {
    setViewsOpen(false);
    setEditingView(null);
    saveForm.resetFields();
    saveForm.setFieldsValue({
      name: '',
      is_default: false,
      include_columns: false,
      role_ids: [],
    });
    setSaveOpen(true);
  };

  const openSaveEdit = (v: SavedView) => {
    setViewsOpen(false);
    setEditingView(v);
    saveForm.resetFields();
    saveForm.setFieldsValue({
      name: v.name,
      is_default: v.is_default,
      include_columns: v.columns !== null,
      update_filters: false,
      role_ids: v.role_ids ?? [],
    });
    setSaveOpen(true);
  };

  const saveViewMutation = useMutation({
    mutationFn: async (vals: SaveFormValues) => {
      const currentFilters: SavedViewFilters = {
        basic: cleanBasic(value.basic),
        range: hasRange ? serializeRange(value.range) : null,
        conditions: value.conditions,
        ...(value.sort ? { sort: value.sort } : {}),
      };
      const filtersPayload = editingView && !vals.update_filters ? editingView.filters : currentFilters;

      let columnsPayload: TableSettings | null = null;
      if (vals.include_columns) {
        if (editingView && !vals.update_filters && editingView.columns !== null) {
          columnsPayload = editingView.columns;
        } else {
          const allSettings =
            qc.getQueryData<Record<string, TableSettings>>(['table-settings'])
            ?? (await qc.ensureQueryData({
              queryKey: ['table-settings'],
              queryFn: async () => (await api.get<Record<string, TableSettings>>('/me/table-settings')).data,
            }));
          columnsPayload = allSettings?.[tableKey] ?? {};
        }
      }

      const common = {
        name: vals.name.trim(),
        filters: filtersPayload,
        columns: columnsPayload,
        is_default: Boolean(vals.is_default),
        role_ids: canShare ? (vals.role_ids ?? []) : [],
      };

      if (editingView) {
        await api.put(`/saved-views/${editingView.id}`, common);
      } else {
        await api.post('/saved-views', { module, ...common });
      }
    },
    onSuccess: () => {
      message.success(editingView ? 'Đã cập nhật bộ lọc' : 'Đã lưu bộ lọc');
      setSaveOpen(false);
      setEditingView(null);
      qc.invalidateQueries({ queryKey: ['saved-views', module] });
    },
    onError: (e) => {
      const p = problemOf(e);
      const condErr = p.errors?.conditions?.[0];
      const sortErr = p.errors?.sort?.[0];
      const msg = applyFormErrors(saveForm, e);
      if (condErr) message.error(condErr);
      else if (sortErr) message.error(sortErr);
      else if (msg) message.error(msg);
    },
  });

  const deleteViewMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/saved-views/${id}`),
    onSuccess: () => {
      message.success('Đã xoá bộ lọc');
      qc.invalidateQueries({ queryKey: ['saved-views', module] });
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  // --- Chip điều kiện nâng cao trên FilterBar ---
  const removeConditionAt = (index: number) => {
    const next = value.conditions.filter((_, i) => i !== index);
    onApply({ ...value, conditions: next });
  };

  const clearAllConditions = () => {
    onApply({ ...value, conditions: [] });
  };

  const chipsNode = value.conditions.length > 0 ? (
    <div className="miho-filterbar-chips" role="region" aria-label="Điều kiện lọc nâng cao">
      {value.conditions.map((c, idx) => {
        const field = fieldMap.get(c.field);
        const label = field?.label ?? c.field;
        const valText = formatConditionValue(c, field, refLabelMap);
        return (
          <span key={`${c.field}-${c.op}-${idx}`} className="miho-filter-chip">
            <span className="miho-filter-chip-label">{label}</span>
            <span className="miho-filter-chip-sep" aria-hidden="true">·</span>
            <span className="miho-filter-chip-val">{valText}</span>
            <button
              type="button"
              className="miho-filter-chip-remove"
              onClick={() => removeConditionAt(idx)}
              aria-label={`Bỏ lọc ${label}: ${valText}`}
            >
              <X size={12} weight="bold" aria-hidden="true" />
            </button>
          </span>
        );
      })}
      {value.conditions.length > 1 && (
        <button type="button" className="miho-filter-chip-clear" onClick={clearAllConditions}>
          Xoá tất cả
        </button>
      )}
    </div>
  ) : null;

  const renderValueControl = (row: DraftRow) => {
    const field = fieldMap.get(row.field);
    if (!field || !row.op) {
      return <span className="miho-adv-filter-val-empty">Chọn trường và phép lọc</span>;
    }
    if (row.op === 'empty' || row.op === 'not_empty') {
      return <span className="miho-adv-filter-val-empty">Không cần nhập giá trị</span>;
    }
    const status = row.error ? 'error' : undefined;

    switch (field.kind) {
      case 'text':
        return (
          <Input
            aria-label="Giá trị"
            status={status}
            placeholder="Nhập giá trị"
            value={typeof row.value === 'string' ? row.value : ''}
            onChange={(e) => changeRowValue(row.uid, e.target.value)}
            onPressEnter={applyDraft}
          />
        );
      case 'number': {
        if (row.op === 'eq') {
          return (
            <InputNumber<number>
              aria-label="Giá trị"
              status={status}
              placeholder="Nhập số"
              className="miho-w-full tabular-nums"
              value={typeof row.value === 'number' ? row.value : null}
              onChange={(v) => changeRowValue(row.uid, v ?? null)}
            />
          );
        }
        const pair = Array.isArray(row.value) ? row.value : [null, null];
        const fromVal = typeof pair[0] === 'number' ? pair[0] : null;
        const toVal = typeof pair[1] === 'number' ? pair[1] : null;
        return (
          <div className="miho-adv-filter-range">
            <InputNumber<number>
              aria-label="Từ"
              status={status}
              placeholder="Từ"
              className="miho-w-full tabular-nums"
              value={fromVal}
              onChange={(v) => changeRowValue(row.uid, [v ?? null, toVal])}
            />
            <span className="miho-adv-filter-range-sep" aria-hidden="true">–</span>
            <InputNumber<number>
              aria-label="Đến"
              status={status}
              placeholder="Đến"
              className="miho-w-full tabular-nums"
              value={toVal}
              onChange={(v) => changeRowValue(row.uid, [fromVal, v ?? null])}
            />
          </div>
        );
      }
      case 'date': {
        if (row.op === 'preset') {
          return (
            <Select
              aria-label="Giá trị"
              status={status}
              placeholder="Chọn mốc thời gian"
              className="miho-w-full"
              suffixIcon={SELECT_SUFFIX_ICON}
              options={DATE_PRESETS}
              value={typeof row.value === 'string' ? row.value : undefined}
              onChange={(v) => changeRowValue(row.uid, v)}
            />
          );
        }
        const pair = Array.isArray(row.value) ? row.value : [null, null];
        const fromStr = typeof pair[0] === 'string' && pair[0] ? pair[0] : null;
        const toStr = typeof pair[1] === 'string' && pair[1] ? pair[1] : null;
        return (
          <div className="miho-adv-filter-range">
            <DatePicker
              aria-label="Từ"
              status={status}
              format="DD/MM/YYYY"
              placeholder="Từ ngày"
              allowClear
              suffixIcon={DATE_SUFFIX_ICON}
              className="miho-w-full"
              value={fromStr ? dayjs(fromStr) : null}
              onChange={(d) => changeRowValue(row.uid, [d ? d.format(DATE_FMT) : null, toStr])}
            />
            <span className="miho-adv-filter-range-sep" aria-hidden="true">–</span>
            <DatePicker
              aria-label="Đến"
              status={status}
              format="DD/MM/YYYY"
              placeholder="Đến ngày"
              allowClear
              suffixIcon={DATE_SUFFIX_ICON}
              className="miho-w-full"
              value={toStr ? dayjs(toStr) : null}
              onChange={(d) => changeRowValue(row.uid, [fromStr, d ? d.format(DATE_FMT) : null])}
            />
          </div>
        );
      }
      case 'bool':
        return (
          <Select<boolean, { value: boolean; label: string }>
            aria-label="Giá trị"
            status={status}
            placeholder="Chọn…"
            className="miho-w-full"
            suffixIcon={SELECT_SUFFIX_ICON}
            options={BOOL_OPTIONS}
            value={typeof row.value === 'boolean' ? row.value : undefined}
            onChange={(v) => changeRowValue(row.uid, v)}
          />
        );
      case 'option':
        return (
          <Select
            mode="multiple"
            maxCount={MAX_VALUES}
            maxTagCount="responsive"
            aria-label="Giá trị"
            status={status}
            showSearch
            optionFilterProp="label"
            allowClear
            placeholder="Chọn giá trị"
            className="miho-w-full"
            suffixIcon={SELECT_SUFFIX_ICON}
            options={field.options ?? []}
            value={Array.isArray(row.value) ? row.value : []}
            onChange={(v) => changeRowValue(row.uid, v)}
          />
        );
      case 'ref':
        return (
          <RefSelect
            catalog={field.catalog ?? ''}
            params={field.params}
            mode="multiple"
            maxCount={MAX_VALUES}
            status={status}
            aria-label="Giá trị"
            placeholder="Chọn giá trị"
            className="miho-w-full"
            value={Array.isArray(row.value) ? (row.value as number[]) : []}
            onChange={(v) => changeRowValue(row.uid, Array.isArray(v) ? v : [])}
          />
        );
    }
  };

  const renderViewRow = (v: SavedView) => (
    <div key={v.id} className="miho-saved-views-row">
      <button
        type="button"
        className="miho-saved-views-item"
        onClick={() => {
          setViewsOpen(false);
          applySavedView(v, true);
        }}
      >
        {v.is_default && (
          <Star size={14} weight="fill" className="miho-saved-views-star" aria-label="Bộ lọc mặc định" />
        )}
        <span className="miho-saved-views-item-text">
          <span className="miho-saved-views-name">{v.name}</span>
          {!v.mine && <span className="miho-saved-views-owner">Chia sẻ bởi {v.owner_name}</span>}
        </span>
      </button>
      <div className="miho-saved-views-actions">
        {v.mine && (
          <Tooltip title="Sửa bộ lọc">
            <Button
              type="text"
              size="small"
              icon={<PencilSimple size={14} />}
              aria-label={`Sửa bộ lọc ${v.name}`}
              onClick={() => openSaveEdit(v)}
            />
          </Tooltip>
        )}
        {v.can_delete && (
          <Popconfirm
            title={`Xoá bộ lọc "${v.name}"?`}
            okText="Xoá"
            cancelText="Huỷ"
            okButtonProps={{ danger: true }}
            onConfirm={() => deleteViewMutation.mutateAsync(v.id)}
          >
            <Tooltip title="Xoá bộ lọc">
              <Button
                type="text"
                size="small"
                danger
                icon={<Trash size={14} />}
                aria-label={`Xoá bộ lọc ${v.name}`}
              />
            </Tooltip>
          </Popconfirm>
        )}
      </div>
    </div>
  );

  const savedViewsContent = (
    <div className="miho-saved-views-panel">
      <Spin spinning={viewsQuery.isFetching}>
        {views.length === 0 ? (
          <div className="miho-saved-views-empty">Chưa có bộ lọc đã lưu</div>
        ) : (
          <div className="miho-saved-views-scroll">
            {myViews.length > 0 && (
              <div className="miho-saved-views-group">
                <div className="miho-saved-views-heading">Bộ lọc của tôi</div>
                {myViews.map(renderViewRow)}
              </div>
            )}
            {sharedViews.length > 0 && (
              <div className="miho-saved-views-group">
                <div className="miho-saved-views-heading">Bộ lọc được chia sẻ</div>
                {sharedViews.map(renderViewRow)}
              </div>
            )}
          </div>
        )}
      </Spin>
      <div className="miho-saved-views-footer">
        <Button
          type="text"
          icon={<FloppyDisk size={15} />}
          className="miho-saved-views-save-btn"
          onClick={openSaveCreate}
        >
          Lưu bộ lọc hiện tại…
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <div className="miho-filter-tools">
        <Badge count={value.conditions.length} size="small" offset={[-4, 4]}>
          <Button
            className="miho-filter-tools-btn"
            type={value.conditions.length > 0 ? 'primary' : 'default'}
            ghost={value.conditions.length > 0}
            icon={<Funnel size={15} weight={value.conditions.length > 0 ? 'fill' : 'regular'} />}
            onClick={openAdvPopup}
          >
            Bộ lọc nâng cao
          </Button>
        </Badge>

        <Popover
          trigger="click"
          placement="bottomLeft"
          open={viewsOpen}
          onOpenChange={setViewsOpen}
          content={savedViewsContent}
        >
          <Button
            className="miho-filter-tools-btn"
            icon={<BookmarkSimple size={15} weight="regular" />}
          >
            Bộ lọc đã lưu
            <CaretDown size={13} weight="regular" aria-hidden="true" />
          </Button>
        </Popover>
      </div>

      {chipsNode && (chipsHost ? createPortal(chipsNode, chipsHost) : chipsNode)}

      <CrudPopup
        open={advOpen}
        variant="wide"
        title="Bộ lọc nâng cao"
        onClose={() => setAdvOpen(false)}
        footer={
          <div className="miho-adv-filter-footer">
            <Button
              danger
              disabled={draftRows.length === 0 && value.conditions.length === 0}
              onClick={clearAllDraft}
            >
              Xoá hết
            </Button>
            <div className="miho-adv-filter-footer-right">
              <Button onClick={() => setAdvOpen(false)}>Huỷ</Button>
              <Button type="primary" onClick={applyDraft}>
                Áp dụng
              </Button>
            </div>
          </div>
        }
      >
        <Spin spinning={metaQuery.isLoading}>
          <div className="miho-adv-filter-body">
            <p className="miho-adv-filter-note">Các điều kiện phải cùng đúng.</p>

            {draftRows.length > 0 && (
              <div className="miho-adv-filter-rows">
                {draftRows.map((row) => {
                  const field = fieldMap.get(row.field);
                  const ops = opsForField(field);
                  return (
                    <div
                      key={row.uid}
                      className={row.error ? 'miho-adv-filter-row miho-adv-filter-row--error' : 'miho-adv-filter-row'}
                    >
                      <div className="miho-adv-filter-row-grid">
                        <Select
                          aria-label="Trường"
                          showSearch
                          optionFilterProp="label"
                          placeholder="Chọn trường"
                          suffixIcon={SELECT_SUFFIX_ICON}
                          options={fieldOptions}
                          value={row.field || undefined}
                          onChange={(k) => changeRowField(row.uid, k)}
                        />
                        <Select
                          aria-label="Phép lọc"
                          placeholder="Phép lọc"
                          suffixIcon={SELECT_SUFFIX_ICON}
                          disabled={!field}
                          options={ops}
                          value={row.op || undefined}
                          onChange={(op) => changeRowOp(row.uid, op)}
                        />
                        <div className="miho-adv-filter-val">{renderValueControl(row)}</div>
                        <div className="miho-adv-filter-remove-cell">
                          <Tooltip title="Xoá điều kiện">
                            <Button
                              type="text"
                              danger
                              icon={<Trash size={16} />}
                              aria-label="Xoá điều kiện"
                              onClick={() => removeDraftRow(row.uid)}
                            />
                          </Tooltip>
                        </div>
                      </div>
                      {row.error && <div className="miho-adv-filter-error">{row.error}</div>}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="miho-adv-filter-add-row">
              <Button
                type="dashed"
                icon={<Plus size={15} />}
                disabled={draftRows.length >= MAX_CONDITIONS || metaQuery.isLoading}
                onClick={addDraftRow}
              >
                Thêm điều kiện
              </Button>
              <span className="miho-adv-filter-limit tabular-nums">
                {draftRows.length}/{MAX_CONDITIONS} điều kiện
              </span>
            </div>
          </div>
        </Spin>
      </CrudPopup>

      <CrudPopup
        open={saveOpen}
        variant="compact"
        title={editingView ? 'Sửa bộ lọc' : 'Lưu bộ lọc'}
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={saveViewMutation.isPending}
        onClose={() => {
          setSaveOpen(false);
          setEditingView(null);
        }}
        onOk={() => {
          saveForm
            .validateFields()
            .then((vals) => saveViewMutation.mutate(vals))
            .catch(() => undefined);
        }}
      >
        <Form form={saveForm} layout="vertical">
          <Form.Item
            name="name"
            label="Tên bộ lọc"
            rules={[
              { required: true, whitespace: true, message: 'Vui lòng nhập tên bộ lọc' },
              { max: 100, message: 'Tên bộ lọc tối đa 100 ký tự' },
            ]}
          >
            <Input maxLength={100} placeholder="Vd: Đơn chờ giao tuần này" />
          </Form.Item>

          <div className="miho-save-view-checks">
            <Form.Item name="is_default" valuePropName="checked">
              <Checkbox>Dùng làm mặc định khi mở màn này</Checkbox>
            </Form.Item>

            <Form.Item name="include_columns" valuePropName="checked">
              <Checkbox>Lưu kèm cài đặt cột</Checkbox>
            </Form.Item>

            {editingView && (
              <Form.Item name="update_filters" valuePropName="checked">
                <Checkbox>Cập nhật theo bộ lọc đang dùng trên màn hình</Checkbox>
              </Form.Item>
            )}
          </div>

          {canShare && (
            <Form.Item name="role_ids" label="Chia sẻ cho vai trò">
              <Select
                mode="multiple"
                allowClear
                loading={rolesQuery.isFetching}
                placeholder="Chỉ mình tôi"
                suffixIcon={SELECT_SUFFIX_ICON}
                optionFilterProp="label"
                options={(rolesQuery.data ?? []).map((r) => ({ value: r.id, label: r.name }))}
              />
            </Form.Item>
          )}
        </Form>
      </CrudPopup>
    </>
  );
}
