import { useState } from 'react';
import { App, Badge, Button, Card, Col, Form, Input, InputNumber, List, Popconfirm, Row, Space, Switch, Tag, Tooltip, Typography, theme } from 'antd';
import { Lock, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import type { LookupValue } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { ActiveTag, ColorField, ColorTag, applyFormErrors } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface LookupType {
  id: number;
  code: string;
  name: string;
  is_system: boolean;
  allow_custom_values: boolean;
  value_count: number;
}

/** Danh mục dùng chung: chọn loại bên trái, quản lý giá trị + màu nhãn bên phải. */
export default function LookupsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [typeId, setTypeId] = useState<number | null>(null);
  const [editing, setEditing] = useState<LookupValue | 'new' | null>(null);

  const types = useQuery({
    queryKey: ['lookup-types'],
    queryFn: async () => (await api.get<LookupType[]>('/lookups/types')).data,
  });
  const current = types.data?.find((t) => t.id === typeId) ?? types.data?.[0];
  const values = useQuery({
    queryKey: ['lookup-values', current?.id],
    enabled: !!current,
    queryFn: async () => (await api.get<LookupValue[]>(`/lookups/types/${current!.id}/values`)).data,
  });
  const canAdd = !!current && !current.is_system && current.allow_custom_values && can('catalog.lookup.create');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['lookup-values'] });
    qc.invalidateQueries({ queryKey: ['lookup-types'] });
    qc.invalidateQueries({ queryKey: ['lookups'] });
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) =>
      editing === 'new' ? api.post(`/lookups/types/${current!.id}/values`, v) : api.put(`/lookups/values/${(editing as LookupValue).id}`, v),
    onSuccess: () => {
      message.success('Đã lưu');
      setEditing(null);
      refresh();
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/lookups/values/${id}`),
    onSuccess: () => {
      message.success('Đã xoá');
      refresh();
    },
    onError: (e) => message.error(problemOf(e).title),
  });

  const open = (v: LookupValue | 'new') => {
    form.resetFields();
    form.setFieldsValue(v === 'new' ? { is_active: true, sort_order: (values.data?.length ?? 0) + 1 } : v);
    setEditing(v);
  };

  return (
    <Row gutter={16}>
      <Col xs={24} md={8} lg={7}>
        <Card title="Loại danh mục" loading={types.isLoading} style={{ height: '100%', display: 'flex', flexDirection: 'column' }} styles={{ body: { padding: 0, flex: 1, overflowY: 'auto', minHeight: 0 } }}>
          <List
            dataSource={types.data}
            renderItem={(t) => (
              <List.Item
                onClick={() => setTypeId(t.id)}
                style={{ cursor: 'pointer', padding: '10px 16px', background: t.id === current?.id ? token.controlItemBgActive : undefined }}
              >
                <Space>
                  {t.is_system && <Tooltip title="Danh mục hệ thống: chỉ sửa tên và màu"><Lock style={{ color: 'var(--text-muted)' }} /></Tooltip>}
                  <span>{t.name}</span>
                </Space>
                <Badge count={t.value_count} showZero color="var(--bg-subtle)" style={{ color: 'var(--text-secondary)' }} />
              </List.Item>
            )}
          />
        </Card>
      </Col>
      <Col xs={24} md={16} lg={17}>
        <Card
          title={current ? <Space>{current.name}<Typography.Text type="secondary" code>{current.code}</Typography.Text></Space> : 'Giá trị'}
          extra={canAdd && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm giá trị</Button>}
        >
          <DataTable<LookupValue>
            tableKey="lookup-values"
            rowKey="id"
            size="middle"
            loading={values.isFetching}
            dataSource={values.data}
            pagination={false}
            columns={[
              { title: 'Thứ tự', dataIndex: 'sort_order', width: 80 },
              { title: 'Mã', dataIndex: 'code', width: 180, render: (c, r) => <Space>{c}{r.is_system && <Tag>Hệ thống</Tag>}</Space> },
              { title: 'Hiển thị', dataIndex: 'name', render: (_, r) => <ColorTag text={r.name} color={r.text_color} bg={r.bg_color} /> },
              { title: 'Trạng thái', dataIndex: 'is_active', width: 120, render: (a) => <ActiveTag active={a} /> },
              {
                key: 'a', width: 96, align: 'right',
                render: (_, r) => (
                  <Space>
                    {can('catalog.lookup.update') && <Button size="small" type="text" icon={<PencilSimple />} onClick={() => open(r)} />}
                    {can('catalog.lookup.delete') && !r.is_system && (
                      <Popconfirm title="Xoá giá trị này?" okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(r.id)}>
                        <Button size="small" type="text" danger icon={<Trash />} />
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      </Col>
      <CrudPopup
        open={editing !== null}
        variant="compact"
        title={editing === 'new' ? 'Thêm giá trị' : 'Sửa giá trị'}
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={save.isPending}
        onOk={() => form.submit()}
        onClose={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item name="code" label="Mã" rules={[{ required: editing === 'new', message: 'Nhập mã' }]}
            extra={editing === 'new' ? 'Chữ không dấu, số, "_" hoặc "-" — tự viết hoa' : undefined}>
            <Input disabled={editing !== 'new'} maxLength={48} />
          </Form.Item>
          <Form.Item name="name" label="Tên hiển thị" rules={[{ required: true, message: 'Nhập tên' }]}>
            <Input maxLength={255} />
          </Form.Item>
          <Space size="large" wrap>
            <Form.Item name="text_color" label="Màu chữ"><ColorField /></Form.Item>
            <Form.Item name="bg_color" label="Màu nền"><ColorField /></Form.Item>
            <Form.Item name="sort_order" label="Thứ tự"><InputNumber precision={0} /></Form.Item>
            <Form.Item name="is_active" label="Đang dùng" valuePropName="checked">
              <Switch disabled={editing !== 'new' && (editing as LookupValue | null)?.is_system} />
            </Form.Item>
          </Space>
          <Form.Item noStyle shouldUpdate>
            {({ getFieldValue }) => (
              <div>
                Xem trước:{' '}
                <ColorTag text={getFieldValue('name') || 'Nhãn'} color={getFieldValue('text_color')} bg={getFieldValue('bg_color')} />
              </div>
            )}
          </Form.Item>
        </Form>
      </CrudPopup>
    </Row>
  );
}
