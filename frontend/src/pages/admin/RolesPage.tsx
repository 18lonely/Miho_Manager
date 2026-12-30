import { useMemo, useState } from 'react';
import { App, Button, Card, Checkbox, Collapse, Form, Input, Popconfirm, Radio, Space, Table, Tag, Typography } from 'antd';
import { PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { applyFormErrors } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface RoleRow {
  id: number;
  code: string;
  name: string;
  description: string | null;
  data_scope: 'ALL' | 'WAREHOUSE' | 'OWN';
  is_system: boolean;
  user_count: number;
  permission_count: number;
}

interface PermTree {
  modules: {
    module: string;
    name: string;
    features: { feature: string; name: string; actions: { code: string; action: string; name: string }[] }[];
  }[];
}

const SCOPES = {
  ALL: { label: 'Toàn bộ dữ liệu', color: 'blue' },
  WAREHOUSE: { label: 'Theo kho được gán', color: 'orange' },
  OWN: { label: 'Khách hàng / đơn mình phụ trách', color: 'purple' },
} as const;

/** Ma trận tích quyền: mỗi chức năng là một dòng, mỗi thao tác (nút) là một ô. */
function PermissionMatrix({ tree, value = [], onChange, disabled }: {
  tree: PermTree;
  value?: string[];
  onChange?: (v: string[]) => void;
  disabled?: boolean;
}) {
  const set = useMemo(() => new Set(value), [value]);
  const toggle = (codes: string[], on: boolean) => {
    const next = new Set(set);
    codes.forEach((c) => (on ? next.add(c) : next.delete(c)));
    onChange?.([...next]);
  };
  const state = (codes: string[]) => {
    const n = codes.filter((c) => set.has(c)).length;
    return { checked: n > 0 && n === codes.length, indeterminate: n > 0 && n < codes.length, n };
  };

  return (
    <Collapse
      size="small"
      items={tree.modules.map((m) => {
        const codes = m.features.flatMap((f) => f.actions.map((a) => a.code));
        const s = state(codes);
        return {
          key: m.module,
          label: (
            <Space onClick={(e) => e.stopPropagation()}>
              <Checkbox checked={s.checked} indeterminate={s.indeterminate} disabled={disabled}
                onChange={(e) => toggle(codes, e.target.checked)} />
              <Typography.Text strong>{m.name}</Typography.Text>
              <Typography.Text type="secondary">{s.n}/{codes.length}</Typography.Text>
            </Space>
          ),
          children: (
            <Table
              size="small"
              pagination={false}
              rowKey="feature"
              dataSource={m.features}
              columns={[
                {
                  title: 'Chức năng', key: 'f', width: 260,
                  render: (_, f) => {
                    const fc = f.actions.map((a) => a.code);
                    const fs = state(fc);
                    return (
                      <Checkbox checked={fs.checked} indeterminate={fs.indeterminate} disabled={disabled}
                        onChange={(e) => toggle(fc, e.target.checked)}>{f.name}</Checkbox>
                    );
                  },
                },
                {
                  title: 'Thao tác được phép', key: 'a',
                  render: (_, f) => (
                    <Space wrap size={[12, 4]}>
                      {f.actions.map((a) => (
                        <Checkbox key={a.code} checked={set.has(a.code)} disabled={disabled}
                          onChange={(e) => toggle([a.code], e.target.checked)}>{a.name}</Checkbox>
                      ))}
                    </Space>
                  ),
                },
              ]}
            />
          ),
        };
      })}
    />
  );
}

export default function RolesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null);

  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api.get<RoleRow[]>('/admin/roles')).data });
  const tree = useQuery({ queryKey: ['perm-tree'], staleTime: Infinity, queryFn: async () => (await api.get<PermTree>('/admin/permissions')).data });
  const isAdminRole = editing !== 'new' && editing?.code === 'ADMIN';
  const readOnly = editing !== 'new' && !can('admin.role.update');

  const open = async (r: RoleRow | 'new') => {
    form.resetFields();
    if (r === 'new') form.setFieldsValue({ data_scope: 'ALL', permissions: [] });
    else form.setFieldsValue((await api.get(`/admin/roles/${r.id}`)).data);
    setEditing(r);
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => (editing === 'new' ? api.post('/admin/roles', v) : api.put(`/admin/roles/${(editing as RoleRow).id}`, v)),
    onSuccess: () => {
      message.success('Đã lưu vai trò. Người dùng thuộc vai trò sẽ nhận quyền mới ngay.');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['roles'] });
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/roles/${id}`),
    onSuccess: () => {
      message.success('Đã xoá vai trò');
      qc.invalidateQueries({ queryKey: ['roles'] });
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  return (
    <Card title="Vai trò & phân quyền"
      extra={can('admin.role.create') && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm vai trò</Button>}>
      <DataTable<RoleRow>
        tableKey="admin-roles"
        rowKey="id"
        loading={roles.isFetching}
        dataSource={roles.data}
        pagination={false}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 140, render: (c, r) => <Space>{c}{r.is_system && <Tag>Hệ thống</Tag>}</Space> },
          { title: 'Tên vai trò', dataIndex: 'name', render: (n, r) => <a onClick={() => open(r)}>{n}</a> },
          { title: 'Phạm vi dữ liệu', dataIndex: 'data_scope', width: 260,
            render: (s: RoleRow['data_scope']) => <Tag color={SCOPES[s].color}>{SCOPES[s].label}</Tag> },
          { title: 'Số quyền', dataIndex: 'permission_count', width: 100, align: 'right' },
          { title: 'Người dùng', dataIndex: 'user_count', width: 110, align: 'right' },
          {
            key: 'a', width: 96, align: 'right',
            render: (_, r) => (
              <Space>
                <Button size="small" type="text" icon={<PencilSimple />} onClick={() => open(r)} />
                {can('admin.role.delete') && !r.is_system && (
                  <Popconfirm title="Xoá vai trò này?" okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(r.id)}>
                    <Button size="small" type="text" danger icon={<Trash />} />
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={900}
        title={editing === 'new' ? 'Thêm vai trò' : `Vai trò: ${(editing as RoleRow | null)?.name ?? ''}`}
        onClose={() => setEditing(null)}
        extra={!readOnly && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu</Button>}
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)} disabled={readOnly}>
          <Space align="start" wrap>
            <Form.Item name="code" label="Mã" rules={[{ required: true, message: 'Nhập mã' }]} className="miho-w-180">
              <Input disabled={editing !== 'new'} />
            </Form.Item>
            <Form.Item name="name" label="Tên vai trò" rules={[{ required: true, message: 'Nhập tên' }]} className="miho-w-300">
              <Input />
            </Form.Item>
          </Space>
          <Form.Item name="description" label="Mô tả"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="data_scope" label="Phạm vi dữ liệu">
            <Radio.Group disabled={isAdminRole}>
              {Object.entries(SCOPES).map(([k, v]) => <Radio key={k} value={k}>{v.label}</Radio>)}
            </Radio.Group>
          </Form.Item>
          <Form.Item name="permissions" label="Quyền theo từng chức năng / nút"
            extra={isAdminRole ? 'Vai trò Quản trị hệ thống luôn có toàn bộ quyền.' : undefined}>
            {tree.data ? <PermissionMatrix tree={tree.data} disabled={isAdminRole || readOnly} /> : <Card loading />}
          </Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}
