import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Dropdown, Form, Input, InputNumber, Popconfirm, Radio, Row,
  Select, Space, Table, Tabs, Tag, Tooltip, Typography,
} from 'antd';
import {
  ArrowCounterClockwise, ArrowsLeftRight, ArrowUUpLeft, CheckCircle, FloppyDisk, MinusCircle, Package, Plus, Printer,
  ShoppingBag, Trash, Truck, Wallet, WarningCircle, XCircle,
} from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useLookups, useOptions, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, RefSelect, SELECT_SUFFIX_ICON, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import CustomerPickerPopup, { CustomerPickerTrigger, type CustomerPickerItem, type CustomerSummary } from '@/components/CustomerPickerPopup';
import ProductPickerPopup, { ProductLineCell, type PickedProduct, type VariantPickerItem } from '@/components/ProductPickerPopup';
import { LotSelect, SerialPick } from '@/pages/inventory/StockDocumentsPage';
import { useNavigate } from 'react-router-dom';
import DataTable from '@/components/DataTable';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportExportButton } from '@/pages/reports/reportCommon';
import { useIsMobile } from '@/theme';

const PartnerDetail = lazy(() => import('@/pages/partners/PartnerDetail'));

interface SoRow {
  id: number;
  code: string;
  order_date: string;
  customer_name: string;
  shipping_phone: string;
  channel_name: string;
  carrier_name: string | null;
  warehouse_name: string;
  salesperson_name: string | null;
  status: string;
  payment_status: string;
  collection_method: string;
  total_amount: string;
  paid_amount: string;
  tracking_no: string | null;
}

type StockStatus = 'GOOD' | 'DEFECTIVE';

interface SoLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  unit_id: number;
  unit_name: string;
  base_unit_name: string | null;
  factor: string;
  qty: string;
  base_qty: string;
  stock_status: StockStatus;
  list_price: string;
  unit_price: string;
  discount_type: 'PERCENT' | 'AMOUNT' | null;
  discount_value: string;
  discount_amount: string;
  order_discount_alloc: string;
  tax_rate_id: number | null;
  tax_rate: string;
  tax_amount: string;
  line_total: string;
  shipped_qty: string;
  cogs_amount: string | null;
  note: string | null;
  available_qty: string | null;
  defective_qty: string | null;
}

interface SoDetail {
  id: number;
  code: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_tax_code: string | null;
  channel_id: number;
  channel_name: string;
  carrier_id: number | null;
  carrier_name: string | null;
  warehouse_id: number;
  warehouse_name: string;
  salesperson_id: number;
  salesperson_name: string | null;
  order_date: string;
  expected_delivery_date: string | null;
  receiver_name: string;
  shipping_phone: string;
  shipping_address: string;
  collection_method: string;
  receivable_partner_id: number;
  receivable_partner_name: string;
  cod_amount: string;
  tracking_no: string | null;
  note: string | null;
  internal_note: string | null;
  status: string;
  payment_status: string;
  approval_status: string;
  subtotal: string;
  order_discount_type: 'PERCENT' | 'AMOUNT' | null;
  order_discount_value: string;
  order_discount_amount: string;
  shipping_fee: string;
  vat_amount: string;
  total_amount: string;
  paid_amount: string;
  returned_amount: string;
  cogs_amount: string | null;
  direct_cost_amount: string;
  due_date: string | null;
  cancel_reason_id: number | null;
  cancel_note: string | null;
  /** Đơn giao đổi: phiếu đổi hàng sinh ra đơn và giá trị hàng khách đổi đã cấn trừ vào đơn. */
  source_return_id: number | null;
  source_return_code: string | null;
  exchange_credit: string;
  created_by_name: string | null;
  version: number;
  lines: SoLine[];
  payments: {
    voucher_id: number; code: string; voucher_type: 'RECEIPT' | 'PAYMENT' | 'OFFSET'; posting_date: string; amount: string; status: string;
    cash_account_name: string;
  }[];
  reservations: { line_id: number; lot_id: number | null; lot_no: string | null; exp_date: string | null; qty: string }[];
  documents: {
    id: number; code: string; doc_date: string; status: string; total_value: string | null; reversal_of_code: string | null;
  }[];
  events: {
    id: number; event_type: string; from_status: string | null; to_status: string | null;
    changes: Record<string, unknown> | null; user_name: string | null; created_at: string;
  }[];
  approval_reasons: { rule: string; message: string }[] | null;
  costs: OrderCost[];
  profit: { net_revenue: string; cogs: string; gross_profit: string; direct_cost: string; net_profit: string } | null;
}

interface OrderCost {
  id: number;
  cost_type_id: number;
  cost_type_name: string;
  partner_id: number | null;
  partner_name: string | null;
  amount: string;
  vat_amount: string;
  note: string | null;
  cod_settlement_code: string | null;
  /** Phiếu chi tự lập khi chi phí không có đối tượng nhận. */
  cash_voucher_id: number | null;
  voucher_code: string | null;
  /** Đã trả / cấn trừ công nợ (chi phí có đối tượng nhận). */
  paid_amount: string | null;
  created_by_name: string | null;
  created_at: string;
}

const DATE = 'YYYY-MM-DD';
/** Trần đếm của máy chủ (`common::COUNT_CAP`): tổng lớn hơn số này nghĩa là "hơn 10.000". */
const COUNT_CAP = 10_000;
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const emptyCell = (v: ReactNode) => (v !== null && v !== undefined && v !== '' ? v : <span className="miho-empty-cell">—</span>);
const round = (v: number) => Math.round(v);
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};
const DISCOUNT_TYPES = [{ value: 'AMOUNT', label: 'đ' }, { value: 'PERCENT', label: '%' }];
const STOCK_STATUS_OPTIONS: { value: StockStatus; label: string }[] = [
  { value: 'GOOD', label: 'Tốt' },
  { value: 'DEFECTIVE', label: 'Lỗi' },
];
const EVENT_LABEL: Record<string, string> = {
  CREATE: 'Tạo đơn', CREATED: 'Tạo đơn',
  UPDATE: 'Sửa đơn', UPDATED: 'Sửa đơn',
  SUBMIT: 'Gửi duyệt', SUBMITTED: 'Gửi duyệt',
  APPROVE: 'Duyệt', APPROVED: 'Duyệt',
  REJECT: 'Từ chối duyệt', REJECTED: 'Từ chối duyệt',
  CONFIRM: 'Xác nhận', CONFIRMED: 'Xác nhận',
  REOPEN: 'Mở lại để sửa', REOPENED: 'Mở lại để sửa',
  SHIP: 'Xuất kho', SHIPPED: 'Xuất kho',
  HANDOVER: 'Bàn giao ĐVVC', HANDED_OVER: 'Bàn giao ĐVVC',
  DELIVER: 'Đã giao', DELIVERED: 'Đã giao',
  COMPLETE: 'Hoàn tất', COMPLETED: 'Hoàn tất',
  FAIL: 'Giao thất bại', FAILED: 'Giao thất bại',
  RETURN_TO_STOCK: 'Nhập hoàn kho', RETURNED_TO_STOCK: 'Nhập hoàn kho',
  CANCEL: 'Huỷ đơn', CANCELLED: 'Huỷ đơn',
  UNCOMPLETE: 'Bỏ hoàn tất', UNCOMPLETED: 'Bỏ hoàn tất',
  COST_ADD: 'Thêm chi phí đơn', COST_UPDATE: 'Sửa chi phí đơn', COST_DELETE: 'Xoá chi phí đơn',
  COD_SETTLE: 'Đối soát COD / sàn', COD_UNSETTLE: 'Huỷ đối soát COD / sàn',
};

/** Tab Chi phí đơn hàng: chi phí công ty tự chịu (nhập tay) và lãi gộp / lãi ròng khi đơn đã giao. */
function OrderCosts({ detail, onChange }: { detail: SoDetail; onChange: (d: SoDetail) => void }) {
  const { can } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<OrderCost | 'new' | null>(null);
  const partner = Form.useWatch('partner_id', form) as number | null | undefined;
  const save = useMutation({
    mutationFn: async ({ cost, body }: { cost?: OrderCost; body?: unknown }) => {
      const base = `/sales-orders/${detail.id}/costs`;
      if (!body) return (await api.delete<SoDetail>(`${base}/${cost!.id}`)).data;
      return (cost ? await api.put<SoDetail>(`${base}/${cost.id}`, body) : await api.post<SoDetail>(base, body)).data;
    },
    onSuccess: (d) => {
      message.success('Đã cập nhật chi phí đơn hàng');
      setEditing(null);
      onChange(d);
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? problemOf(e).title),
  });
  const open = (c: OrderCost | 'new') => {
    form.resetFields();
    if (c !== 'new') form.setFieldsValue({ ...c, amount: Number(c.amount), vat_amount: Number(c.vat_amount) });
    setEditing(c);
  };
  const p = detail.profit;
  return (
    <>
      {can('sales.order_cost.create') && (
        <Button icon={<Plus />} className="miho-mb-2" onClick={() => open('new')}>Thêm chi phí</Button>
      )}
      <Table<OrderCost>
        rowKey="id" size="small" className="miho-detail-table" pagination={false} dataSource={detail.costs} locale={{ emptyText: 'Chưa có chi phí' }}
        columns={[
          { title: 'Loại chi phí', dataIndex: 'cost_type_name', width: 200 },
          { title: 'Đối tượng nhận', dataIndex: 'partner_name', width: 180 },
          { title: 'Số tiền', dataIndex: 'amount', width: 120, align: 'right', className: 'tabular-nums', render: fmtNumber },
          { title: 'VAT', dataIndex: 'vat_amount', width: 100, align: 'right', className: 'tabular-nums', render: fmtNumber },
          { title: 'Thanh toán', key: 'pay', width: 180, render: (_, c) => {
            if (c.cod_settlement_code) return <>Trừ khi đối soát {c.cod_settlement_code}</>;
            if (c.voucher_code) return <>Đã chi: phiếu {c.voucher_code}</>;
            const total = Number(c.amount) + Number(c.vat_amount);
            const paid = Number(c.paid_amount ?? 0);
            return paid >= total ? <Tag color="green">Đã trả</Tag>
              : <>{paid > 0 ? <Tag color="gold">Trả một phần</Tag> : <Tag>Chưa trả</Tag>} còn nợ {fmtNumber(total - paid)}</>;
          } },
          { title: 'Ghi chú', dataIndex: 'note' },
          { title: 'Người nhập', key: 'by', width: 170, render: (_, c) => <>{c.created_by_name} · {fmtDateTime(c.created_at)}</> },
          { title: '', key: 'act', width: 90, render: (_, c) => (c.cod_settlement_code ? null : (
            <Space size={4}>
              {can('sales.order_cost.update') && <Button size="small" type="link" onClick={() => open(c)}>Sửa</Button>}
              {can('sales.order_cost.delete') && (
                <Popconfirm title="Xoá chi phí này?" description="Sinh bút toán đảo; công nợ (chưa trả) được đảo hoặc phiếu chi tự lập bị huỷ."
                  okText="Xoá" cancelText="Không" onConfirm={() => save.mutateAsync({ cost: c })}>
                  <Tooltip title="Xoá chi phí">
                    <Button size="small" type="link" danger icon={<Trash size={15} />} aria-label="Xoá chi phí" />
                  </Tooltip>
                </Popconfirm>
              )}
            </Space>
          )) },
        ]}
      />
      <Typography.Paragraph className="miho-text-right miho-mt-2">
        Tổng chi phí đơn (chưa VAT) <b>{fmtNumber(detail.direct_cost_amount)}</b>
      </Typography.Paragraph>
      {can('sales.order.view_cost') && (p ? (
        <Descriptions size="small" column={5} bordered>
          <Descriptions.Item label="DT thuần">{fmtNumber(p.net_revenue)}</Descriptions.Item>
          <Descriptions.Item label="Giá vốn">{fmtNumber(p.cogs)}</Descriptions.Item>
          <Descriptions.Item label="Lãi gộp">{fmtNumber(p.gross_profit)}</Descriptions.Item>
          <Descriptions.Item label="Chi phí đơn">{fmtNumber(p.direct_cost)}</Descriptions.Item>
          <Descriptions.Item label="Lãi ròng đơn"><b>{fmtNumber(p.net_profit)}</b></Descriptions.Item>
        </Descriptions>
      ) : <Typography.Text type="secondary">Lãi gộp và lãi ròng tính khi đơn đã giao.</Typography.Text>)}
      <CrudPopup open={!!editing} variant="compact" title={editing === 'new' ? 'Thêm chi phí đơn hàng' : 'Sửa chi phí đơn hàng'}
        okText="Lưu" cancelText="Đóng" confirmLoading={save.isPending} onClose={() => setEditing(null)}
        onOk={async () => {
          const v = await form.validateFields();
          await save.mutateAsync({ cost: editing === 'new' ? undefined : editing!, body: v });
        }}>
        <Form form={form} layout="vertical">
          <Form.Item name="cost_type_id" label="Loại chi phí" rules={[{ required: true, message: 'Chọn loại chi phí' }]}>
            <LookupSelect type="ORDER_COST_TYPE" />
          </Form.Item>
          <Form.Item name="partner_id" label="Đối tượng nhận (ĐVVC, sàn…)"
            extra={partner ? 'Ghi công nợ phải trả (Nợ 6417, 1331 / Có 331); trả bằng phiếu chi cấn trừ' : 'Không chọn đối tượng: tự lập phiếu chi từ quỹ'}>
            <RefSelect catalog="partners" />
          </Form.Item>
          {!partner && (
            <Form.Item name="cash_account_id" label="Quỹ chi tiền" extra="Bỏ trống = quỹ mặc định">
              <RefSelect catalog="cash-accounts" />
            </Form.Item>
          )}
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="amount" label="Số tiền (chưa VAT)" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                <InputNumber min={0} className="miho-w-full" {...money} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="vat_amount" label="VAT" initialValue={0}>
                <InputNumber min={0} className="miho-w-full" {...money} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={512} /></Form.Item>
        </Form>
      </CrudPopup>
    </>
  );
}

const disc = (type: string | null | undefined, value: number | undefined, base: number) =>
  (type === 'PERCENT' ? round((base * (value ?? 0)) / 100) : round(value ?? 0));

/** Xem trước bảng tính đơn theo §5.1.3 (máy chủ tính lại khi lưu). */
function preview(
  lines: { qty?: number; unit_price?: number; discount_type?: string; discount_value?: number; rate: number }[],
  odType: string | undefined, odValue: number | undefined, shipping: number | undefined,
) {
  const rows = lines.map((l) => {
    const gross = round((l.qty ?? 0) * (l.unit_price ?? 0));
    return { gross, net: gross - disc(l.discount_type, l.discount_value, gross), alloc: 0, tax: 0 };
  });
  const subtotal = rows.reduce((s, r) => s + r.net, 0);
  const od = disc(odType, odValue, subtotal);
  if (od && subtotal) {
    rows.forEach((r) => { r.alloc = round((od * r.net) / subtotal); });
    const diff = od - rows.reduce((s, r) => s + r.alloc, 0);
    const big = rows.reduce((b, r, i) => (r.net > rows[b].net ? i : b), 0);
    rows[big].alloc += diff;
  }
  rows.forEach((r, i) => { r.tax = round((r.net - r.alloc) * lines[i].rate); });
  const tax = rows.reduce((s, r) => s + r.tax, 0);
  return { rows, subtotal, od, tax, total: subtotal - od + tax + round(shipping ?? 0) };
}

/** In đơn (A4), phiếu giao (A5) hoặc bill K80 bằng mẫu mặc định qua hộp thoại in của trình duyệt. */
function printOrder(d: SoDetail, kind: 'A4' | 'A5' | 'K80') {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const n = (v: string | number) => esc(fmtNumber(v));
  const lineName = (l: SoLine) => (l.stock_status === 'DEFECTIVE' ? `${l.variant_name} (hàng thanh lý)` : l.variant_name);
  const date = esc(dayjs(d.order_date).format('DD/MM/YYYY HH:mm'));
  const totals = (cols: number) => `
    <tr><td colspan="${cols}" class="r">Tạm tính</td><td class="r">${n(d.subtotal)}</td></tr>
    <tr><td colspan="${cols}" class="r">Chiết khấu đơn</td><td class="r">${n(d.order_discount_amount)}</td></tr>
    <tr><td colspan="${cols}" class="r">Thuế GTGT</td><td class="r">${n(d.vat_amount)}</td></tr>
    <tr><td colspan="${cols}" class="r">Phí vận chuyển</td><td class="r">${n(d.shipping_fee)}</td></tr>
    <tr><td colspan="${cols}" class="r"><b>Tổng thanh toán</b></td><td class="r"><b>${n(d.total_amount)}</b></td></tr>`;
  let body: string;
  let page: string;
  if (kind === 'K80') {
    page = '@page{size:80mm auto;margin:3mm}body{width:72mm;font-size:12px;margin:0}td{padding:2px 0}';
    const rows = d.lines.map((l) => `<tr><td colspan="3">${esc(lineName(l))}</td></tr>
      <tr><td>${n(l.qty)} ${esc(l.unit_name)} x ${n(l.unit_price)}</td><td></td><td class="r">${n(l.line_total)}</td></tr>`).join('');
    body = `<h1>HOÁ ĐƠN BÁN HÀNG</h1><div class="c">${esc(d.code)} — ${date}</div>
      <div>KH: ${esc(d.customer_name)} — ${esc(d.shipping_phone)}</div>
      <table class="k"><tbody>${rows}</tbody><tfoot>${totals(2)}</tfoot></table>
      <div class="c" style="margin-top:8px">Cảm ơn quý khách!</div>`;
  } else if (kind === 'A5') {
    page = '@page{size:A5 landscape;margin:8mm}body{font-size:12px}';
    const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.sku)}</td><td>${esc(lineName(l))}</td>
      <td>${esc(l.unit_name)}</td><td class="r">${n(l.qty)}</td></tr>`).join('');
    body = `<h1>PHIẾU GIAO HÀNG</h1><div class="c">Số: <b>${esc(d.code)}</b> — ${date}</div>
      <table class="info"><tr><td>Người nhận: <b>${esc(d.receiver_name)}</b></td><td>Điện thoại: <b>${esc(d.shipping_phone)}</b></td></tr>
      <tr><td colspan="2">Địa chỉ: ${esc(d.shipping_address)}</td></tr>
      <tr><td>ĐVVC: ${esc(d.carrier_name)}</td><td>Mã vận đơn: ${esc(d.tracking_no)}</td></tr>
      <tr><td colspan="2">Thu hộ (COD): <b style="font-size:16px">${d.collection_method === 'COD' ? n(d.cod_amount) : '0'}</b></td></tr></table>
      <table><thead><tr><th>#</th><th>SKU</th><th>Tên hàng</th><th>ĐVT</th><th>SL</th></tr></thead><tbody>${rows}</tbody></table>
      <p>Ghi chú: ${esc(d.note)}</p>
      <div class="sign"><div><b>Người giao</b><br><i>(Ký, họ tên)</i></div><div><b>Người nhận</b><br><i>(Ký, họ tên)</i></div></div>`;
  } else {
    page = '@page{size:A4;margin:12mm}body{font-size:13px}';
    const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.sku)}</td><td>${esc(lineName(l))}</td><td>${esc(l.unit_name)}</td>
      <td class="r">${n(l.qty)}</td><td class="r">${n(l.unit_price)}</td><td class="r">${n(Number(l.discount_amount) + Number(l.order_discount_alloc))}</td>
      <td class="r">${n(Number(l.tax_rate) * 100)}%</td><td class="r">${n(l.line_total)}</td></tr>`).join('');
    body = `<h1>ĐƠN BÁN HÀNG</h1><div class="c">Số: <b>${esc(d.code)}</b> — ${date}</div>
      <table class="info"><tr><td>Khách hàng: <b>${esc(d.customer_name)}</b> (${esc(d.customer_code)})</td><td>MST: ${esc(d.customer_tax_code)}</td></tr>
      <tr><td>Người nhận: ${esc(d.receiver_name)} — ${esc(d.shipping_phone)}</td><td>NV phụ trách: ${esc(d.salesperson_name)}</td></tr>
      <tr><td colspan="2">Địa chỉ giao: ${esc(d.shipping_address)}</td></tr></table>
      <table><thead><tr><th>#</th><th>SKU</th><th>Tên hàng</th><th>ĐVT</th><th>SL</th><th>Đơn giá</th><th>Chiết khấu</th><th>VAT</th>
      <th>Thành tiền</th></tr></thead><tbody>${rows}</tbody><tfoot>${totals(8)}</tfoot></table>
      <p>Ghi chú: ${esc(d.note)}</p>
      <div class="sign"><div><b>Người lập</b><br><i>(Ký, họ tên)</i><br><br><br>${esc(d.created_by_name)}</div>
      <div><b>Khách hàng</b><br><i>(Ký, họ tên)</i></div></div>`;
  }
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(d.code)}</title><style>
    body{font-family:Arial,sans-serif}h1{text-align:center;font-size:18px;margin:6px 0}.c{text-align:center}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:4px 6px}th{background:#f0f0f0}
    .r{text-align:right}.info td,.k td{border:none;padding:2px 0}.sign{display:flex;justify-content:space-around;margin-top:30px;text-align:center}
    ${page}</style></head><body>${body}<script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

/** Xuất kho theo đơn: chọn lô (gợi ý theo lô đang giữ, FEFO) / serial cho từng dòng; số lượng theo ĐVT cơ sở. */
function ShipDrawer({ so, onClose, onDone }: { so: SoDetail | null; onClose: () => void; onDone: (d: SoDetail) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const lines = so?.lines ?? [];
  const submit = useMutation({
    mutationFn: async (v: { note?: string; lines: { order_line_id: number; picks?: Record<string, unknown>[] }[] }) => {
      const picks = v.lines.flatMap((l, i) => (lines[i].tracking_type === 'NONE' ? [] : (l.picks ?? []).map((p) => {
        const serials = (p.serial_nos as string[] | undefined) ?? [];
        return {
          order_line_id: l.order_line_id,
          lot_id: p.lot_id ?? null,
          serial_nos: serials,
          qty: String(lines[i].tracking_type === 'SERIAL' ? serials.length : (p.qty ?? 0)),
        };
      })));
      return (await api.post<SoDetail>(`/sales-orders/${so!.id}/ship`, { note: v.note, lines: picks })).data;
    },
    onSuccess: (d) => { message.success('Đã xuất kho cho đơn'); onDone(d); },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });
  return (
    <CrudPopup open={!!so} variant="wide" width={1000} title={`Xuất kho đơn ${so?.code ?? ''} — kho ${so?.warehouse_name ?? ''}`} onClose={onClose}
      extra={(
        <Popconfirm title="Ghi sổ phiếu xuất cho đơn? Tồn kho bị trừ và giá vốn được chốt." okText="Xuất kho" cancelText="Không"
          onConfirm={() => form.validateFields().then((v) => submit.mutate(v)).catch(() => undefined)}>
          <Button type="primary" loading={submit.isPending}>Xác nhận xuất</Button>
        </Popconfirm>
      )}>
      {so && (
        <Form form={form} layout="vertical" initialValues={{
          lines: lines.map((l) => {
            const res = so.reservations.filter((r) => r.line_id === l.id);
            return {
              order_line_id: l.id,
              picks: l.tracking_type === 'LOT' && res.length
                ? res.map((r) => ({ lot_id: r.lot_id, qty: Number(r.qty), lot_no: r.lot_no }))
                : [{ qty: Number(l.base_qty), serial_nos: [] }],
            };
          }),
        }}>
          <Form.Item name="note" label="Ghi chú phiếu xuất"><Input /></Form.Item>
          <Form.List name="lines">
            {(fields) => fields.map((f) => {
              const l = lines[f.name];
              const unit = l.base_unit_name ?? '';
              return (
                <Card key={f.key} size="small" className="miho-mb-2"
                  title={(
                    <ProductLineCell
                      sku={l.sku}
                      name={l.variant_name}
                      imageUrl={l.image_thumb_url}
                      badge={l.stock_status === 'DEFECTIVE' ? <Tag color="orange" className="miho-defective-tag">Lỗi</Tag> : undefined}
                      extra={<span className="tabular-nums">· cần xuất {fmtNumber(l.base_qty)} {unit}</span>}
                    />
                  )}>
                  {l.tracking_type === 'NONE' ? (
                    <Typography.Text type="secondary">Xuất đủ {fmtNumber(l.base_qty)} {unit}.</Typography.Text>
                  ) : (
                    <Form.List name={[f.name, 'picks']}>
                      {(picks, { add, remove: del }) => (
                        <>
                          {picks.map((p) => (
                            <Space key={p.key} wrap align="start">
                              {l.tracking_type === 'LOT' && (
                                <>
                                  <Form.Item name={[p.name, 'lot_id']} label="Lô" rules={[{ required: true, message: 'Chọn lô' }]}>
                                    <LotSelect variantId={l.variant_id} warehouseId={so.warehouse_id} stockStatus={l.stock_status}
                                      fallback={form.getFieldValue(['lines', f.name, 'picks', p.name, 'lot_no'])} />
                                  </Form.Item>
                                  <Form.Item name={[p.name, 'qty']} label={`SL (${unit})`} rules={[{ required: true, message: 'Nhập SL' }]}>
                                    <InputNumber<number> min={0} className="miho-w-120" />
                                  </Form.Item>
                                  {picks.length > 1 && <MinusCircle className="miho-form-row-action-labeled" onClick={() => del(p.name)} />}
                                </>
                              )}
                              {l.tracking_type === 'SERIAL' && (
                                <Form.Item name={[p.name, 'serial_nos']} label={`Serial (đủ ${fmtNumber(l.base_qty)})`}
                                  rules={[{ required: true, message: 'Chọn serial' }]}>
                                  <SerialPick variantId={l.variant_id} warehouseId={so.warehouse_id} stockStatus={l.stock_status} />
                                </Form.Item>
                              )}
                            </Space>
                          ))}
                          {l.tracking_type === 'LOT' && (
                            <Button type="dashed" size="small" icon={<Plus />} onClick={() => add({})}>Thêm lô</Button>
                          )}
                        </>
                      )}
                    </Form.List>
                  )}
                  <Form.Item name={[f.name, 'order_line_id']} hidden><Input /></Form.Item>
                </Card>
              );
            })}
          </Form.List>
        </Form>
      )}
    </CrudPopup>
  );
}

type ActionModal = 'handover' | 'return' | 'cancel' | 'collect' | null;

export default function SalesOrdersPage() {
  const { can } = useAuth();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [viewPartner, setViewPartner] = useState<number | null>(null);
  const [modalForm] = Form.useForm();
  // Mặc định 90 ngày gần đây (§3.5 đặc tả); xoá khoảng ngày để xem toàn bộ.
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(() => [dayjs().subtract(89, 'day'), dayjs()]);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [detail, setDetail] = useState<SoDetail | null>(null);
  // Mỗi lần mở là một form mới: initialValues chỉ áp khi form còn trống nên dùng lại sẽ giữ số liệu của lần mở trước.
  const [shipping, setShipping] = useState<SoDetail | null>(null);
  const [shipSeq, setShipSeq] = useState(0);
  const [modal, setModal] = useState<ActionModal>(null);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, {
    image_thumb_url?: string | null;
    available_qty?: string | null;
    defective_qty?: string | null;
  }>>({});
  // Kho đang gắn với tồn khả dụng trong variantMeta, để chỉ gọi lại API khi người dùng thực sự đổi kho.
  const stockWarehouseRef = useRef<number | undefined>(undefined);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSummary | null>(null);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const { data: lookups } = useLookups();
  const { data: taxRates } = useOptions('tax-rates');
  const lines = Form.useWatch('lines', form) as Record<string, number | string | undefined>[] | undefined;
  const warehouseId = Form.useWatch('warehouse_id', form) as number | undefined;
  const odType = Form.useWatch('order_discount_type', form) as string | undefined;
  const odValue = Form.useWatch('order_discount_value', form) as number | undefined;
  const shippingFee = Form.useWatch('shipping_fee', form) as number | undefined;
  const method = Form.useWatch('collection_method', form) as string | undefined;
  const paidHandling = Form.useWatch('paid_handling', modalForm) as string | undefined;
  const canOverride = can('sales.order.price_override');

  const existingQuantities = useMemo(() => {
    const map: Record<number, number> = {};
    for (const l of lines ?? []) {
      const vid = Number(l?.variant_id);
      if (vid) map[vid] = (map[vid] ?? 0) + Number(l?.qty ?? 0);
    }
    return map;
  }, [lines]);

  const exportParams = useMemo(
    () => ({ ...filters, from: range?.[0].format(DATE), to: range?.[1].format(DATE) }),
    [filters, range],
  );
  const canExport = can('sales.order.view') && can('sales.order.export');
  const canCreate = can('sales.order.create');

  const list = usePaged<SoRow>('/sales-orders', {
    ...filters, from: range?.[0].format(DATE), to: range?.[1].format(DATE), page, page_size: 20,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/sales-orders'] });
  const status = editing === 'new' ? 'DRAFT' : detail?.status;
  const editable = (status === 'DRAFT' || status === 'PENDING_APPROVAL')
    && (editing === 'new' ? can('sales.order.create') : can('sales.order.update'));
  const rateOf = (id?: number | null) => Number(taxRates?.find((t) => t.id === id)?.rate ?? 0);
  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const fill = async (d: SoDetail) => {
    setDetail(d);
    stockWarehouseRef.current = d.warehouse_id;
    setSelectedCustomer({ id: d.customer_id, code: d.customer_code, name: d.customer_name, phone: d.shipping_phone });
    remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
    setVariantMeta(
      Object.fromEntries(d.lines.map((l) => [l.variant_id, {
        image_thumb_url: l.image_thumb_url,
        available_qty: l.available_qty,
        defective_qty: l.defective_qty,
      }])),
    );
    form.setFieldsValue({
      ...d,
      order_date: dayjs(d.order_date),
      expected_delivery_date: d.expected_delivery_date ? dayjs(d.expected_delivery_date) : null,
      order_discount_value: Number(d.order_discount_value),
      shipping_fee: Number(d.shipping_fee),
      cod_amount: Number(d.cod_amount),
      lines: d.lines.map((l) => ({
        variant_id: l.variant_id, unit_id: l.unit_id, qty: Number(l.qty), stock_status: l.stock_status ?? 'GOOD',
        unit_price: Number(l.unit_price), discount_type: l.discount_type ?? 'AMOUNT', discount_value: Number(l.discount_value),
        tax_rate_id: l.tax_rate_id, note: l.note,
      })),
    });
  };

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      stockWarehouseRef.current = undefined;
      setVariantMeta({});
      setSelectedCustomer(null);
      form.setFieldsValue({
        order_date: dayjs(), collection_method: 'DIRECT', order_discount_type: 'AMOUNT', order_discount_value: 0, shipping_fee: 0,
        lines: [],
      });
    } else {
      await fill((await api.get<SoDetail>(`/sales-orders/${id}`)).data);
    }
    setFormDirty(false);
    setEditing(id);
  };

  const close = () => {
    setEditing(null);
    setDetail(null);
    stockWarehouseRef.current = undefined;
    setVariantMeta({});
    setSelectedCustomer(null);
    setCustomerPickerOpen(false);
    setProductPickerOpen(false);
    setFormDirty(false);
  };
  useOpenParam(open);

  /** Khi đổi kho xuất trên form đang sửa, cập nhật lại cả tồn hàng Tốt và hàng Lỗi cho các SKU trên đơn. */
  useEffect(() => {
    if (editing === null || !editable) return;
    if (warehouseId === stockWarehouseRef.current) return;
    stockWarehouseRef.current = warehouseId;

    setVariantMeta((prev) => Object.fromEntries(
      Object.entries(prev).map(([k, v]) => [k, { ...v, available_qty: null, defective_qty: null }]),
    ));
    if (!warehouseId) return;

    const currentLines = (form.getFieldValue('lines') as Record<string, unknown>[] | undefined) ?? [];
    const ids = [...new Set(currentLines.map((l) => Number(l?.variant_id)).filter((x) => x > 0))];
    if (ids.length === 0) return;

    const controller = new AbortController();
    (async () => {
      const missingIds = ids.filter((vid) => !variants[vid]?.code && !detail?.lines.some((dl) => dl.variant_id === vid));
      const fetchedMap = new Map<number, VariantOption>();
      if (missingIds.length > 0) {
        const fetched = await fetchVariants(missingIds);
        if (controller.signal.aborted) return;
        remember(fetched);
        fetched.forEach((v) => fetchedMap.set(v.id, v));
      }
      const results = await Promise.all(ids.map(async (vid) => {
        const sku = variants[vid]?.code ?? fetchedMap.get(vid)?.code ?? detail?.lines.find((dl) => dl.variant_id === vid)?.sku;
        if (!sku) return null;
        try {
          const { data } = await api.get<{ items: VariantPickerItem[] }>('/options/variants/picker', {
            params: { warehouse_id: warehouseId, q: sku, page_size: 200 },
            signal: controller.signal,
          });
          const hit = data.items.find((it) => it.id === vid);
          return hit ? { id: vid, available_qty: hit.available_qty, defective_qty: hit.defective_qty ?? null } : null;
        } catch {
          return null;
        }
      }));
      if (controller.signal.aborted) return;
      setVariantMeta((prev) => {
        const next = { ...prev };
        for (const r of results) {
          if (!r) continue;
          next[r.id] = { ...next[r.id], available_qty: r.available_qty, defective_qty: r.defective_qty };
        }
        return next;
      });
    })();
    return () => controller.abort();
  }, [editing, editable, warehouseId]);

  /** Giá theo bảng giá của khách cho SKU × ĐVT trên dòng. */
  const loadPrice = async (row: number) => {
    const l = form.getFieldValue(['lines', row]) as Record<string, number> | undefined;
    if (!l?.variant_id || !l.unit_id) return;
    try {
      const { data } = await api.get<{ price: string }>('/price-lists/resolve', {
        params: { partner_id: form.getFieldValue('customer_id') ?? undefined, variant_id: l.variant_id, unit_id: l.unit_id },
      });
      form.setFieldValue(['lines', row, 'unit_price'], Number(data.price));
    } catch {
      /* Giữ nguyên đơn giá niêm yết nếu chưa có cấu hình bảng giá / ĐVT quy đổi */
    }
  };

  const handleSelectCustomer = async (c: CustomerPickerItem) => {
    setSelectedCustomer({ id: c.id, code: c.code, name: c.name, phone: c.phone });
    form.setFieldsValue({
      customer_id: c.id,
      receiver_name: c.name,
      shipping_phone: c.phone ?? '',
      shipping_address: c.address ?? '',
      ...(c.owner_user_id ? { salesperson_id: c.owner_user_id } : {}),
    });
    setFormDirty(true);
    await Promise.all((form.getFieldValue('lines') as unknown[] ?? []).map((_, i) => loadPrice(i)));
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    form.setFieldValue('customer_id', undefined);
    setFormDirty(true);
  };

  const handleAddProducts = async (pickedItems: PickedProduct[]) => {
    if (pickedItems.length === 0) return;
    remember(pickedItems.map((p) => p.variant));
    setVariantMeta((m) => ({
      ...m,
      ...Object.fromEntries(pickedItems.map((p) => [p.variant.id, {
        image_thumb_url: p.variant.image_thumb_url,
        available_qty: p.variant.available_qty,
        defective_qty: p.variant.defective_qty ?? null,
      }])),
    }));

    const current = [...((form.getFieldValue('lines') as Record<string, unknown>[] | undefined) ?? [])];
    const priceRows: number[] = [];

    for (const item of pickedItems) {
      // Gộp dòng trùng theo SKU + ĐVT + tình trạng (thêm từ popup luôn mặc định Tốt).
      const idx = current.findIndex(
        (l) => Number(l?.variant_id) === item.variant.id
          && Number(l?.unit_id) === item.unit_id
          && (l?.stock_status ?? 'GOOD') === 'GOOD',
      );
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        const nextIdx = current.length;
        current.push({
          variant_id: item.variant.id,
          unit_id: item.unit_id,
          qty: item.qty,
          stock_status: 'GOOD',
          unit_price: Number(item.variant.list_price),
          discount_type: 'AMOUNT',
          discount_value: 0,
          tax_rate_id: item.variant.sale_tax_rate_id ?? undefined,
        });
        priceRows.push(nextIdx);
      }
    }

    form.setFieldValue('lines', current);
    setFormDirty(true);
    await Promise.all(priceRows.map((row) => loadPrice(row)));
  };

  const save = useMutation({
    mutationFn: async ({ values, then }: { values: Record<string, unknown>; then?: 'confirm' }) => {
      const body = {
        ...values,
        version: detail?.version,
        order_date: (values.order_date as Dayjs | null)?.toISOString() ?? null,
        expected_delivery_date: (values.expected_delivery_date as Dayjs | null)?.format(DATE) ?? null,
        order_discount_value: String(values.order_discount_value ?? 0),
        shipping_fee: String(values.shipping_fee ?? 0),
        cod_amount: values.collection_method === 'COD' && values.cod_amount != null ? String(values.cod_amount) : null,
        lines: ((values.lines as Record<string, unknown>[]) ?? []).map((l) => ({
          ...l,
          stock_status: (l.stock_status as StockStatus | undefined) ?? 'GOOD',
          qty: String(l.qty ?? 0),
          unit_price: l.unit_price == null ? null : String(l.unit_price),
          discount_value: String(l.discount_value ?? 0),
        })),
      };
      let d = (editing === 'new'
        ? await api.post<SoDetail>('/sales-orders', body)
        : await api.put<SoDetail>(`/sales-orders/${editing}`, body)).data;
      setEditing(d.id);
      setDetail(d);
      if (then === 'confirm') d = (await api.post<SoDetail>(`/sales-orders/${d.id}/confirm`, {})).data;
      return d;
    },
    onSuccess: async (d) => {
      message.success(d.status === 'PENDING_APPROVAL' ? 'Đơn cần duyệt, đã gửi duyệt'
        : d.status === 'CONFIRMED' ? 'Đã xác nhận đơn và giữ hàng' : 'Đã lưu đơn');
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
    mutationFn: async ({ path, body = {}, method: m = 'post', reloadOrder }: {
      path: string; body?: unknown; method?: 'post' | 'delete'; reloadOrder?: boolean;
    }) => {
      if (m === 'delete') {
        await api.delete(path);
        return null;
      }
      const d = (await api.post<SoDetail>(path, body)).data;
      return reloadOrder ? (await api.get<SoDetail>(`/sales-orders/${detail!.id}`)).data : d;
    },
    onSuccess: async (d) => {
      message.success('Đã cập nhật đơn hàng');
      setModal(null);
      if (d) await fill(d); else close();
      reload();
    },
    onError: (e) => void message.error(applyFormErrors(modalForm, e) ?? problemOf(e).title),
  });

  const calc = preview(
    (lines ?? []).map((l) => ({
      qty: l?.qty as number, unit_price: l?.unit_price as number, discount_type: l?.discount_type as string,
      discount_value: l?.discount_value as number, rate: rateOf(l?.tax_rate_id as number),
    })),
    odType, odValue, shippingFee,
  );
  const lineCount = (lines ?? []).length;
  const totalQty = (lines ?? []).reduce((sum, l) => sum + Number(l?.qty ?? 0), 0);
  const hasDefectiveLine = (lines ?? []).some((l) => l?.stock_status === 'DEFECTIVE');
  const factorOf = (vid: number, unitId?: number) => {
    const u = variants[vid]?.units?.find((x) => x.unit_id === unitId);
    if (u) return Number(u.factor) || 1;
    const dl = detail?.lines.find((x) => x.variant_id === vid && x.unit_id === unitId);
    return dl ? (Number(dl.factor) || 1) : 1;
  };
  const availOf = (vid: number, st: StockStatus) => {
    if (!warehouseId) return null;
    const meta = variantMeta[vid];
    if (meta) return st === 'DEFECTIVE' ? (meta.defective_qty ?? null) : (meta.available_qty ?? null);
    if (detail?.warehouse_id === warehouseId) {
      const dl = detail.lines.find((x) => x.variant_id === vid);
      if (dl) return st === 'DEFECTIVE' ? dl.defective_qty : dl.available_qty;
    }
    return null;
  };
  const overStockCount = (lines ?? []).reduce((count, l) => {
    const vid = Number(l?.variant_id);
    if (!vid) return count;
    const st: StockStatus = l?.stock_status === 'DEFECTIVE' ? 'DEFECTIVE' : 'GOOD';
    const avail = availOf(vid, st);
    const needed = Number(l?.qty ?? 0) * factorOf(vid, Number(l?.unit_id));
    if (avail != null && needed > Number(avail)) return count + 1;
    return count;
  }, 0);
  const statusOptions = (lookups?.ORDER_STATUS ?? []).map((v) => ({ value: v.code, label: v.name }));
  const id = detail?.id;
  const shipped = detail?.lines.some((l) => Number(l.shipped_qty) > 0) ?? false;
  const failedReturned = status === 'DELIVERY_FAILED' && !shipped;
  const canShip = can('inventory.issue.create') && can('inventory.issue.post');
  const paid = Number(detail?.paid_amount ?? 0);
  const returned = Number(detail?.returned_amount ?? 0);
  const exchangeCredit = Number(detail?.exchange_credit ?? 0);
  const remaining = Number(detail?.total_amount ?? 0) - returned - exchangeCredit - paid;
  const delivered = status === 'DELIVERED' || status === 'COMPLETED';
  const collectFromCollector = delivered && detail?.collection_method !== 'DIRECT';
  const canCollect = !!id && !['CANCELLED', 'COMPLETED'].includes(status ?? '') && remaining > 0
    && can('cash.voucher.create') && can('cash.voucher.post');

  const openModal = (m: ActionModal) => {
    modalForm.resetFields();
    if (m === 'handover') modalForm.setFieldsValue({ tracking_no: detail?.tracking_no, carrier_id: detail?.carrier_id });
    if (m === 'return') modalForm.setFieldsValue({ return_fee: 0 });
    if (m === 'collect') {
      modalForm.setFieldsValue({
        amount: Math.max(remaining, 0),
        payer: collectFromCollector ? 'COLLECTOR' : 'CUSTOMER', payment_method: 'CASH', doc_date: dayjs(),
      });
    }
    if (m === 'cancel' && paid > 0) modalForm.setFieldsValue({ paid_handling: 'REFUND' });
    setModal(m);
  };
  const submitModal = () => modalForm.validateFields().then((v) => {
    if (modal === 'collect') {
      const collector = v.payer === 'COLLECTOR';
      const sale = lookups?.CASH_IN_TYPE?.find((x) => x.code === 'SALE');
      act.mutate({
        path: '/cash-vouchers',
        body: {
          voucher_type: 'RECEIPT', cash_account_id: v.cash_account_id, category_id: sale?.id,
          doc_date: (v.doc_date as Dayjs | null)?.format(DATE), payment_method: v.payment_method, bank_reference: v.bank_reference,
          object_type: collector ? (detail!.collection_method === 'COD' ? 'CARRIER' : 'MARKETPLACE') : 'CUSTOMER',
          partner_id: collector ? detail!.receivable_partner_id : detail!.customer_id,
          reason: `Thu tiền đơn ${detail!.code}`, amount: String(v.amount),
          allocations: [{ doc_type: 'SALES_ORDER', doc_id: detail!.id, amount: String(v.amount) }], post: true,
        },
        reloadOrder: true,
      });
      return;
    }
    const path = { handover: 'handover', return: 'return-to-stock', cancel: 'cancel' }[modal as 'handover' | 'return' | 'cancel'];
    act.mutate({ path: `/sales-orders/${id}/${path}`, body: { ...v, return_fee: v.return_fee != null ? String(v.return_fee) : undefined } });
  }).catch(() => undefined);

  return (
    <Card
      title="Đơn bán hàng"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/sales-orders/export"
              params={exportParams}
              fallbackFilename="don-ban-hang.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo đơn</Button>}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm mã đơn, KH, SĐT, vận đơn"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <RefSelect catalog="partners" params={{ kind: 'customer' }} placeholder="Khách hàng" className="miho-w-160"
          onChange={(v) => { setFilters((f) => ({ ...f, customer_id: v })); setPage(1); }} />
        <RefSelect catalog="sales-channels" placeholder="Kênh bán" className="miho-w-140"
          onChange={(v) => { setFilters((f) => ({ ...f, channel_id: v })); setPage(1); }} />
        <RefSelect catalog="warehouses" placeholder="Kho xuất" className="miho-w-140"
          onChange={(v) => { setFilters((f) => ({ ...f, warehouse_id: v })); setPage(1); }} />
        <Select mode="multiple" allowClear placeholder="Trạng thái" className="miho-w-160" options={statusOptions}
          onChange={(v: string[]) => { setFilters((f) => ({ ...f, status: v.join(',') })); setPage(1); }} />
        <ResponsiveRangePicker allowClear value={range}
          onChange={(v) => { setRange(v); setPage(1); }} />
      </FilterBar>
      <DataTable<SoRow> tableKey="sales-orders"
        defaultHidden={['tracking_no', 'salesperson_name']}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{
          current: page, pageSize: 20, total: list.data?.total, onChange: setPage,
          showTotal: (t) => (t > COUNT_CAP ? `Hơn ${fmtNumber(COUNT_CAP)} đơn` : `${fmtNumber(t)} đơn`),
        }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Mã đơn', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày đặt', dataIndex: 'order_date', width: 156, render: fmtDateTime },
          { title: 'Khách hàng', dataIndex: 'customer_name', render: (v, r) => <>{v}<br /><Typography.Text type="secondary">{r.shipping_phone}</Typography.Text></> },
          { title: 'Kênh', dataIndex: 'channel_name', width: 120 },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 120 },
          { title: 'Tổng tiền', dataIndex: 'total_amount', width: 130, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 150, render: (s) => <LookupTag type="ORDER_STATUS" code={s} /> },
          { title: 'Thu tiền', dataIndex: 'collection_method', width: 150, render: (s) => <LookupTag type="COLLECTION_METHOD" code={s} /> },
          { title: 'Vận đơn', dataIndex: 'tracking_no', width: 130, render: (v, r) => (v ? `${r.carrier_name ?? ''} ${v}` : '') },
          { title: 'NV phụ trách', dataIndex: 'salesperson_name', width: 140 },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={1300}
        title={editing === 'new' ? 'Tạo đơn bán hàng' : (
          <Space>Đơn {detail?.code}{detail && <LookupTag type="ORDER_STATUS" code={detail.status} />}</Space>
        )}
        onClose={close}
        isDirty={formDirty}
        extra={(
          <Space wrap>
            {detail?.status === 'DRAFT' && can('sales.order.delete') && (
              <Popconfirm title={`Xoá đơn nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}`, method: 'delete' })}>
                <Button danger icon={<Trash size={16} />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && (
              <Button icon={<FloppyDisk size={16} />} loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values })).catch(() => undefined)}>
                Lưu nháp
              </Button>
            )}
            {editable && can('sales.order.confirm') && (
              <Button type="primary" icon={<CheckCircle size={16} />} loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values, then: 'confirm' })).catch(() => undefined)}>
                Lưu & xác nhận
              </Button>
            )}
            {id && status === 'PENDING_APPROVAL' && can('sales.order.approve') && (
              <>
                <Popconfirm title="Duyệt đơn (theo dữ liệu đã lưu) và giữ hàng?" okText="Duyệt" cancelText="Không"
                  onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/approve` })}>
                  <Button type="primary" icon={<CheckCircle size={16} />}>Duyệt</Button>
                </Popconfirm>
                <Button icon={<XCircle size={16} />} onClick={() => act.mutate({ path: `/sales-orders/${id}/reject` })}>Từ chối</Button>
              </>
            )}
            {id && status === 'CONFIRMED' && can('sales.order.update') && (
              <Popconfirm title="Mở lại đơn về Nháp để sửa? Hàng đang giữ sẽ được nhả." okText="Mở lại" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/reopen` })}>
                <Button icon={<ArrowCounterClockwise size={16} />}>Mở lại để sửa</Button>
              </Popconfirm>
            )}
            {detail && (status === 'CONFIRMED' || failedReturned) && canShip && (
              <Button type="primary" icon={<Package size={16} />} onClick={() => { setShipSeq((n) => n + 1); setShipping(detail); }}>{failedReturned ? 'Xuất kho lại' : 'Xuất kho'}</Button>
            )}
            {id && (status === 'SHIPPED' || (status === 'DELIVERY_FAILED' && shipped)) && can('sales.order.ship') && (
              <Button icon={<Truck size={16} />} onClick={() => openModal('handover')}>{status === 'SHIPPED' ? 'Bàn giao ĐVVC' : 'Giao lại'}</Button>
            )}
            {id && (status === 'SHIPPED' || status === 'IN_TRANSIT') && can('sales.order.deliver') && (
              <Popconfirm title="Xác nhận khách đã nhận hàng? Công nợ phải thu sẽ được ghi." okText="Đã giao" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/deliver` })}>
                <Button type="primary" icon={<CheckCircle size={16} />}>Đã giao</Button>
              </Popconfirm>
            )}
            {id && status === 'IN_TRANSIT' && can('sales.order.ship') && (
              <Popconfirm title="Ghi nhận giao thất bại?" okText="Giao thất bại" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/fail` })}>
                <Button danger icon={<XCircle size={16} />}>Giao thất bại</Button>
              </Popconfirm>
            )}
            {id && status === 'DELIVERY_FAILED' && shipped && can('inventory.receipt.create') && (
              <Button icon={<ArrowCounterClockwise size={16} />} onClick={() => openModal('return')}>Nhập hoàn kho</Button>
            )}
            {canCollect && (
              <Button type={delivered && remaining > 0 ? 'primary' : 'default'} icon={<Wallet size={16} />} onClick={() => openModal('collect')}>
                Thu tiền
              </Button>
            )}
            {id && delivered && can('sales.return.create') && (
              <Button icon={<ArrowUUpLeft size={16} />} onClick={() => navigate(`/sales/returns?origin=${id}`)}>Trả hàng</Button>
            )}
            {id && delivered && can('sales.return.create') && (
              <Button icon={<ArrowsLeftRight size={16} />} onClick={() => navigate(`/sales/exchanges?origin=${id}`)}>Đổi hàng</Button>
            )}
            {id && (['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'].includes(status ?? '') || failedReturned) && can('sales.order.cancel') && (
              <Button danger icon={<XCircle size={16} />} onClick={() => openModal('cancel')}>Huỷ đơn</Button>
            )}
            {detail && can('sales.order.print') && (
              <Dropdown menu={{
                items: [{ key: 'A4', label: 'Đơn hàng (A4)' }, { key: 'A5', label: 'Phiếu giao (A5)' }, { key: 'K80', label: 'Bill K80' }],
                onClick: ({ key }) => printOrder(detail, key as 'A4' | 'A5' | 'K80'),
              }}>
                <Button icon={<Printer size={16} />}>In</Button>
              </Dropdown>
            )}
          </Space>
        )}
      >
        {detail?.approval_reasons && ['PENDING_APPROVAL', 'DRAFT'].includes(detail.status) && detail.approval_status !== 'NONE' && (
          <Alert type={detail.approval_status === 'REJECTED' ? 'error' : 'warning'} showIcon className="miho-mb-3"
            message={detail.approval_status === 'REJECTED' ? 'Đơn bị từ chối duyệt' : 'Đơn cần duyệt vì:'}
            description={<ul className="miho-m-0">{detail.approval_reasons.map((r) => <li key={r.rule}>{r.message}</li>)}</ul>} />
        )}
        {detail && !editable ? (
          <>
            <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} bordered className="miho-descriptions-compact miho-mb-3">
              <Descriptions.Item label="Khách hàng">
                <a onClick={() => setViewPartner(detail.customer_id)}>{detail.customer_name}</a>
              </Descriptions.Item>
              <Descriptions.Item label="Kênh bán">{detail.channel_name}</Descriptions.Item>
              <Descriptions.Item label="Kho xuất">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Ngày đặt">{fmtDateTime(detail.order_date)}</Descriptions.Item>
              <Descriptions.Item label="Giao dự kiến">{emptyCell(fmtDate(detail.expected_delivery_date))}</Descriptions.Item>
              <Descriptions.Item label="NV phụ trách">{emptyCell(detail.salesperson_name)}</Descriptions.Item>
              <Descriptions.Item label="Người nhận">
                {emptyCell([detail.receiver_name, detail.shipping_phone].filter(Boolean).join(' — '))}
              </Descriptions.Item>
              <Descriptions.Item label="Địa chỉ giao" span={2}>{emptyCell(detail.shipping_address)}</Descriptions.Item>
              <Descriptions.Item label="Bên thu tiền">
                <LookupTag type="COLLECTION_METHOD" code={detail.collection_method} /> {detail.receivable_partner_name}
                {detail.collection_method === 'COD' && <span className="tabular-nums"> · COD {fmtNumber(detail.cod_amount)}</span>}
              </Descriptions.Item>
              <Descriptions.Item label="Vận chuyển">
                {emptyCell([detail.carrier_name, detail.tracking_no].filter(Boolean).join(' '))}
              </Descriptions.Item>
              <Descriptions.Item label="Thanh toán">
                <LookupTag type="PAYMENT_STATUS" code={detail.payment_status} />{' '}
                <span className="tabular-nums">
                  Đã thu {fmtNumber(detail.paid_amount)}
                  {returned > 0 && ` · hàng trả lại ${fmtNumber(returned)}`}
                  {exchangeCredit > 0 && ` · hàng đổi cấn trừ ${fmtNumber(exchangeCredit)}`}
                  {remaining > 0 && detail.status !== 'CANCELLED' && ` · còn ${fmtNumber(remaining)}`}
                  {detail.due_date && ` · hạn ${fmtDate(detail.due_date)}`}
                </span>
              </Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={2}>{emptyCell(detail.note)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú nội bộ">{emptyCell(detail.internal_note)}</Descriptions.Item>
              {detail.source_return_id && (
                <Descriptions.Item label="Đơn giao đổi của phiếu" span={3}>
                  <a onClick={() => navigate(`/sales/exchanges?open=${detail.source_return_id}`)}>{detail.source_return_code}</a>
                </Descriptions.Item>
              )}
              {detail.status === 'CANCELLED' && (
                <Descriptions.Item label="Lý do huỷ" span={3}>
                  <LookupTag type="CANCEL_REASON" id={detail.cancel_reason_id} /> {detail.cancel_note}
                </Descriptions.Item>
              )}
            </Descriptions>
            <Tabs items={[
              {
                key: 'lines', label: 'Sản phẩm', children: (
                  <>
                    <Table<SoLine>
                      rowKey="id" size="small" className="miho-detail-table" pagination={false} dataSource={detail.lines} scroll={{ x: 960 }}
                      columns={[
                        {
                          title: 'Sản phẩm / SKU',
                          key: 'product',
                          width: 280,
                          render: (_, r) => (
                            <ProductLineCell
                              sku={r.sku}
                              name={r.variant_name}
                              imageUrl={r.image_thumb_url}
                              badge={r.stock_status === 'DEFECTIVE' ? <Tag color="orange" className="miho-defective-tag">Lỗi</Tag> : undefined}
                            />
                          ),
                        },
                        { title: 'ĐVT', dataIndex: 'unit_name', width: 64 },
                        { title: 'SL', dataIndex: 'qty', width: 64, align: 'right', className: 'tabular-nums', render: fmtNumber },
                        { title: 'Đã xuất', dataIndex: 'shipped_qty', width: 76, align: 'right', className: 'tabular-nums', render: fmtNumber },
                        { title: 'Đơn giá', dataIndex: 'unit_price', width: 104, align: 'right', className: 'tabular-nums', render: fmtNumber },
                        { title: 'Chiết khấu', key: 'disc', width: 100, align: 'right', className: 'tabular-nums',
                          render: (_, r) => fmtNumber(Number(r.discount_amount) + Number(r.order_discount_alloc)) },
                        { title: 'VAT', dataIndex: 'tax_amount', width: 88, align: 'right', className: 'tabular-nums', render: fmtNumber },
                        { title: 'Thành tiền', dataIndex: 'line_total', width: 112, align: 'right', className: 'tabular-nums', render: fmtNumber },
                        ...(can('sales.order.view_cost')
                          ? [{ title: 'Giá vốn', dataIndex: 'cogs_amount', width: 104, align: 'right' as const, className: 'tabular-nums', render: fmtNumber }] : []),
                      ]}
                    />
                    {detail.reservations.length > 0 && (
                      <Typography.Paragraph type="secondary" className="miho-mt-2">
                        Đang giữ hàng: {detail.reservations.map((r) => {
                          const l = detail.lines.find((x) => x.id === r.line_id);
                          return `${l?.sku ?? ''} ${fmtNumber(r.qty)}${r.lot_no ? ` (lô ${r.lot_no}${r.exp_date ? `, HSD ${fmtDate(r.exp_date)}` : ''})` : ''}`;
                        }).join('; ')}
                      </Typography.Paragraph>
                    )}
                    <div className="miho-detail-summary-bar">
                      <span className="miho-detail-summary-item">
                        <span className="miho-detail-summary-label">Tạm tính</span>
                        <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.subtotal)}</span>
                      </span>
                      <span className="miho-detail-summary-item">
                        <span className="miho-detail-summary-label">CK đơn</span>
                        <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.order_discount_amount)}</span>
                      </span>
                      <span className="miho-detail-summary-item">
                        <span className="miho-detail-summary-label">VAT</span>
                        <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.vat_amount)}</span>
                      </span>
                      <span className="miho-detail-summary-item">
                        <span className="miho-detail-summary-label">Phí ship</span>
                        <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.shipping_fee)}</span>
                      </span>
                      {can('sales.order.view_cost') && detail.cogs_amount != null && Number(detail.cogs_amount) > 0 && (
                        <span className="miho-detail-summary-item">
                          <span className="miho-detail-summary-label">Giá vốn</span>
                          <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.cogs_amount)}</span>
                        </span>
                      )}
                      {Number(detail.direct_cost_amount) > 0 && (
                        <span className="miho-detail-summary-item">
                          <span className="miho-detail-summary-label">Chi phí đơn</span>
                          <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.direct_cost_amount)}</span>
                        </span>
                      )}
                      <span className="miho-detail-summary-item miho-detail-summary-item--total">
                        <span className="miho-detail-summary-label">Tổng thanh toán</span>
                        <span className="miho-detail-summary-value tabular-nums">{fmtNumber(detail.total_amount)}</span>
                      </span>
                    </div>
                  </>
                ),
              },
              {
                key: 'payments', label: `Thanh toán (${detail.payments.length})`, children: (
                  <Table
                    rowKey={(r) => `${r.voucher_type}-${r.voucher_id}`} size="small" className="miho-detail-table" pagination={false} dataSource={detail.payments}
                    locale={{ emptyText: 'Chưa thu tiền' }}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'code', width: 130 },
                      { title: 'Loại', dataIndex: 'voucher_type', width: 140, render: (v) => ({ RECEIPT: 'Phiếu thu', PAYMENT: 'Phiếu chi hoàn', OFFSET: 'Cấn trừ trả trước' }[v as string]) },
                      { title: 'Ngày', dataIndex: 'posting_date', width: 110, render: fmtDate },
                      { title: 'Quỹ', dataIndex: 'cash_account_name' },
                      { title: 'Số tiền', dataIndex: 'amount', width: 140, align: 'right', className: 'tabular-nums', render: fmtNumber },
                      { title: 'Trạng thái', dataIndex: 'status', width: 130,
                        render: (v) => ({ DRAFT: <Tag>Nháp</Tag>, POSTED: <Tag color="green">Đã ghi sổ</Tag>, CANCELLED: <Tag color="red">Đã huỷ</Tag> }[v as string]) },
                    ]}
                  />
                ),
              },
              ...(can('sales.order_cost.view') ? [{
                key: 'costs', label: `Chi phí đơn (${detail.costs.length})`,
                children: <OrderCosts detail={detail} onChange={(d) => { fill(d); reload(); }} />,
              }] : []),
              {
                key: 'docs', label: `Chứng từ kho (${detail.documents.length})`, children: (
                  <Table
                    rowKey="id" size="small" className="miho-detail-table" pagination={false} dataSource={detail.documents} locale={{ emptyText: 'Chưa xuất kho' }}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'code', width: 140 },
                      { title: 'Ngày', dataIndex: 'doc_date', width: 160, render: fmtDateTime },
                      { title: 'Giá trị', dataIndex: 'total_value', width: 140, align: 'right', className: 'tabular-nums', render: fmtNumber },
                      { title: 'Trạng thái', key: 'st', render: (_, r) => (r.reversal_of_code
                        ? <Tag color="orange">Nhập hoàn (đảo {r.reversal_of_code})</Tag>
                        : r.status === 'CANCELLED' ? <Tag color="red">Đã đảo</Tag> : <Tag color="green">Phiếu xuất bán</Tag>) },
                    ]}
                  />
                ),
              },
              {
                key: 'history', label: 'Lịch sử', children: (
                  <Table
                    rowKey="id" size="small" className="miho-detail-table" pagination={false} dataSource={detail.events}
                    columns={[
                      { title: 'Thời gian', dataIndex: 'created_at', width: 150, render: fmtDateTime },
                      { title: 'Thao tác', dataIndex: 'event_type', width: 150, render: (v) => EVENT_LABEL[v] ?? v },
                      { title: 'Trạng thái', key: 'st', width: 300, render: (_, r) => (
                        <Space size={4}>
                          {r.from_status && <LookupTag type="ORDER_STATUS" code={r.from_status} />}
                          {r.from_status && r.to_status && '→'}
                          {r.to_status && <LookupTag type="ORDER_STATUS" code={r.to_status} />}
                        </Space>
                      ) },
                      { title: 'Người thực hiện', dataIndex: 'user_name', width: 160 },
                      { title: 'Ghi chú', key: 'c', render: (_, r) => {
                        const c = r.changes ?? {};
                        return [c.comment, c.note, c.tracking_no && `Vận đơn ${c.tracking_no}`, c.issue_code && `Phiếu ${c.issue_code}`,
                          Number(c.return_fee) > 0 && `Phí ship về ${fmtNumber(c.return_fee as string)}`,
                          ...((c.reasons as { message: string }[] | undefined) ?? []).map((x) => x.message),
                        ].filter(Boolean).join(' · ');
                      } },
                    ]}
                  />
                ),
              },
            ]} />
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable} onValuesChange={() => setFormDirty(true)}>
            {status === 'PENDING_APPROVAL' && (
              <Alert type="info" showIcon className="miho-form-alert" message="Đơn đang chờ duyệt. Sửa và lưu sẽ đưa đơn về Nháp." />
            )}

            <FormSection
              title="Thông tin đơn hàng"
              description="Khách hàng, kênh bán, kho xuất hàng và mốc thời gian xử lý"
              icon={<ShoppingBag weight="duotone" />}
            >
              <Row gutter={[16, 16]}>
                <Col xs={24} md={8}>
                  <Form.Item name="customer_id" label="Khách hàng" rules={[{ required: true, message: 'Vui lòng chọn khách hàng' }]}>
                    <CustomerPickerTrigger
                      customer={selectedCustomer}
                      disabled={!editable}
                      onOpen={() => setCustomerPickerOpen(true)}
                      onClear={handleClearCustomer}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={8}>
                  <Form.Item name="channel_id" label="Kênh bán" rules={[{ required: true, message: 'Chọn kênh' }]}>
                    <RefSelect catalog="sales-channels" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={8}>
                  <Form.Item name="warehouse_id" label="Kho xuất" rules={[{ required: true, message: 'Chọn kho' }]}>
                    <RefSelect catalog="warehouses" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={8}>
                  <Form.Item name="order_date" label="Ngày đặt">
                    <DatePicker showTime format="DD/MM/YYYY HH:mm" className="miho-full-width" allowClear={false} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={8}>
                  <Form.Item name="expected_delivery_date" label="Giao dự kiến">
                    <DatePicker format="DD/MM/YYYY" className="miho-full-width" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="salesperson_id" label="NV phụ trách">
                    <RefSelect catalog="users" placeholder="Theo KH / người tạo" />
                  </Form.Item>
                </Col>
              </Row>
            </FormSection>

            <FormSection
              title="Giao nhận & thu tiền"
              description="Địa chỉ giao hàng, đơn vị vận chuyển, phương thức thu tiền và ghi chú"
              icon={<Truck weight="duotone" />}
            >
              <Row gutter={[16, 16]}>
                <Col xs={24} sm={12} md={6}>
                  <Form.Item name="receiver_name" label="Người nhận">
                    <Input placeholder="Theo khách hàng" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Form.Item name="shipping_phone" label="SĐT liên hệ">
                    <Input placeholder="Theo khách hàng" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="shipping_address" label="Địa chỉ giao hàng">
                    <Input placeholder="Theo khách hàng" />
                  </Form.Item>
                </Col>

                <Col xs={24} sm={12} md={method === 'COD' ? 8 : 12}>
                  <Form.Item name="collection_method" label="Bên thu tiền">
                    <Select options={(lookups?.COLLECTION_METHOD ?? []).map((v) => ({ value: v.code, label: v.name }))} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={method === 'COD' ? 8 : 12}>
                  <Form.Item
                    name="carrier_id"
                    label="Đơn vị vận chuyển"
                    rules={[{ required: method === 'COD', message: 'Đơn COD cần chọn ĐVVC' }]}
                  >
                    <RefSelect catalog="shipping-carriers" />
                  </Form.Item>
                </Col>
                {method === 'COD' && (
                  <Col xs={24} sm={12} md={8}>
                    <Form.Item name="cod_amount" label="Tiền thu hộ (COD)" tooltip="Bỏ trống = tổng thanh toán">
                      <InputNumber<number> min={0} className="miho-full-width tabular-nums" {...money} />
                    </Form.Item>
                  </Col>
                )}

                <Col xs={24} md={12}>
                  <Form.Item name="note" label="Ghi chú đơn (in phiếu giao)">
                    <Input.TextArea
                      autoSize={{ minRows: 3, maxRows: 6 }}
                      placeholder="Ghi chú giao hàng, lưu ý cho shipper (hiển thị trên phiếu giao)..."
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="internal_note" label="Ghi chú nội bộ">
                    <Input.TextArea
                      autoSize={{ minRows: 3, maxRows: 6 }}
                      placeholder="Ghi chú nội bộ cho nhân viên xử lý (không in ra phiếu giao)..."
                    />
                  </Form.Item>
                </Col>
              </Row>
            </FormSection>

            <FormSection
              title="Chi tiết hàng hoá & thanh toán"
              description="Chọn sản phẩm, điều chỉnh số lượng, chiết khấu và thuế GTGT"
              icon={<Package weight="duotone" />}
              extra={editable && (
                <Button type="primary" icon={<Plus size={15} />} onClick={() => setProductPickerOpen(true)}>
                  Chọn sản phẩm
                </Button>
              )}
            >
              {hasDefectiveLine && (
                <Alert
                  type="warning"
                  showIcon
                  className="miho-mb-3"
                  message="Đơn có hàng lỗi bán thanh lý nên phải được duyệt trước khi giữ hàng."
                />
              )}
              <Form.List
                name="lines"
                rules={[{
                  validator: async (_, val) => {
                    if (!Array.isArray(val) || val.length === 0) {
                      throw new Error('Vui lòng chọn ít nhất 1 sản phẩm cho đơn hàng');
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
                              description="Chưa có sản phẩm trong đơn. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
                              actionLabel={editable ? 'Chọn sản phẩm' : undefined}
                              onAction={editable ? () => setProductPickerOpen(true) : undefined}
                            />
                          </div>
                        </div>
                      ) : !isMobile ? (
                        <div className="miho-order-lines-frame">
                          <table className="miho-order-lines-table miho-order-lines-table--sales">
                              <thead>
                                <tr>
                                  <th className="miho-order-lines-col-idx">#</th>
                                  <th className="miho-order-lines-col-product">Sản phẩm / SKU</th>
                                  <th className="miho-order-lines-col-unit">ĐVT</th>
                                  <th className="miho-order-lines-col-status">Tình trạng</th>
                                  <th className="miho-order-lines-col-qty">Số lượng</th>
                                  <th className="miho-order-lines-col-price">Đơn giá</th>
                                  <th className="miho-order-lines-col-disc">Chiết khấu</th>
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
                                  const detailLine = detail?.lines.find((dl) => dl.variant_id === vid);
                                  const stockStatus: StockStatus = lineVal?.stock_status === 'DEFECTIVE' ? 'DEFECTIVE' : 'GOOD';
                                  const avail = availOf(vid, stockStatus);
                                  const neededBase = Number(lineVal?.qty ?? 0) * factorOf(vid, Number(lineVal?.unit_id));
                                  const overStock = avail != null && neededBase > Number(avail);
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
                                          extra={avail != null ? (
                                            <span className={`tabular-nums ${overStock ? 'miho-stock-out' : 'miho-stock-ok'}`}>
                                              · {stockStatus === 'DEFECTIVE' ? 'Tồn lỗi' : 'Tồn'}: {fmtNumber(avail)}
                                            </span>
                                          ) : undefined}
                                        />
                                      </td>
                                      <td className="miho-order-lines-col-unit">
                                        <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                                          <Select
                                            placeholder="ĐVT"
                                            suffixIcon={SELECT_SUFFIX_ICON}
                                            className="miho-w-full"
                                            onChange={() => window.setTimeout(() => loadPrice(f.name), 0)}
                                            options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))}
                                          />
                                        </Form.Item>
                                      </td>
                                      <td className="miho-order-lines-col-status">
                                        <Form.Item name={[f.name, 'stock_status']} initialValue="GOOD">
                                          <Select
                                            suffixIcon={SELECT_SUFFIX_ICON}
                                            className="miho-w-full"
                                            options={STOCK_STATUS_OPTIONS}
                                          />
                                        </Form.Item>
                                      </td>
                                      <td className="miho-order-lines-col-qty">
                                        <Form.Item name={[f.name, 'qty']} rules={[{ required: true, message: 'Nhập SL' }]}>
                                          <InputNumber<number> min={1} placeholder="SL" className="miho-w-full miho-num-right tabular-nums" />
                                        </Form.Item>
                                      </td>
                                      <td className="miho-order-lines-col-price">
                                        <Form.Item
                                          name={[f.name, 'unit_price']}
                                          tooltip={canOverride ? undefined : 'Giá theo bảng giá; cần quyền sửa giá để đổi'}
                                        >
                                          <InputNumber<number>
                                            min={0}
                                            placeholder="Đơn giá"
                                            className="miho-w-full miho-num-right tabular-nums"
                                            disabled={!canOverride || !editable}
                                            {...money}
                                          />
                                        </Form.Item>
                                      </td>
                                      <td className="miho-order-lines-col-disc">
                                        <Space.Compact className="miho-w-full">
                                          <Form.Item name={[f.name, 'discount_type']} noStyle>
                                            <Select className="miho-w-56" suffixIcon={SELECT_SUFFIX_ICON} options={DISCOUNT_TYPES} />
                                          </Form.Item>
                                          <Form.Item name={[f.name, 'discount_value']} noStyle>
                                            <InputNumber<number> min={0} placeholder="0" className="miho-w-full miho-num-right tabular-nums" {...money} />
                                          </Form.Item>
                                        </Space.Compact>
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
                              const meta = variantMeta[vid];
                              const detailLine = detail?.lines.find((dl) => dl.variant_id === vid);
                              const stockStatus: StockStatus = lineVal?.stock_status === 'DEFECTIVE' ? 'DEFECTIVE' : 'GOOD';
                              const avail = availOf(vid, stockStatus);
                              const neededBase = Number(lineVal?.qty ?? 0) * factorOf(vid, Number(lineVal?.unit_id));
                              const overStock = avail != null && neededBase > Number(avail);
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
                                      imageUrl={meta?.image_thumb_url ?? v?.image_thumb_url ?? detailLine?.image_thumb_url}
                                      extra={avail != null ? (
                                        <span className={`tabular-nums ${overStock ? 'miho-stock-out' : 'miho-stock-ok'}`}>
                                          · {stockStatus === 'DEFECTIVE' ? 'Tồn lỗi' : 'Tồn'}: {fmtNumber(avail)}
                                        </span>
                                      ) : undefined}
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
                                        onChange={() => window.setTimeout(() => loadPrice(f.name), 0)}
                                        options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))}
                                      />
                                    </Form.Item>
                                    <Form.Item name={[f.name, 'stock_status']} label="Tình trạng" initialValue="GOOD">
                                      <Select
                                        suffixIcon={SELECT_SUFFIX_ICON}
                                        options={STOCK_STATUS_OPTIONS}
                                      />
                                    </Form.Item>
                                    <Form.Item name={[f.name, 'qty']} label="Số lượng" rules={[{ required: true, message: 'Nhập SL' }]}>
                                      <InputNumber<number> min={1} className="miho-w-full miho-num-right tabular-nums" />
                                    </Form.Item>
                                    <Form.Item name={[f.name, 'unit_price']} label="Đơn giá">
                                      <InputNumber<number>
                                        min={0}
                                        className="miho-w-full miho-num-right tabular-nums"
                                        disabled={!canOverride || !editable}
                                        {...money}
                                      />
                                    </Form.Item>
                                    <Form.Item label="Chiết khấu">
                                      <Space.Compact className="miho-w-full">
                                        <Form.Item name={[f.name, 'discount_type']} noStyle>
                                          <Select className="miho-w-56" suffixIcon={SELECT_SUFFIX_ICON} options={DISCOUNT_TYPES} />
                                        </Form.Item>
                                        <Form.Item name={[f.name, 'discount_value']} noStyle>
                                          <InputNumber<number> min={0} className="miho-w-full miho-num-right tabular-nums" {...money} />
                                        </Form.Item>
                                      </Space.Compact>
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
                  {overStockCount > 0 && (
                    <Typography.Text type="danger">
                      <WarningCircle size={14} weight="fill" /> Có {overStockCount} dòng có số lượng đặt vượt tồn khả dụng tại kho xuất.
                    </Typography.Text>
                  )}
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
                      <Space.Compact>
                        <Form.Item name="order_discount_type" noStyle>
                          <Select className="miho-w-56" suffixIcon={SELECT_SUFFIX_ICON} options={DISCOUNT_TYPES} />
                        </Form.Item>
                        <Form.Item name="order_discount_value" noStyle>
                          <InputNumber<number> min={0} className="miho-w-120 miho-num-right tabular-nums" {...money} />
                        </Form.Item>
                      </Space.Compact>
                      {odType === 'PERCENT' && (
                        <Typography.Text type="secondary" className="tabular-nums">= {fmtNumber(calc.od)}</Typography.Text>
                      )}
                    </div>
                  </div>
                  <div className="miho-order-summary-row">
                    <span>Thuế GTGT</span>
                    <span className="miho-order-summary-value tabular-nums">{fmtNumber(calc.tax)}</span>
                  </div>
                  <div className="miho-order-summary-row">
                    <span>Phí vận chuyển (thu khách)</span>
                    <div className="miho-order-summary-control">
                      <Form.Item name="shipping_fee" noStyle>
                        <InputNumber<number> min={0} className="miho-w-140 miho-num-right tabular-nums" {...money} />
                      </Form.Item>
                    </div>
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
        <AttachmentsPanel entityType="SALES_ORDER" entityId={detail?.id ?? null} />
      </CrudPopup>

      <CustomerPickerPopup
        open={customerPickerOpen}
        selectedId={selectedCustomer?.id ?? null}
        onClose={() => setCustomerPickerOpen(false)}
        onSelect={handleSelectCustomer}
      />

      <ProductPickerPopup
        open={productPickerOpen}
        warehouseId={warehouseId}
        existingQuantities={existingQuantities}
        showDefectiveStock
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />

      <ShipDrawer key={shipSeq} so={shipping} onClose={() => setShipping(null)}
        onDone={async (d) => { setShipping(null); await fill(d); reload(); }} />

      <CrudPopup
        open={modal !== null}
        variant={modal === 'cancel' ? 'confirm' : 'compact'}
        title={{ handover: 'Bàn giao ĐVVC', return: 'Nhập hoàn kho (giao thất bại)', cancel: 'Huỷ đơn', collect: 'Thu tiền đơn' }[modal ?? 'cancel']}
        onClose={() => setModal(null)}
        onOk={submitModal}
        confirmLoading={act.isPending}
        okDanger={modal === 'cancel'}
      >
        <Form form={modalForm} layout="vertical">
          {modal === 'handover' && (
            <>
              <Form.Item name="carrier_id" label="Đơn vị vận chuyển" rules={[{ required: true, message: 'Chọn ĐVVC' }]}>
                <RefSelect catalog="shipping-carriers" />
              </Form.Item>
              <Form.Item name="tracking_no" label="Mã vận đơn" rules={[{ required: true, message: 'Nhập mã vận đơn' }]}><Input /></Form.Item>
            </>
          )}
          {modal === 'return' && (
            <>
              <Typography.Paragraph type="secondary">
                Phiếu xuất của đơn sẽ được đảo, hàng về lại kho theo đúng giá vốn đã xuất. Sau đó có thể xuất kho lại hoặc huỷ đơn.
              </Typography.Paragraph>
              <Form.Item name="return_fee" label="Phí ship chiều về (công ty chịu)">
                <InputNumber<number> min={0} className="miho-w-full" {...money} />
              </Form.Item>
              <Form.Item name="note" label="Ghi chú"><Input /></Form.Item>
            </>
          )}
          {modal === 'cancel' && (
            <>
              <Form.Item name="reason_id" label="Lý do huỷ" rules={[{ required: true, message: 'Chọn lý do' }]}>
                <LookupSelect type="CANCEL_REASON" />
              </Form.Item>
              <Form.Item name="note" label="Ghi chú"><Input /></Form.Item>
              {paid > 0 && (
                <>
                  <Form.Item name="paid_handling" label={`Đơn đã thu ${fmtNumber(paid)}`}>
                    <Radio.Group options={[{ value: 'REFUND', label: 'Hoàn tiền cho khách' }, { value: 'KEEP', label: 'Giữ làm tiền khách trả trước' }]} />
                  </Form.Item>
                  {paidHandling === 'REFUND' && (
                    <Form.Item name="refund_cash_account_id" label="Chi hoàn từ quỹ" rules={[{ required: true, message: 'Chọn quỹ' }]}>
                      <RefSelect catalog="cash-accounts" />
                    </Form.Item>
                  )}
                </>
              )}
            </>
          )}
          {modal === 'collect' && detail && (
            <>
              {collectFromCollector && (
                <Form.Item name="payer" label="Bên nộp tiền">
                  <Radio.Group options={[
                    { value: 'COLLECTOR', label: `${detail.receivable_partner_name} (thu hộ)` },
                    { value: 'CUSTOMER', label: detail.customer_name },
                  ]} />
                </Form.Item>
              )}
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="cash_account_id" label="Quỹ" rules={[{ required: true, message: 'Chọn quỹ' }]}>
                    <RefSelect catalog="cash-accounts" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="amount" label={`Số tiền (còn phải thu ${fmtNumber(remaining)})`} rules={[{ required: true, message: 'Nhập số tiền' }]}>
                    <InputNumber<number> min={1} max={remaining} className="miho-w-full" {...money} />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="doc_date" label="Ngày"><DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false} /></Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="payment_method" label="Hình thức">
                    <Select options={[{ value: 'CASH', label: 'Tiền mặt' }, { value: 'TRANSFER', label: 'Chuyển khoản' }]} />
                  </Form.Item>
                </Col>
                <Col span={8}><Form.Item name="bank_reference" label="Mã giao dịch"><Input /></Form.Item></Col>
              </Row>
              {!delivered && (
                <Typography.Paragraph type="secondary">Đơn chưa giao: số tiền ghi là tiền đặt cọc, tự cấn trừ khi đơn được giao.</Typography.Paragraph>
              )}
            </>
          )}
        </Form>
      </CrudPopup>
      {viewPartner !== null && (
        <Suspense fallback={null}>
          <PartnerDetail kind="customer" id={viewPartner} onClose={() => setViewPartner(null)} />
        </Suspense>
      )}
    </Card>
  );
}
