import { useState } from 'react';
import { App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Popconfirm, Row, Select, Switch, Tag } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { ActiveTag, RefSelect, applyFormErrors, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

export interface CashAccount {
  id: number;
  code: string;
  name: string;
  account_type: 'CASH' | 'BANK' | 'EWALLET';
  gl_account_id: number;
  gl_account_code: string;
  bank_name: string | null;
  bank_branch: string | null;
  account_no: string | null;
  account_holder: string | null;
  opening_balance: string;
  opening_date: string | null;
  balance: string;
  keeper_user_id: number | null;
  keeper_name: string | null;
  is_default: boolean;
  is_active: boolean;
  version: number;
}

export const ACCOUNT_TYPES = [{ value: 'CASH', label: 'Tiền mặt' }, { value: 'BANK', label: 'Ngân hàng' }, { value: 'EWALLET', label: 'Ví điện tử' }];
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/[^\d-]/g, '')),
};

export function useCashAccounts() {
  return useQuery({
    queryKey: ['cash-accounts'],
    queryFn: async () => (await api.get<{ items: CashAccount[] }>('/cash-accounts')).data.items,
  });
}

export default function CashAccountsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<CashAccount | 'new' | null>(null);
  const { data, isFetching, refetch } = useCashAccounts();
  const type = Form.useWatch('account_type', form) as string | undefined;

  const open = (a: CashAccount | 'new') => {
    form.resetFields();
    form.setFieldsValue(a === 'new'
      ? { account_type: 'CASH', opening_balance: 0, is_active: true, is_default: false }
      : { ...a, opening_balance: Number(a.opening_balance), opening_date: a.opening_date ? dayjs(a.opening_date) : null });
    setEditing(a);
  };

  const save = useMutation({
    mutationFn: async (v: Record<string, unknown>) => {
      const body = {
        ...v,
        opening_balance: String(v.opening_balance ?? 0),
        opening_date: (v.opening_date as dayjs.Dayjs | null)?.format('YYYY-MM-DD') ?? null,
        version: editing !== 'new' ? editing?.version : undefined,
      };
      return editing === 'new' ? api.post('/cash-accounts', body) : api.put(`/cash-accounts/${(editing as CashAccount).id}`, body);
    },
    onSuccess: () => {
      message.success('Đã lưu tài khoản quỹ');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      qc.invalidateQueries({ queryKey: ['options', 'cash-accounts'] });
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/cash-accounts/${id}`),
    onSuccess: () => { message.success('Đã xoá'); refetch(); },
    onError: (e) => void message.error(problemOf(e).title),
  });

  return (
    <Card title="Tài khoản quỹ"
      extra={can('cash.account.create') && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm quỹ</Button>}>
      <DataTable<CashAccount>
        tableKey="cash-accounts"
        rowKey="id" size="middle" loading={isFetching} dataSource={data} pagination={false}
        onRow={(r) => ({ onDoubleClick: () => can('cash.account.update') && open(r) })}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 110,
            render: (c, r) => (can('cash.account.update') ? <a onClick={() => open(r)}>{c}</a> : c) },
          { title: 'Tên quỹ', dataIndex: 'name', render: (n, r) => <>{n} {r.is_default && <Tag color="blue">Mặc định</Tag>}</> },
          { title: 'Loại', dataIndex: 'account_type', width: 110, render: (t) => ACCOUNT_TYPES.find((x) => x.value === t)?.label },
          { title: 'TK', dataIndex: 'gl_account_code', width: 80 },
          { title: 'Ngân hàng / số TK', key: 'bank', render: (_, r) => [r.bank_name, r.account_no].filter(Boolean).join(' · ') },
          { title: 'Số dư đầu', dataIndex: 'opening_balance', width: 130, align: 'right', render: fmtNumber },
          { title: 'Số dư hiện tại', dataIndex: 'balance', width: 140, align: 'right', render: (v) => <b>{fmtNumber(v)}</b> },
          { title: 'Thủ quỹ', dataIndex: 'keeper_name', width: 150 },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110, render: (a) => <ActiveTag active={a} /> },
          { key: 'a', width: 88, align: 'center', ellipsis: false, render: (_, r) => can('cash.account.delete') && (
            <Popconfirm title={`Xoá quỹ ${r.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
              onConfirm={() => remove.mutateAsync(r.id)}>
              <Button size="small" danger>Xoá</Button>
            </Popconfirm>
          ) },
        ]}
      />
      <CrudPopup open={editing !== null} variant="compact" width={760} title={editing === 'new' ? 'Thêm tài khoản quỹ' : 'Sửa tài khoản quỹ'}
        onClose={() => setEditing(null)} confirmLoading={save.isPending}
        onOk={() => form.validateFields().then((v) => save.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={6}><Form.Item name="code" label="Mã quỹ" rules={[{ required: true, message: 'Nhập mã' }]}><Input /></Form.Item></Col>
            <Col span={10}><Form.Item name="name" label="Tên quỹ" rules={[{ required: true, message: 'Nhập tên' }]}><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="account_type" label="Loại"><Select options={ACCOUNT_TYPES} /></Form.Item></Col>
            <Col span={12}>
              <Form.Item name="gl_account_id" label="TK kế toán (111x / 112x / 113x)" rules={[{ required: true, message: 'Chọn TK' }]}>
                <RefSelect catalog="gl-accounts" />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="keeper_user_id" label="Thủ quỹ"><RefSelect catalog="users" /></Form.Item></Col>
            {type !== 'CASH' && (
              <>
                <Col span={8}><Form.Item name="bank_name" label="Ngân hàng / ví"><Input /></Form.Item></Col>
                <Col span={8}><Form.Item name="bank_branch" label="Chi nhánh"><Input /></Form.Item></Col>
                <Col span={8}><Form.Item name="account_no" label="Số tài khoản"><Input /></Form.Item></Col>
                <Col span={12}><Form.Item name="account_holder" label="Chủ tài khoản"><Input /></Form.Item></Col>
              </>
            )}
            <Col span={6}>
              <Form.Item name="opening_balance" label="Số dư đầu"><InputNumber<number> className="miho-w-full" {...money} /></Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="opening_date" label="Ngày số dư đầu"><DatePicker format="DD/MM/YYYY" className="miho-w-full" /></Form.Item>
            </Col>
            <Col span={6}><Form.Item name="is_default" label="Quỹ mặc định" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col span={6}><Form.Item name="is_active" label="Đang sử dụng" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      </CrudPopup>
    </Card>
  );
}
