import { useMemo, useState } from 'react';
import { App, Button, Card, Form, Input, InputNumber, Popconfirm, Select, Space, Switch, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { ActiveTag, ColorField, ColorTag, FilterBar, RefSelect, applyFormErrors } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface FieldMeta {
  name: string;
  label: string;
  required: boolean;
  immutable: boolean;
  kind: { type: 'text' | 'int' | 'decimal' | 'bool' | 'color' | 'ref'; max?: number; catalog?: string };
}

interface CatalogMeta {
  key: string;
  label: string;
  perm: string;
  tree: boolean;
  parent_filter: string | null;
  fields: FieldMeta[];
}

type Row = Record<string, unknown> & { id: number };

export function useCatalogMeta(key: string) {
  const q = useQuery({
    queryKey: ['catalog-meta'],
    queryFn: async () => (await api.get<{ items: CatalogMeta[] }>('/catalogs')).data.items,
    staleTime: Infinity,
  });
  return { ...q, meta: q.data?.find((c) => c.key === key) };
}

const isPercent = (f: FieldMeta) => f.name === 'rate';

function renderValue(f: FieldMeta, row: Row) {
  const v = row[f.name];
  switch (f.kind.type) {
    case 'bool':
      return f.name === 'is_active' ? <ActiveTag active={!!v} /> : v ? 'Có' : '';
    case 'ref':
      return (row[`${f.name}_label`] as string) ?? '';
    case 'decimal':
      return v == null ? '' : isPercent(f) ? `${+(Number(v) * 100).toFixed(4)}%` : String(v);
    default:
      return v == null ? '' : String(v);
  }
}

interface Props {
  catalogKey: string;
  /** Lọc cố định theo bản ghi cha (vd vị trí của một kho) — ẩn trường đó trên form. */
  fixed?: Record<string, number>;
  /** Hiển thị gọn (bảng con). */
  compact?: boolean;
  title?: string;
  /** Thanh chuyển danh mục đặt ngay trên thanh lọc (vd BaseCatalogsPage). */
  topBar?: React.ReactNode;
  expandable?: (row: Row) => React.ReactNode;
}

export default function CatalogPage({ catalogKey, fixed, compact, title, topBar, expandable }: Props) {
  const { meta, isLoading: metaLoading } = useCatalogMeta(catalogKey);
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [q, setQ] = useState('');
  const [active, setActive] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(compact ? 10 : 20);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);

  const url = `/catalogs/${catalogKey}`;
  const list = usePaged<Row>(url, { q, is_active: active, page, page_size: pageSize, ...fixed }, !!meta);
  const perm = meta?.perm ?? '';
  const colorFields = meta?.fields.filter((f) => f.kind.type === 'color').map((f) => f.name) ?? [];
  const hasColors = colorFields.includes('bg_color');

  const save = useMutation({
    mutationFn: async (values: Record<string, unknown>) => {
      const body = { ...values, ...fixed };
      for (const f of meta!.fields) if (isPercent(f) && body[f.name] != null) body[f.name] = String(Number(body[f.name]) / 100);
      return editing === 'new' ? api.post(url, body) : api.put(`${url}/${(editing as Row).id}`, body);
    },
    onSuccess: () => {
      message.success('Đã lưu');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['paged', url] });
      qc.invalidateQueries({ queryKey: ['options', catalogKey] });
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`${url}/${id}`),
    onSuccess: () => {
      message.success('Đã xoá');
      qc.invalidateQueries({ queryKey: ['paged', url] });
      qc.invalidateQueries({ queryKey: ['options', catalogKey] });
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const columns: ColumnsType<Row> = useMemo(() => {
    if (!meta) return [];
    const cols: ColumnsType<Row> = meta.fields
      .filter((f) => f.kind.type !== 'color' && !(fixed && f.name in fixed))
      .map((f) => ({
        key: f.name,
        title: f.label,
        dataIndex: f.name,
        width: f.name === 'code' ? 140 : f.kind.type === 'bool' ? 120 : undefined,
        render: (_: unknown, row: Row) =>
          f.name === 'name' && hasColors ? (
            <ColorTag text={String(row.name)} color={row.text_color as string} bg={row.bg_color as string} />
          ) : (
            renderValue(f, row)
          ),
      }));
    cols.push({
      key: 'actions',
      title: '',
      width: 96,
      align: 'right',
      render: (_, row) => (
        <Space>
          {can(`${perm}.update`) && (
            <Tooltip title="Sửa">
              <Button size="small" type="text" icon={<PencilSimple />} onClick={() => openEdit(row)} />
            </Tooltip>
          )}
          {can(`${perm}.delete`) && (
            <Popconfirm
              title="Xoá bản ghi này?"
              description="Nếu đã được sử dụng, hãy chuyển sang Ngừng dùng thay vì xoá."
              okText="Xoá"
              okButtonProps={{ danger: true }}
              cancelText="Huỷ"
              onConfirm={() => remove.mutate(row.id)}
            >
              <Button size="small" type="text" danger icon={<Trash />} />
            </Popconfirm>
          )}
        </Space>
      ),
    });
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, perm, hasColors, fixed]);

  function openEdit(row: Row | 'new') {
    form.resetFields();
    if (row === 'new') {
      form.setFieldsValue({ is_active: true });
    } else {
      const v: Record<string, unknown> = { ...row };
      for (const f of meta!.fields) if (isPercent(f) && v[f.name] != null) v[f.name] = +(Number(v[f.name]) * 100).toFixed(4);
      form.setFieldsValue(v);
    }
    setEditing(row);
  }

  if (metaLoading || !meta) return <Card loading />;

  const createButton = can(`${perm}.create`) && (
    <Button type="primary" icon={<Plus />} onClick={() => openEdit('new')}>Thêm</Button>
  );

  const content = (
    <>
      {topBar}
      <FilterBar
        search={q}
        onSearch={(v) => { setQ(v); setPage(1); }}
        onReload={() => list.refetch()}
        extra={compact ? createButton : undefined}
      >
        {meta.fields.some((f) => f.name === 'is_active') && (
          <Select
            allowClear
            placeholder="Trạng thái"
            className="miho-w-160"
            value={active}
            onChange={(v) => { setActive(v); setPage(1); }}
            options={[{ value: 'true', label: 'Đang dùng' }, { value: 'false', label: 'Ngừng dùng' }]}
          />
        )}
      </FilterBar>
      <DataTable<Row> tableKey={`catalog-${catalogKey}`}
        rowKey="id"
        size={compact ? 'small' : 'middle'}
        loading={list.isFetching}
        columns={columns}
        dataSource={list.data?.items}
        expandable={expandable ? { expandedRowRender: expandable } : undefined}
        pagination={{
          current: page,
          pageSize,
          total: list.data?.total,
          showSizeChanger: true,
          showTotal: (t) => `${t} bản ghi`,
          onChange: (p, s) => { setPage(p); setPageSize(s); },
        }}
      />
      <CrudPopup
        open={editing !== null}
        title={`${editing === 'new' ? 'Thêm' : 'Sửa'} ${meta.label.toLowerCase()}`}
        variant="compact"
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={save.isPending}
        onOk={() => form.submit()}
        onClose={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          {meta.fields
            .filter((f) => !(fixed && f.name in fixed))
            .map((f) => (
              <Form.Item
                key={f.name}
                name={f.name}
                label={f.label}
                valuePropName={f.kind.type === 'bool' ? 'checked' : 'value'}
                rules={f.required && f.kind.type !== 'bool' ? [{ required: true, message: `Nhập ${f.label.toLowerCase()}` }] : undefined}
              >
                {fieldInput(f, editing !== 'new' && f.immutable)}
              </Form.Item>
            ))}
        </Form>
      </CrudPopup>
    </>
  );

  if (compact) return content;
  return (
    <Card title={<Typography.Text strong>{title ?? meta.label}</Typography.Text>} extra={createButton}>
      {content}
    </Card>
  );
}

function fieldInput(f: FieldMeta, disabled: boolean) {
  switch (f.kind.type) {
    case 'bool':
      return <Switch disabled={disabled} />;
    case 'int':
      return <InputNumber className="miho-w-full" precision={0} disabled={disabled} />;
    case 'decimal':
      return isPercent(f) ? (
        <InputNumber className="miho-w-full" min={0} max={100} addonAfter="%" disabled={disabled} />
      ) : (
        <InputNumber className="miho-w-full" min={0} stringMode disabled={disabled} />
      );
    case 'color':
      return <ColorField />;
    case 'ref':
      // Vòng lặp cây (chọn chính nó/cấp con làm cha) do máy chủ kiểm tra.
      return f.kind.catalog ? (
        <RefSelect catalog={f.kind.catalog} disabled={disabled} params={{ all: 1 }} />
      ) : (
        <Input disabled />
      );
    default:
      return <Input maxLength={f.kind.max} disabled={disabled} />;
  }
}
