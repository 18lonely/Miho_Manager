import { useState } from 'react';
import {
  App, Button, Card, Checkbox, Col, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Row, Space,
  Table, Typography,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtNumber } from '@/components/common';

type Side = 'AR' | 'AP';

interface SummaryRow {
  partner_id: number;
  code: string;
  name: string;
  phone: string | null;
  credit_limit: string | null;
  balance: string;
  open_due: string;
  open_advance: string;
  overdue: string;
  aging: string[];
}

interface LedgerRow {
  id: number;
  doc_type: string;
  doc_code: string;
  doc_date: string;
  due_date: string | null;
  debit: string;
  credit: string;
  open_amount: string;
  description: string | null;
  balance: string;
}

interface Ledger {
  partner: { id: number; code: string; name: string; phone: string | null; credit_limit: string | null };
  opening: string;
  increase: string;
  decrease: string;
  closing: string;
  items: LedgerRow[];
}

const TEXT: Record<Side, { title: string; perm: string; inc: string; dec: string; advance: string }> = {
  AR: { title: 'Công nợ phải thu', perm: 'debt.receivable', inc: 'Phát sinh tăng (bán hàng)', dec: 'Phát sinh giảm (thu tiền)', advance: 'Khách trả trước' },
  AP: { title: 'Công nợ phải trả', perm: 'debt.payable', inc: 'Phát sinh tăng (mua hàng)', dec: 'Phát sinh giảm (trả tiền)', advance: 'Đã trả trước' },
};
const DOC_LABEL: Record<string, string> = {
  SALES_ORDER: 'Đơn bán', STOCK_RECEIPT: 'Phiếu nhập', CASH_VOUCHER: 'Phiếu thu/chi', CASH_VOUCHER_CANCEL: 'Huỷ phiếu thu/chi',
  OPENING: 'Số dư đầu kỳ', COD_SETTLEMENT: 'Đối soát COD/sàn', EXPENSE: 'Chi phí hoạt động',
};
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/[^\d-]/g, '')),
};

function agingLabels(bounds: number[]) {
  return [
    'Chưa đến hạn',
    ...bounds.slice(1).map((b, i) => `Quá hạn ${bounds[i] + 1}–${b}`),
    `Quá hạn > ${bounds[bounds.length - 1]}`,
  ];
}

export default function DebtsPage({ side }: { side: Side }) {
  const t = TEXT[side];
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [q, setQ] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [page, setPage] = useState(1);
  const [partner, setPartner] = useState<number | null>(null);
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null]>([null, null]);
  const [adding, setAdding] = useState(false);

  const summary = useQuery({
    queryKey: ['debt-summary', side, q, onlyOpen, page],
    queryFn: async () => (await api.get<{ page: { items: SummaryRow[]; total: number }; aging_bounds: number[] }>('/debts/summary', {
      params: { side, q: q || undefined, only_open: onlyOpen, page, page_size: 20 },
    })).data,
    placeholderData: (prev) => prev,
  });
  const ledger = useQuery({
    queryKey: ['debt-ledger', side, partner, range[0]?.format('YYYY-MM-DD'), range[1]?.format('YYYY-MM-DD')],
    enabled: partner !== null,
    queryFn: async () => (await api.get<Ledger>('/debts/ledger', {
      params: { side, partner_id: partner, from: range[0]?.format('YYYY-MM-DD'), to: range[1]?.format('YYYY-MM-DD') },
    })).data,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['debt-summary', side] });
    qc.invalidateQueries({ queryKey: ['debt-ledger', side] });
  };

  const addOpening = useMutation({
    mutationFn: async (v: Record<string, unknown>) => api.post('/debts/opening', {
      ...v, side, amount: String(v.amount ?? 0),
      doc_date: (v.doc_date as Dayjs).format('YYYY-MM-DD'),
      due_date: (v.due_date as Dayjs | null)?.format('YYYY-MM-DD') ?? null,
    }),
    onSuccess: () => { message.success('Đã nhập số dư đầu kỳ'); setAdding(false); refresh(); },
    onError: (e) => message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });
  const removeOpening = useMutation({
    mutationFn: (id: number) => api.delete(`/debts/opening/${id}`),
    onSuccess: () => { message.success('Đã xoá số dư đầu kỳ'); refresh(); },
    onError: (e) => message.error(problemOf(e).title),
  });

  const bounds = summary.data?.aging_bounds ?? [0, 30, 60, 90];
  const labels = agingLabels(bounds);
  const l = ledger.data;

  return (
    <Card title={t.title}>
      <FilterBar
        placeholder="Tìm mã, tên, SĐT đối tác"
        onSearch={(v) => { setQ(v); setPage(1); }}
        onReload={() => summary.refetch()}
        extra={can('debt.opening.create') && (
          <Button icon={<PlusOutlined />} onClick={() => { form.resetFields(); form.setFieldsValue({ doc_date: dayjs() }); setAdding(true); }}>
            Nhập số dư đầu kỳ
          </Button>
        )}
      >
        <Checkbox checked={onlyOpen} onChange={(e) => { setOnlyOpen(e.target.checked); setPage(1); }}>Chỉ đối tác còn số dư</Checkbox>
      </FilterBar>
      <Table<SummaryRow>
        rowKey="partner_id" size="middle" loading={summary.isFetching} dataSource={summary.data?.page.items}
        scroll={{ x: 1300 }}
        pagination={{ current: page, pageSize: 20, total: summary.data?.page.total, onChange: setPage }}
        onRow={(r) => ({ onDoubleClick: () => setPartner(r.partner_id) })}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 110, fixed: 'left', render: (c, r) => <a onClick={() => setPartner(r.partner_id)}>{c}</a> },
          { title: 'Đối tác', dataIndex: 'name', width: 200, fixed: 'left' },
          { title: 'Số dư', dataIndex: 'balance', width: 130, align: 'right', render: (v) => <b>{fmtNumber(v)}</b> },
          { title: 'Quá hạn', dataIndex: 'overdue', width: 120, align: 'right',
            render: (v) => <Typography.Text type={Number(v) > 0 ? 'danger' : undefined}>{fmtNumber(v)}</Typography.Text> },
          ...labels.map((label, i) => ({
            title: label, key: `a${i}`, width: 115, align: 'right' as const,
            render: (_: unknown, r: SummaryRow) => (Number(r.aging[i]) ? fmtNumber(r.aging[i]) : ''),
          })),
          { title: t.advance, dataIndex: 'open_advance', width: 120, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
          ...(side === 'AR' ? [{
            title: 'Hạn mức', dataIndex: 'credit_limit', width: 120, align: 'right' as const,
            render: (v: string | null, r: SummaryRow) => (v == null ? '' : (
              <Typography.Text type={Number(r.balance) > Number(v) ? 'danger' : undefined}>{fmtNumber(v)}</Typography.Text>
            )),
          }] : []),
        ]}
      />

      <Drawer open={partner !== null} width={1100} onClose={() => setPartner(null)} destroyOnClose
        title={l ? `Sổ chi tiết công nợ — ${l.partner.code} ${l.partner.name}` : 'Sổ chi tiết công nợ'}>
        <Space style={{ marginBottom: 12 }}>
          <DatePicker.RangePicker format="DD/MM/YYYY" value={range} onChange={(r) => setRange(r ? [r[0], r[1]] : [null, null])} />
        </Space>
        {l && (
          <Descriptions size="small" bordered column={4} style={{ marginBottom: 12 }}>
            <Descriptions.Item label="Đầu kỳ">{fmtNumber(l.opening)}</Descriptions.Item>
            <Descriptions.Item label={t.inc}>{fmtNumber(l.increase)}</Descriptions.Item>
            <Descriptions.Item label={t.dec}>{fmtNumber(l.decrease)}</Descriptions.Item>
            <Descriptions.Item label="Cuối kỳ"><b>{fmtNumber(l.closing)}</b></Descriptions.Item>
          </Descriptions>
        )}
        <Table<LedgerRow>
          rowKey="id" size="small" loading={ledger.isFetching} dataSource={l?.items} pagination={{ pageSize: 50 }}
          columns={[
            { title: 'Ngày', dataIndex: 'doc_date', width: 100, render: fmtDate },
            { title: 'Chứng từ', dataIndex: 'doc_code', width: 130 },
            { title: 'Loại', dataIndex: 'doc_type', width: 130, render: (v) => DOC_LABEL[v] ?? v },
            { title: 'Diễn giải', dataIndex: 'description' },
            { title: 'Hạn', dataIndex: 'due_date', width: 100, render: fmtDate },
            { title: 'Nợ', dataIndex: 'debit', width: 120, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
            { title: 'Có', dataIndex: 'credit', width: 120, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
            { title: 'Còn mở', dataIndex: 'open_amount', width: 110, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
            { title: 'Số dư', dataIndex: 'balance', width: 130, align: 'right', render: fmtNumber },
            { key: 'a', width: 70, render: (_, r) => r.doc_type === 'OPENING' && can('debt.opening.delete')
              && Number(r.open_amount) === Number(r.debit) + Number(r.credit) && (
                <Popconfirm title="Xoá số dư đầu kỳ này?" okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                  onConfirm={() => removeOpening.mutateAsync(r.id)}>
                  <Button size="small" danger>Xoá</Button>
                </Popconfirm>
              ) },
          ]}
        />
      </Drawer>

      <Modal open={adding} title={`Nhập số dư đầu kỳ — ${t.title.toLowerCase()}`} onCancel={() => setAdding(false)}
        confirmLoading={addOpening.isPending} destroyOnClose
        onOk={() => form.validateFields().then((v) => addOpening.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Form.Item name="partner_id" label="Đối tác" rules={[{ required: true, message: 'Chọn đối tác' }]}>
            <RefSelect catalog="partners" params={side === 'AP' ? { kind: 'supplier' } : undefined} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="amount" label="Số dư" rules={[{ required: true, message: 'Nhập số dư' }]}
                tooltip={side === 'AR' ? 'Dương = khách còn nợ; âm = khách trả trước' : 'Dương = còn nợ NCC; âm = đã trả trước cho NCC'}>
                <InputNumber<number> style={{ width: '100%' }} {...money} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="doc_date" label="Ngày số dư" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="due_date" label="Hạn thanh toán"><DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="Diễn giải"><Input placeholder="Số dư công nợ đầu kỳ" /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
