import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select, Space,
  Table, Tag, Typography,
} from 'antd';
import { MinusCircle, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'CONFIRMED' | 'RECEIVED' | 'CANCELLED';
const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>, CONFIRMED: <Tag color="blue">Đã xác nhận</Tag>, RECEIVED: <Tag color="green">Đã nhận tiền</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

interface Row {
  id: number;
  code: string;
  doc_date: string | null;
  partner_name: string;
  from_date: string | null;
  to_date: string | null;
  partner_statement_no: string | null;
  order_count: number;
  total_collected: string;
  total_fees: string;
  total_net: string;
  received_amount: string;
  status: Status;
  note: string | null;
}

interface OrderOption {
  order_id: number;
  order_code: string;
  tracking_no: string | null;
  customer_name: string;
  delivered_at: string | null;
  expected_amount: string;
}

interface LineOut extends OrderOption {
  id: number;
  order_status: string;
  collected_amount: string;
  shipping_fee: string;
  cod_fee: string;
  marketplace_fee: string;
  other_fee: string;
  net_amount: string;
  difference: string;
  note: string | null;
}

interface Detail {
  id: number;
  code: string;
  partner_id: number;
  partner_name: string;
  doc_date: string | null;
  from_date: string | null;
  to_date: string | null;
  partner_statement_no: string | null;
  total_collected: string;
  total_fees: string;
  total_net: string;
  received_amount: string;
  status: Status;
  note: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_by_name: string | null;
  version: number;
  lines: LineOut[];
  receipts: { id: number; code: string; posting_date: string; amount: string; status: string }[];
  journal_codes: string[];
}

/** Dòng trên form: số liệu nhập + thông tin đơn để hiển thị. */
interface FormLine {
  order_id: number;
  order_code: string;
  customer_name: string;
  tracking_no: string | null;
  expected_amount: number;
  collected_amount?: number;
  shipping_fee?: number;
  cod_fee?: number;
  marketplace_fee?: number;
  other_fee?: number;
  note?: string | null;
}

const FEES = ['shipping_fee', 'cod_fee', 'marketplace_fee', 'other_fee'] as const;
const DATE = 'YYYY-MM-DD';
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};
const feesOf = (l?: Partial<FormLine>) => FEES.reduce((s, k) => s + (l?.[k] ?? 0), 0);
const toLine = (o: OrderOption): FormLine => ({
  order_id: o.order_id, order_code: o.order_code, customer_name: o.customer_name, tracking_no: o.tracking_no,
  expected_amount: Number(o.expected_amount), collected_amount: Number(o.expected_amount),
  shipping_fee: 0, cod_fee: 0, marketplace_fee: 0, other_fee: 0,
});

/** Đối soát COD / tiền sàn: nhập bảng kê của ĐVVC / sàn, phí thành chi phí đơn, tiền về bằng phiếu thu. */
export default function CodSettlementsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [receiveForm] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [orderQ, setOrderQ] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [reason, setReason] = useState('');

  const condParam = conditionsQuery(conditions);
  const filterValue = useMemo<FilterValue>(() => ({ basic: filters, conditions, sort }), [filters, conditions, sort]);
  const handleApplyFilter = useCallback((v: FilterValue) => {
    setFilters(v.basic);
    setConditions(v.conditions);
    setSort(v.sort);
    setPage(1);
  }, []);
  const handleSortChange = useCallback((nextSort: string | undefined) => {
    setSort(nextSort);
    setPage(1);
  }, []);
  const exportParams = useMemo(() => ({ ...filters, conditions: condParam, sort }), [filters, condParam, sort]);

  const list = usePaged<Row>('/cod-settlements', { ...filters, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/cod-settlements'] });
  const canExport = can('sales.cod.view') && can('sales.cod.export');
  const canCreate = can('sales.cod.create');
  const editable = editing === 'new' ? can('sales.cod.create') : detail?.status === 'DRAFT' && can('sales.cod.update');
  const partnerId = Form.useWatch('partner_id', form) as number | undefined;
  const lines = (Form.useWatch('lines', form) ?? []) as FormLine[];
  const orderParams = (extra: Record<string, unknown>) => ({
    partner_id: partnerId, settlement_id: detail?.id, ...extra,
  });
  const orders = useQuery({
    queryKey: ['cod-orders', partnerId, orderQ, detail?.id],
    enabled: editing !== null && !!partnerId && !!editable,
    queryFn: async () => (await api.get<{ items: OrderOption[] }>('/cod-settlements/orders', {
      params: orderParams({ q: orderQ || undefined }),
    })).data.items,
  });

  const fill = (d: Detail) => {
    setDetail(d);
    form.setFieldsValue({
      partner_id: d.partner_id, doc_date: d.doc_date ? dayjs(d.doc_date) : dayjs(),
      period: d.from_date && d.to_date ? [dayjs(d.from_date), dayjs(d.to_date)] : undefined,
      partner_statement_no: d.partner_statement_no, note: d.note,
      lines: d.lines.map((l) => ({
        order_id: l.order_id, order_code: l.order_code, customer_name: l.customer_name, tracking_no: l.tracking_no,
        expected_amount: Number(l.expected_amount), collected_amount: Number(l.collected_amount),
        shipping_fee: Number(l.shipping_fee), cod_fee: Number(l.cod_fee), marketplace_fee: Number(l.marketplace_fee),
        other_fee: Number(l.other_fee), note: l.note,
      })),
    });
  };
  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ doc_date: dayjs(), lines: [] });
    } else {
      fill((await api.get<Detail>(`/cod-settlements/${id}`)).data);
    }
    setOrderQ('');
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

  const addLines = (items: OrderOption[]) => {
    const have = new Set(lines.map((l) => l.order_id));
    const fresh = items.filter((o) => !have.has(o.order_id)).map(toLine);
    if (!fresh.length) {
      message.info('Không có đơn mới để thêm');
      return;
    }
    form.setFieldValue('lines', [...lines, ...fresh]);
  };
  const addAllInPeriod = async () => {
    const period = form.getFieldValue('period') as [Dayjs, Dayjs] | undefined;
    const items = (await api.get<{ items: OrderOption[] }>('/cod-settlements/orders', {
      params: orderParams({ from: period?.[0].format(DATE), to: period?.[1].format(DATE) }),
    })).data.items;
    addLines(items);
  };

  const save = useMutation({
    mutationFn: async ({ v, confirm }: { v: Record<string, unknown>; confirm: boolean }) => {
      const period = v.period as [Dayjs, Dayjs] | undefined;
      const body = {
        partner_id: v.partner_id, doc_date: (v.doc_date as Dayjs).format(DATE),
        from_date: period?.[0].format(DATE) ?? null, to_date: period?.[1].format(DATE) ?? null,
        partner_statement_no: v.partner_statement_no, note: v.note, lines: v.lines ?? [], version: detail?.version,
      };
      const saved = (editing === 'new'
        ? await api.post<Detail>('/cod-settlements', body)
        : await api.put<Detail>(`/cod-settlements/${editing}`, body)).data;
      return confirm ? (await api.post<Detail>(`/cod-settlements/${saved.id}/confirm`)).data : saved;
    },
    onSuccess: (d, { confirm }) => {
      message.success(confirm ? `Đã xác nhận ${d.code}` : `Đã lưu ${d.code}`);
      setEditing(d.id);
      fill(d);
      reload();
    },
    onError: (e) => {
      message.error(applyFormErrors(form, e) ?? problemOf(e).title);
      reload();
    },
  });
  const action = useMutation({
    mutationFn: async (what: 'cancel' | 'delete' | 'receive') => {
      if (what === 'delete') return api.delete(`/cod-settlements/${detail!.id}`).then(() => null);
      if (what === 'cancel') return (await api.post<Detail>(`/cod-settlements/${detail!.id}/cancel`, { reason })).data;
      const v = receiveForm.getFieldsValue();
      return (await api.post<Detail>(`/cod-settlements/${detail!.id}/receive`, {
        ...v, doc_date: (v.doc_date as Dayjs).format(DATE),
      })).data;
    },
    onSuccess: (d, what) => {
      message.success({ cancel: 'Đã huỷ phiếu', delete: 'Đã xoá nháp', receive: 'Đã lập phiếu thu' }[what]);
      setCancelling(false);
      setReceiving(false);
      reload();
      if (d) fill(d); else close();
    },
    onError: (e) => void message.error(applyFormErrors(receiveForm, e) ?? problemOf(e).title),
  });
  const submit = (confirm: boolean) => form.validateFields().then((v) => save.mutate({ v, confirm })).catch(() => undefined);

  const totalCollected = lines.reduce((s, l) => s + (l?.collected_amount ?? 0), 0);
  const totalFees = lines.reduce((s, l) => s + feesOf(l), 0);
  const status = detail?.status;
  const left = detail ? Number(detail.total_net) - Number(detail.received_amount) : 0;
  const feeInput = (name: number, key: string) => (
    <Form.Item name={[name, key]} noStyle>
      <InputNumber min={0} size="small" className="miho-w-full" {...money} />
    </Form.Item>
  );

  return (
    <Card title="Đối soát COD / sàn"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/cod-settlements/export"
              params={exportParams}
              fallbackFilename="doi-soat-cod.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo phiếu</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, bảng kê, vận đơn"
        onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="partners" params={{ kind: 'receivable' }} placeholder="ĐVVC / sàn" className="miho-w-220"
          value={filters.partner_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, partner_id: v ?? undefined }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={Object.keys(STATUS).map((k) => ({ value: k, label: STATUS[k as Status] }))}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
        <ListFilterTools module="cod-settlements" tableKey="cod-settlements" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<Row> tableKey="cod-settlements"
        sorting={{ module: 'cod-settlements', value: sort, onChange: handleSortChange }}
        defaultHidden={['partner_statement_no', 'note']}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 120, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'doc_date', width: 110, render: fmtDate },
          { title: 'Đối tác', dataIndex: 'partner_name', width: 180 },
          { title: 'Kỳ đối soát', key: 'period', width: 180, render: (_, r) => (r.from_date ? `${fmtDate(r.from_date)} – ${fmtDate(r.to_date)}` : '') },
          { title: 'Mã bảng kê', dataIndex: 'partner_statement_no', width: 120 },
          { title: 'Số đơn', dataIndex: 'order_count', width: 80, align: 'right' },
          { title: 'Đã thu hộ', dataIndex: 'total_collected', width: 120, align: 'right', render: fmtNumber },
          { title: 'Phí', dataIndex: 'total_fees', width: 100, align: 'right', render: fmtNumber },
          { title: 'Thực nhận', dataIndex: 'total_net', width: 120, align: 'right', render: fmtNumber },
          { title: 'Đã nhận', dataIndex: 'received_amount', width: 120, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s: Status) => STATUS[s] },
          { title: 'Ghi chú', dataIndex: 'note' },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1400} onClose={close}
        title={editing === 'new' ? 'Tạo phiếu đối soát COD / sàn' : `Đối soát ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can('sales.cod.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync('delete')}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && can('sales.cod.post') && (
              <Popconfirm title="Xác nhận: cấn trừ số đã thu hộ vào công nợ các đơn, ghi phí vào chi phí đơn hàng và bút toán phí?"
                okText="Xác nhận" cancelText="Không" onConfirm={() => submit(true)}>
                <Button type="primary" loading={save.isPending}>Lưu & xác nhận</Button>
              </Popconfirm>
            )}
            {status === 'CONFIRMED' && can('cash.voucher.post') && (
              <Button type="primary" onClick={() => {
                receiveForm.resetFields();
                receiveForm.setFieldsValue({ amount: left, doc_date: dayjs() });
                setReceiving(true);
              }}>Nhận tiền</Button>
            )}
            {(status === 'CONFIRMED' || status === 'RECEIVED') && can('sales.cod.cancel') && Number(detail!.received_amount) === 0 && (
              <Button danger onClick={() => { setReason(''); setCancelling(true); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {status === 'CANCELLED' && (
          <Alert type="error" showIcon className="miho-mb-3"
            message={`Đã huỷ ${fmtDateTime(detail!.cancelled_at)}: ${detail!.cancel_reason ?? ''}`} />
        )}
        {editable && (
          <Alert type="info" showIcon className="miho-mb-3"
            message="Nhập số đã thu hộ và các khoản phí theo bảng kê của đối tác (phí đã gồm VAT). Dòng thu hộ khác số phải thu phải ghi lý do. Phần thu thiếu vẫn là công nợ của đối tác trên đơn." />
        )}
        <Form form={form} layout="vertical" disabled={!editable}>
          <Row gutter={[12, 0]}>
            <Col xs={24} md={6}>
              <Form.Item name="partner_id" label="ĐVVC / sàn" rules={[{ required: true, message: 'Chọn đối tác' }]}>
                <RefSelect catalog="partners" params={{ kind: 'receivable' }} disabled={!editable || lines.length > 0} />
              </Form.Item>
            </Col>
            <Col xs={24} md={4}>
              <Form.Item name="doc_date" label="Ngày đối soát" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false} />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item name="period" label="Kỳ đối soát (ngày giao)">
                <ResponsiveRangePicker allowClear className="miho-w-full" />
              </Form.Item>
            </Col>
            <Col xs={24} md={3}>
              <Form.Item name="partner_statement_no" label="Mã bảng kê"><Input maxLength={64} /></Form.Item>
            </Col>
            <Col xs={24} md={5}>
              <Form.Item name="note" label="Ghi chú"><Input maxLength={1000} /></Form.Item>
            </Col>
          </Row>
          {editable && (
            <Space className="miho-mb-2" wrap>
              <Select<number> showSearch filterOption={false} onSearch={setOrderQ} loading={orders.isFetching} value={null as unknown as number}
                disabled={!partnerId} placeholder="Thêm đơn: tìm mã đơn / mã vận đơn" className="miho-w-420"
                options={(orders.data ?? []).map((o) => ({
                  value: o.order_id,
                  label: `${o.order_code} · ${o.tracking_no ?? ''} · ${o.customer_name} · ${fmtNumber(o.expected_amount)}`,
                }))}
                onSelect={(id: number) => addLines((orders.data ?? []).filter((o) => o.order_id === id))} />
              <Button disabled={!partnerId} onClick={addAllInPeriod}>Thêm mọi đơn còn phải thu trong kỳ</Button>
            </Space>
          )}
          <Form.List name="lines">
            {(fields, { remove }) => (
              <Table
                rowKey="key" size="small" pagination={false} dataSource={fields} scroll={{ x: 'max-content' }}
                locale={{ emptyText: 'Chưa có đơn' }}
                columns={[
                  { title: 'Đơn', key: 'order', width: 130, fixed: 'left', render: (_, f) => (
                    <>
                      <Form.Item name={[f.name, 'order_id']} hidden><Input /></Form.Item>
                      <a href={`/sales/orders?open=${lines[f.name]?.order_id}`} target="_blank" rel="noreferrer">{lines[f.name]?.order_code}</a>
                      <div><Typography.Text type="secondary">{lines[f.name]?.tracking_no}</Typography.Text></div>
                    </>
                  ) },
                  { title: 'Khách hàng', key: 'customer', width: 150, render: (_, f) => lines[f.name]?.customer_name },
                  { title: 'Phải thu', key: 'expected', width: 105, align: 'right', render: (_, f) => fmtNumber(lines[f.name]?.expected_amount) },
                  { title: 'Đã thu hộ', key: 'collected', width: 120, render: (_, f) => feeInput(f.name, 'collected_amount') },
                  { title: 'Phí ship', key: 'ship', width: 105, render: (_, f) => feeInput(f.name, 'shipping_fee') },
                  { title: 'Phí COD', key: 'cod', width: 95, render: (_, f) => feeInput(f.name, 'cod_fee') },
                  { title: 'Phí sàn', key: 'mkt', width: 105, render: (_, f) => feeInput(f.name, 'marketplace_fee') },
                  { title: 'Phí khác', key: 'other', width: 95, render: (_, f) => feeInput(f.name, 'other_fee') },
                  { title: 'Thực nhận', key: 'net', width: 110, align: 'right', render: (_, f) => {
                    const l = lines[f.name];
                    return fmtNumber((l?.collected_amount ?? 0) - feesOf(l));
                  } },
                  { title: 'Chênh lệch', key: 'diff', width: 105, align: 'right', render: (_, f) => {
                    const l = lines[f.name];
                    const diff = (l?.collected_amount ?? 0) - (l?.expected_amount ?? 0);
                    return diff ? <Typography.Text type="danger">{fmtNumber(diff)}</Typography.Text> : '';
                  } },
                  { title: 'Ghi chú / lý do lệch', key: 'note', render: (_, f) => (
                    <Form.Item name={[f.name, 'note']} noStyle><Input size="small" maxLength={512} /></Form.Item>
                  ) },
                  { title: '', key: 'act', width: 36, render: (_, f) => editable && <MinusCircle onClick={() => remove(f.name)} /> },
                ]}
              />
            )}
          </Form.List>
          <Typography.Paragraph className="miho-text-right miho-mt-2">
            Đã thu hộ <b>{fmtNumber(totalCollected)}</b> · Phí {fmtNumber(totalFees)} · Thực nhận <b>{fmtNumber(totalCollected - totalFees)}</b>
          </Typography.Paragraph>
        </Form>

        {detail && detail.status !== 'DRAFT' && (
          <>
            <Descriptions size="small" column={4} className="miho-mt-1">
              <Descriptions.Item label="Xác nhận lúc">{fmtDateTime(detail.confirmed_at)}</Descriptions.Item>
              <Descriptions.Item label="Đã nhận">{fmtNumber(detail.received_amount)} / {fmtNumber(detail.total_net)}</Descriptions.Item>
              <Descriptions.Item label="Bút toán">{detail.journal_codes.join(', ')}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
            </Descriptions>
            {detail.receipts.length > 0 && (
              <>
                <Typography.Text strong>Phiếu thu</Typography.Text>
                <Table
                  rowKey="id" size="small" pagination={false} dataSource={detail.receipts} className="miho-mt-2"
                  columns={[
                    { title: 'Số phiếu', dataIndex: 'code', width: 140, render: (c, r) => <a href={`/cash/vouchers?open=${r.id}`} target="_blank" rel="noreferrer">{c}</a> },
                    { title: 'Ngày', dataIndex: 'posting_date', width: 110, render: fmtDate },
                    { title: 'Cấn trừ', dataIndex: 'amount', width: 130, align: 'right', render: fmtNumber },
                    { title: 'Trạng thái', dataIndex: 'status', render: (s) => ({ DRAFT: 'Nháp', POSTED: 'Đã ghi sổ', CANCELLED: 'Đã huỷ' }[s as string] ?? s) },
                  ]}
                />
              </>
            )}
          </>
        )}
        <AttachmentsPanel entityType="COD_SETTLEMENT" entityId={detail?.id ?? null} />
      </CrudPopup>

      <CrudPopup open={cancelling} variant="confirm" title={`Huỷ phiếu ${detail?.code ?? ''}`} okText="Huỷ phiếu" cancelText="Đóng"
        okDanger okDisabled={!reason.trim()} confirmLoading={action.isPending}
        onClose={() => setCancelling(false)} onOk={() => action.mutateAsync('cancel')}>
        <Typography.Paragraph type="secondary">
          Công nợ các đơn trở lại như trước khi đối soát, chi phí đơn do phiếu ghi bị xoá, bút toán phí được đảo.
        </Typography.Paragraph>
        <Input.TextArea rows={3} placeholder="Lý do huỷ" value={reason} onChange={(e) => setReason(e.target.value)} />
      </CrudPopup>

      <CrudPopup open={receiving} variant="compact" title={`Nhận tiền đối soát ${detail?.code ?? ''}`} okText="Lập & ghi sổ phiếu thu" cancelText="Đóng"
        confirmLoading={action.isPending} onClose={() => setReceiving(false)} onOk={() => receiveForm.validateFields().then(() => action.mutate('receive')).catch(() => undefined)}>
        <Typography.Paragraph type="secondary">
          Lập phiếu thu "Thu tiền đối soát COD/sàn" (Có 131 {detail?.partner_name}) cấn trừ vào phiếu đối soát. Còn phải nhận {fmtNumber(left)}.
        </Typography.Paragraph>
        <Form form={receiveForm} layout="vertical">
          <Form.Item name="cash_account_id" label="Quỹ nhận tiền" rules={[{ required: true, message: 'Chọn quỹ' }]}>
            <RefSelect catalog="cash-accounts" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="amount" label="Số tiền" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                <InputNumber min={0} className="miho-w-full" {...money} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="doc_date" label="Ngày" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="bank_reference" label="Mã giao dịch ngân hàng"><Input maxLength={64} /></Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}
