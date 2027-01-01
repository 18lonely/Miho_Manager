import { lazy, Suspense, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Grid, Input, InputNumber, Popconfirm, Row, Select, Space,
  Table, Tag, Tooltip, Typography,
} from 'antd';
import { ClipboardText, Package, Plus, Printer, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useLookups, useOptions, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupTag, RefSelect, SELECT_SUFFIX_ICON, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import DataTable from '@/components/DataTable';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import { ReportExportButton } from '@/pages/reports/reportCommon';

const PartnerDetail = lazy(() => import('@/pages/partners/PartnerDetail'));

interface PoRow {
  id: number;
  code: string;
  supplier_name: string;
  warehouse_name: string;
  order_date: string;
  expected_date: string | null;
  buyer_name: string | null;
  status: string;
  total_amount: string;
  ordered_qty: string | null;
  received_qty: string | null;
}

interface PoLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  unit_id: number;
  unit_name: string;
  qty: string;
  received_qty: string;
  unit_price: string;
  discount_amount: string;
  order_discount_amount: string;
  tax_rate_id: number | null;
  tax_rate: string;
  tax_amount: string;
  line_total: string;
  note: string | null;
}

interface Receipt {
  id: number;
  code: string;
  doc_date: string;
  status: 'POSTED' | 'CANCELLED';
  total_value: string;
  supplier_invoice_no: string | null;
  supplier_invoice_date: string | null;
  reversal_of_code: string | null;
  line_count: number;
}

interface PoDetail {
  id: number;
  code: string;
  supplier_id: number;
  supplier_code: string;
  supplier_name: string;
  supplier_phone: string | null;
  supplier_address: string | null;
  supplier_tax_code: string | null;
  warehouse_id: number;
  warehouse_name: string;
  order_date: string;
  expected_date: string | null;
  buyer_user_id: number | null;
  buyer_name: string | null;
  status: string;
  subtotal: string;
  discount_amount: string;
  vat_amount: string;
  total_amount: string;
  payment_terms: string | null;
  note: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  created_by_name: string | null;
  version: number;
  lines: PoLine[];
  receipts: Receipt[];
  /** null = không giới hạn nhận vượt. */
  over_receipt_percent: string | null;
}

const DATE = 'YYYY-MM-DD';
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const round = (v: number) => Math.round(v);
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

/** Xem trước tiền đơn theo §5.1.3 (máy chủ tính lại khi lưu). */
function preview(lines: { qty?: number; unit_price?: number; discount_amount?: number; rate: number }[], orderDiscount: number) {
  const rows = lines.map((l) => {
    const gross = round((l.qty ?? 0) * (l.unit_price ?? 0));
    return { gross, net: gross - round(l.discount_amount ?? 0), alloc: 0, tax: 0, rate: l.rate };
  });
  const subtotal = rows.reduce((s, r) => s + r.net, 0);
  const od = round(orderDiscount || 0);
  if (od && subtotal) {
    rows.forEach((r) => { r.alloc = round((od * r.net) / subtotal); });
    const diff = od - rows.reduce((s, r) => s + r.alloc, 0);
    const big = rows.reduce((b, r, i) => (r.net > rows[b].net ? i : b), 0);
    rows[big].alloc += diff;
  }
  rows.forEach((r) => { r.tax = round((r.net - r.alloc) * r.rate); });
  const tax = rows.reduce((s, r) => s + r.tax, 0);
  return { rows, subtotal, tax, total: subtotal - od + tax };
}

/** In đơn mua hàng (mẫu mặc định) qua hộp thoại in của trình duyệt. */
function printPo(d: PoDetail) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const n = (v: string | number) => esc(fmtNumber(v));
  const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.sku)}</td><td>${esc(l.variant_name)}</td><td>${esc(l.unit_name)}</td>
    <td class="r">${n(l.qty)}</td><td class="r">${n(l.unit_price)}</td><td class="r">${n(Number(l.discount_amount) + Number(l.order_discount_amount))}</td>
    <td class="r">${n(Number(l.tax_rate) * 100)}%</td><td class="r">${n(l.line_total)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(d.code)}</title><style>
    body{font-family:Arial,sans-serif;font-size:13px;margin:24px}h1{text-align:center;font-size:20px;margin:8px 0}
    table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #999;padding:4px 6px}th{background:#f0f0f0}
    .r{text-align:right}.info td{border:none;padding:2px 0}.sign{display:flex;justify-content:space-around;margin-top:40px;text-align:center}
  </style></head><body>
    <h1>ĐƠN MUA HÀNG</h1><div style="text-align:center">Số: <b>${esc(d.code)}</b> — Ngày ${esc(fmtDate(d.order_date))}</div>
    <table class="info"><tr><td>Nhà cung cấp: <b>${esc(d.supplier_name)}</b> (${esc(d.supplier_code)})</td><td>MST: ${esc(d.supplier_tax_code)}</td></tr>
    <tr><td>Địa chỉ: ${esc(d.supplier_address)}</td><td>Điện thoại: ${esc(d.supplier_phone)}</td></tr>
    <tr><td>Kho nhận: ${esc(d.warehouse_name)}</td><td>Ngày dự kiến nhận: ${esc(fmtDate(d.expected_date))}</td></tr>
    <tr><td colspan="2">Điều khoản thanh toán: ${esc(d.payment_terms)}</td></tr></table>
    <table><thead><tr><th>#</th><th>SKU</th><th>Tên hàng</th><th>ĐVT</th><th>SL</th><th>Đơn giá</th><th>Chiết khấu</th><th>VAT</th><th>Thành tiền</th></tr></thead>
    <tbody>${rows}</tbody><tfoot>
    <tr><td colspan="8" class="r">Tạm tính</td><td class="r">${n(d.subtotal)}</td></tr>
    <tr><td colspan="8" class="r">Chiết khấu đơn</td><td class="r">${n(d.discount_amount)}</td></tr>
    <tr><td colspan="8" class="r">Thuế GTGT</td><td class="r">${n(d.vat_amount)}</td></tr>
    <tr><td colspan="8" class="r"><b>Tổng thanh toán</b></td><td class="r"><b>${n(d.total_amount)}</b></td></tr></tfoot></table>
    <p>Ghi chú: ${esc(d.note)}</p>
    <div class="sign"><div><b>Người lập</b><br><i>(Ký, họ tên)</i><br><br><br>${esc(d.created_by_name)}</div>
    <div><b>Người duyệt</b><br><i>(Ký, họ tên)</i><br><br><br>${esc(d.approved_by_name)}</div>
    <div><b>Nhà cung cấp</b><br><i>(Ký, họ tên)</i></div></div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

/** Nhập kho theo PO: điền sẵn phần còn lại của từng dòng. */
function ReceiveDrawer({ po, onClose, onDone }: { po: PoDetail | null; onClose: () => void; onDone: (d: PoDetail) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const lines = po?.lines ?? [];
  const submit = useMutation({
    mutationFn: async (v: Record<string, unknown>) => (await api.post<PoDetail>(`/purchase-orders/${po!.id}/receive`, {
      ...v,
      doc_date: (v.doc_date as Dayjs | null)?.format(DATE) ?? null,
      supplier_invoice_date: (v.supplier_invoice_date as Dayjs | null)?.format(DATE) ?? null,
      lines: ((v.lines as Record<string, unknown>[]) ?? []).map((l) => ({
        ...l,
        qty: String(l.qty ?? 0),
        mfg_date: (l.mfg_date as Dayjs | null)?.format(DATE) ?? null,
        exp_date: (l.exp_date as Dayjs | null)?.format(DATE) ?? null,
      })),
    })).data,
    onSuccess: (d) => {
      message.success('Đã nhập kho theo đơn mua');
      onDone(d);
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ'),
  });
  return (
    <CrudPopup
      open={!!po}
      variant="wide"
      width={1100}
      title={`Nhập kho theo đơn ${po?.code ?? ''} — kho ${po?.warehouse_name ?? ''}`}
      onClose={onClose}
      extra={(
        <Popconfirm title="Ghi sổ phiếu nhập? Sau khi ghi sổ chỉ huỷ được bằng phiếu đảo." okText="Ghi sổ" cancelText="Không"
          onConfirm={() => form.validateFields().then((v) => submit.mutate(v)).catch(() => undefined)}>
          <Button type="primary" loading={submit.isPending}>Ghi sổ phiếu nhập</Button>
        </Popconfirm>
      )}
    >
      {po && (
        <Form form={form} layout="vertical" initialValues={{
          doc_date: dayjs(),
          lines: lines.map((l) => ({
            po_line_id: l.id,
            qty: Math.max(Number(l.qty) - Number(l.received_qty), 0),
            stock_status: 'GOOD',
            serial_nos: [],
          })),
        }}>
          <Row gutter={12}>
            <Col span={6}>
              <Form.Item name="doc_date" label="Ngày nhập">
                <DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false} disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
              </Form.Item>
            </Col>
            <Col span={6}><Form.Item name="supplier_invoice_no" label="Số hoá đơn NCC"><Input /></Form.Item></Col>
            <Col span={6}>
              <Form.Item name="supplier_invoice_date" label="Ngày hoá đơn"><DatePicker format="DD/MM/YYYY" className="miho-w-full" /></Form.Item>
            </Col>
            <Col span={6}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
          </Row>
          <Typography.Paragraph type="secondary">
            Nhập số lượng thực nhận (theo ĐVT của đơn); dòng để 0 sẽ bỏ qua. {po.over_receipt_percent === null
              ? 'Không giới hạn nhận vượt số lượng đặt.'
              : `Cho nhận vượt tối đa ${fmtNumber(po.over_receipt_percent)}% số lượng đặt.`}
          </Typography.Paragraph>
          <Form.List name="lines">
            {(fields) => fields.map((f) => {
              const l = lines[f.name];
              return (
                <Card key={f.key} size="small" className="miho-mb-2"
                  title={(
                    <ProductLineCell
                      sku={l.sku}
                      name={l.variant_name}
                      imageUrl={l.image_thumb_url}
                      extra={<span className="tabular-nums">· {l.unit_name} · đặt {fmtNumber(l.qty)}, đã nhận {fmtNumber(l.received_qty)}</span>}
                    />
                  )}>
                  <Form.Item name={[f.name, 'po_line_id']} hidden><Input /></Form.Item>
                  <Space wrap align="start">
                    <Form.Item name={[f.name, 'qty']} label="Thực nhận"><InputNumber<number> min={0} className="miho-w-120" /></Form.Item>
                    <Form.Item name={[f.name, 'stock_status']} label="Tình trạng">
                      <Select className="miho-w-100" options={[{ value: 'GOOD', label: 'Tốt' }, { value: 'DEFECTIVE', label: 'Lỗi' }]} />
                    </Form.Item>
                    {l.tracking_type === 'LOT' && (
                      <>
                        <Form.Item name={[f.name, 'lot_no']} label="Số lô"><Input className="miho-w-140" /></Form.Item>
                        <Form.Item name={[f.name, 'mfg_date']} label="NSX"><DatePicker format="DD/MM/YYYY" className="miho-w-140" /></Form.Item>
                        <Form.Item name={[f.name, 'exp_date']} label="Hạn dùng"><DatePicker format="DD/MM/YYYY" className="miho-w-140" /></Form.Item>
                      </>
                    )}
                    {l.tracking_type === 'SERIAL' && (
                      <Form.Item name={[f.name, 'serial_nos']} label="Serial (mỗi cái một số)">
                        <Select mode="tags" tokenSeparators={[',', ' ', '\n']} open={false} className="miho-w-420"
                          placeholder="Gõ hoặc quét serial, Enter để thêm" />
                      </Form.Item>
                    )}
                    <Form.Item name={[f.name, 'note']} label="Ghi chú dòng"><Input className="miho-w-200" /></Form.Item>
                  </Space>
                </Card>
              );
            })}
          </Form.List>
        </Form>
      )}
    </CrudPopup>
  );
}

export default function PurchaseOrdersPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [form] = Form.useForm();
  const [viewPartner, setViewPartner] = useState<number | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [detail, setDetail] = useState<PoDetail | null>(null);
  // Mỗi lần mở là một form mới: initialValues chỉ áp khi form còn trống nên dùng lại sẽ giữ số liệu của lần mở trước.
  const [receiving, setReceiving] = useState<PoDetail | null>(null);
  const [receiveSeq, setReceiveSeq] = useState(0);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; available_qty?: string | null }>>({});
  const { data: lookups } = useLookups();
  const { data: taxRates } = useOptions('tax-rates');
  const warehouseId = Form.useWatch('warehouse_id', form) as number | undefined;
  const lines = Form.useWatch('lines', form) as Record<string, number | undefined>[] | undefined;
  const orderDiscount = Form.useWatch('discount_amount', form) as number | undefined;

  const existingQuantities = useMemo(() => {
    const out: Record<number, number> = {};
    for (const l of lines ?? []) {
      const vid = Number(l?.variant_id);
      if (vid > 0) out[vid] = (out[vid] ?? 0) + Number(l?.qty ?? 0);
    }
    return out;
  }, [lines]);

  const lineCount = lines?.length ?? 0;
  const totalQty = useMemo(() => (lines ?? []).reduce((s, l) => s + Number(l?.qty ?? 0), 0), [lines]);

  const canExport = can('purchase.order.view') && can('purchase.order.export');
  const canCreate = can('purchase.order.create');

  const list = usePaged<PoRow>('/purchase-orders', { ...filters, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/purchase-orders'] });
  const status = editing === 'new' ? 'DRAFT' : detail?.status;
  const editable = (status === 'DRAFT' || status === 'PENDING_APPROVAL')
    && (editing === 'new' ? can('purchase.order.create') : can('purchase.order.update'));
  const rateOf = (id?: number | null) => Number(taxRates?.find((t) => t.id === id)?.rate ?? 0);

  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const fill = async (d: PoDetail) => {
    setDetail(d);
    remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
    form.setFieldsValue({
      ...d,
      order_date: dayjs(d.order_date),
      expected_date: d.expected_date ? dayjs(d.expected_date) : null,
      discount_amount: Number(d.discount_amount),
      lines: d.lines.map((l) => ({
        variant_id: l.variant_id, unit_id: l.unit_id, qty: Number(l.qty), unit_price: Number(l.unit_price),
        discount_amount: Number(l.discount_amount), tax_rate_id: l.tax_rate_id, note: l.note,
      })),
    });
  };

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ order_date: dayjs(), discount_amount: 0, lines: [] });
    } else {
      await fill((await api.get<PoDetail>(`/purchase-orders/${id}`)).data);
    }
    setFormDirty(false);
    setEditing(id);
  };

  const close = () => {
    setEditing(null);
    setDetail(null);
    setProductPickerOpen(false);
    setFormDirty(false);
  };
  useOpenParam(open);

  const handleAddProducts = (pickedItems: PickedProduct[]) => {
    if (pickedItems.length === 0) return;
    remember(pickedItems.map((p) => p.variant));
    setVariantMeta((m) => ({
      ...m,
      ...Object.fromEntries(pickedItems.map((p) => [p.variant.id, {
        image_thumb_url: p.variant.image_thumb_url,
        available_qty: p.variant.available_qty,
      }])),
    }));

    const current = [...((form.getFieldValue('lines') as Record<string, unknown>[] | undefined) ?? [])];
    for (const item of pickedItems) {
      const idx = current.findIndex(
        (l) => Number(l?.variant_id) === item.variant.id && Number(l?.unit_id) === item.unit_id,
      );
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        current.push({
          variant_id: item.variant.id,
          unit_id: item.unit_id,
          qty: item.qty,
          unit_price: 0,
          discount_amount: 0,
          tax_rate_id: item.variant.purchase_tax_rate_id ?? undefined,
        });
      }
    }
    form.setFieldValue('lines', current);
    setFormDirty(true);
  };

  const save = useMutation({
    mutationFn: async ({ values, submit }: { values: Record<string, unknown>; submit: boolean }) => {
      const body = {
        ...values,
        version: detail?.version,
        order_date: (values.order_date as Dayjs | null)?.format(DATE) ?? null,
        expected_date: (values.expected_date as Dayjs | null)?.format(DATE) ?? null,
        discount_amount: String(values.discount_amount ?? 0),
        lines: ((values.lines as Record<string, unknown>[]) ?? []).map((l) => ({
          ...l, qty: String(l.qty ?? 0), unit_price: String(l.unit_price ?? 0), discount_amount: String(l.discount_amount ?? 0),
        })),
      };
      let d = (editing === 'new'
        ? await api.post<PoDetail>('/purchase-orders', body)
        : await api.put<PoDetail>(`/purchase-orders/${editing}`, body)).data;
      setEditing(d.id);
      setDetail(d);
      if (submit) d = (await api.post<PoDetail>(`/purchase-orders/${d.id}/submit`)).data;
      return d;
    },
    onSuccess: async (d) => {
      message.success(d.status === 'PENDING_APPROVAL' ? 'Đã gửi duyệt đơn mua' : 'Đã lưu đơn mua');
      await fill(d);
      setFormDirty(false);
      reload();
    },
    onError: (e) => {
      reload();
      message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ');
    },
  });

  const act = useMutation({
    mutationFn: async ({ path, method = 'post' }: { path: string; method?: 'post' | 'delete' }) =>
      method === 'delete' ? (await api.delete(path), null) : (await api.post<PoDetail>(path)).data,
    onSuccess: async (d) => {
      message.success('Đã cập nhật đơn mua');
      if (d) await fill(d); else close();
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const calc = preview(
    (lines ?? []).map((l) => ({ ...l, rate: rateOf(l?.tax_rate_id) })),
    orderDiscount ?? 0,
  );
  const statusOptions = (lookups?.PO_STATUS ?? []).map((v) => ({ value: v.code, label: v.name }));
  const id = detail?.id;

  return (
    <Card
      title="Đơn mua hàng"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/purchase-orders/export"
              params={filters}
              fallbackFilename="don-mua-hang.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo đơn mua</Button>}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm số đơn, tên NCC"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <RefSelect catalog="partners" params={{ kind: 'supplier' }} placeholder="Nhà cung cấp" className="miho-w-200"
          onChange={(v) => { setFilters((f) => ({ ...f, supplier_id: v })); setPage(1); }} />
        <RefSelect catalog="warehouses" placeholder="Kho nhận" className="miho-w-140"
          onChange={(v) => { setFilters((f) => ({ ...f, warehouse_id: v })); setPage(1); }} />
        <Select mode="multiple" allowClear placeholder="Trạng thái" className="miho-w-180" options={statusOptions}
          onChange={(v: string[]) => { setFilters((f) => ({ ...f, status: v.join(',') })); setPage(1); }} />
      </FilterBar>
      <DataTable<PoRow> tableKey="purchase-orders"
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số đơn', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày đặt', dataIndex: 'order_date', width: 110, render: fmtDate },
          { title: 'Nhà cung cấp', dataIndex: 'supplier_name' },
          { title: 'Kho nhận', dataIndex: 'warehouse_name', width: 140 },
          { title: 'Dự kiến nhận', dataIndex: 'expected_date', width: 120, render: fmtDate },
          { title: 'Đã nhận / đặt', key: 'recv', width: 120, align: 'right',
            render: (_, r) => `${fmtNumber(r.received_qty ?? 0)} / ${fmtNumber(r.ordered_qty ?? 0)}` },
          { title: 'Tổng tiền', dataIndex: 'total_amount', width: 140, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (s) => <LookupTag type="PO_STATUS" code={s} /> },
          { title: 'NV mua hàng', dataIndex: 'buyer_name', width: 150 },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={1250}
        title={editing === 'new' ? 'Tạo đơn mua hàng' : (
          <Space>Đơn mua {detail?.code}{detail && <LookupTag type="PO_STATUS" code={detail.status} />}</Space>
        )}
        onClose={close}
        isDirty={formDirty}
        extra={(
          <Space wrap>
            {detail?.status === 'DRAFT' && can('purchase.order.delete') && (
              <Popconfirm title={`Xoá đơn nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/purchase-orders/${id}`, method: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && (
              <Button loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values, submit: false })).catch(() => undefined)}>
                Lưu
              </Button>
            )}
            {editable && status === 'DRAFT' && (
              <Button loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values, submit: true })).catch(() => undefined)}>
                Lưu & gửi duyệt
              </Button>
            )}
            {id && (status === 'DRAFT' || status === 'PENDING_APPROVAL') && can('purchase.order.approve') && (
              <Popconfirm title="Duyệt đơn mua (theo dữ liệu đã lưu)?" okText="Duyệt" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/purchase-orders/${id}/approve` })}>
                <Button type="primary">Duyệt</Button>
              </Popconfirm>
            )}
            {id && status === 'PENDING_APPROVAL' && can('purchase.order.approve') && (
              <Button onClick={() => act.mutate({ path: `/purchase-orders/${id}/reject` })}>Trả về nháp</Button>
            )}
            {detail && (status === 'APPROVED' || status === 'PARTIAL') && can('inventory.receipt.create') && can('inventory.receipt.post') && (
              <Button type="primary" onClick={() => { setReceiveSeq((n) => n + 1); setReceiving(detail); }}>Nhập kho</Button>
            )}
            {id && (status === 'PARTIAL' || status === 'RECEIVED') && can('purchase.order.close') && (
              <Popconfirm title="Đóng đơn? Đơn đóng không nhận thêm hàng." okText="Đóng đơn" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/purchase-orders/${id}/close` })}>
                <Button>Đóng đơn</Button>
              </Popconfirm>
            )}
            {id && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(status ?? '') && can('purchase.order.cancel') && (
              <Popconfirm title="Huỷ đơn mua?" okText="Huỷ đơn" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/purchase-orders/${id}/cancel` })}>
                <Button danger>Huỷ đơn</Button>
              </Popconfirm>
            )}
            {detail && can('purchase.order.print') && (
              <Button icon={<Printer />} onClick={() => printPo(detail)}>In</Button>
            )}
          </Space>
        )}
      >
        {detail && !editable ? (
          <>
            <Descriptions size="small" column={3} bordered className="miho-mb-3">
              <Descriptions.Item label="Nhà cung cấp">
                <a onClick={() => setViewPartner(detail.supplier_id)}>{detail.supplier_name}</a>
              </Descriptions.Item>
              <Descriptions.Item label="Kho nhận">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Ngày đặt">{fmtDate(detail.order_date)}</Descriptions.Item>
              <Descriptions.Item label="Dự kiến nhận">{fmtDate(detail.expected_date)}</Descriptions.Item>
              <Descriptions.Item label="NV mua hàng">{detail.buyer_name}</Descriptions.Item>
              <Descriptions.Item label="Duyệt">{detail.approved_by_name} {fmtDateTime(detail.approved_at)}</Descriptions.Item>
              <Descriptions.Item label="Điều khoản thanh toán" span={3}>{detail.payment_terms}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={3}>{detail.note}</Descriptions.Item>
            </Descriptions>
            <Table<PoLine>
              rowKey="id"
              size="small"
              className="miho-detail-table"
              pagination={false}
              scroll={{ x: 'max-content' }}
              dataSource={detail.lines}
              columns={[
                {
                  title: 'Sản phẩm / SKU',
                  key: 'product',
                  width: 260,
                  render: (_, r) => <ProductLineCell sku={r.sku} name={r.variant_name} imageUrl={r.image_thumb_url} />,
                },
                { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
                { title: 'SL đặt', dataIndex: 'qty', width: 80, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Đã nhận', dataIndex: 'received_qty', width: 80, align: 'right', className: 'tabular-nums',
                  render: (v, r) => <Typography.Text type={Number(v) >= Number(r.qty) ? 'success' : undefined}>{fmtNumber(v)}</Typography.Text> },
                { title: 'Đơn giá', dataIndex: 'unit_price', width: 110, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Chiết khấu', key: 'disc', width: 110, align: 'right', className: 'tabular-nums',
                  render: (_, r) => fmtNumber(Number(r.discount_amount) + Number(r.order_discount_amount)) },
                { title: 'VAT', dataIndex: 'tax_amount', width: 100, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Thành tiền', dataIndex: 'line_total', width: 130, align: 'right', className: 'tabular-nums', render: fmtNumber },
              ]}
            />
            <Typography.Paragraph className="miho-text-right miho-mt-2">
              Tạm tính {fmtNumber(detail.subtotal)} · Chiết khấu đơn {fmtNumber(detail.discount_amount)} · VAT {fmtNumber(detail.vat_amount)}
              {' · '}<b>Tổng {fmtNumber(detail.total_amount)}</b>
            </Typography.Paragraph>
            <Typography.Title level={5}>Phiếu nhập kho theo đơn</Typography.Title>
            <Table<Receipt>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={detail.receipts}
              locale={{ emptyText: 'Chưa nhập kho' }}
              columns={[
                { title: 'Số phiếu', dataIndex: 'code', width: 120 },
                { title: 'Ngày', dataIndex: 'doc_date', width: 140, render: fmtDateTime },
                { title: 'Hoá đơn NCC', key: 'inv', render: (_, r) => `${r.supplier_invoice_no ?? ''} ${fmtDate(r.supplier_invoice_date)}` },
                { title: 'Giá trị nhập', dataIndex: 'total_value', width: 130, align: 'right', render: fmtNumber },
                { title: 'Trạng thái', key: 'st', width: 170, render: (_, r) => (r.reversal_of_code
                  ? <Tag color="red">Phiếu huỷ {r.reversal_of_code}</Tag>
                  : r.status === 'CANCELLED' ? <Tag color="red">Đã huỷ</Tag> : <Tag color="green">Đã ghi sổ</Tag>) },
                { key: 'a', width: 110, render: (_, r) => r.status === 'POSTED' && !r.reversal_of_code && status !== 'CLOSED'
                  && can('inventory.receipt.cancel') && (
                    <Popconfirm title={`Huỷ phiếu nhập ${r.code}? Tồn kho và công nợ NCC sẽ được đảo lại.`} okText="Huỷ phiếu"
                      cancelText="Không" okButtonProps={{ danger: true }}
                      onConfirm={() => act.mutateAsync({ path: `/purchase-orders/${id}/receipts/${r.id}/cancel` })}>
                      <Button size="small" danger>Huỷ phiếu</Button>
                    </Popconfirm>
                  ) },
              ]}
            />
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable} onValuesChange={() => setFormDirty(true)}>
            {status === 'PENDING_APPROVAL' && (
              <Alert type="info" showIcon className="miho-form-alert" message="Đơn đang chờ duyệt. Sửa và lưu sẽ đưa đơn về Nháp." />
            )}

            <FormSection
              title="Thông tin đơn mua hàng"
              description="Nhà cung cấp, kho nhận, thời gian dự kiến và điều khoản thanh toán"
              icon={<ClipboardText weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} md={8}>
                  <Form.Item name="supplier_id" label="Nhà cung cấp" rules={[{ required: true, message: 'Chọn NCC' }]}>
                    <RefSelect catalog="partners" params={{ kind: 'supplier' }} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="warehouse_id" label="Kho nhận" rules={[{ required: true, message: 'Chọn kho' }]}>
                    <RefSelect catalog="warehouses" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="order_date" label="Ngày đặt">
                    <DatePicker format="DD/MM/YYYY" className="miho-full-width" allowClear={false} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="expected_date" label="Dự kiến nhận">
                    <DatePicker format="DD/MM/YYYY" className="miho-full-width" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="buyer_user_id" label="NV mua hàng"><RefSelect catalog="users" placeholder="Người lập" /></Form.Item>
                </Col>
                <Col xs={24} sm={12}><Form.Item name="payment_terms" label="Điều khoản thanh toán"><Input /></Form.Item></Col>
                <Col xs={24} sm={12}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
              </Row>
            </FormSection>

            <FormSection
              title="Chi tiết hàng hoá & thanh toán"
              description="Chọn sản phẩm đặt mua, điều chỉnh đơn giá chưa VAT, chiết khấu và thuế GTGT"
              icon={<Package weight="duotone" />}
              extra={editable && (
                <Button type="primary" icon={<Plus size={15} />} onClick={() => setProductPickerOpen(true)}>
                  Chọn sản phẩm
                </Button>
              )}
            >
              <Form.List
                name="lines"
                rules={[{
                  validator: async (_, val) => {
                    if (!Array.isArray(val) || val.length === 0) {
                      throw new Error('Vui lòng chọn ít nhất 1 sản phẩm cho đơn mua hàng');
                    }
                  },
                }]}
              >
                {(fields, { remove: del }, { errors }) => (
                  <>
                    {fields.length === 0 ? (
                      <div className="miho-order-lines-frame">
                        <div className="miho-order-lines-empty">
                          <EmptyState
                            description="Chưa có sản phẩm trong đơn mua. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
                            actionLabel={editable ? 'Chọn sản phẩm' : undefined}
                            onAction={editable ? () => setProductPickerOpen(true) : undefined}
                          />
                        </div>
                      </div>
                    ) : !isMobile ? (
                      <div className="miho-order-lines-frame">
                        <table className="miho-order-lines-table">
                          <thead>
                            <tr>
                              <th className="miho-order-lines-col-idx">#</th>
                              <th className="miho-order-lines-col-product">Sản phẩm / SKU</th>
                              <th className="miho-order-lines-col-unit">ĐVT</th>
                              <th className="miho-order-lines-col-qty">Số lượng</th>
                              <th className="miho-order-lines-col-price">Đơn giá chưa VAT</th>
                              <th className="miho-order-lines-col-price">Chiết khấu</th>
                              <th className="miho-order-lines-col-tax">Thuế GTGT</th>
                              <th className="miho-order-lines-col-total">Thành tiền</th>
                              {editable && <th className="miho-order-lines-col-act" aria-label="Thao tác" />}
                            </tr>
                          </thead>
                          <tbody>
                            {fields.map((f, i) => {
                              const lineVal = lines?.[f.name];
                              const vid = Number(lineVal?.variant_id);
                              const v = variants[vid];
                              const meta = variantMeta[vid];
                              const detailLine = detail?.lines[i]?.variant_id === vid ? detail?.lines[i] : undefined;
                              const row = calc.rows[i];
                              const lineAmount = row ? row.net - row.alloc + row.tax : 0;

                              return (
                                <tr key={f.key}>
                                  <td className="miho-order-lines-col-idx tabular-nums">{i + 1}</td>
                                  <td className="miho-order-lines-col-product">
                                    <Form.Item name={[f.name, 'variant_id']} hidden rules={[{ required: true, message: 'Thiếu SKU' }]}>
                                      <Input />
                                    </Form.Item>
                                    <ProductLineCell
                                      sku={v?.code ?? detailLine?.sku ?? ''}
                                      name={v?.name ?? detailLine?.variant_name ?? `SKU #${vid}`}
                                      imageUrl={meta?.image_thumb_url ?? v?.image_thumb_url ?? detailLine?.image_thumb_url}
                                      extra={meta?.available_qty != null ? (
                                        <span className="tabular-nums">· Tồn kho nhận: {fmtNumber(meta.available_qty)}</span>
                                      ) : undefined}
                                    />
                                  </td>
                                  <td className="miho-order-lines-col-unit">
                                    <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                                      <Select
                                        placeholder="ĐVT"
                                        suffixIcon={SELECT_SUFFIX_ICON}
                                        className="miho-w-full"
                                        options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))}
                                      />
                                    </Form.Item>
                                  </td>
                                  <td className="miho-order-lines-col-qty">
                                    <Form.Item name={[f.name, 'qty']} rules={[{ required: true, message: 'Nhập SL' }]}>
                                      <InputNumber<number> min={1} placeholder="SL" className="miho-w-full miho-num-right tabular-nums" />
                                    </Form.Item>
                                  </td>
                                  <td className="miho-order-lines-col-price">
                                    <Form.Item name={[f.name, 'unit_price']} rules={[{ required: true, message: 'Nhập giá' }]}>
                                      <InputNumber<number> min={0} placeholder="Đơn giá" className="miho-w-full miho-num-right tabular-nums" {...money} />
                                    </Form.Item>
                                  </td>
                                  <td className="miho-order-lines-col-price">
                                    <Form.Item name={[f.name, 'discount_amount']}>
                                      <InputNumber<number> min={0} placeholder="0" className="miho-w-full miho-num-right tabular-nums" {...money} />
                                    </Form.Item>
                                  </td>
                                  <td className="miho-order-lines-col-tax">
                                    <Form.Item name={[f.name, 'tax_rate_id']}>
                                      <Select
                                        allowClear
                                        placeholder="Thuế"
                                        suffixIcon={SELECT_SUFFIX_ICON}
                                        className="miho-w-full"
                                        options={(taxRates ?? []).map((t) => ({ value: t.id, label: t.name ?? t.code }))}
                                      />
                                    </Form.Item>
                                  </td>
                                  <td className="miho-order-lines-col-total tabular-nums">
                                    {fmtNumber(lineAmount)}
                                  </td>
                                  {editable && (
                                    <td className="miho-order-lines-col-act">
                                      <Tooltip title="Xoá dòng sản phẩm">
                                        <Button
                                          type="text"
                                          size="small"
                                          danger
                                          icon={<Trash size={15} />}
                                          aria-label={`Xoá ${v?.name ?? 'sản phẩm'}`}
                                          onClick={() => del(f.name)}
                                        />
                                      </Tooltip>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="miho-order-lines-mobile">
                        {fields.map((f, i) => {
                          const lineVal = lines?.[f.name];
                          const vid = Number(lineVal?.variant_id);
                          const v = variants[vid];
                          const detailLine = detail?.lines[i]?.variant_id === vid ? detail?.lines[i] : undefined;
                          const row = calc.rows[i];
                          const lineAmount = row ? row.net - row.alloc + row.tax : 0;

                          return (
                            <div key={f.key} className="miho-order-line-card">
                              <Form.Item name={[f.name, 'variant_id']} hidden rules={[{ required: true, message: 'Thiếu SKU' }]}>
                                <Input />
                              </Form.Item>
                              <div className="miho-order-line-card-head">
                                <ProductLineCell
                                  sku={v?.code ?? detailLine?.sku ?? ''}
                                  name={`${i + 1}. ${v?.name ?? detailLine?.variant_name ?? `SKU #${vid}`}`}
                                  imageUrl={variantMeta[vid]?.image_thumb_url ?? v?.image_thumb_url ?? detailLine?.image_thumb_url}
                                />
                                {editable && (
                                  <Button
                                    type="text"
                                    size="small"
                                    danger
                                    icon={<Trash size={16} />}
                                    aria-label={`Xoá ${v?.name ?? 'sản phẩm'}`}
                                    onClick={() => del(f.name)}
                                  />
                                )}
                              </div>
                              <div className="miho-order-line-card-grid">
                                <Form.Item name={[f.name, 'unit_id']} label="ĐVT" rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                                  <Select
                                    suffixIcon={SELECT_SUFFIX_ICON}
                                    options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))}
                                  />
                                </Form.Item>
                                <Form.Item name={[f.name, 'qty']} label="Số lượng" rules={[{ required: true, message: 'Nhập SL' }]}>
                                  <InputNumber<number> min={1} className="miho-w-full miho-num-right tabular-nums" />
                                </Form.Item>
                                <Form.Item name={[f.name, 'unit_price']} label="Đơn giá chưa VAT" rules={[{ required: true, message: 'Nhập giá' }]}>
                                  <InputNumber<number> min={0} className="miho-w-full miho-num-right tabular-nums" {...money} />
                                </Form.Item>
                                <Form.Item name={[f.name, 'discount_amount']} label="Chiết khấu">
                                  <InputNumber<number> min={0} className="miho-w-full miho-num-right tabular-nums" {...money} />
                                </Form.Item>
                                <Form.Item name={[f.name, 'tax_rate_id']} label="Thuế GTGT">
                                  <Select
                                    allowClear
                                    placeholder="Thuế"
                                    suffixIcon={SELECT_SUFFIX_ICON}
                                    options={(taxRates ?? []).map((t) => ({ value: t.id, label: t.name ?? t.code }))}
                                  />
                                </Form.Item>
                              </div>
                              <div className="miho-order-line-card-total">
                                <span>Thành tiền</span>
                                <b className="tabular-nums">{fmtNumber(lineAmount)}</b>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <Form.ErrorList errors={errors} />
                  </>
                )}
              </Form.List>

              <div className="miho-order-summary-grid">
                <div className="miho-order-summary-notes">
                  <div className="tabular-nums">
                    Tổng cộng: <b>{lineCount}</b> mặt hàng · <b>{fmtNumber(totalQty)}</b> sản phẩm
                  </div>
                  {editable && lineCount > 0 && (
                    <div>
                      <Button size="small" icon={<Plus size={14} />} onClick={() => setProductPickerOpen(true)}>
                        Thêm sản phẩm khác
                      </Button>
                    </div>
                  )}
                </div>

                <div className="miho-order-summary-card">
                  <div className="miho-order-summary-row">
                    <span>Tạm tính</span>
                    <span className="miho-order-summary-value tabular-nums">{fmtNumber(calc.subtotal)}</span>
                  </div>
                  <div className="miho-order-summary-row">
                    <span>Chiết khấu toàn đơn</span>
                    <div className="miho-order-summary-control">
                      <Form.Item name="discount_amount" noStyle>
                        <InputNumber<number> min={0} className="miho-w-140 miho-num-right tabular-nums" {...money} />
                      </Form.Item>
                    </div>
                  </div>
                  <div className="miho-order-summary-row">
                    <span>Thuế GTGT</span>
                    <span className="miho-order-summary-value tabular-nums">{fmtNumber(calc.tax)}</span>
                  </div>
                  <div className="miho-order-summary-total">
                    <span>Tổng thanh toán</span>
                    <span className="miho-order-summary-total-amount tabular-nums">{fmtNumber(calc.total)}</span>
                  </div>
                </div>
              </div>
            </FormSection>
          </Form>
        )}
        <AttachmentsPanel entityType="PURCHASE_ORDER" entityId={detail?.id ?? null} />
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        warehouseId={warehouseId}
        existingQuantities={existingQuantities}
        defaultUnitMode="purchase"
        title="Chọn sản phẩm vào đơn mua hàng"
        confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm vào đơn mua` : 'Thêm vào đơn mua')}
        noWarehouseMessage="Chưa chọn Kho nhận — chọn kho nhận để xem tồn khả dụng tham khảo theo từng sản phẩm."
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />

      <ReceiveDrawer key={receiveSeq} po={receiving} onClose={() => setReceiving(null)}
        onDone={async (d) => { setReceiving(null); await fill(d); reload(); }} />
      {viewPartner !== null && (
        <Suspense fallback={null}>
          <PartnerDetail kind="supplier" id={viewPartner} onClose={() => setViewPartner(null)} />
        </Suspense>
      )}
    </Card>
  );
}
