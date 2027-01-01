import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ColorPicker, Select, Tag, type FormInstance } from 'antd';
import { ArrowRight, CalendarBlank, CaretDown } from '@phosphor-icons/react';
import dayjs from 'dayjs';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { optionsUrl, useLookups, useOptions, type OptionItem } from '@/api/hooks';
export { default as FilterBar } from '@/components/ui/FilterBar';

/** Icon mũi tên thả xuống đồng bộ Phosphor Icons cho mọi Select trong hệ thống. */
export const SELECT_SUFFIX_ICON = <CaretDown size={14} weight="regular" className="miho-select-arrow" aria-hidden="true" />;
/** Icon lịch đồng bộ Phosphor Icons cho DatePicker / RangePicker. */
export const DATE_SUFFIX_ICON = <CalendarBlank size={15} weight="regular" aria-hidden="true" />;
/** Icon mũi tên ngăn cách ngày bắt đầu → kết thúc đồng bộ Phosphor Icons. */
export const RANGE_SEPARATOR_ICON = <ArrowRight size={13} weight="regular" aria-hidden="true" />;

/** Nhãn màu theo cấu hình danh mục (tự động điều chỉnh soft-tint dịu trên Dark Mode qua CSS token). */
export function ColorTag({ text, color, bg }: { text: ReactNode; color?: string | null; bg?: string | null }) {
  if (!color && !bg) return <Tag>{text}</Tag>;
  const vars = {
    ...(color ? { '--miho-tag-fg': color } : {}),
    ...(bg ? { '--miho-tag-bg': bg } : {}),
  } as CSSProperties;
  return (
    <Tag className="miho-color-tag" style={vars}>{text}</Tag>
  );
}

/** Hiển thị giá trị danh mục dùng chung theo mã loại + mã/ID. */
export function LookupTag({ type, code, id }: { type: string; code?: string | null; id?: number | null }) {
  const { data } = useLookups();
  const v = data?.[type]?.find((x) => (id != null ? x.id === id : x.code === code));
  if (!v) return code ? <Tag>{code}</Tag> : null;
  return <ColorTag text={v.name} color={v.text_color} bg={v.bg_color} />;
}

export function ActiveTag({ active }: { active: boolean }) {
  return (
    <span className={`miho-status-pill ${active ? 'miho-status-pill-active' : 'miho-status-pill-inactive'}`}>
      <span className="miho-status-dot" aria-hidden="true" />
      {active ? 'Đang dùng' : 'Ngừng dùng'}
    </span>
  );
}

/** Ô chọn màu trả về chuỗi #RRGGBB (hoặc null). */
export function ColorField({ value, onChange }: { value?: string | null; onChange?: (v: string | null) => void }) {
  return (
    <ColorPicker
      value={value || undefined}
      allowClear
      format="hex"
      showText
      disabledAlpha
      presets={[{
        label: 'Gợi ý',
        colors: ['#ffffff', '#000000', '#1677ff', '#52c41a', '#faad14', '#f5222d', '#722ed1', '#13c2c2', '#eb2f96', '#8c8c8c',
          '#e6f4ff', '#f6ffed', '#fffbe6', '#fff1f0', '#f9f0ff', '#e6fffb', '#fff0f6', '#f5f5f5'],
      }]}
      onChange={(c) => onChange?.(c ? c.toHexString() : null)}
      onClear={() => onChange?.(null)}
    />
  );
}

/** Ô chọn tham chiếu (kho, người dùng, đối tác, tài khoản…) lấy từ API options. */
export function RefSelect(props: RefSelectProps) {
  return props.catalog === 'partners' ? <PartnerSelect {...props} /> : <CatalogSelect {...props} />;
}

interface RefSelectProps {
  catalog: string;
  value?: number | number[] | null;
  onChange?: (v: number | number[] | null) => void;
  params?: Record<string, unknown>;
  placeholder?: string;
  mode?: 'multiple';
  maxCount?: number;
  status?: 'error' | 'warning';
  disabled?: boolean;
  allowClear?: boolean;
  style?: React.CSSProperties;
  className?: string;
  'aria-label'?: string;
}

const refOption = (o: OptionItem) => ({ value: o.id, label: o.name ? `${o.code} - ${o.name}` : o.code });

/** Đối tác có thể rất nhiều nên máy chủ chỉ trả 50 dòng mỗi lần: gõ để tìm trên máy chủ, kèm đối tác đang chọn. */
function PartnerSelect({
  value, onChange, params, placeholder, mode, maxCount, status, disabled, allowClear = true, style, className, 'aria-label': ariaLabel,
}: RefSelectProps) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const labelCacheRef = useRef<Map<number, { value: number; label: string }>>(new Map());
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), text ? 250 : 0);
    return () => clearTimeout(t);
  }, [text]);

  const isMulti = mode === 'multiple';
  const selectedIds = useMemo(() => {
    if (Array.isArray(value)) return value.filter((x): x is number => typeof x === 'number');
    return typeof value === 'number' ? [value] : [];
  }, [value]);
  const includeCsv = selectedIds.length > 0 ? selectedIds.join(',') : undefined;

  const query = isMulti
    ? { ...params, ...(q ? { q } : {}), ...(includeCsv ? { include: includeCsv } : {}) }
    : { ...params, ...(q ? { q } : typeof value === 'number' ? { include: value } : {}) };

  const { data, isFetching } = useQuery({
    queryKey: ['options', 'partners', query],
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: OptionItem[] }>(optionsUrl('partners'), { params: query, signal })).data.items,
  });

  const options = useMemo(() => {
    const list = (data ?? []).map(refOption);
    for (const opt of list) labelCacheRef.current.set(opt.value, opt);
    if (!isMulti || selectedIds.length === 0) return list;
    const seen = new Set(list.map((o) => o.value));
    const extras: { value: number; label: string }[] = [];
    for (const id of selectedIds) {
      if (!seen.has(id)) {
        const cached = labelCacheRef.current.get(id);
        if (cached) extras.push(cached);
      }
    }
    return extras.length > 0 ? [...extras, ...list] : list;
  }, [data, isMulti, selectedIds]);

  return (
    <Select
      value={value ?? undefined}
      onChange={(v) => { setText(''); onChange?.(v ?? null); }}
      onSearch={setText}
      onOpenChange={(open) => { if (!open) setText(''); }}
      loading={isFetching}
      mode={mode}
      maxCount={maxCount}
      maxTagCount={isMulti ? 'responsive' : undefined}
      status={status}
      disabled={disabled}
      allowClear={allowClear}
      showSearch
      filterOption={false}
      suffixIcon={SELECT_SUFFIX_ICON}
      placeholder={placeholder ?? 'Chọn…'}
      aria-label={ariaLabel}
      style={style}
      className={className}
      options={options}
    />
  );
}

function CatalogSelect({
  catalog, value, onChange, params, placeholder, mode, maxCount, status, disabled, allowClear = true, style, className, 'aria-label': ariaLabel,
}: RefSelectProps) {
  const { data, isLoading } = useOptions(catalog, params);
  return (
    <Select
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      loading={isLoading}
      mode={mode}
      maxCount={maxCount}
      maxTagCount={mode === 'multiple' ? 'responsive' : undefined}
      status={status}
      disabled={disabled}
      allowClear={allowClear}
      showSearch
      suffixIcon={SELECT_SUFFIX_ICON}
      placeholder={placeholder ?? 'Chọn…'}
      aria-label={ariaLabel}
      optionFilterProp="label"
      style={style}
      className={className}
      options={(data ?? []).map(refOption)}
    />
  );
}

/** Ô chọn giá trị danh mục dùng chung theo mã loại (nhóm KH, thương hiệu, nhãn…). */
export function LookupSelect({
  type, value, onChange, mode, placeholder, style, className, allowClear = true,
}: {
  type: string;
  value?: number | number[] | null;
  onChange?: (v: number | number[] | null) => void;
  mode?: 'multiple';
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
  allowClear?: boolean;
}) {
  const { data, isLoading } = useLookups();
  return (
    <Select
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      loading={isLoading}
      mode={mode}
      allowClear={allowClear}
      showSearch
      suffixIcon={SELECT_SUFFIX_ICON}
      optionFilterProp="label"
      placeholder={placeholder ?? 'Chọn…'}
      style={style}
      className={className}
      options={(data?.[type] ?? [])
        .filter((v) => v.is_active || (Array.isArray(value) ? value.includes(v.id) : v.id === value))
        .map((v) => ({ value: v.id, label: v.name }))}
    />
  );
}

/** Số tiền / số lượng kiểu Việt Nam (1.250.000). API trả Decimal dạng chuỗi. */
export function fmtNumber(v?: string | number | null) {
  return v == null || v === '' ? '' : Number(v).toLocaleString('vi-VN');
}

/** Mở chi tiết theo tham số `?open=<id>` trên URL (liên kết từ màn hình khác, vd Sổ nhật ký chung). */
export function useOpenParam(open: (id: number) => unknown) {
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('open'));
  useEffect(() => {
    if (id) {
      open(id);
      setParams({}, { replace: true });
    }
  }, [id]);
}

export function fmtDateTime(v?: string | null) {
  return v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '';
}

const toNamePath = (k: string): string | (string | number)[] =>
  (k.includes('[') || k.includes('.')
    ? k.replace(/\[(\d+)\]/g, '.$1').split('.').map((s) => (/^\d+$/.test(s) ? Number(s) : s))
    : k);

/** Đổ lỗi theo từng trường (RFC 7807 `errors`) vào form; trả về thông báo chung nếu không có. */
export function applyFormErrors(form: FormInstance, err: unknown, rename: Record<string, string> = {}): string | null {
  const p = problemOf(err);
  if (p.errors && Object.keys(p.errors).length) {
    form.setFields(Object.entries(p.errors).map(([k, errors]) => ({ name: toNamePath(rename[k] ?? k), errors })));
    return null;
  }
  return p.title;
}
