import { useMemo, useState } from 'react';
import { App, Button, Card, Col, Form, Input, Popconfirm, Row, Select, Space, Switch, Tag } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { ActiveTag, applyFormErrors } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import FilterBar from '@/components/ui/FilterBar';

export interface GlAccount {
  id: number;
  code: string;
  name: string;
  parent_id: number | null;
  level: number;
  nature: 'DEBIT' | 'CREDIT' | 'BOTH';
  is_postable: boolean;
  track_partner: boolean;
  is_system: boolean;
  is_active: boolean;
}

type Node = GlAccount & { children?: Node[] };

export const NATURES = [
  { value: 'DEBIT', label: 'Dư Nợ' },
  { value: 'CREDIT', label: 'Dư Có' },
  { value: 'BOTH', label: 'Lưỡng tính' },
];

export function useGlAccounts(enabled = true) {
  return useQuery({
    queryKey: ['gl-accounts'],
    enabled,
    queryFn: async () => (await api.get<{ items: GlAccount[] }>('/accounting/accounts')).data.items,
  });
}

/** Danh sách phẳng → cây theo TK cha (đã sắp theo số hiệu). */
function toTree(items: GlAccount[]): Node[] {
  const byId = new Map<number, Node>(items.map((a) => [a.id, { ...a }]));
  const roots: Node[] = [];
  for (const a of byId.values()) {
    const parent = a.parent_id != null ? byId.get(a.parent_id) : undefined;
    if (parent) (parent.children ??= []).push(a);
    else roots.push(a);
  }
  return roots;
}

export default function AccountsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<GlAccount | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const { data, isFetching } = useGlAccounts();

  const tree = useMemo(() => {
    const q = search.trim().toLowerCase();
    const items = data ?? [];
    if (!q) return toTree(items);
    return items.filter((a) => a.code.startsWith(q) || a.name.toLowerCase().includes(q)).map((a) => ({ ...a }));
  }, [data, search]);

  const open = (a: GlAccount | 'new', parent?: GlAccount) => {
    form.resetFields();
    form.setFieldsValue(a === 'new'
      ? { parent_id: parent?.id, code: parent?.code ?? '', nature: parent?.nature ?? 'DEBIT', track_partner: parent?.track_partner ?? false, is_active: true }
      : a);
    setEditing(a);
  };

  const reload = () => {
    qc.invalidateQueries({ queryKey: ['gl-accounts'] });
    qc.invalidateQueries({ queryKey: ['options', 'gl-accounts'] });
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) =>
      editing === 'new' ? api.post('/accounting/accounts', v) : api.put(`/accounting/accounts/${(editing as GlAccount).id}`, v),
    onSuccess: () => {
      message.success('Đã lưu tài khoản');
      setEditing(null);
      reload();
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/accounting/accounts/${id}`),
    onSuccess: () => { message.success('Đã xoá'); reload(); },
    onError: (e) => void message.error(problemOf(e).title),
  });

  return (
    <Card title="Hệ thống tài khoản (TT99/2025)"
      extra={can('accounting.account.create') && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm TK cấp 1</Button>}>
      <FilterBar
        search={search}
        onSearch={setSearch}
        placeholder="Tìm theo số hiệu, tên TK"
        onReload={reload}
      />
      <DataTable<Node>
        tableKey="gl-accounts"
        rowKey="id" size="small" loading={isFetching} dataSource={tree} pagination={false}
        expandable={{ defaultExpandAllRows: true }} key={tree.length}
        columns={[
          { title: 'Số hiệu', dataIndex: 'code', width: 160, render: (c, r) => (r.is_postable ? c : <b>{c}</b>) },
          { title: 'Tên tài khoản', dataIndex: 'name', render: (n, r) => (r.is_postable ? n : <b>{n}</b>) },
          { title: 'Tính chất', dataIndex: 'nature', width: 110, render: (v) => NATURES.find((x) => x.value === v)?.label },
          { title: 'Hạch toán', dataIndex: 'is_postable', width: 110,
            render: (p) => (p ? <Tag color="blue">Chi tiết</Tag> : <Tag>Tổng hợp</Tag>) },
          { title: 'Theo dõi đối tượng', dataIndex: 'track_partner', width: 140, render: (t) => (t ? <Tag color="purple">Có</Tag> : '') },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110, render: (a) => <ActiveTag active={a} /> },
          { key: 'a', width: 230, render: (_, r) => (
            <Space size={4}>
              {can('accounting.account.create') && <Button size="small" onClick={() => open('new', r)}>Thêm TK con</Button>}
              {can('accounting.account.update') && <Button size="small" onClick={() => open(r)}>Sửa</Button>}
              {can('accounting.account.delete') && !r.is_system && (
                <Popconfirm title={`Xoá TK ${r.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                  onConfirm={() => remove.mutateAsync(r.id)}>
                  <Button size="small" danger>Xoá</Button>
                </Popconfirm>
              )}
            </Space>
          ) },
        ]}
      />
      <CrudPopup open={editing !== null} variant="compact" width={640} title={editing === 'new' ? 'Thêm tài khoản' : `Sửa tài khoản ${(editing as GlAccount | null)?.code ?? ''}`}
        onClose={() => setEditing(null)} confirmLoading={save.isPending}
        onOk={() => form.validateFields().then((v) => save.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="parent_id" label="TK cha">
                <Select disabled={editing !== 'new'} allowClear showSearch optionFilterProp="label" placeholder="(TK cấp 1)"
                  options={(data ?? []).map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="code" label="Số hiệu" rules={[{ required: true, message: 'Nhập số hiệu' }]}
                extra={editing === 'new' ? 'TK con bắt đầu bằng số hiệu TK cha; TK cha sẽ chuyển thành TK tổng hợp' : undefined}>
                <Input disabled={editing !== 'new'} />
              </Form.Item>
            </Col>
            <Col span={24}><Form.Item name="name" label="Tên tài khoản" rules={[{ required: true, message: 'Nhập tên' }]}><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="nature" label="Tính chất"><Select options={NATURES} /></Form.Item></Col>
            <Col span={8}>
              <Form.Item name="track_partner" label="Theo dõi đối tượng" valuePropName="checked"><Switch /></Form.Item>
            </Col>
            <Col span={8}><Form.Item name="is_active" label="Đang sử dụng" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      </CrudPopup>
    </Card>
  );
}
