import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Radio, Row, Select, Space,
  Table, Tag, Typography,
} from 'antd';
import { MinusCircle, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { ProductLineCell } from '@/components/ProductPickerPopup';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'POSTED' | 'CANCELLED';
const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>, POSTED: <Tag color="green">Đã ghi sổ</Tag>, CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};
const BASIS: Record<string, string> = { VALUE: 'Theo giá trị', QTY: 'Theo số lượng' };

interface LcRow {
  id: number;
  code: string;
  cost_date: string;
  basis: string;
  total_amount: string;
  vat_amount: string;
  status: Status;
  receipt_codes: string | null;
  partner_names: string | null;
  note: string | null;
}

interface Receipt {
  id: number;
  code: string;
  posting_date: string;
  warehouse_name: string;
  supplier_name: string | null;
  po_code: string | null;
  total_value: string;
}

interface Alloc {
  receipt_line_id: number;
  receipt_code: string;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  base_qty: string;
  purchase_value: string;
  qty_remaining: string;
  basis_value: string;
  allocated_amount: string;
  amount_to_inventory: string;
  amount_to_cogs: string;
}

interface LcDetail {
  id: number;
  code: string;
  cost_date: string;
  basis: string;
  total_amount: string;
  status: Status;
  note: string | null;
  posted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_by_name: string | null;
  version: number;
  items: {
    id: number; cost_type_id: number | null; cost_type_name: string | null; partner_id: number | null; partner_name: string | null;
    amount: string; vat_amount: string; invoice_no: string | null;
  }[];
  receipts: Receipt[];
  allocations: Alloc[];
  journal_codes: string[];
}

const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};
const receiptLabel = (r: Receipt) => [r.code, r.po_code, r.supplier_name, fmtNumber(r.total_value)].filter(Boolean).join(' · ');

/** Chi phí mua hàng (landed cost): phân bổ vào giá vốn các phiếu nhập theo đơn mua. */
export default function LandedCostsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<LcDetail | null>(null);
  const [receiptQ, setReceiptQ] = useState('');
  const [cancelling, setCancelling] = useState(false);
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

  const list = usePaged<LcRow>('/landed-costs', { ...filters, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/landed-costs'] });
  const canExport = can('purchase.landed_cost.view') && can('purchase.landed_cost.export');
  const canCreate = can('purchase.landed_cost.create');
  const receipts = useQuery({
    queryKey: ['landed-receipts', receiptQ],
    enabled: editing !== null,
    queryFn: async () => (await api.get<{ items: Receipt[] }>('/landed-costs/receipts', { params: { q: receiptQ || undefined } })).data.items,
  });
  const editable = editing === 'new' ? can('purchase.landed_cost.create') : detail?.status === 'DRAFT' && can('purchase.landed_cost.update');

  const fill = (d: LcDetail) => {
    setDetail(d);
    form.setFieldsValue({
      cost_date: dayjs(d.cost_date), basis: d.basis, note: d.note, receipt_ids: d.receipts.map((r) => r.id),
      items: d.items.map((i) => ({ ...i, amount: Number(i.amount), vat_amount: Number(i.vat_amount) })),
    });
  };
  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ cost_date: dayjs(), basis: 'VALUE', items: [{ vat_amount: 0 }], receipt_ids: [] });
    } else {
      fill((await api.get<LcDetail>(`/landed-costs/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

  const save = useMutation({
    mutationFn: async ({ v, post }: { v: Record<string, unknown>; post: boolean }) => {
      const body = { ...v, cost_date: (v.cost_date as Dayjs).format('YYYY-MM-DD'), version: detail?.version };
      const saved = (editing === 'new'
        ? await api.post<LcDetail>('/landed-costs', body)
        : await api.put<LcDetail>(`/landed-costs/${editing}`, body)).data;
      return post ? (await api.post<LcDetail>(`/landed-costs/${saved.id}/post`)).data : saved;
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
      if (what === 'delete') return api.delete(`/landed-costs/${detail!.id}`).then(() => null);
      return (await api.post<LcDetail>(`/landed-costs/${detail!.id}/cancel`, { reason })).data;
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

  const items = Form.useWatch('items', form) as { amount?: number; vat_amount?: number }[] | undefined;
  const total = (items ?? []).reduce((s, i) => s + (i?.amount ?? 0), 0);
  const vat = (items ?? []).reduce((s, i) => s + (i?.vat_amount ?? 0), 0);
  const selectedReceipts = [...(detail?.receipts ?? []), ...(receipts.data ?? [])]
    .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
  const status = detail?.status;
  const allocSum = (k: keyof Alloc) => (detail?.allocations ?? []).reduce((s, a) => s + Number(a[k]), 0);

  return (
    <Card title="Chi phí mua hàng"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/landed-costs/export"
              params={exportParams}
              fallbackFilename="chi-phi-mua-hang.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo phiếu</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, phiếu nhập, NCC" onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={[{ value: 'DRAFT', label: 'Nháp' }, { value: 'POSTED', label: 'Đã ghi sổ' }, { value: 'CANCELLED', label: 'Đã huỷ' }]}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
        <ListFilterTools module="landed-costs" tableKey="landed-costs" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<LcRow> tableKey="landed-costs"
        sorting={{ module: 'landed-costs', value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'cost_date', width: 118, render: fmtDate },
          { title: 'Phiếu nhập', dataIndex: 'receipt_codes', width: 220 },
          { title: 'NCC dịch vụ', dataIndex: 'partner_names', width: 200 },
          { title: 'Tiêu thức', dataIndex: 'basis', width: 120, render: (b) => BASIS[b] },
          { title: 'Số tiền', dataIndex: 'total_amount', width: 120, align: 'right', render: fmtNumber },
          { title: 'VAT', dataIndex: 'vat_amount', width: 100, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (s: Status) => STATUS[s] },
          { title: 'Ghi chú', dataIndex: 'note' },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1200} onClose={close}
        title={editing === 'new' ? 'Tạo phiếu chi phí mua hàng' : `Chi phí mua hàng ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can('purchase.landed_cost.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync('delete')}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && can('purchase.landed_cost.post') && (
              <Popconfirm title="Ghi sổ: phân bổ chi phí vào giá vốn, ghi công nợ phải trả NCC dịch vụ và bút toán?"
                okText="Ghi sổ" cancelText="Không" onConfirm={() => submit(true)}>
                <Button type="primary" loading={save.isPending}>Lưu & ghi sổ</Button>
              </Popconfirm>
            )}
            {status === 'POSTED' && can('purchase.landed_cost.cancel') && (
              <Button danger onClick={() => { setReason(''); setCancelling(true); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {status === 'CANCELLED' && (
          <Alert type="error" showIcon className="miho-mb-3"
            message={`Đã huỷ ${fmtDateTime(detail!.cancelled_at)}: ${detail!.cancel_reason ?? ''}`} />
        )}
        {status === 'DRAFT' && (
          <Alert type="info" showIcon className="miho-mb-3"
            message="Phân bổ bên dưới là xem trước theo tồn hiện tại của các phiếu nhập; số chốt khi ghi sổ. Phần của hàng đã xuất ghi vào giá vốn kỳ hiện tại." />
        )}
        <Form form={form} layout="vertical" disabled={!editable}>
          <Row gutter={[12, 0]}>
            <Col xs={24} sm={12} md={5}>
              <Form.Item name="cost_date" label="Ngày chứng từ" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={7}>
              <Form.Item name="basis" label="Tiêu thức phân bổ">
                <Radio.Group options={[{ value: 'VALUE', label: 'Theo giá trị' }, { value: 'QTY', label: 'Theo số lượng' }]} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="note" label="Ghi chú"><Input maxLength={1000} /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="receipt_ids" label="Phiếu nhập theo đơn mua" rules={[{ required: true, message: 'Chọn phiếu nhập' }]}>
            <Select mode="multiple" showSearch filterOption={false} onSearch={setReceiptQ} loading={receipts.isFetching}
              placeholder="Tìm số phiếu nhập, số PO, NCC"
              options={selectedReceipts.map((r) => ({ value: r.id, label: receiptLabel(r) }))} />
          </Form.Item>
          <Typography.Text strong>Các khoản chi phí</Typography.Text>
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, idx) => (
                  <Row gutter={[8, 0]} key={f.key} align="bottom" className="miho-mt-2">
                    <Col xs={24} sm={12} md={5}>
                      <Form.Item name={[f.name, 'cost_type_id']} label={idx === 0 ? 'Loại chi phí' : undefined} rules={[{ required: true, message: 'Chọn loại' }]}>
                        <LookupSelect type="LANDED_COST_TYPE" placeholder="Loại chi phí" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} sm={12} md={7}>
                      <Form.Item name={[f.name, 'partner_id']} label={idx === 0 ? 'NCC dịch vụ' : undefined} rules={[{ required: true, message: 'Chọn NCC dịch vụ' }]}>
                        <RefSelect catalog="partners" params={{ kind: 'supplier' }} placeholder="NCC dịch vụ" />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={4}>
                      <Form.Item name={[f.name, 'amount']} label={idx === 0 ? 'Tiền chưa VAT' : undefined} rules={[{ required: true, message: 'Nhập số tiền' }]}>
                        <InputNumber min={0} className="miho-w-full tabular-nums" placeholder="Tiền chưa VAT" {...money} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={3}>
                      <Form.Item name={[f.name, 'vat_amount']} label={idx === 0 ? 'VAT' : undefined}>
                        <InputNumber min={0} className="miho-w-full tabular-nums" placeholder="VAT" {...money} />
                      </Form.Item>
                    </Col>
                    <Col xs={20} md={4}>
                      <Form.Item name={[f.name, 'invoice_no']} label={idx === 0 ? 'Số hoá đơn' : undefined}>
                        <Input placeholder="Số hoá đơn" maxLength={64} />
                      </Form.Item>
                    </Col>
                    <Col xs={4} md={1}>
                      {editable && fields.length > 1 && (
                        <Form.Item label={idx === 0 ? ' ' : undefined}>
                          <MinusCircle className="miho-form-row-action" onClick={() => remove(f.name)} />
                        </Form.Item>
                      )}
                    </Col>
                  </Row>
                ))}
                {editable && <Button icon={<Plus />} onClick={() => add({ vat_amount: 0 })}>Thêm khoản</Button>}
              </>
            )}
          </Form.List>
          <Typography.Paragraph className="miho-text-right">
            Tổng chi phí (phân bổ) <b>{fmtNumber(total)}</b> · VAT {fmtNumber(vat)} · Phải trả {fmtNumber(total + vat)}
          </Typography.Paragraph>
        </Form>

        {detail && (
          <>
            <Typography.Text strong>Phân bổ vào dòng nhập</Typography.Text>
            <Table<Alloc>
              rowKey="receipt_line_id" size="small" pagination={false} dataSource={detail.allocations} className="miho-detail-table miho-mt-2"
              columns={[
                { title: 'Phiếu nhập', dataIndex: 'receipt_code', width: 130 },
                {
                  title: 'Sản phẩm / SKU',
                  key: 'product',
                  width: 260,
                  render: (_, r) => <ProductLineCell sku={r.sku} name={r.variant_name} imageUrl={r.image_thumb_url} />,
                },
                { title: 'SL nhập', dataIndex: 'base_qty', width: 85, align: 'right', render: fmtNumber },
                { title: 'Giá trị nhập', dataIndex: 'purchase_value', width: 120, align: 'right', render: fmtNumber },
                { title: 'SL còn tồn', dataIndex: 'qty_remaining', width: 90, align: 'right', render: fmtNumber },
                { title: 'Phân bổ', dataIndex: 'allocated_amount', width: 110, align: 'right', render: fmtNumber },
                { title: 'Vào tồn (1562)', dataIndex: 'amount_to_inventory', width: 120, align: 'right', render: fmtNumber },
                { title: 'Vào giá vốn (632)', dataIndex: 'amount_to_cogs', width: 130, align: 'right', render: fmtNumber },
              ]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}><b>Cộng</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={5} align="right"><b>{fmtNumber(allocSum('allocated_amount'))}</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={6} align="right"><b>{fmtNumber(allocSum('amount_to_inventory'))}</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={7} align="right"><b>{fmtNumber(allocSum('amount_to_cogs'))}</b></Table.Summary.Cell>
                </Table.Summary.Row>
              )}
            />
            {detail.status !== 'DRAFT' && (
              <Descriptions size="small" column={3} className="miho-mt-3">
                <Descriptions.Item label="Ghi sổ lúc">{fmtDateTime(detail.posted_at)}</Descriptions.Item>
                <Descriptions.Item label="Bút toán">{detail.journal_codes.join(', ')}</Descriptions.Item>
                <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
              </Descriptions>
            )}
          </>
        )}
        <AttachmentsPanel entityType="LANDED_COST" entityId={detail?.id ?? null} />
      </CrudPopup>

      <CrudPopup open={cancelling} variant="confirm" title={`Huỷ phiếu ${detail?.code ?? ''}`} okText="Huỷ phiếu" cancelText="Đóng"
        okDanger okDisabled={!reason.trim()} confirmLoading={action.isPending}
        onClose={() => setCancelling(false)} onOk={() => action.mutateAsync('cancel')}>
        <Typography.Paragraph type="secondary">
          Chỉ huỷ được khi công nợ chưa trả và hàng của các phiếu nhập chưa xuất / nhập lại sau khi ghi sổ.
        </Typography.Paragraph>
        <Input.TextArea rows={3} placeholder="Lý do huỷ" value={reason} onChange={(e) => setReason(e.target.value)} />
      </CrudPopup>
    </Card>
  );
}
