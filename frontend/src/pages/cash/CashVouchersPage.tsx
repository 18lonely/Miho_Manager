import { useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select,
  Space, Table, Tag, Typography,
} from 'antd';
import { Bank, ListChecks, Plus, Printer, Trash, UserSwitch, Wallet } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useCompany, useLookups, usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import FormSection from '@/components/ui/FormSection';
import type { CompanyInfo } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type VType = 'RECEIPT' | 'PAYMENT' | 'TRANSFER';

interface VoucherRow {
  id: number;
  code: string;
  voucher_type: VType;
  posting_date: string;
  cash_account_name: string;
  to_cash_account_name: string | null;
  category_id: number | null;
  partner_name: string | null;
  payer_receiver_name: string | null;
  reason: string;
  amount: string;
  status: string;
  created_by_name: string | null;
}

interface Voucher {
  id: number;
  code: string;
  voucher_type: VType;
  category_id: number | null;
  cash_account_id: number;
  cash_account_name: string;
  to_cash_account_id: number | null;
  to_cash_account_name: string | null;
  doc_date: string;
  posting_date: string;
  object_type: string | null;
  partner_id: number | null;
  partner_code: string | null;
  partner_name: string | null;
  employee_id: number | null;
  employee_name: string | null;
  payer_receiver_name: string | null;
  payer_receiver_address: string | null;
  reason: string;
  amount: string;
  amount_in_words: string | null;
  payment_method: string;
  bank_reference: string | null;
  attached_doc_count: number;
  debit_account_id: number | null;
  debit_account_code: string | null;
  credit_account_id: number | null;
  credit_account_code: string | null;
  status: string;
  cancel_reason: string | null;
  created_by_name: string | null;
  posted_at: string | null;
  version: number;
  allocations: { doc_type: string; doc_id: number; doc_code: string | null; amount: string }[];
  unallocated: string | null;
}

interface OpenItem {
  id: number;
  doc_type: string;
  doc_id: number;
  doc_code: string;
  doc_date: string;
  due_date: string | null;
  debit: string;
  credit: string;
  open_amount: string;
  description: string | null;
}

const TYPE_LABEL: Record<VType, string> = { RECEIPT: 'Phiếu thu', PAYMENT: 'Phiếu chi', TRANSFER: 'Chuyển quỹ' };
const OBJECTS = [
  { value: 'CUSTOMER', label: 'Khách hàng', kind: 'customer' }, { value: 'SUPPLIER', label: 'Nhà cung cấp', kind: 'supplier' },
  { value: 'CARRIER', label: 'ĐVVC', kind: 'carrier' }, { value: 'MARKETPLACE', label: 'Sàn', kind: 'marketplace' },
  { value: 'EMPLOYEE', label: 'Nhân viên', kind: '' }, { value: 'OTHER', label: 'Khác', kind: '' },
];
/** Loại thu / chi có TK đối ứng mặc định 131 / 331 (ghi công nợ, cấn trừ được chứng từ). */
const DEBT_CATEGORIES = ['SALE', 'DEBT_COLLECTION', 'COD_SETTLEMENT', 'SUPPLIER_REFUND', 'SUPPLIER_PAYMENT', 'CUSTOMER_REFUND'];
const DOC_LABEL: Record<string, string> = {
  SALES_ORDER: 'Đơn bán', STOCK_RECEIPT: 'Phiếu nhập', CASH_VOUCHER: 'Phiếu thu/chi', OPENING: 'Số dư đầu kỳ', COD_SETTLEMENT: 'Đối soát COD/sàn',
  EXPENSE: 'Chi phí hoạt động',
};
const STATUS: Record<string, [string, string]> = { DRAFT: ['default', 'Nháp'], POSTED: ['green', 'Đã ghi sổ'], CANCELLED: ['red', 'Đã huỷ'] };
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
/** Trần đếm của máy chủ (`common::COUNT_CAP`): tổng lớn hơn số này nghĩa là "hơn 10.000". */
const COUNT_CAP = 10_000;
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

/** In phiếu thu (01-TT) / phiếu chi (02-TT) rút gọn. */
function printVoucher(v: Voucher, company?: CompanyInfo) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const receipt = v.voucher_type === 'RECEIPT';
  const who = receipt ? 'Họ tên người nộp tiền' : 'Họ tên người nhận tiền';
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(v.code)}</title><style>
    body{font-family:'Times New Roman',serif;font-size:14px;margin:24px}h1{text-align:center;font-size:20px;margin:4px 0}
    .c{text-align:center}.row{margin:6px 0}.sign{display:flex;justify-content:space-between;margin-top:30px;text-align:center}
    .sign div{width:20%}</style></head><body>
    <div style="display:flex;justify-content:space-between"><div><b>Đơn vị:</b> ${esc(company?.name ?? 'Miho')}${company?.address ? `<br><b>Địa chỉ:</b> ${esc(company.address)}` : ''}</div>
    <div class="c"><b>Mẫu số ${receipt ? '01-TT' : '02-TT'}</b></div></div>
    <h1>${receipt ? 'PHIẾU THU' : v.voucher_type === 'PAYMENT' ? 'PHIẾU CHI' : 'PHIẾU CHUYỂN QUỸ'}</h1>
    <div class="c">Ngày ${esc(fmtDate(v.doc_date))} — Số: <b>${esc(v.code)}</b></div>
    <div class="c">Nợ: ${esc(v.debit_account_code)} — Có: ${esc(v.credit_account_code)}</div>
    <div class="row">${who}: <b>${esc(v.payer_receiver_name ?? v.partner_name ?? v.employee_name)}</b></div>
    <div class="row">Địa chỉ: ${esc(v.payer_receiver_address)}</div>
    <div class="row">Lý do ${receipt ? 'nộp' : 'chi'}: ${esc(v.reason)}</div>
    <div class="row">Số tiền: <b>${esc(fmtNumber(v.amount))} đồng</b> (Viết bằng chữ: <i>${esc(v.amount_in_words)}</i>)</div>
    <div class="row">Kèm theo: ${esc(v.attached_doc_count)} chứng từ gốc.</div>
    <div class="sign"><div><b>Giám đốc</b><br><i>(Ký, họ tên)</i></div><div><b>Kế toán trưởng</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Thủ quỹ</b><br><i>(Ký, họ tên)</i></div><div><b>Người lập phiếu</b><br><i>(Ký, họ tên)</i><br><br><br>${esc(v.created_by_name)}</div>
    <div><b>${receipt ? 'Người nộp tiền' : 'Người nhận tiền'}</b><br><i>(Ký, họ tên)</i></div></div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export default function CashVouchersPage() {
  const { can } = useAuth();
  const { data: company } = useCompany();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [cancelForm] = Form.useForm();
  // Mặc định 90 ngày gần đây (§3.5 đặc tả); xoá khoảng ngày để xem toàn bộ.
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(() => [dayjs().subtract(89, 'day'), dayjs()]);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | VType | null>(null);
  const [detail, setDetail] = useState<Voucher | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /** Số cấn trừ theo id dòng công nợ còn mở. */
  const [alloc, setAlloc] = useState<Record<number, number>>({});
  const { data: lookups } = useLookups();

  const vtype: VType | undefined = typeof editing === 'string' ? editing : detail?.voucher_type;
  const objectType = Form.useWatch('object_type', form) as string | undefined;
  const partnerId = Form.useWatch('partner_id', form) as number | undefined;
  const categoryId = Form.useWatch('category_id', form) as number | undefined;
  const counterId = Form.useWatch('counter_account_id', form) as number | undefined;
  const amount = Form.useWatch('amount', form) as number | undefined;
  const editable = detail ? detail.status === 'DRAFT' && can('cash.voucher.update') : can('cash.voucher.create');
  const categories = lookups?.[vtype === 'PAYMENT' ? 'CASH_OUT_TYPE' : 'CASH_IN_TYPE'] ?? [];
  const categoryCode = categories.find((c) => c.id === categoryId)?.code;
  const side = objectType === 'SUPPLIER' ? 'AP' : ['CUSTOMER', 'CARRIER', 'MARKETPLACE'].includes(objectType ?? '') ? 'AR' : null;
  const allocatable = editable && vtype !== 'TRANSFER' && !!side && !!partnerId && !counterId && DEBT_CATEGORIES.includes(categoryCode ?? '');

  const openItems = useQuery({
    queryKey: ['open-items', side, partnerId, vtype],
    enabled: allocatable,
    queryFn: async () => (await api.get<{ items: OpenItem[] }>('/debts/open-items', {
      params: { side, partner_id: partnerId, kind: vtype === 'RECEIPT' ? 'debit' : 'credit' },
    })).data.items,
  });

  const exportParams = useMemo(
    () => ({ ...filters, from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD') }),
    [filters, range],
  );
  const canExport = can('cash.voucher.view') && can('cash.voucher.export');
  const canCreate = can('cash.voucher.create');

  const list = usePaged<VoucherRow>('/cash-vouchers', {
    ...filters, from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), page, page_size: 20,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/cash-vouchers'] });

  const fill = (v: Voucher) => {
    setDetail(v);
    form.setFieldsValue({
      ...v, amount: Number(v.amount), doc_date: dayjs(v.doc_date),
      counter_account_id: undefined,
    });
    setAlloc({});
  };

  const open = async (id: number | VType) => {
    form.resetFields();
    setAlloc({});
    if (typeof id === 'string') {
      setDetail(null);
      form.setFieldsValue({ doc_date: dayjs(), payment_method: 'CASH', object_type: id === 'TRANSFER' ? undefined : 'CUSTOMER', attached_doc_count: 0 });
    } else {
      fill((await api.get<Voucher>(`/cash-vouchers/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

  /** Tự phân bổ số tiền phiếu vào các chứng từ còn nợ theo hạn cũ trước. */
  const autoAllocate = () => {
    let left = amount ?? 0;
    const next: Record<number, number> = {};
    for (const it of openItems.data ?? []) {
      if (left <= 0) break;
      const take = Math.min(Number(it.open_amount), left);
      next[it.id] = take;
      left -= take;
    }
    setAlloc(next);
  };

  const save = useMutation({
    mutationFn: async ({ values, post }: { values: Record<string, unknown>; post: boolean }) => {
      const byDoc = new Map<string, { doc_type: string; doc_id: number; amount: number }>();
      for (const it of openItems.data ?? []) {
        const a = alloc[it.id];
        if (!a) continue;
        const k = `${it.doc_type}:${it.doc_id}`;
        const cur = byDoc.get(k) ?? { doc_type: it.doc_type, doc_id: it.doc_id, amount: 0 };
        cur.amount += a;
        byDoc.set(k, cur);
      }
      const body = {
        ...values,
        voucher_type: vtype,
        version: detail?.version,
        doc_date: (values.doc_date as Dayjs | null)?.format('YYYY-MM-DD') ?? null,
        amount: String(values.amount ?? 0),
        allocations: !allocatable ? []
          : Object.keys(alloc).length === 0 && detail
            ? detail.allocations.map((a) => ({ doc_type: a.doc_type, doc_id: a.doc_id, amount: a.amount }))
            : [...byDoc.values()].map((a) => ({ ...a, amount: String(a.amount) })),
        post,
      };
      return (detail ? await api.put<Voucher>(`/cash-vouchers/${detail.id}`, body) : await api.post<Voucher>('/cash-vouchers', body)).data;
    },
    onSuccess: (v) => {
      message.success(v.status === 'POSTED' ? `Đã ghi sổ ${v.code}` : `Đã lưu nháp ${v.code}`);
      setEditing(v.id);
      fill(v);
      reload();
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ'),
  });

  const act = useMutation({
    mutationFn: async ({ path, body, del }: { path: string; body?: unknown; del?: boolean }) =>
      (del ? (await api.delete(path), null) : (await api.post<Voucher>(path, body ?? {})).data),
    onSuccess: (v) => {
      message.success('Đã cập nhật phiếu');
      setCancelling(false);
      if (v) fill(v); else close();
      reload();
    },
    onError: (e) => void message.error(applyFormErrors(cancelForm, e) ?? problemOf(e).title),
  });

  const allocTotal = Object.values(alloc).reduce((s, v) => s + (v || 0), 0);
  const partnerKind = OBJECTS.find((o) => o.value === objectType)?.kind;

  return (
    <Card
      title="Phiếu thu / chi"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/cash-vouchers/export"
              params={exportParams}
              fallbackFilename="phieu-thu-chi.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('RECEIPT')}>Phiếu thu</Button>}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('PAYMENT')}>Phiếu chi</Button>}
          {canCreate && <Button icon={<Plus />} onClick={() => open('TRANSFER')}>Chuyển quỹ</Button>}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm số phiếu, lý do"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <Select allowClear placeholder="Loại phiếu" className="miho-w-120"
          options={(Object.keys(TYPE_LABEL) as VType[]).map((k) => ({ value: k, label: TYPE_LABEL[k] }))}
          onChange={(v) => { setFilters((f) => ({ ...f, voucher_type: v })); setPage(1); }} />
        <RefSelect catalog="cash-accounts" placeholder="Quỹ" className="miho-w-160"
          onChange={(v) => { setFilters((f) => ({ ...f, cash_account_id: v })); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-120"
          options={Object.entries(STATUS).map(([k, [, l]]) => ({ value: k, label: l }))}
          onChange={(v) => { setFilters((f) => ({ ...f, status: v })); setPage(1); }} />
        <ResponsiveRangePicker allowClear value={range}
          onChange={(r) => { setRange(r); setPage(1); }} />
      </FilterBar>
      <DataTable<VoucherRow> tableKey="cash-vouchers"
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{
          current: page, pageSize: 20, total: list.data?.total, onChange: setPage,
          showTotal: (n) => (n > COUNT_CAP ? `Hơn ${fmtNumber(COUNT_CAP)} phiếu` : `${fmtNumber(n)} phiếu`),
        }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 120, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'posting_date', width: 100, render: fmtDate },
          { title: 'Loại', dataIndex: 'voucher_type', width: 110, render: (t: VType) => TYPE_LABEL[t] },
          { title: 'Quỹ', key: 'acc', width: 180,
            render: (_, r) => (r.to_cash_account_name ? `${r.cash_account_name} → ${r.to_cash_account_name}` : r.cash_account_name) },
          { title: 'Đối tượng', key: 'obj', width: 180, render: (_, r) => r.partner_name ?? r.payer_receiver_name },
          { title: 'Lý do', dataIndex: 'reason' },
          { title: 'Số tiền', dataIndex: 'amount', width: 130, align: 'right',
            render: (v, r) => <Typography.Text type={r.voucher_type === 'PAYMENT' ? 'danger' : undefined}>{fmtNumber(v)}</Typography.Text> },
          { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (s) => <Tag color={STATUS[s]?.[0]}>{STATUS[s]?.[1]}</Tag> },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup
        open={editing !== null} variant="wide" width={1000} onClose={close}
        title={<Space>{detail ? `${TYPE_LABEL[detail.voucher_type]} ${detail.code}` : `Tạo ${vtype ? TYPE_LABEL[vtype].toLowerCase() : ''}`}
          {detail && <Tag color={STATUS[detail.status]?.[0]}>{STATUS[detail.status]?.[1]}</Tag>}</Space>}
        extra={(
          <Space>
            {detail?.status === 'DRAFT' && can('cash.voucher.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/cash-vouchers/${detail.id}`, del: true })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && (
              <Button loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values, post: false })).catch(() => undefined)}>
                Lưu nháp
              </Button>
            )}
            {editable && can('cash.voucher.post') && (
              <Popconfirm title="Ghi sổ phiếu? Sau khi ghi sổ chỉ huỷ được (bắt buộc lý do)." okText="Ghi sổ" cancelText="Không"
                onConfirm={() => form.validateFields().then((values) => save.mutateAsync({ values, post: true })).catch(() => undefined)}>
                <Button type="primary" loading={save.isPending}>Ghi sổ</Button>
              </Popconfirm>
            )}
            {detail?.status === 'POSTED' && can('cash.voucher.cancel') && (
              <Button danger onClick={() => { cancelForm.resetFields(); setCancelling(true); }}>Huỷ phiếu</Button>
            )}
            {detail && detail.status !== 'DRAFT' && can('cash.voucher.print') && (
              <Button icon={<Printer />} onClick={() => printVoucher(detail, company)}>In</Button>
            )}
          </Space>
        )}
      >
        {detail?.status === 'CANCELLED' && (
          <Alert type="error" showIcon className="miho-mb-3" message={`Phiếu đã huỷ: ${detail.cancel_reason ?? ''}`} />
        )}
        {detail && !editable ? (
          <>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="Quỹ">
                {detail.cash_account_name}{detail.to_cash_account_name && ` → ${detail.to_cash_account_name}`}
              </Descriptions.Item>
              <Descriptions.Item label="Ngày">{fmtDate(detail.posting_date)}</Descriptions.Item>
              <Descriptions.Item label="Loại thu / chi">
                {detail.category_id && <LookupTag type={detail.voucher_type === 'PAYMENT' ? 'CASH_OUT_TYPE' : 'CASH_IN_TYPE'} id={detail.category_id} />}
              </Descriptions.Item>
              <Descriptions.Item label="Định khoản">Nợ {detail.debit_account_code} / Có {detail.credit_account_code}</Descriptions.Item>
              <Descriptions.Item label="Đối tượng">
                {detail.partner_name ?? detail.employee_name}{detail.payer_receiver_name && ` — ${detail.payer_receiver_name}`}
              </Descriptions.Item>
              <Descriptions.Item label="Hình thức">
                {detail.payment_method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'} {detail.bank_reference}
              </Descriptions.Item>
              <Descriptions.Item label="Lý do" span={2}>{detail.reason}</Descriptions.Item>
              <Descriptions.Item label="Số tiền" span={2}>
                <b>{fmtNumber(detail.amount)}</b> — <i>{detail.amount_in_words}</i>
              </Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
              <Descriptions.Item label="Ghi sổ lúc">{fmtDateTime(detail.posted_at)}</Descriptions.Item>
            </Descriptions>
            <Typography.Title level={5} className="miho-mt-4">Cấn trừ chứng từ</Typography.Title>
            <Table
              rowKey={(r) => `${r.doc_type}:${r.doc_id}`} size="small" pagination={false} dataSource={detail.allocations}
              locale={{ emptyText: 'Không cấn trừ chứng từ nào' }}
              columns={[
                { title: 'Loại', dataIndex: 'doc_type', width: 160, render: (t) => DOC_LABEL[t] ?? t },
                { title: 'Chứng từ', dataIndex: 'doc_code' },
                { title: 'Số tiền', dataIndex: 'amount', width: 150, align: 'right', render: fmtNumber },
              ]}
            />
            {detail.unallocated != null && Number(detail.unallocated) > 0 && (
              <Typography.Paragraph type="secondary" className="miho-mt-2">
                Còn chưa cấn trừ (trả trước / trả thừa): {fmtNumber(detail.unallocated)}
              </Typography.Paragraph>
            )}
          </>
        ) : (
          <Form form={form} layout="vertical">
            <FormSection
              title="Quỹ & giá trị giao dịch"
              description="Chọn tài khoản quỹ, phân loại thu/chi, ngày chứng từ và số tiền"
              icon={<Wallet weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={8}>
                  <Form.Item name="cash_account_id" label={vtype === 'TRANSFER' ? 'Quỹ chuyển' : 'Quỹ'} rules={[{ required: true, message: 'Chọn quỹ' }]}>
                    <RefSelect catalog="cash-accounts" />
                  </Form.Item>
                </Col>
                {vtype === 'TRANSFER' ? (
                  <Col xs={24} sm={8}>
                    <Form.Item name="to_cash_account_id" label="Quỹ nhận" rules={[{ required: true, message: 'Chọn quỹ nhận' }]}>
                      <RefSelect catalog="cash-accounts" />
                    </Form.Item>
                  </Col>
                ) : (
                  <Col xs={24} sm={8}>
                    <Form.Item name="category_id" label={vtype === 'RECEIPT' ? 'Loại thu' : 'Loại chi'} rules={[{ required: true, message: 'Chọn loại' }]}>
                      <LookupSelect type={vtype === 'PAYMENT' ? 'CASH_OUT_TYPE' : 'CASH_IN_TYPE'} />
                    </Form.Item>
                  </Col>
                )}
                <Col xs={12} sm={4}>
                  <Form.Item name="doc_date" label="Ngày">
                    <DatePicker format="DD/MM/YYYY" className="miho-full-width" allowClear={false} />
                  </Form.Item>
                </Col>
                <Col xs={12} sm={4}>
                  <Form.Item name="amount" label="Số tiền" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                    <InputNumber<number> min={0} className="miho-full-width tabular-nums" {...money} />
                  </Form.Item>
                </Col>
              </Row>
            </FormSection>

            <FormSection
              title="Đối tượng & nội dung"
              description="Thông tin người nộp/nhận tiền, địa chỉ và lý do phát sinh"
              icon={<UserSwitch weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                {vtype !== 'TRANSFER' && (
                  <>
                    <Col xs={24} sm={6}>
                      <Form.Item name="object_type" label="Đối tượng">
                        <Select options={OBJECTS} onChange={() => { form.setFieldsValue({ partner_id: undefined, employee_id: undefined }); setAlloc({}); }} />
                      </Form.Item>
                    </Col>
                    {partnerKind && (
                      <Col xs={24} sm={9}>
                        <Form.Item name="partner_id" label="Tên đối tượng" rules={[{ required: true, message: 'Chọn đối tượng' }]}>
                          <RefSelect catalog="partners" params={{ kind: partnerKind }} onChange={(v) => { form.setFieldValue('partner_id', v); setAlloc({}); }} />
                        </Form.Item>
                      </Col>
                    )}
                    {objectType === 'EMPLOYEE' && (
                      <Col xs={24} sm={9}>
                        <Form.Item name="employee_id" label="Nhân viên" rules={[{ required: true, message: 'Chọn nhân viên' }]}>
                          <RefSelect catalog="users" />
                        </Form.Item>
                      </Col>
                    )}
                    <Col xs={24} sm={partnerKind || objectType === 'EMPLOYEE' ? 9 : 18}>
                      <Form.Item name="payer_receiver_name" label={vtype === 'RECEIPT' ? 'Người nộp tiền' : 'Người nhận tiền'}><Input /></Form.Item>
                    </Col>
                  </>
                )}
                <Col xs={24} sm={16}>
                  <Form.Item name="reason" label="Lý do" rules={[{ required: true, message: 'Nhập lý do' }]}><Input /></Form.Item>
                </Col>
                <Col xs={24} sm={8}>
                  <Form.Item name="payer_receiver_address" label="Địa chỉ"><Input /></Form.Item>
                </Col>
              </Row>
            </FormSection>

            <FormSection
              title="Thanh toán & hạch toán"
              description="Hình thức thanh toán, mã giao dịch ngân hàng và tài khoản đối ứng"
              icon={<Bank weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={6}>
                  <Form.Item name="payment_method" label="Hình thức">
                    <Select options={[{ value: 'CASH', label: 'Tiền mặt' }, { value: 'TRANSFER', label: 'Chuyển khoản' }]} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={6}>
                  <Form.Item name="bank_reference" label="Mã giao dịch ngân hàng"><Input /></Form.Item>
                </Col>
                <Col xs={24} sm={4}>
                  <Form.Item name="attached_doc_count" label="Kèm chứng từ gốc">
                    <InputNumber<number> min={0} className="miho-full-width tabular-nums" />
                  </Form.Item>
                </Col>
                {vtype !== 'TRANSFER' && (
                  <Col xs={24} sm={8}>
                    <Form.Item name="counter_account_id" label="TK đối ứng" tooltip="Bỏ trống = mặc định theo loại thu / chi">
                      <RefSelect catalog="gl-accounts" placeholder={detail ? `Đang dùng: ${vtype === 'RECEIPT' ? detail.credit_account_code : detail.debit_account_code}` : 'Theo loại thu / chi'} />
                    </Form.Item>
                  </Col>
                )}
              </Row>
            </FormSection>

            {allocatable && (
              <FormSection
                title="Cấn trừ chứng từ còn nợ"
                description={`Đã phân bổ ${fmtNumber(allocTotal)} / ${fmtNumber(amount ?? 0)}${allocTotal < (amount ?? 0) ? ` · còn ${fmtNumber((amount ?? 0) - allocTotal)} ghi trả trước` : ''}`}
                icon={<ListChecks weight="duotone" />}
                extra={(
                  <Button size="small" onClick={autoAllocate} disabled={!amount}>Tự phân bổ (hạn cũ trước)</Button>
                )}
              >
                {allocTotal > (amount ?? 0) && (
                  <Alert type="error" showIcon className="miho-form-alert"
                    message={`Số tiền phân bổ (${fmtNumber(allocTotal)}) vượt quá số tiền phiếu (${fmtNumber(amount ?? 0)})`} />
                )}
                {detail && detail.allocations.length > 0 && Object.keys(alloc).length === 0 && (
                  <Alert type="info" showIcon className="miho-form-alert"
                    message={`Phiếu nháp đang cấn trừ: ${detail.allocations.map((a) => `${a.doc_code ?? a.doc_id} ${fmtNumber(a.amount)}`).join('; ')}. Lưu lại sẽ thay bằng phân bổ bên dưới.`} />
                )}
                <Table<OpenItem>
                  rowKey="id" size="small" pagination={false} loading={openItems.isFetching} dataSource={openItems.data}
                  locale={{ emptyText: 'Đối tượng không có chứng từ còn nợ' }}
                  columns={[
                    { title: 'Chứng từ', dataIndex: 'doc_code', width: 140 },
                    { title: 'Loại', dataIndex: 'doc_type', width: 120, render: (t) => DOC_LABEL[t] ?? t },
                    { title: 'Ngày', dataIndex: 'doc_date', width: 100, render: fmtDate },
                    { title: 'Hạn', dataIndex: 'due_date', width: 100, render: (d) => (
                      <Typography.Text type={d && dayjs(d).isBefore(dayjs(), 'day') ? 'danger' : undefined}>{fmtDate(d)}</Typography.Text>
                    ) },
                    { title: 'Diễn giải', dataIndex: 'description' },
                    { title: 'Còn nợ', dataIndex: 'open_amount', width: 120, align: 'right', render: fmtNumber },
                    { title: 'Cấn trừ', key: 'a', width: 150, render: (_, r) => (
                      <InputNumber<number> min={0} max={Number(r.open_amount)} className="miho-full-width tabular-nums" {...money}
                        value={alloc[r.id]} onChange={(v) => setAlloc((m) => ({ ...m, [r.id]: v ?? 0 }))} />
                    ) },
                  ]}
                />
              </FormSection>
            )}
          </Form>
        )}
        <AttachmentsPanel entityType="CASH_VOUCHER" entityId={detail?.id ?? null} />
      </CrudPopup>

      <CrudPopup open={cancelling} variant="confirm" title={`Huỷ phiếu ${detail?.code ?? ''}`} okText="Huỷ phiếu" okDanger
        confirmLoading={act.isPending} onClose={() => setCancelling(false)}
        onOk={() => cancelForm.validateFields().then((v) => act.mutate({ path: `/cash-vouchers/${detail!.id}/cancel`, body: v })).catch(() => undefined)}>
        <Typography.Paragraph type="secondary">Các khoản cấn trừ của phiếu sẽ được trả lại thành công nợ còn mở.</Typography.Paragraph>
        <Form form={cancelForm} layout="vertical">
          <Form.Item name="reason" label="Lý do huỷ" rules={[{ required: true, message: 'Nhập lý do' }]}><Input /></Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}
