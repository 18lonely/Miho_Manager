import { useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Tag } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useLookups, useOptions } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { ActiveTag, RefSelect, applyFormErrors } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface MappingRow {
  id: number;
  event_code: string;
  description: string | null;
  conditions: Record<string, string | number> | null;
  debit_account_id: number;
  debit_code: string;
  debit_name: string;
  credit_account_id: number;
  credit_code: string;
  credit_name: string;
  priority: number;
  is_active: boolean;
}

interface MappingsData {
  events: { code: string; label: string }[];
  items: MappingRow[];
}

/** Ô chọn TK chi tiết (hạch toán được) đang dùng. */
function PostableSelect({ value, onChange }: { value?: number; onChange?: (v: number) => void }) {
  const { data, isLoading } = useOptions('gl-accounts');
  return (
    <Select value={value} onChange={onChange} loading={isLoading} showSearch optionFilterProp="label" placeholder="Chọn TK chi tiết"
      options={(data ?? []).filter((a) => a.is_postable).map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))} />
  );
}

export default function MappingsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<MappingRow | 'new' | null>(null);
  const [onlyUsed, setOnlyUsed] = useState(true);
  const { data: lookups } = useLookups();
  const { data: warehouses } = useOptions('warehouses');
  const { data: channels } = useOptions('sales-channels');
  const { data, isFetching } = useQuery({
    queryKey: ['account-mappings'],
    queryFn: async () => (await api.get<MappingsData>('/accounting/mappings')).data,
  });
  const editable = can('accounting.mapping.update');
  const eventLabel = (code: string) => data?.events.find((e) => e.code === code)?.label;
  const reasons = [...(lookups?.STOCK_IN_REASON ?? []), ...(lookups?.STOCK_OUT_REASON ?? [])]
    .filter((v, i, all) => all.findIndex((x) => x.code === v.code) === i);
  const items = (data?.items ?? []).filter((m) => !onlyUsed || eventLabel(m.event_code));

  const conditionTags = (c: MappingRow['conditions']) => {
    if (!c) return <Tag>Mặc định</Tag>;
    return Object.entries(c).map(([k, v]) => {
      const text = k === 'warehouse_id' ? `Kho: ${warehouses?.find((w) => w.id === Number(v))?.name ?? v}`
        : k === 'channel_id' ? `Kênh: ${channels?.find((w) => w.id === Number(v))?.name ?? v}`
        : `Lý do: ${reasons.find((r) => r.code === v)?.name ?? v}`;
      return <Tag key={k} color="geekblue">{text}</Tag>;
    });
  };

  const open = (m: MappingRow | 'new') => {
    form.resetFields();
    form.setFieldsValue(m === 'new'
      ? { priority: 0, is_active: true }
      : { ...m, warehouse_id: m.conditions?.warehouse_id, channel_id: m.conditions?.channel_id, reason: m.conditions?.reason });
    setEditing(m);
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const body = {
        event_code: v.event_code,
        description: v.description,
        debit_account_id: v.debit_account_id,
        credit_account_id: v.credit_account_id,
        priority: v.priority ?? 0,
        is_active: v.is_active,
        conditions: { warehouse_id: v.warehouse_id ?? null, channel_id: v.channel_id ?? null, reason: v.reason ?? null },
      };
      return editing === 'new' ? api.post('/accounting/mappings', body) : api.put(`/accounting/mappings/${(editing as MappingRow).id}`, body);
    },
    onSuccess: () => {
      message.success('Đã lưu ánh xạ. Bấm "Dựng lại sổ" ở Sổ nhật ký chung để áp dụng cho chứng từ đã ghi sổ trong kỳ đang mở');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['account-mappings'] });
    },
    onError: (e) => message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/accounting/mappings/${id}`),
    onSuccess: () => { message.success('Đã xoá'); qc.invalidateQueries({ queryKey: ['account-mappings'] }); },
    onError: (e) => message.error(problemOf(e).title),
  });

  return (
    <Card title="Định khoản tự động (ánh xạ tài khoản)"
      extra={editable && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm quy tắc</Button>}>
      <Alert type="info" showIcon style={{ marginBottom: 12 }}
        message={'Mỗi nghiệp vụ dùng quy tắc khớp mọi điều kiện, ưu tiên cao nhất rồi nhiều điều kiện nhất; không khớp quy tắc nào thì dùng quy tắc mặc định. '
          + 'Phiếu thu / chi lấy TK Nợ / Có trên phiếu (theo quỹ và loại thu chi). Sửa ánh xạ chỉ áp dụng cho chứng từ ghi sổ sau đó, '
          + 'trừ khi "Dựng lại sổ" ở Sổ nhật ký chung.'} />
      <Space style={{ marginBottom: 12 }}>
        <Switch checked={onlyUsed} onChange={setOnlyUsed} /> Chỉ nghiệp vụ đang hạch toán tự động
      </Space>
      <DataTable<MappingRow>
        tableKey="account-mappings"
        rowKey="id" size="small" loading={isFetching} dataSource={items} pagination={false}
        columns={[
          { title: 'Nghiệp vụ', dataIndex: 'event_code', width: 340, render: (c: string, r) => (
            <span>
              {eventLabel(c) ?? r.description ?? c}{' '}
              {!eventLabel(c) && <Tag>Chưa áp dụng</Tag>}
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                {' '}· {c}{eventLabel(c) && r.description ? ` · ${r.description}` : ''}
              </span>
            </span>
          ) },
          { title: 'Điều kiện', dataIndex: 'conditions', render: conditionTags },
          { title: 'TK Nợ', key: 'dr', width: 220, render: (_, r) => `${r.debit_code} - ${r.debit_name}` },
          { title: 'TK Có', key: 'cr', width: 220, render: (_, r) => `${r.credit_code} - ${r.credit_name}` },
          { title: 'Ưu tiên', dataIndex: 'priority', width: 80, align: 'right' },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110, render: (a) => <ActiveTag active={a} /> },
          { key: 'a', width: 140, render: (_, r) => editable && (
            <Space size={4}>
              <Button size="small" onClick={() => open(r)}>Sửa</Button>
              <Popconfirm title="Xoá quy tắc này?" okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => remove.mutateAsync(r.id)}>
                <Button size="small" danger>Xoá</Button>
              </Popconfirm>
            </Space>
          ) },
        ]}
      />
      <CrudPopup open={editing !== null} variant="compact" width={720} title={editing === 'new' ? 'Thêm quy tắc ánh xạ' : 'Sửa quy tắc ánh xạ'}
        onClose={() => setEditing(null)} confirmLoading={save.isPending}
        onOk={() => form.validateFields().then((v) => save.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={24}>
              <Form.Item name="event_code" label="Nghiệp vụ" rules={[{ required: true, message: 'Chọn nghiệp vụ' }]}>
                <Select disabled={editing !== 'new'} showSearch optionFilterProp="label"
                  options={(data?.events ?? []).map((e) => ({ value: e.code, label: `${e.label} (${e.code})` }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="debit_account_id" label="TK Nợ" rules={[{ required: true, message: 'Chọn TK Nợ' }]}><PostableSelect /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="credit_account_id" label="TK Có" rules={[{ required: true, message: 'Chọn TK Có' }]}><PostableSelect /></Form.Item>
            </Col>
            <Col span={8}><Form.Item name="warehouse_id" label="Điều kiện: kho"><RefSelect catalog="warehouses" placeholder="Mọi kho" /></Form.Item></Col>
            <Col span={8}>
              <Form.Item name="channel_id" label="Điều kiện: kênh bán"><RefSelect catalog="sales-channels" placeholder="Mọi kênh" /></Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="reason" label="Điều kiện: lý do nhập / xuất khác">
                <Select allowClear placeholder="Mọi lý do" options={reasons.map((r) => ({ value: r.code, label: r.name }))} />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="description" label="Diễn giải"><Input /></Form.Item></Col>
            <Col span={6}><Form.Item name="priority" label="Ưu tiên"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="is_active" label="Đang sử dụng" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      </CrudPopup>
    </Card>
  );
}
