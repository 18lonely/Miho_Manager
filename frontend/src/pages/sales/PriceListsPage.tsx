import { useState } from 'react';
import { App, Button, Card, Col, DatePicker, Drawer, Form, Input, InputNumber, Popconfirm, Row, Select, Switch, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { optionsUrl, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, applyFormErrors, fmtNumber } from '@/components/common';

interface PriceListRow {
  id: number;
  code: string;
  name: string;
  customer_type_id: number | null;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  item_count: number;
}

interface VariantOption {
  id: number;
  code: string;
  name: string;
  units: { unit_id: number; name: string; factor: string; is_base: number }[] | null;
}

const DATE = 'YYYY-MM-DD';

/** Tìm SKU theo mã / tên / barcode (gõ để tìm trên máy chủ). */
function useVariantOptions(q: string, ids: number[]) {
  return useQuery({
    queryKey: ['variant-options', q, ids.join(',')],
    queryFn: async () => (await api.get<{ items: VariantOption[] }>(optionsUrl('variants'), {
      params: { q: q || undefined, ids: ids.join(',') || undefined },
    })).data.items,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

function VariantSelect({ value, onChange, onPicked }: {
  value?: number;
  onChange?: (v: number) => void;
  onPicked: (v: VariantOption) => void;
}) {
  const [q, setQ] = useState('');
  const { data, isFetching } = useVariantOptions(q, value ? [value] : []);
  return (
    <Select
      showSearch
      value={value}
      filterOption={false}
      onSearch={setQ}
      loading={isFetching}
      placeholder="Gõ SKU / tên / barcode"
      style={{ width: 380 }}
      onChange={(v) => {
        onChange?.(v);
        const picked = data?.find((x) => x.id === v);
        if (picked) onPicked(picked);
      }}
      options={(data ?? []).map((v) => ({ value: v.id, label: `${v.code} - ${v.name}` }))}
    />
  );
}

export default function PriceListsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  // ĐVT của từng SKU đã chọn (để chọn ĐVT trên dòng giá).
  const [units, setUnits] = useState<Record<number, { value: number; label: string }[]>>({});

  const list = usePaged<PriceListRow>('/price-lists', { ...filters, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/price-lists'] });
  const editable = editing === 'new' ? can('sales.price_list.create') : can('sales.price_list.update');

  const rememberUnits = (v: VariantOption) =>
    setUnits((u) => ({ ...u, [v.id]: (v.units ?? []).map((x) => ({ value: x.unit_id, label: x.name })) }));

  const openEdit = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      form.setFieldsValue({ is_active: true, items: [] });
    } else {
      const d = (await api.get(`/price-lists/${id}`)).data;
      const ids: number[] = [...new Set<number>(d.items.map((i: { variant_id: number }) => i.variant_id))];
      if (ids.length) {
        const opts = (await api.get<{ items: VariantOption[] }>(optionsUrl('variants'), { params: { ids: ids.join(',') } })).data.items;
        opts.filter((o) => ids.includes(o.id)).forEach(rememberUnits);
      }
      form.setFieldsValue({
        ...d,
        valid_from: d.valid_from ? dayjs(d.valid_from) : null,
        valid_to: d.valid_to ? dayjs(d.valid_to) : null,
        items: d.items.map((i: Record<string, unknown>) => ({ ...i, price: Number(i.price) })),
      });
    }
    setEditing(id);
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const body = {
        ...v,
        valid_from: (v.valid_from as Dayjs | null)?.format(DATE) ?? null,
        valid_to: (v.valid_to as Dayjs | null)?.format(DATE) ?? null,
        items: ((v.items as Record<string, unknown>[]) ?? []).map((i) => ({ ...i, price: String(i.price ?? 0) })),
      };
      return editing === 'new' ? api.post('/price-lists', body) : api.put(`/price-lists/${editing}`, body);
    },
    onSuccess: () => {
      message.success('Đã lưu bảng giá');
      setEditing(null);
      reload();
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      message.error(msg ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ');
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/price-lists/${id}`),
    onSuccess: () => {
      message.success('Đã xoá bảng giá');
      reload();
    },
    onError: (e) => message.error(problemOf(e).title),
  });

  const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '…');

  return (
    <Card title="Bảng giá">
      <FilterBar
        placeholder="Tìm mã, tên bảng giá"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
        extra={can('sales.price_list.create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>Thêm bảng giá</Button>
        )}
      >
        <LookupSelect type="CUSTOMER_TYPE" placeholder="Loại khách hàng" style={{ width: 180 }}
          onChange={(v) => { setFilters((f) => ({ ...f, customer_type_id: v })); setPage(1); }} />
      </FilterBar>
      <Typography.Paragraph type="secondary">
        Giá bán áp dụng theo thứ tự: bảng giá gán riêng cho khách hàng → bảng giá theo loại khách hàng → giá niêm yết của SKU.
        Giá trong bảng giá là giá chưa VAT.
      </Typography.Paragraph>
      <Table<PriceListRow>
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage }}
        onRow={(r) => ({ onDoubleClick: () => openEdit(r.id) })}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => openEdit(r.id)}>{c}</a> },
          { title: 'Tên', dataIndex: 'name' },
          { title: 'Loại khách hàng', dataIndex: 'customer_type_id', width: 170,
            render: (id) => id ? <LookupTag type="CUSTOMER_TYPE" id={id} /> : <Typography.Text type="secondary">Gán riêng cho KH</Typography.Text> },
          { title: 'Hiệu lực', key: 'valid', width: 200,
            render: (_, r) => (r.valid_from || r.valid_to ? `${fmtDate(r.valid_from)} – ${fmtDate(r.valid_to)}` : 'Không thời hạn') },
          { title: 'Số dòng giá', dataIndex: 'item_count', width: 110, align: 'right' },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110,
            render: (a: boolean) => a ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng dùng</Tag> },
          {
            key: 'a', width: 50,
            render: (_, r) => can('sales.price_list.delete') && (
              <Popconfirm title={`Xoá bảng giá ${r.code}?`} okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }}
                onConfirm={() => remove.mutateAsync(r.id)}>
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            ),
          },
        ]}
      />

      <Drawer
        open={editing !== null}
        width={900}
        title={editing === 'new' ? 'Thêm bảng giá' : 'Bảng giá'}
        onClose={() => setEditing(null)}
        destroyOnClose
        extra={editable && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu</Button>}
      >
        <Form form={form} layout="vertical" disabled={!editable} onFinish={(v) => save.mutate(v)}>
          <Row gutter={12}>
            <Col span={6}><Form.Item name="code" label="Mã" rules={[{ required: true, message: 'Nhập mã' }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="name" label="Tên" rules={[{ required: true, message: 'Nhập tên' }]}><Input /></Form.Item></Col>
            <Col span={6}><Form.Item name="is_active" label="Đang dùng" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col span={8}>
              <Form.Item name="customer_type_id" label="Áp dụng cho loại khách hàng" extra="Để trống nếu chỉ gán riêng cho từng KH">
                <LookupSelect type="CUSTOMER_TYPE" />
              </Form.Item>
            </Col>
            <Col span={8}><Form.Item name="valid_from" label="Hiệu lực từ"><DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="valid_to" label="Đến"><DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Typography.Title level={5}>Dòng giá</Typography.Title>
          <Form.List name="items">
            {(fields, { add, remove: del }) => (
              <>
                {fields.map((f) => (
                  <Row key={f.key} gutter={8} align="top">
                    <Col>
                      <Form.Item name={[f.name, 'variant_id']} rules={[{ required: true, message: 'Chọn SKU' }]}>
                        <VariantSelect onPicked={(v) => {
                          rememberUnits(v);
                          const base = v.units?.find((u) => u.is_base);
                          form.setFieldValue(['items', f.name, 'unit_id'], base?.unit_id);
                        }} />
                      </Form.Item>
                    </Col>
                    <Col>
                      <Form.Item noStyle shouldUpdate>
                        {() => (
                          <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                            <Select placeholder="ĐVT" style={{ width: 130 }}
                              options={units[form.getFieldValue(['items', f.name, 'variant_id'])] ?? []} />
                          </Form.Item>
                        )}
                      </Form.Item>
                    </Col>
                    <Col>
                      <Form.Item name={[f.name, 'price']} rules={[{ required: true, message: 'Nhập giá' }]}>
                        <InputNumber<number> min={0} placeholder="Giá chưa VAT" style={{ width: 170 }}
                          formatter={(v) => fmtNumber(v as number)} parser={(v) => Number((v ?? '').replace(/\D/g, ''))} />
                      </Form.Item>
                    </Col>
                    <Col><MinusCircleOutlined style={{ marginTop: 9 }} onClick={() => del(f.name)} /></Col>
                  </Row>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => add()}>Thêm dòng giá</Button>
              </>
            )}
          </Form.List>
        </Form>
      </Drawer>
    </Card>
  );
}
