import { lazy, Suspense, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Dropdown, Form, Input, InputNumber, Popconfirm, Radio, Row,
  Select, Space, Table, Tabs, Tag, Typography,
} from 'antd';
import { MinusCircle, Package, Plus, Printer, ShoppingBag, Trash, Truck } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useLookups, useOptions, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { VariantSelect, fetchVariants, type VariantOption } from '@/components/VariantSelect';
import { LotSelect, SerialPick } from '@/pages/inventory/StockDocumentsPage';
import { useNavigate } from 'react-router-dom';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import FormSection from '@/components/ui/FormSection';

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

interface SoLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  unit_id: number;
  unit_name: string;
  base_unit_name: string | null;
  qty: string;
  base_qty: string;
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
const round = (v: number) => Math.round(v);
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};
const DISCOUNT_TYPES = [{ value: 'AMOUNT', label: 'đ' }, { value: 'PERCENT', label: '%' }];
const EVENT_LABEL: Record<string, string> = {
  CREATE: 'Tạo đơn', UPDATE: 'Sửa đơn', SUBMIT: 'Gửi duyệt', APPROVE: 'Duyệt', REJECT: 'Từ chối duyệt', CONFIRM: 'Xác nhận',
  REOPEN: 'Mở lại để sửa', SHIP: 'Xuất kho', HANDOVER: 'Bàn giao ĐVVC', DELIVER: 'Đã giao', COMPLETE: 'Hoàn tất',
  FAIL: 'Giao thất bại', RETURN_TO_STOCK: 'Nhập hoàn kho', CANCEL: 'Huỷ đơn', UNCOMPLETE: 'Bỏ hoàn tất',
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
    onError: (e) => message.error(applyFormErrors(form, e) ?? problemOf(e).title),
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
        <Button icon={<Plus />} style={{ marginBottom: 8 }} onClick={() => open('new')}>Thêm chi phí</Button>
      )}
      <Table<OrderCost>
        rowKey="id" size="small" pagination={false} dataSource={detail.costs} locale={{ emptyText: 'Chưa có chi phí' }}
        columns={[
          { title: 'Loại chi phí', dataIndex: 'cost_type_name', width: 200 },
          { title: 'Đối tượng nhận', dataIndex: 'partner_name', width: 180 },
          { title: 'Số tiền', dataIndex: 'amount', width: 120, align: 'right', render: fmtNumber },
          { title: 'VAT', dataIndex: 'vat_amount', width: 100, align: 'right', render: fmtNumber },
          { title: 'Thanh toán', key: 'pay', width: 170, render: (_, c) => {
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
                  <Button size="small" type="link" danger icon={<Trash />} />
                </Popconfirm>
              )}
            </Space>
          )) },
        ]}
      />
      <Typography.Paragraph style={{ textAlign: 'right', marginTop: 8 }}>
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
                <InputNumber min={0} style={{ width: '100%' }} {...money} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="vat_amount" label="VAT" initialValue={0}>
                <InputNumber min={0} style={{ width: '100%' }} {...money} />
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
    const rows = d.lines.map((l) => `<tr><td colspan="3">${esc(l.variant_name)}</td></tr>
      <tr><td>${n(l.qty)} ${esc(l.unit_name)} x ${n(l.unit_price)}</td><td></td><td class="r">${n(l.line_total)}</td></tr>`).join('');
    body = `<h1>HOÁ ĐƠN BÁN HÀNG</h1><div class="c">${esc(d.code)} — ${date}</div>
      <div>KH: ${esc(d.customer_name)} — ${esc(d.shipping_phone)}</div>
      <table class="k"><tbody>${rows}</tbody><tfoot>${totals(2)}</tfoot></table>
      <div class="c" style="margin-top:8px">Cảm ơn quý khách!</div>`;
  } else if (kind === 'A5') {
    page = '@page{size:A5 landscape;margin:8mm}body{font-size:12px}';
    const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.sku)}</td><td>${esc(l.variant_name)}</td>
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
    const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.sku)}</td><td>${esc(l.variant_name)}</td><td>${esc(l.unit_name)}</td>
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
    onError: (e) => message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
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
                <Card key={f.key} size="small" style={{ marginBottom: 8 }}
                  title={`${l.sku} - ${l.variant_name} · cần xuất ${fmtNumber(l.base_qty)} ${unit}`}>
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
                                    <LotSelect variantId={l.variant_id} warehouseId={so.warehouse_id} stockStatus="GOOD"
                                      fallback={form.getFieldValue(['lines', f.name, 'picks', p.name, 'lot_no'])} />
                                  </Form.Item>
                                  <Form.Item name={[p.name, 'qty']} label={`SL (${unit})`} rules={[{ required: true, message: 'Nhập SL' }]}>
                                    <InputNumber<number> min={0} style={{ width: 110 }} />
                                  </Form.Item>
                                  {picks.length > 1 && <MinusCircle style={{ marginTop: 38 }} onClick={() => del(p.name)} />}
                                </>
                              )}
                              {l.tracking_type === 'SERIAL' && (
                                <Form.Item name={[p.name, 'serial_nos']} label={`Serial (đủ ${fmtNumber(l.base_qty)})`}
                                  rules={[{ required: true, message: 'Chọn serial' }]}>
                                  <SerialPick variantId={l.variant_id} warehouseId={so.warehouse_id} />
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
  const [shipping, setShipping] = useState<SoDetail | null>(null);
  const [modal, setModal] = useState<ActionModal>(null);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const { data: lookups } = useLookups();
  const { data: taxRates } = useOptions('tax-rates');
  const lines = Form.useWatch('lines', form) as Record<string, number | string | undefined>[] | undefined;
  const odType = Form.useWatch('order_discount_type', form) as string | undefined;
  const odValue = Form.useWatch('order_discount_value', form) as number | undefined;
  const shippingFee = Form.useWatch('shipping_fee', form) as number | undefined;
  const method = Form.useWatch('collection_method', form) as string | undefined;
  const paidHandling = Form.useWatch('paid_handling', modalForm) as string | undefined;
  const canOverride = can('sales.order.price_override');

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
    remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
    form.setFieldsValue({
      ...d,
      order_date: dayjs(d.order_date),
      expected_delivery_date: d.expected_delivery_date ? dayjs(d.expected_delivery_date) : null,
      order_discount_value: Number(d.order_discount_value),
      shipping_fee: Number(d.shipping_fee),
      cod_amount: Number(d.cod_amount),
      lines: d.lines.map((l) => ({
        variant_id: l.variant_id, unit_id: l.unit_id, qty: Number(l.qty), unit_price: Number(l.unit_price),
        discount_type: l.discount_type ?? 'AMOUNT', discount_value: Number(l.discount_value), tax_rate_id: l.tax_rate_id, note: l.note,
      })),
    });
  };

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({
        order_date: dayjs(), collection_method: 'DIRECT', order_discount_type: 'AMOUNT', order_discount_value: 0, shipping_fee: 0,
        lines: [{ discount_type: 'AMOUNT' }],
      });
    } else {
      await fill((await api.get<SoDetail>(`/sales-orders/${id}`)).data);
    }
    setFormDirty(false);
    setEditing(id);
  };

  const close = () => { setEditing(null); setDetail(null); setFormDirty(false); };
  useOpenParam(open);

  /** Giá theo bảng giá của khách cho SKU × ĐVT trên dòng. */
  const loadPrice = async (row: number) => {
    const l = form.getFieldValue(['lines', row]) as Record<string, number> | undefined;
    if (!l?.variant_id || !l.unit_id) return;
    const { data } = await api.get<{ price: string }>('/price-lists/resolve', {
      params: { partner_id: form.getFieldValue('customer_id') ?? undefined, variant_id: l.variant_id, unit_id: l.unit_id },
    });
    form.setFieldValue(['lines', row, 'unit_price'], Number(data.price));
  };

  const pickCustomer = async (id: number | null) => {
    if (!id) return;
    try {
      const { data } = await api.get<{ name: string; phone: string | null; address: string | null; owner_user_id: number | null }>(
        `/partners/${id}`, { params: { kind: 'customer' } });
      form.setFieldsValue({
        receiver_name: data.name, shipping_phone: data.phone, shipping_address: data.address,
        ...(data.owner_user_id ? { salesperson_id: data.owner_user_id } : {}),
      });
    } catch { /* không xem được KH: để máy chủ tự điền khi lưu */ }
    await Promise.all((form.getFieldValue('lines') as unknown[] ?? []).map((_, i) => loadPrice(i)));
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
    onError: (e) => message.error(applyFormErrors(modalForm, e) ?? problemOf(e).title),
  });

  const calc = preview(
    (lines ?? []).map((l) => ({
      qty: l?.qty as number, unit_price: l?.unit_price as number, discount_type: l?.discount_type as string,
      discount_value: l?.discount_value as number, rate: rateOf(l?.tax_rate_id as number),
    })),
    odType, odValue, shippingFee,
  );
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
    <Card title="Đơn bán hàng">
      <FilterBar
        placeholder="Tìm mã đơn, tên KH, SĐT, mã vận đơn"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
        extra={can('sales.order.create') && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo đơn</Button>}
      >
        <RefSelect catalog="partners" params={{ kind: 'customer' }} placeholder="Khách hàng" style={{ width: 200 }}
          onChange={(v) => { setFilters((f) => ({ ...f, customer_id: v })); setPage(1); }} />
        <RefSelect catalog="sales-channels" placeholder="Kênh bán" style={{ width: 150 }}
          onChange={(v) => { setFilters((f) => ({ ...f, channel_id: v })); setPage(1); }} />
        <RefSelect catalog="warehouses" placeholder="Kho xuất" style={{ width: 150 }}
          onChange={(v) => { setFilters((f) => ({ ...f, warehouse_id: v })); setPage(1); }} />
        <Select mode="multiple" allowClear placeholder="Trạng thái" style={{ minWidth: 200 }} options={statusOptions}
          onChange={(v: string[]) => { setFilters((f) => ({ ...f, status: v.join(',') })); setPage(1); }} />
        <DatePicker.RangePicker format="DD/MM/YYYY" value={range} placeholder={['Từ ngày', 'Đến ngày']}
          onChange={(v) => { setRange(v?.[0] && v[1] ? [v[0], v[1]] : null); setPage(1); }} />
      </FilterBar>
      <DataTable<SoRow> tableKey="sales-orders"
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
          { title: 'Ngày đặt', dataIndex: 'order_date', width: 140, render: fmtDateTime },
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
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && (
              <Button loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values })).catch(() => undefined)}>
                Lưu nháp
              </Button>
            )}
            {editable && can('sales.order.confirm') && (
              <Button type="primary" loading={save.isPending}
                onClick={() => form.validateFields().then((values) => save.mutate({ values, then: 'confirm' })).catch(() => undefined)}>
                Lưu & xác nhận
              </Button>
            )}
            {id && status === 'PENDING_APPROVAL' && can('sales.order.approve') && (
              <>
                <Popconfirm title="Duyệt đơn (theo dữ liệu đã lưu) và giữ hàng?" okText="Duyệt" cancelText="Không"
                  onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/approve` })}>
                  <Button type="primary">Duyệt</Button>
                </Popconfirm>
                <Button onClick={() => act.mutate({ path: `/sales-orders/${id}/reject` })}>Từ chối</Button>
              </>
            )}
            {id && status === 'CONFIRMED' && can('sales.order.update') && (
              <Popconfirm title="Mở lại đơn về Nháp để sửa? Hàng đang giữ sẽ được nhả." okText="Mở lại" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/reopen` })}>
                <Button>Mở lại để sửa</Button>
              </Popconfirm>
            )}
            {detail && (status === 'CONFIRMED' || failedReturned) && canShip && (
              <Button type="primary" onClick={() => setShipping(detail)}>{failedReturned ? 'Xuất kho lại' : 'Xuất kho'}</Button>
            )}
            {id && (status === 'SHIPPED' || (status === 'DELIVERY_FAILED' && shipped)) && can('sales.order.ship') && (
              <Button onClick={() => openModal('handover')}>{status === 'SHIPPED' ? 'Bàn giao ĐVVC' : 'Giao lại'}</Button>
            )}
            {id && (status === 'SHIPPED' || status === 'IN_TRANSIT') && can('sales.order.deliver') && (
              <Popconfirm title="Xác nhận khách đã nhận hàng? Công nợ phải thu sẽ được ghi." okText="Đã giao" cancelText="Không"
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/deliver` })}>
                <Button type="primary">Đã giao</Button>
              </Popconfirm>
            )}
            {id && status === 'IN_TRANSIT' && can('sales.order.ship') && (
              <Popconfirm title="Ghi nhận giao thất bại?" okText="Giao thất bại" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => act.mutateAsync({ path: `/sales-orders/${id}/fail` })}>
                <Button danger>Giao thất bại</Button>
              </Popconfirm>
            )}
            {id && status === 'DELIVERY_FAILED' && shipped && can('inventory.receipt.create') && (
              <Button onClick={() => openModal('return')}>Nhập hoàn kho</Button>
            )}
            {canCollect && <Button onClick={() => openModal('collect')}>Thu tiền</Button>}
            {id && delivered && can('sales.return.create') && (
              <Button onClick={() => navigate(`/sales/returns?origin=${id}`)}>Trả hàng</Button>
            )}
            {id && delivered && can('sales.return.create') && (
              <Button onClick={() => navigate(`/sales/exchanges?origin=${id}`)}>Đổi hàng</Button>
            )}
            {id && (['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'].includes(status ?? '') || failedReturned) && can('sales.order.cancel') && (
              <Button danger onClick={() => openModal('cancel')}>Huỷ đơn</Button>
            )}
            {detail && can('sales.order.print') && (
              <Dropdown menu={{
                items: [{ key: 'A4', label: 'Đơn hàng (A4)' }, { key: 'A5', label: 'Phiếu giao (A5)' }, { key: 'K80', label: 'Bill K80' }],
                onClick: ({ key }) => printOrder(detail, key as 'A4' | 'A5' | 'K80'),
              }}>
                <Button icon={<Printer />}>In</Button>
              </Dropdown>
            )}
          </Space>
        )}
      >
        {detail?.approval_reasons && ['PENDING_APPROVAL', 'DRAFT'].includes(detail.status) && detail.approval_status !== 'NONE' && (
          <Alert type={detail.approval_status === 'REJECTED' ? 'error' : 'warning'} showIcon style={{ marginBottom: 12 }}
            message={detail.approval_status === 'REJECTED' ? 'Đơn bị từ chối duyệt' : 'Đơn cần duyệt vì:'}
            description={<ul style={{ margin: 0 }}>{detail.approval_reasons.map((r) => <li key={r.rule}>{r.message}</li>)}</ul>} />
        )}
        {detail && !editable ? (
          <>
            <Descriptions size="small" column={3} bordered style={{ marginBottom: 12 }}>
              <Descriptions.Item label="Khách hàng">
                <a onClick={() => setViewPartner(detail.customer_id)}>{detail.customer_name}</a>
              </Descriptions.Item>
              <Descriptions.Item label="Kênh bán">{detail.channel_name}</Descriptions.Item>
              <Descriptions.Item label="Kho xuất">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Ngày đặt">{fmtDateTime(detail.order_date)}</Descriptions.Item>
              <Descriptions.Item label="Giao dự kiến">{fmtDate(detail.expected_delivery_date)}</Descriptions.Item>
              <Descriptions.Item label="NV phụ trách">{detail.salesperson_name}</Descriptions.Item>
              <Descriptions.Item label="Người nhận">{detail.receiver_name} — {detail.shipping_phone}</Descriptions.Item>
              <Descriptions.Item label="Địa chỉ giao" span={2}>{detail.shipping_address}</Descriptions.Item>
              <Descriptions.Item label="Bên thu tiền">
                <LookupTag type="COLLECTION_METHOD" code={detail.collection_method} /> {detail.receivable_partner_name}
                {detail.collection_method === 'COD' && ` · COD ${fmtNumber(detail.cod_amount)}`}
              </Descriptions.Item>
              <Descriptions.Item label="Vận chuyển">{detail.carrier_name} {detail.tracking_no}</Descriptions.Item>
              <Descriptions.Item label="Thanh toán">
                <LookupTag type="PAYMENT_STATUS" code={detail.payment_status} /> Đã thu {fmtNumber(detail.paid_amount)}
                {returned > 0 && ` · hàng trả lại ${fmtNumber(returned)}`}
                {exchangeCredit > 0 && ` · hàng đổi cấn trừ ${fmtNumber(exchangeCredit)}`}
                {remaining > 0 && detail.status !== 'CANCELLED' && ` · còn ${fmtNumber(remaining)}`}
                {detail.due_date && ` · hạn ${fmtDate(detail.due_date)}`}
              </Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={2}>{detail.note}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú nội bộ">{detail.internal_note}</Descriptions.Item>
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
                      rowKey="id" size="small" pagination={false} dataSource={detail.lines}
                      columns={[
                        { title: 'SKU', dataIndex: 'sku', width: 140 },
                        { title: 'Tên', dataIndex: 'variant_name' },
                        { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
                        { title: 'SL', dataIndex: 'qty', width: 70, align: 'right', render: fmtNumber },
                        { title: 'Đã xuất', dataIndex: 'shipped_qty', width: 80, align: 'right', render: fmtNumber },
                        { title: 'Đơn giá', dataIndex: 'unit_price', width: 110, align: 'right', render: fmtNumber },
                        { title: 'Chiết khấu', key: 'disc', width: 110, align: 'right',
                          render: (_, r) => fmtNumber(Number(r.discount_amount) + Number(r.order_discount_alloc)) },
                        { title: 'VAT', dataIndex: 'tax_amount', width: 90, align: 'right', render: fmtNumber },
                        { title: 'Thành tiền', dataIndex: 'line_total', width: 120, align: 'right', render: fmtNumber },
                        ...(can('sales.order.view_cost')
                          ? [{ title: 'Giá vốn', dataIndex: 'cogs_amount', width: 110, align: 'right' as const, render: fmtNumber }] : []),
                      ]}
                    />
                    {detail.reservations.length > 0 && (
                      <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                        Đang giữ hàng: {detail.reservations.map((r) => {
                          const l = detail.lines.find((x) => x.id === r.line_id);
                          return `${l?.sku ?? ''} ${fmtNumber(r.qty)}${r.lot_no ? ` (lô ${r.lot_no}${r.exp_date ? `, HSD ${fmtDate(r.exp_date)}` : ''})` : ''}`;
                        }).join('; ')}
                      </Typography.Paragraph>
                    )}
                    <Typography.Paragraph style={{ textAlign: 'right', marginTop: 8 }}>
                      Tạm tính {fmtNumber(detail.subtotal)} · CK đơn {fmtNumber(detail.order_discount_amount)} · VAT {fmtNumber(detail.vat_amount)}
                      {' · '}Phí ship {fmtNumber(detail.shipping_fee)} · <b>Tổng {fmtNumber(detail.total_amount)}</b>
                      {can('sales.order.view_cost') && detail.cogs_amount != null && Number(detail.cogs_amount) > 0 && (
                        <> · Giá vốn {fmtNumber(detail.cogs_amount)}</>
                      )}
                      {Number(detail.direct_cost_amount) > 0 && <> · Chi phí đơn {fmtNumber(detail.direct_cost_amount)}</>}
                    </Typography.Paragraph>
                  </>
                ),
              },
              {
                key: 'payments', label: `Thanh toán (${detail.payments.length})`, children: (
                  <Table
                    rowKey={(r) => `${r.voucher_type}-${r.voucher_id}`} size="small" pagination={false} dataSource={detail.payments}
                    locale={{ emptyText: 'Chưa thu tiền' }}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'code', width: 130 },
                      { title: 'Loại', dataIndex: 'voucher_type', width: 120, render: (v) => ({ RECEIPT: 'Phiếu thu', PAYMENT: 'Phiếu chi hoàn', OFFSET: 'Cấn trừ trả trước' }[v as string]) },
                      { title: 'Ngày', dataIndex: 'posting_date', width: 110, render: fmtDate },
                      { title: 'Quỹ', dataIndex: 'cash_account_name' },
                      { title: 'Số tiền', dataIndex: 'amount', width: 130, align: 'right', render: fmtNumber },
                      { title: 'Trạng thái', dataIndex: 'status', width: 120,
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
                    rowKey="id" size="small" pagination={false} dataSource={detail.documents} locale={{ emptyText: 'Chưa xuất kho' }}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'code', width: 130 },
                      { title: 'Ngày', dataIndex: 'doc_date', width: 150, render: fmtDateTime },
                      { title: 'Giá trị', dataIndex: 'total_value', width: 130, align: 'right', render: fmtNumber },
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
                    rowKey="id" size="small" pagination={false} dataSource={detail.events}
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
              <Row gutter={[16, 0]}>
                <Col xs={24} md={8}>
                  <Form.Item name="customer_id" label="Khách hàng" rules={[{ required: true, message: 'Chọn khách hàng' }]}>
                    <RefSelect catalog="partners" params={{ kind: 'customer' }}
                      onChange={(v) => { form.setFieldValue('customer_id', v); pickCustomer(v as number | null); }} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="channel_id" label="Kênh bán" rules={[{ required: true, message: 'Chọn kênh' }]}>
                    <RefSelect catalog="sales-channels" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="warehouse_id" label="Kho xuất" rules={[{ required: true, message: 'Chọn kho' }]}>
                    <RefSelect catalog="warehouses" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="order_date" label="Ngày đặt">
                    <DatePicker showTime format="DD/MM/YYYY HH:mm" className="miho-full-width" allowClear={false} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={4}>
                  <Form.Item name="expected_delivery_date" label="Giao dự kiến">
                    <DatePicker format="DD/MM/YYYY" className="miho-full-width" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={8}>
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
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={12} md={6}><Form.Item name="receiver_name" label="Người nhận"><Input placeholder="Theo khách hàng" /></Form.Item></Col>
                <Col xs={24} sm={12} md={6}><Form.Item name="shipping_phone" label="SĐT liên hệ"><Input placeholder="Theo khách hàng" /></Form.Item></Col>
                <Col xs={24} md={12}><Form.Item name="shipping_address" label="Địa chỉ giao hàng"><Input placeholder="Theo khách hàng" /></Form.Item></Col>
                <Col xs={24} sm={12} md={6}>
                  <Form.Item name="collection_method" label="Bên thu tiền">
                    <Select options={(lookups?.COLLECTION_METHOD ?? []).map((v) => ({ value: v.code, label: v.name }))} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Form.Item name="carrier_id" label="Đơn vị vận chuyển"
                    rules={[{ required: method === 'COD', message: 'Đơn COD cần chọn ĐVVC' }]}>
                    <RefSelect catalog="shipping-carriers" />
                  </Form.Item>
                </Col>
                {method === 'COD' && (
                  <Col xs={24} sm={12} md={6}>
                    <Form.Item name="cod_amount" label="Tiền thu hộ (COD)" tooltip="Bỏ trống = tổng thanh toán">
                      <InputNumber<number> min={0} className="miho-full-width tabular-nums" {...money} />
                    </Form.Item>
                  </Col>
                )}
                <Col xs={24} sm={12} md={method === 'COD' ? 6 : 6}><Form.Item name="note" label="Ghi chú đơn (in phiếu giao)"><Input /></Form.Item></Col>
                <Col xs={24} sm={12} md={method === 'COD' ? 12 : 6}><Form.Item name="internal_note" label="Ghi chú nội bộ"><Input /></Form.Item></Col>
              </Row>
            </FormSection>

            <FormSection
              title="Chi tiết hàng hoá & thanh toán"
              description="Chọn sản phẩm, đơn vị tính, số lượng, chiết khấu và thuế GTGT"
              icon={<Package weight="duotone" />}
            >
              <Form.List name="lines">
              {(fields, { add, remove: del }) => (
                <>
                  {fields.map((f, i) => {
                    const v = variants[lines?.[f.name]?.variant_id as number];
                    const row = calc.rows[i];
                    const avail = detail?.lines[i]?.variant_id === lines?.[f.name]?.variant_id ? detail?.lines[i]?.available_qty : null;
                    return (
                      <Space key={f.key} wrap align="start" style={{ display: 'flex' }}>
                        <Form.Item name={[f.name, 'variant_id']} rules={[{ required: true, message: 'Chọn SKU' }]}
                          extra={avail != null && `Khả dụng tại kho: ${fmtNumber(avail)}`}>
                          <VariantSelect width={310} onPicked={(p) => {
                            remember([p]);
                            const unit = p.units?.find((u) => u.is_default_sale) ?? p.units?.find((u) => u.is_base);
                            form.setFieldValue(['lines', f.name, 'unit_id'], unit?.unit_id);
                            form.setFieldValue(['lines', f.name, 'tax_rate_id'], p.sale_tax_rate_id ?? undefined);
                            loadPrice(f.name);
                          }} />
                        </Form.Item>
                        <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                          <Select placeholder="ĐVT" style={{ width: 90 }} onChange={() => setTimeout(() => loadPrice(f.name))}
                            options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))} />
                        </Form.Item>
                        <Form.Item name={[f.name, 'qty']} rules={[{ required: true, message: 'Nhập SL' }]}>
                          <InputNumber<number> min={0} placeholder="SL" style={{ width: 80 }} />
                        </Form.Item>
                        <Form.Item name={[f.name, 'unit_price']}
                          tooltip={canOverride ? undefined : 'Giá theo bảng giá; cần quyền sửa giá để đổi'}>
                          <InputNumber<number> min={0} placeholder="Đơn giá" style={{ width: 130 }} disabled={!canOverride || !editable} {...money} />
                        </Form.Item>
                        <Space.Compact>
                          <Form.Item name={[f.name, 'discount_type']} noStyle>
                            <Select style={{ width: 55 }} options={DISCOUNT_TYPES} />
                          </Form.Item>
                          <Form.Item name={[f.name, 'discount_value']} noStyle>
                            <InputNumber<number> min={0} placeholder="CK dòng" style={{ width: 110 }} {...money} />
                          </Form.Item>
                        </Space.Compact>
                        <Form.Item name={[f.name, 'tax_rate_id']}>
                          <Select allowClear placeholder="Thuế suất" style={{ width: 110 }}
                            options={(taxRates ?? []).map((t) => ({ value: t.id, label: t.name ?? t.code }))} />
                        </Form.Item>
                        <Typography.Text style={{ display: 'inline-block', width: 120, textAlign: 'right', marginTop: 5 }}>
                          {fmtNumber(row ? row.net - row.alloc + row.tax : 0)}
                        </Typography.Text>
                        {editable && fields.length > 1 && <MinusCircle style={{ marginTop: 9 }} onClick={() => del(f.name)} />}
                      </Space>
                    );
                  })}
                  {editable && <Button type="dashed" icon={<Plus />} onClick={() => add({ discount_type: 'AMOUNT' })}>Thêm dòng</Button>}
                </>
              )}
            </Form.List>
            <Row justify="end" style={{ marginTop: 12 }}>
              <Col xs={24} md={12} lg={10}>
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Tạm tính">{fmtNumber(calc.subtotal)}</Descriptions.Item>
                  <Descriptions.Item label="Chiết khấu toàn đơn">
                    <Space.Compact>
                      <Form.Item name="order_discount_type" noStyle><Select style={{ width: 55 }} options={DISCOUNT_TYPES} /></Form.Item>
                      <Form.Item name="order_discount_value" noStyle><InputNumber<number> min={0} style={{ width: 140 }} {...money} /></Form.Item>
                    </Space.Compact>
                    {odType === 'PERCENT' && <Typography.Text type="secondary"> = {fmtNumber(calc.od)}</Typography.Text>}
                  </Descriptions.Item>
                  <Descriptions.Item label="Thuế GTGT">{fmtNumber(calc.tax)}</Descriptions.Item>
                  <Descriptions.Item label="Phí vận chuyển (thu khách)">
                    <Form.Item name="shipping_fee" noStyle><InputNumber<number> min={0} style={{ width: 195 }} {...money} /></Form.Item>
                  </Descriptions.Item>
                  <Descriptions.Item label="Tổng thanh toán"><b className="tabular-nums">{fmtNumber(calc.total)}</b></Descriptions.Item>
                </Descriptions>
              </Col>
            </Row>
            </FormSection>
          </Form>
        )}
      </CrudPopup>

      <ShipDrawer so={shipping} onClose={() => setShipping(null)}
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
                <InputNumber<number> min={0} style={{ width: '100%' }} {...money} />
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
                    <InputNumber<number> min={1} max={remaining} style={{ width: '100%' }} {...money} />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="doc_date" label="Ngày"><DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} allowClear={false} /></Form.Item>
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
