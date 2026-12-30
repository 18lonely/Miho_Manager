import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, InputNumber, Popconfirm, Select, Tag } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { applyFormErrors, fmtDateTime, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface IpRule {
  id: number;
  cidr: string;
  rule_type: 'BLACKLIST' | 'WHITELIST' | 'TRUSTED';
  rate_limit_per_min: number | null;
  note: string | null;
  created_at: string;
}

const TYPES = [
  { value: 'BLACKLIST', label: 'Chặn', color: 'red', hint: 'Mọi request API từ IP này bị từ chối (403).' },
  { value: 'WHITELIST', label: 'Bỏ giới hạn', color: 'green', hint: 'Không giới hạn tần suất theo IP; giới hạn theo người dùng, đăng nhập, upload vẫn áp.' },
  { value: 'TRUSTED', label: 'Tin cậy', color: 'blue', hint: 'Hạn mức theo IP riêng, vd IP văn phòng nhiều người dùng chung.' },
];

export default function IpRulesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<IpRule | 'new' | null>(null);
  const type = Form.useWatch('rule_type', form) as string | undefined;
  const { data, isFetching } = useQuery({
    queryKey: ['ip-rules'],
    queryFn: async () => (await api.get<{ items: IpRule[]; your_ip: string | null }>('/monitor/ip-rules')).data,
  });

  const open = (r: IpRule | 'new') => {
    form.resetFields();
    form.setFieldsValue(r === 'new' ? { rule_type: 'TRUSTED', rate_limit_per_min: 3000 } : r);
    setEditing(r);
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => (editing === 'new'
      ? api.post('/monitor/ip-rules', v)
      : api.put(`/monitor/ip-rules/${(editing as IpRule).id}`, v)),
    onSuccess: () => {
      message.success('Đã lưu quy tắc IP');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['ip-rules'] });
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/monitor/ip-rules/${id}`),
    onSuccess: () => { message.success('Đã xoá'); qc.invalidateQueries({ queryKey: ['ip-rules'] }); },
    onError: (e) => void message.error(problemOf(e).title),
  });

  return (
    <Card title="Quy tắc IP"
      extra={can('monitor.ip.create') && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm quy tắc</Button>}>
      <Alert type="info" showIcon className="miho-mb-3"
        message={<>IP của bạn: <b>{data?.your_ip ?? '—'}</b>. Dải cụ thể nhất chứa IP được áp; cùng dải thì Chặn &gt; Bỏ giới hạn &gt; Tin cậy. IP không có quy tắc dùng hạn mức theo IP trên màn Cấu hình hệ thống.</>} />
      <DataTable<IpRule>
        tableKey="ip-rules"
        rowKey="id" size="middle" loading={isFetching} dataSource={data?.items} pagination={false}
        onRow={(r) => ({ onDoubleClick: () => can('monitor.ip.update') && open(r) })}
        columns={[
          { title: 'IP / dải CIDR', dataIndex: 'cidr', width: 220,
            render: (c, r) => (can('monitor.ip.update') ? <a onClick={() => open(r)}>{c}</a> : c) },
          { title: 'Loại', dataIndex: 'rule_type', width: 130,
            render: (t) => { const x = TYPES.find((y) => y.value === t); return <Tag color={x?.color}>{x?.label ?? t}</Tag>; } },
          { title: 'Hạn mức / phút', dataIndex: 'rate_limit_per_min', width: 140, align: 'right', render: (v) => (v == null ? '' : fmtNumber(v)) },
          { title: 'Ghi chú', dataIndex: 'note' },
          { title: 'Tạo lúc', dataIndex: 'created_at', width: 150, render: fmtDateTime },
          { key: 'a', width: 80, render: (_, r) => can('monitor.ip.delete') && (
            <Popconfirm title={`Xoá quy tắc ${r.cidr}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
              onConfirm={() => remove.mutateAsync(r.id)}>
              <Button size="small" danger>Xoá</Button>
            </Popconfirm>
          ) },
        ]}
      />
      <CrudPopup open={editing !== null} variant="compact" title={editing === 'new' ? 'Thêm quy tắc IP' : 'Sửa quy tắc IP'}
        onClose={() => setEditing(null)} confirmLoading={save.isPending}
        onOk={() => form.validateFields().then((v) => save.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Form.Item name="cidr" label="IP hoặc dải CIDR" rules={[{ required: true, message: 'Nhập IP' }]}
            extra="Ví dụ 113.161.10.25 hoặc 113.161.10.0/24">
            <Input />
          </Form.Item>
          <Form.Item name="rule_type" label="Loại" extra={TYPES.find((x) => x.value === type)?.hint}>
            <Select options={TYPES} />
          </Form.Item>
          {type === 'TRUSTED' && (
            <Form.Item name="rate_limit_per_min" label="Hạn mức (request / phút)" rules={[{ required: true, message: 'Nhập hạn mức' }]}>
              <InputNumber<number> min={60} max={100000} className="miho-w-full" />
            </Form.Item>
          )}
          <Form.Item name="note" label="Ghi chú"><Input maxLength={255} /></Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}
