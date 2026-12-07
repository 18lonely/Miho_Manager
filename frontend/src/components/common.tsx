import { useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, ColorPicker, Input, Select, Space, Tag, Tooltip, type FormInstance } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { problemOf } from '@/api/client';
import { useLookups, useOptions } from '@/api/hooks';

/** Nhãn màu theo cấu hình danh mục. */
export function ColorTag({ text, color, bg }: { text: ReactNode; color?: string | null; bg?: string | null }) {
  if (!color && !bg) return <Tag>{text}</Tag>;
  return (
    <Tag style={{ color: color ?? undefined, background: bg ?? undefined, borderColor: bg ?? color ?? undefined }}>{text}</Tag>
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
  return active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng dùng</Tag>;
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
export function RefSelect({
  catalog, value, onChange, params, placeholder, mode, disabled, allowClear = true, style,
}: {
  catalog: string;
  value?: number | number[] | null;
  onChange?: (v: number | number[] | null) => void;
  params?: Record<string, unknown>;
  placeholder?: string;
  mode?: 'multiple';
  disabled?: boolean;
  allowClear?: boolean;
  style?: React.CSSProperties;
}) {
  const { data, isLoading } = useOptions(catalog, params);
  return (
    <Select
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      loading={isLoading}
      mode={mode}
      disabled={disabled}
      allowClear={allowClear}
      showSearch
      placeholder={placeholder ?? 'Chọn…'}
      optionFilterProp="label"
      style={style}
      options={(data ?? []).map((o) => ({ value: o.id, label: o.name ? `${o.code} - ${o.name}` : o.code }))}
    />
  );
}

/** Ô chọn giá trị danh mục dùng chung theo mã loại (nhóm KH, thương hiệu, nhãn…). */
export function LookupSelect({
  type, value, onChange, mode, placeholder, style, allowClear = true,
}: {
  type: string;
  value?: number | number[] | null;
  onChange?: (v: number | number[] | null) => void;
  mode?: 'multiple';
  placeholder?: string;
  style?: React.CSSProperties;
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
      optionFilterProp="label"
      placeholder={placeholder ?? 'Chọn…'}
      style={style}
      options={(data?.[type] ?? [])
        .filter((v) => v.is_active || (Array.isArray(value) ? value.includes(v.id) : v.id === value))
        .map((v) => ({ value: v.id, label: v.name }))}
    />
  );
}

/** Thanh lọc chung: ô tìm kiếm + bộ lọc thêm + nút làm mới. */
export function FilterBar({
  search, onSearch, placeholder, children, onReload, extra,
}: {
  search?: string;
  onSearch: (v: string) => void;
  placeholder?: string;
  children?: ReactNode;
  onReload?: () => void;
  extra?: ReactNode;
}) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
      <Input.Search
        allowClear
        defaultValue={search}
        placeholder={placeholder ?? 'Tìm theo mã, tên…'}
        onSearch={onSearch}
        enterButton={<SearchOutlined />}
        style={{ width: 280 }}
      />
      {children}
      {onReload && (
        <Tooltip title="Tải lại">
          <Button icon={<ReloadOutlined />} onClick={onReload} />
        </Tooltip>
      )}
      <Space style={{ marginLeft: 'auto' }}>{extra}</Space>
    </div>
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

/** Đổ lỗi theo từng trường (RFC 7807 `errors`) vào form; trả về thông báo chung nếu không có. */
export function applyFormErrors(form: FormInstance, err: unknown, rename: Record<string, string> = {}): string | null {
  const p = problemOf(err);
  if (p.errors && Object.keys(p.errors).length) {
    form.setFields(Object.entries(p.errors).map(([k, errors]) => ({ name: rename[k] ?? k, errors })));
    return null;
  }
  return p.title;
}
