import { lazy, Suspense, useMemo, useState } from 'react';
import {
  App, Button, Card, Checkbox, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Space,
  Table, Tag, Typography,
} from 'antd';
import { CaretLeft, CaretRight, Plus } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useCursorPaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import ImportExcel from '@/components/ImportExcel';
import CrudPopup from '@/components/ui/CrudPopup';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportExportButton } from '@/pages/reports/reportCommon';

const PartnerDetail = lazy(() => import('@/pages/partners/PartnerDetail'));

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

/** Phần đầu sổ chi tiết công nợ đi kèm trang dòng (`items`, `next_cursor`). */
interface LedgerHead {
  partner: { id: number; code: string; name: string; phone: string | null; credit_limit: string | null };
  opening: string;
  increase: string;
  decrease: string;
  closing: string;
}

interface OffsetAvailable { sources: LedgerRow[]; targets: LedgerRow[]; max: string }

interface OffsetRow {
  id: number;
  code: string;
  offset_date: string;
  amount: string;
  note: string | null;
  status: 'POSTED' | 'CANCELLED';
  cancel_reason: string | null;
  created_by_name: string | null;
  lines: { source_code: string; target_code: string; amount: string }[];
}

const TEXT: Record<Side, { title: string; perm: string; inc: string; dec: string; advance: string }> = {
  AR: { title: 'Công nợ phải thu', perm: 'debt.receivable', inc: 'Phát sinh tăng (bán hàng)', dec: 'Phát sinh giảm (thu tiền)', advance: 'Khách trả trước' },
  AP: { title: 'Công nợ phải trả', perm: 'debt.payable', inc: 'Phát sinh tăng (mua hàng)', dec: 'Phát sinh giảm (trả tiền)', advance: 'Đã trả trước' },
};
export const DOC_LABEL: Record<string, string> = {
  SALES_ORDER: 'Đơn bán', STOCK_RECEIPT: 'Phiếu nhập', CASH_VOUCHER: 'Phiếu thu/chi', CASH_VOUCHER_CANCEL: 'Huỷ phiếu thu/chi',
  OPENING: 'Số dư đầu kỳ', COD_SETTLEMENT: 'Đối soát COD/sàn', EXPENSE: 'Chi phí hoạt động',
};
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/[^\d-]/g, '')),
};

export function agingLabels(bounds: number[]) {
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
  const [viewPartner, setViewPartner] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [page, setPage] = useState(1);
  const [partner, setPartner] = useState<number | null>(null);
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null]>([null, null]);
  const [adding, setAdding] = useState(false);
  const [offsetting, setOffsetting] = useState(false);
  const [cancelling, setCancelling] = useState<OffsetRow | null>(null);
  const [offsetForm] = Form.useForm();
  const [cancelForm] = Form.useForm();

  const exportParams = useMemo(
    () => ({ side, q: q || undefined, only_open: onlyOpen }),
    [side, q, onlyOpen],
  );
  const canExport = can(`${t.perm}.view`) && can(`${t.perm}.export`);
  const canCreateOpening = can('debt.opening.create');

  const summary = useQuery({
    queryKey: ['debt-summary', side, q, onlyOpen, page],
    queryFn: async () => (await api.get<{ page: { items: SummaryRow[]; total: number }; aging_bounds: number[] }>('/debts/summary', {
      params: { side, q: q || undefined, only_open: onlyOpen, page, page_size: 20 },
    })).data,
    placeholderData: (prev) => prev,
  });
  const ledger = useCursorPaged<LedgerRow, LedgerHead>('/debts/ledger', {
    side, partner_id: partner, from: range[0]?.format('YYYY-MM-DD'), to: range[1]?.format('YYYY-MM-DD'), page_size: 100,
  }, { cursorParam: 'after', enabled: partner !== null });
  const offsets = useQuery({
    queryKey: ['debt-offsets', side, partner],
    enabled: partner !== null,
    queryFn: async () => (await api.get<{ items: OffsetRow[] }>('/debts/offsets', { params: { side, partner_id: partner } })).data.items,
  });
  const available = useQuery({
    queryKey: ['debt-offset-available', side, partner],
    enabled: partner !== null && offsetting,
    queryFn: async () => (await api.get<OffsetAvailable>('/debts/offsets/available', { params: { side, partner_id: partner } })).data,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['debt-summary', side] });
    qc.invalidateQueries({ queryKey: ['cursor', '/debts/ledger'] });
    qc.invalidateQueries({ queryKey: ['debt-offsets', side] });
    qc.invalidateQueries({ queryKey: ['debt-offset-available', side] });
  };

  const addOpening = useMutation({
    mutationFn: async (v: Record<string, unknown>) => api.post('/debts/opening', {
      ...v, side, amount: String(v.amount ?? 0),
      doc_date: (v.doc_date as Dayjs).format('YYYY-MM-DD'),
      due_date: (v.due_date as Dayjs | null)?.format('YYYY-MM-DD') ?? null,
    }),
    onSuccess: () => { message.success('Đã nhập số dư đầu kỳ'); setAdding(false); refresh(); },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });
  const removeOpening = useMutation({
    mutationFn: (id: number) => api.delete(`/debts/opening/${id}`),
    onSuccess: () => { message.success('Đã xoá số dư đầu kỳ'); refresh(); },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const createOffset = useMutation({
    mutationFn: async (v: { amount?: number | null; note?: string }) => (await api.post<{ code: string; amount: string }>('/debts/offsets', {
      side, partner_id: partner, amount: v.amount == null ? null : String(v.amount), note: v.note,
    })).data,
    onSuccess: (r) => { message.success(`Đã cấn trừ ${fmtNumber(r.amount)} (phiếu ${r.code})`); setOffsetting(false); refresh(); },
    onError: (e) => void message.error(applyFormErrors(offsetForm, e) ?? 'Dữ liệu chưa hợp lệ'),
  });
  const cancelOffset = useMutation({
    mutationFn: (v: { reason: string }) => api.post(`/debts/offsets/${cancelling?.id}/cancel`, v),
    onSuccess: () => { message.success('Đã huỷ phiếu cấn trừ'); setCancelling(null); refresh(); },
    onError: (e) => void message.error(applyFormErrors(cancelForm, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const bounds = summary.data?.aging_bounds ?? [0, 30, 60, 90];
  const labels = agingLabels(bounds);
  const l = ledger.data;

  return (
    <Card
      title={t.title}
      extra={(canExport || canCreateOpening) && (
        <Space wrap>
          {canCreateOpening && (
            <ImportExcel kind={side === 'AR' ? 'debt_receivable' : 'debt_payable'} label="Import số dư đầu kỳ" onDone={refresh} />
          )}
          {canExport && (
            <ReportExportButton
              url="/debts/summary/export"
              params={exportParams}
              fallbackFilename="cong-no.xlsx"
              allowed={canExport}
            />
          )}
          {canCreateOpening && (
            <Button type="primary" icon={<Plus />} onClick={() => { form.resetFields(); form.setFieldsValue({ doc_date: dayjs() }); setAdding(true); }}>
              Nhập số dư đầu kỳ
            </Button>
          )}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm mã, tên, SĐT đối tác"
        onSearch={(v) => { setQ(v); setPage(1); }}
        onReload={() => summary.refetch()}
      >
        <Checkbox checked={onlyOpen} onChange={(e) => { setOnlyOpen(e.target.checked); setPage(1); }}>Chỉ đối tác còn số dư</Checkbox>
      </FilterBar>
      <DataTable<SummaryRow>
        tableKey={`debts-${side.toLowerCase()}`}
        rowKey="partner_id" size="middle" loading={summary.isFetching} dataSource={summary.data?.page.items}
        scroll={{ x: 1300 }}
        pagination={{ current: page, pageSize: 20, total: summary.data?.page.total, onChange: setPage }}
        onRow={(r) => ({ onDoubleClick: () => setPartner(r.partner_id) })}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 110, fixed: 'left', render: (c, r) => <a onClick={() => setPartner(r.partner_id)}>{c}</a> },
          { title: 'Đối tác', dataIndex: 'name', width: 200, fixed: 'left', render: (name, r) => (
            <a onClick={(e) => { e.stopPropagation(); setViewPartner(r.partner_id); }}>{name}</a>
          ) },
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

      <CrudPopup open={partner !== null} variant="wide" width={1100} onClose={() => setPartner(null)}
        title={l ? `Sổ chi tiết công nợ — ${l.partner.code} ${l.partner.name}` : 'Sổ chi tiết công nợ'}>
        <Space className="miho-mb-3" wrap>
          <ResponsiveRangePicker allowClear value={range} onChange={(r) => setRange(r ? [r[0], r[1]] : [null, null])} />
          {can('debt.offset.create') && (
            <Button onClick={() => { offsetForm.resetFields(); setOffsetting(true); }}>Cấn trừ trả trước</Button>
          )}
        </Space>
        {l && (
          <Descriptions size="small" bordered column={4} className="miho-mb-3">
            <Descriptions.Item label="Đầu kỳ">{fmtNumber(l.opening)}</Descriptions.Item>
            <Descriptions.Item label={t.inc}>{fmtNumber(l.increase)}</Descriptions.Item>
            <Descriptions.Item label={t.dec}>{fmtNumber(l.decrease)}</Descriptions.Item>
            <Descriptions.Item label="Cuối kỳ"><b>{fmtNumber(l.closing)}</b></Descriptions.Item>
          </Descriptions>
        )}
        <Table<LedgerRow>
          rowKey="id" size="small" loading={ledger.isFetching} dataSource={l?.items} pagination={false}
          footer={() => (
            <Space className="miho-flex-end-full">
              <Typography.Text type="secondary">Trang {ledger.pageNo} (100 dòng / trang)</Typography.Text>
              <Button icon={<CaretLeft />} disabled={!ledger.prev || ledger.isFetching} onClick={ledger.prev}>Trước</Button>
              <Button disabled={!ledger.next || ledger.isFetching} onClick={ledger.next}>Sau <CaretRight /></Button>
            </Space>
          )}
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
        {!!offsets.data?.length && (
          <>
            <Typography.Title level={5} className="miho-mt-4">Phiếu cấn trừ trả trước</Typography.Title>
            <Table<OffsetRow>
              rowKey="id" size="small" pagination={false} dataSource={offsets.data}
              columns={[
                { title: 'Số phiếu', dataIndex: 'code', width: 130 },
                { title: 'Ngày', dataIndex: 'offset_date', width: 100, render: fmtDate },
                { title: 'Chi tiết', key: 'lines', render: (_, r) => r.lines.map((x) => (
                  <div key={`${x.source_code}-${x.target_code}-${x.amount}`}>{x.source_code} → {x.target_code}: {fmtNumber(x.amount)}</div>
                )) },
                { title: 'Ghi chú', dataIndex: 'note', render: (v, r) => (r.status === 'CANCELLED' ? `Huỷ: ${r.cancel_reason ?? ''}` : v) },
                { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
                { title: 'Số tiền', dataIndex: 'amount', width: 120, align: 'right', render: fmtNumber },
                { title: 'Trạng thái', dataIndex: 'status', width: 100,
                  render: (v) => (v === 'POSTED' ? <Tag color="green">Đã cấn trừ</Tag> : <Tag color="red">Đã huỷ</Tag>) },
                { key: 'a', width: 70, render: (_, r) => r.status === 'POSTED' && can('debt.offset.cancel') && (
                  <Button size="small" danger onClick={() => { cancelForm.resetFields(); setCancelling(r); }}>Huỷ</Button>
                ) },
              ]}
            />
          </>
        )}
      </CrudPopup>

      <CrudPopup open={offsetting} variant="compact" title={`Cấn trừ trả trước — ${l?.partner.name ?? ''}`} onClose={() => setOffsetting(false)}
        confirmLoading={createOffset.isPending} width={720}
        okDisabled={!Number(available.data?.max)} okText="Cấn trừ"
        onOk={() => offsetForm.validateFields().then((v) => createOffset.mutate(v)).catch(() => undefined)}>
        <Typography.Paragraph type="secondary">
          {t.advance} còn mở được cấn trừ vào các khoản nợ còn mở: trả trước cũ trước, khoản nợ hạn cũ trước.
          Không lập phiếu thu / chi, không sinh bút toán. Tiền đặt cọc của đơn chưa giao và khoản đối soát COD / sàn không dùng ở đây.
        </Typography.Paragraph>
        <Row gutter={12}>
          {([['sources', t.advance], ['targets', 'Khoản nợ còn mở']] as const).map(([key, title]) => (
            <Col span={12} key={key}>
              <Table<LedgerRow>
                rowKey="id" size="small" pagination={false} loading={available.isFetching} title={() => <b>{title}</b>}
                dataSource={available.data?.[key]} scroll={{ y: 200 }} locale={{ emptyText: 'Không có' }}
                columns={[
                  { title: 'Chứng từ', dataIndex: 'doc_code' },
                  { title: key === 'sources' ? 'Ngày' : 'Hạn', key: 'd', width: 95,
                    render: (_, r) => fmtDate(key === 'sources' ? r.doc_date : r.due_date) },
                  { title: 'Còn mở', dataIndex: 'open_amount', width: 110, align: 'right', render: fmtNumber },
                ]}
              />
            </Col>
          ))}
        </Row>
        <Form form={offsetForm} layout="vertical" className="miho-mt-3">
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item name="amount" label={`Số tiền (tối đa ${fmtNumber(available.data?.max ?? 0)})`}
                tooltip="Bỏ trống = cấn trừ tối đa">
                <InputNumber<number> className="miho-w-full" min={1} max={Number(available.data?.max ?? 0)} {...money} />
              </Form.Item>
            </Col>
            <Col span={14}>
              <Form.Item name="note" label="Ghi chú"><Input /></Form.Item>
            </Col>
          </Row>
        </Form>
      </CrudPopup>

      <CrudPopup open={cancelling !== null} variant="confirm" title={`Huỷ phiếu cấn trừ ${cancelling?.code ?? ''}`} onClose={() => setCancelling(null)}
        confirmLoading={cancelOffset.isPending} okText="Huỷ phiếu" okDanger cancelText="Đóng"
        onOk={() => cancelForm.validateFields().then((v) => cancelOffset.mutate(v)).catch(() => undefined)}>
        <Form form={cancelForm} layout="vertical">
          <Form.Item name="reason" label="Lý do huỷ" rules={[{ required: true, message: 'Nhập lý do huỷ' }]}><Input /></Form.Item>
        </Form>
      </CrudPopup>

      <CrudPopup open={adding} variant="compact" title={`Nhập số dư đầu kỳ — ${t.title.toLowerCase()}`} onClose={() => setAdding(false)}
        confirmLoading={addOpening.isPending}
        onOk={() => form.validateFields().then((v) => addOpening.mutate(v)).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Form.Item name="partner_id" label="Đối tác" rules={[{ required: true, message: 'Chọn đối tác' }]}>
            <RefSelect catalog="partners" params={side === 'AP' ? { kind: 'supplier' } : undefined} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="amount" label="Số dư" rules={[{ required: true, message: 'Nhập số dư' }]}
                tooltip={side === 'AR' ? 'Dương = khách còn nợ; âm = khách trả trước' : 'Dương = còn nợ NCC; âm = đã trả trước cho NCC'}>
                <InputNumber<number> className="miho-w-full" {...money} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="doc_date" label="Ngày số dư" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="due_date" label="Hạn thanh toán"><DatePicker format="DD/MM/YYYY" className="miho-w-full" /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="Diễn giải"><Input placeholder="Số dư công nợ đầu kỳ" /></Form.Item>
        </Form>
      </CrudPopup>
      {viewPartner !== null && (
        <Suspense fallback={null}>
          <PartnerDetail kind={side === 'AR' ? 'customer' : 'supplier'} id={viewPartner} onClose={() => setViewPartner(null)} />
        </Suspense>
      )}
    </Card>
  );
}
