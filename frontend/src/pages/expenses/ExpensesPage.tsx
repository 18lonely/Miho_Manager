import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Radio, Row, Select, Space,
  Tag, Typography,
} from 'antd';
import { CreditCard, CurrencyCircleDollar, FileText, Plus, Receipt, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import CrudPopup from '@/components/ui/CrudPopup';
import FormSection from '@/components/ui/FormSection';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'POSTED' | 'CANCELLED';
type Mode = 'PAY_NOW' | 'PAYABLE';
const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>, POSTED: <Tag color="green">Đã ghi sổ</Tag>, CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};
const MODE: Record<Mode, string> = { PAY_NOW: 'Chi ngay', PAYABLE: 'Ghi nợ phải trả' };

interface ExpRow {
  id: number;
  code: string;
  expense_date: string;
  category_name: string;
  department_name: string | null;
  employee_name: string | null;
  partner_name: string | null;
  description: string;
  amount: string;
  vat_amount: string;
  total_amount: string;
  settle_mode: Mode;
  status: Status;
  voucher_code: string | null;
  paid_amount: string | null;
}

interface ExpList {
  items: ExpRow[];
  total: number;
  sum_amount: string;
  sum_vat: string;
  sum_total: string;
}

interface ExpDetail extends ExpRow {
  category_id: number;
  department_id: number | null;
  employee_id: number | null;
  partner_id: number | null;
  invoice_no: string | null;
  invoice_series: string | null;
  invoice_date: string | null;
  cash_account_id: number | null;
  cash_account_name: string | null;
  cash_voucher_id: number | null;
  posted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_by_name: string | null;
  version: number;
  journal_codes: string[];
}

const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};
/** Thanh toán của phiếu đã ghi sổ: chi ngay = số phiếu chi; ghi nợ = đã trả / tổng. */
const payment = (r: ExpRow) => {
  if (r.status !== 'POSTED') return null;
  if (r.settle_mode === 'PAY_NOW') return r.voucher_code;
  const paid = Number(r.paid_amount ?? 0);
  if (paid >= Number(r.total_amount)) return <Tag color="green">Đã trả đủ</Tag>;
  return paid > 0 ? <Tag color="gold">Đã trả {fmtNumber(paid)}</Tag> : <Tag color="orange">Chưa trả</Tag>;
};

/** Chi phí hoạt động (chi phí vận hành): chi ngay bằng phiếu chi hoặc ghi nợ phải trả NCC. */
export default function ExpensesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<ExpDetail | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  const condParam = conditionsQuery(conditions);
  const filterValue = useMemo<FilterValue>(() => ({ basic: filters, range, conditions, sort }), [filters, range, conditions, sort]);
  const handleApplyFilter = useCallback((v: FilterValue) => {
    setFilters(v.basic);
    setRange(v.range ?? null);
    setConditions(v.conditions);
    setSort(v.sort);
    setPage(1);
  }, []);
  const handleSortChange = useCallback((nextSort: string | undefined) => {
    setSort(nextSort);
    setPage(1);
  }, []);
  const exportParams = useMemo(
    () => ({ ...filters, from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), conditions: condParam, sort }),
    [filters, range, condParam, sort],
  );

  const canExport = can('expense.expense.view') && can('expense.expense.export');
  const canCreate = can('expense.expense.create');

  const list = usePaged<ExpRow>('/expenses', {
    ...filters, from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), conditions: condParam, sort, page, page_size: 20,
  });
  const sums = list.data as unknown as ExpList | undefined;
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/expenses'] });
  const editable = editing === 'new' ? can('expense.expense.create') : detail?.status === 'DRAFT' && can('expense.expense.update');
  const mode = Form.useWatch('settle_mode', form) as Mode | undefined;
  const amount = (Form.useWatch('amount', form) as number | undefined) ?? 0;
  const vat = (Form.useWatch('vat_amount', form) as number | undefined) ?? 0;
  const setFilter = (k: string, v: unknown) => { setFilters({ ...filters, [k]: v }); setPage(1); };

  const fill = (d: ExpDetail) => {
    setDetail(d);
    form.setFieldsValue({
      ...d,
      expense_date: dayjs(d.expense_date),
      invoice_date: d.invoice_date ? dayjs(d.invoice_date) : null,
      amount: Number(d.amount),
      vat_amount: Number(d.vat_amount),
    });
  };
  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ expense_date: dayjs(), settle_mode: 'PAY_NOW', vat_amount: 0 });
    } else {
      fill((await api.get<ExpDetail>(`/expenses/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

  const save = useMutation({
    mutationFn: async ({ v, post }: { v: Record<string, unknown>; post: boolean }) => {
      const body = {
        ...v,
        expense_date: (v.expense_date as Dayjs).format('YYYY-MM-DD'),
        invoice_date: v.invoice_date ? (v.invoice_date as Dayjs).format('YYYY-MM-DD') : null,
        version: detail?.version,
      };
      const saved = (editing === 'new'
        ? await api.post<ExpDetail>('/expenses', body)
        : await api.put<ExpDetail>(`/expenses/${editing}`, body)).data;
      return post ? (await api.post<ExpDetail>(`/expenses/${saved.id}/post`)).data : saved;
    },
    onSuccess: (d, { post }) => {
      message.success(post ? `Đã ghi sổ ${d.code}` : `Đã lưu ${d.code}`);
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
    mutationFn: async (what: 'cancel' | 'delete') => {
      if (what === 'delete') return api.delete(`/expenses/${detail!.id}`).then(() => null);
      return (await api.post<ExpDetail>(`/expenses/${detail!.id}/cancel`, { reason })).data;
    },
    onSuccess: (d) => {
      message.success(d ? 'Đã huỷ phiếu' : 'Đã xoá nháp');
      setCancelling(false);
      reload();
      if (d) fill(d); else close();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });
  const submit = (post: boolean) => form.validateFields().then((v) => save.mutate({ v, post })).catch(() => undefined);
  const status = detail?.status;

  return (
    <Card title="Chi phí hoạt động"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/expenses/export"
              params={exportParams}
              fallbackFilename="chi-phi-hoat-dong.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Thêm chi phí</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, diễn giải, HĐ, NCC" onSearch={(q) => setFilter('q', q)} onReload={reload}>
        <ResponsiveRangePicker allowClear value={range}
          onChange={(r) => { setRange(r); setPage(1); }} />
        <RefSelect catalog="expense-categories" placeholder="Danh mục" className="miho-w-160"
          value={filters.category_id as number | null | undefined}
          onChange={(v) => setFilter('category_id', v)} />
        <RefSelect catalog="departments" placeholder="Bộ phận" className="miho-w-140"
          value={filters.department_id as number | null | undefined}
          onChange={(v) => setFilter('department_id', v)} />
        <Select allowClear placeholder="Hình thức" className="miho-w-140"
          value={filters.settle_mode as Mode | undefined}
          onChange={(v) => setFilter('settle_mode', v)}
          options={Object.entries(MODE).map(([value, label]) => ({ value, label }))} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-120"
          value={filters.status as Status | undefined}
          onChange={(v) => setFilter('status', v)}
          options={[{ value: 'DRAFT', label: 'Nháp' }, { value: 'POSTED', label: 'Đã ghi sổ' }, { value: 'CANCELLED', label: 'Đã huỷ' }]} />
        <ListFilterTools module="expenses" tableKey="expenses" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<ExpRow> tableKey="expenses"
        sorting={{ module: 'expenses', value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 120, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'expense_date', width: 100, render: fmtDate },
          { title: 'Danh mục', dataIndex: 'category_name', width: 170 },
          { title: 'Bộ phận', dataIndex: 'department_name', width: 120 },
          { title: 'Diễn giải', dataIndex: 'description' },
          { title: 'NCC / NV', key: 'obj', width: 160, render: (_, r) => r.partner_name ?? r.employee_name },
          { title: 'Chưa VAT', dataIndex: 'amount', width: 115, align: 'right', render: fmtNumber },
          { title: 'VAT', dataIndex: 'vat_amount', width: 95, align: 'right', render: fmtNumber },
          { title: 'Tổng', dataIndex: 'total_amount', width: 115, align: 'right', render: fmtNumber },
          { title: 'Hình thức', dataIndex: 'settle_mode', width: 125, render: (m: Mode) => MODE[m] },
          { title: 'Thanh toán', key: 'pay', width: 130, render: (_, r) => payment(r) },
          { title: 'Trạng thái', dataIndex: 'status', width: 105, render: (s: Status) => STATUS[s] },
        ]}
        totals={sums && [{
          label: 'Cộng theo bộ lọc (trừ phiếu huỷ)',
          values: { amount: fmtNumber(sums.sum_amount), vat_amount: fmtNumber(sums.sum_vat), total_amount: fmtNumber(sums.sum_total) },
        }]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={900} onClose={close}
        title={editing === 'new' ? 'Thêm chi phí hoạt động' : `Chi phí ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can('expense.expense.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync('delete')}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && can('expense.expense.post') && (
              <Popconfirm
                title={mode === 'PAYABLE'
                  ? 'Ghi sổ: ghi công nợ phải trả NCC và bút toán chi phí?'
                  : 'Ghi sổ: tự lập và ghi sổ phiếu chi từ quỹ đã chọn, kèm bút toán chi phí?'}
                okText="Ghi sổ" cancelText="Không" onConfirm={() => submit(true)}>
                <Button type="primary" loading={save.isPending}>Lưu & ghi sổ</Button>
              </Popconfirm>
            )}
            {status === 'POSTED' && can('expense.expense.cancel') && (
              <Button danger onClick={() => { setReason(''); setCancelling(true); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {status === 'CANCELLED' && (
          <Alert type="error" showIcon className="miho-form-alert"
            message={`Đã huỷ ${fmtDateTime(detail!.cancelled_at)}: ${detail!.cancel_reason ?? ''}`} />
        )}
        <Form form={form} layout="vertical" disabled={!editable}>
          <FormSection
            title="Thông tin chi phí"
            description="Ngày phát sinh, danh mục chi phí, bộ phận và diễn giải nội dung"
            icon={<FileText weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={6}>
                <Form.Item name="expense_date" label="Ngày phát sinh" rules={[{ required: true, message: 'Chọn ngày' }]}>
                  <DatePicker format="DD/MM/YYYY" className="miho-full-width" allowClear={false} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={10}>
                <Form.Item name="category_id" label="Danh mục chi phí" rules={[{ required: true, message: 'Chọn danh mục' }]}>
                  <RefSelect catalog="expense-categories" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="department_id" label="Bộ phận"><RefSelect catalog="departments" /></Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item name="description" label="Diễn giải" rules={[{ required: true, whitespace: true, message: 'Nhập diễn giải' }]}>
                  <Input maxLength={512} placeholder="Mô tả nội dung khoản chi phí..." />
                </Form.Item>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Giá trị & hoá đơn"
            description="Số tiền chưa VAT, thuế GTGT và thông tin hoá đơn đính kèm (nếu có)"
            icon={<CurrencyCircleDollar weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={6}>
                <Form.Item name="amount" label="Số tiền chưa VAT" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                  <InputNumber min={0} className="miho-full-width tabular-nums" {...money} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={5}>
                <Form.Item name="vat_amount" label="VAT">
                  <InputNumber min={0} className="miho-full-width tabular-nums" {...money} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={5}>
                <Form.Item label="Tổng thanh toán">
                  <Typography.Text strong className="tabular-nums">{fmtNumber(amount + vat)}</Typography.Text>
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="employee_id" label="Nhân viên liên quan" extra="Bắt buộc với danh mục lương">
                  <RefSelect catalog="users" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="invoice_no" label="Số hoá đơn"><Input maxLength={64} /></Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="invoice_series" label="Ký hiệu hoá đơn"><Input maxLength={32} /></Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="invoice_date" label="Ngày hoá đơn">
                  <DatePicker format="DD/MM/YYYY" className="miho-full-width" />
                </Form.Item>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Thanh toán & đối tượng"
            description="Chọn chi ngay từ quỹ hoặc ghi nhận công nợ phải trả nhà cung cấp"
            icon={<CreditCard weight="duotone" />}
          >
            <Form.Item name="settle_mode" label="Hình thức thanh toán">
              <Radio.Group options={[
                { value: 'PAY_NOW', label: 'Chi ngay (tự lập phiếu chi)' },
                { value: 'PAYABLE', label: 'Ghi nợ phải trả NCC (trả sau bằng phiếu chi cấn trừ)' },
              ]} />
            </Form.Item>
            <Row gutter={[16, 0]}>
              {mode === 'PAY_NOW' && (
                <Col xs={24} sm={10}>
                  <Form.Item name="cash_account_id" label="Quỹ chi" extra="Bỏ trống = quỹ mặc định">
                    <RefSelect catalog="cash-accounts" />
                  </Form.Item>
                </Col>
              )}
              <Col xs={24} sm={mode === 'PAY_NOW' ? 14 : 12}>
                <Form.Item name="partner_id" label={mode === 'PAYABLE' ? 'Nhà cung cấp' : 'Người nhận (đối tác, tuỳ chọn)'}
                  rules={mode === 'PAYABLE' ? [{ required: true, message: 'Chọn nhà cung cấp' }] : []}>
                  <RefSelect catalog="partners" params={mode === 'PAYABLE' ? { kind: 'supplier' } : undefined} />
                </Form.Item>
              </Col>
            </Row>
          </FormSection>
        </Form>

        {detail && detail.status !== 'DRAFT' && (
          <FormSection title="Thông tin ghi sổ" icon={<Receipt weight="duotone" />} variant="subtle">
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="Ghi sổ lúc">{fmtDateTime(detail.posted_at)}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
              {detail.settle_mode === 'PAY_NOW' ? (
                <Descriptions.Item label="Phiếu chi">
                  {detail.cash_voucher_id && <Link to={`/cash/vouchers?open=${detail.cash_voucher_id}`}>{detail.voucher_code}</Link>}
                  {detail.cash_account_name && ` · ${detail.cash_account_name}`}
                </Descriptions.Item>
              ) : (
                <Descriptions.Item label="Đã trả / phải trả">
                  {fmtNumber(detail.paid_amount ?? 0)} / {fmtNumber(detail.total_amount)}
                </Descriptions.Item>
              )}
              <Descriptions.Item label="Bút toán">{detail.journal_codes.join(', ')}</Descriptions.Item>
            </Descriptions>
          </FormSection>
        )}
        <AttachmentsPanel entityType="EXPENSE" entityId={detail?.id ?? null} />
      </CrudPopup>

      <CrudPopup open={cancelling} variant="confirm" title={`Huỷ phiếu ${detail?.code ?? ''}`} okText="Huỷ phiếu" cancelText="Đóng"
        okDanger okDisabled={!reason.trim()} confirmLoading={action.isPending}
        onClose={() => setCancelling(false)} onOk={() => action.mutateAsync('cancel')}>
        <Typography.Paragraph type="secondary">
          Chi ngay: phiếu chi tự lập bị huỷ theo. Ghi nợ phải trả: chỉ huỷ được khi công nợ chưa được trả / cấn trừ.
        </Typography.Paragraph>
        <Input.TextArea rows={3} placeholder="Lý do huỷ" value={reason} onChange={(e) => setReason(e.target.value)} />
      </CrudPopup>
    </Card>
  );
}
