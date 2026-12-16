import { useState, type ReactNode } from 'react';
import { Button, Col, Descriptions, Row, Segmented, Space, Statistic, Table, Tabs, Tag, Typography } from 'antd';
import { CaretLeft, CaretRight, PencilSimple } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useCursorPaged, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { LookupTag, fmtDateTime, fmtNumber } from '@/components/common';
import CrudPopup from '@/components/ui/CrudPopup';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import UsageMeter from '@/components/ui/UsageMeter';
import { DOC_LABEL, agingLabels } from '@/pages/debts/DebtsPage';
import type { PartnerKind } from './PartnersPage';

/** Màn chi tiết KH / NCC / ĐVVC theo tab: thông tin, công nợ, tuổi nợ, lịch sử đơn / PO, đổi trả, thanh toán, nhật ký. */

interface Partner {
  id: number;
  code: string;
  name: string;
  is_customer: boolean;
  is_supplier: boolean;
  is_carrier: boolean;
  is_marketplace: boolean;
  customer_type_id: number | null;
  supplier_group_id: number | null;
  phone: string | null;
  email: string | null;
  tax_code: string | null;
  address: string | null;
  owner_name: string | null;
  price_list_name: string | null;
  credit_limit: string | null;
  payment_term_days: number;
  supplier_payment_term_days: number;
  bank_account_no: string | null;
  bank_name: string | null;
  note: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  tag_ids: number[];
  created_at: string;
}

interface DebtSummary {
  balance: string;
  open_due: string;
  open_advance: string;
  overdue: string;
  aging: string[];
}

interface DebtEntry {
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

interface OrderStats { order_count: number; done_count: number; total: string; last_order: string | null }

type Side = 'AR' | 'AP';

const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const emptyCell = (v: ReactNode) => (v !== null && v !== undefined && v !== '' ? v : <span className="miho-empty-cell">—</span>);
const amount = (v: string) => (Number(v) ? fmtNumber(v) : '');
const VOUCHER_TYPE: Record<string, string> = { RECEIPT: 'Phiếu thu', PAYMENT: 'Phiếu chi', TRANSFER: 'Chuyển quỹ' };
const VOUCHER_STATUS: Record<string, [string, string]> = {
  DRAFT: ['default', 'Nháp'], POSTED: ['green', 'Đã ghi sổ'], CANCELLED: ['red', 'Đã huỷ'],
};
const RETURN_STATUS: Record<string, [string, string]> = {
  DRAFT: ['default', 'Nháp'], CONFIRMED: ['blue', 'Đã xác nhận'], COMPLETED: ['green', 'Hoàn tất'], CANCELLED: ['red', 'Đã huỷ'],
};
const ACTIONS: Record<string, string> = { CREATE: 'Thêm', UPDATE: 'Sửa', DELETE: 'Xoá' };

export default function PartnerDetail({ kind, id, onClose, onEdit }: {
  kind: PartnerKind;
  id: number | null;
  onClose: () => void;
  onEdit?: (id: number) => void;
}) {
  const { can } = useAuth();
  const partner = useQuery({
    queryKey: ['partner', kind, id],
    enabled: id !== null,
    queryFn: async () => (await api.get<Partner>(`/partners/${id}`, { params: { kind } })).data,
  });
  const p = partner.data;
  // Màn NCC xem công nợ phải trả; màn KH / ĐVVC & sàn xem công nợ phải thu.
  const side: Side = kind === 'supplier' ? 'AP' : 'AR';
  const debtPerm = side === 'AR' ? 'debt.receivable.view' : 'debt.payable.view';

  const tabs = p ? [
    { key: 'info', label: 'Thông tin', children: <InfoTab p={p} /> },
    ...(can(debtPerm) ? [
      { key: 'debt', label: side === 'AR' ? 'Công nợ' : 'Công nợ phải trả', children: <DebtTab p={p} side={side} /> },
      { key: 'aging', label: side === 'AR' ? 'Tuổi nợ' : 'Tuổi nợ phải trả', children: <AgingTab p={p} side={side} /> },
    ] : []),
    ...(kind === 'customer' && can('sales.order.view')
      ? [{ key: 'orders', label: 'Lịch sử đặt hàng', children: <SalesTab p={p} kind={kind} /> }] : []),
    ...(kind === 'supplier' && can('purchase.order.view')
      ? [{ key: 'orders', label: 'Lịch sử PO / nhập hàng', children: <PurchaseTab p={p} kind={kind} /> }] : []),
    ...(kind === 'customer' && can('sales.return.view')
      ? [{ key: 'returns', label: 'Đổi trả', children: <ReturnsTab p={p} supplier={false} /> }] : []),
    ...(kind === 'supplier' && can('purchase.return.view')
      ? [{ key: 'returns', label: 'Trả hàng NCC', children: <ReturnsTab p={p} supplier /> }] : []),
    ...(can('cash.voucher.view') ? [{ key: 'payments', label: 'Thanh toán', children: <PaymentsTab p={p} /> }] : []),
    ...(can('monitor.activity.view') ? [{ key: 'log', label: 'Nhật ký', children: <LogTab p={p} /> }] : []),
  ] : [];

  return (
    <CrudPopup
      open={id !== null}
      variant="wide"
      desktopMode="drawer"
      width={1100}
      onClose={onClose}
      loading={partner.isLoading}
      title={p ? <Space>{p.code} — {p.name}{p.status === 'INACTIVE' && <Tag>Ngưng</Tag>}</Space> : 'Chi tiết đối tác'}
      extra={(
        <>
          <Button onClick={onClose}>Đóng</Button>
          {p && onEdit && <Button type="primary" icon={<PencilSimple size={16} />} onClick={() => onEdit(p.id)}>Sửa</Button>}
        </>
      )}
    >
      {p && <Tabs items={tabs} destroyInactiveTabPane />}
    </CrudPopup>
  );
}

function InfoTab({ p }: { p: Partner }) {
  const bankInfo = [p.bank_account_no, p.bank_name].filter(Boolean).join(' — ');
  return (
    <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }} className="miho-descriptions-compact">
      <Descriptions.Item label="Mã">{p.code}</Descriptions.Item>
      <Descriptions.Item label="Tên">{p.name}</Descriptions.Item>
      <Descriptions.Item label="Điện thoại">{emptyCell(p.phone)}</Descriptions.Item>
      <Descriptions.Item label="Email">{emptyCell(p.email)}</Descriptions.Item>
      <Descriptions.Item label="Mã số thuế">{emptyCell(p.tax_code)}</Descriptions.Item>
      <Descriptions.Item label="Vai trò">
        {p.is_customer && <Tag>Khách hàng</Tag>}{p.is_supplier && <Tag>Nhà cung cấp</Tag>}
        {p.is_carrier && <Tag>ĐVVC thu hộ COD</Tag>}{p.is_marketplace && <Tag>Sàn thu hộ</Tag>}
      </Descriptions.Item>
      <Descriptions.Item label="Địa chỉ" span={2}>{emptyCell(p.address)}</Descriptions.Item>
      {p.is_customer && (
        <>
          <Descriptions.Item label="Loại khách hàng">
            {p.customer_type_id ? <LookupTag type="CUSTOMER_TYPE" id={p.customer_type_id} /> : emptyCell(null)}
          </Descriptions.Item>
          <Descriptions.Item label="NV phụ trách">{emptyCell(p.owner_name)}</Descriptions.Item>
          <Descriptions.Item label="Bảng giá riêng">{emptyCell(p.price_list_name)}</Descriptions.Item>
          <Descriptions.Item label="Hạn mức nợ / số ngày nợ">
            <span className="tabular-nums">
              {p.credit_limit == null ? 'Không giới hạn' : fmtNumber(p.credit_limit)} / {p.payment_term_days} ngày
            </span>
          </Descriptions.Item>
        </>
      )}
      {p.is_supplier && (
        <>
          <Descriptions.Item label="Nhóm NCC">
            {p.supplier_group_id ? <LookupTag type="SUPPLIER_GROUP" id={p.supplier_group_id} /> : emptyCell(null)}
          </Descriptions.Item>
          <Descriptions.Item label="Số ngày được nợ NCC">{p.supplier_payment_term_days} ngày</Descriptions.Item>
          <Descriptions.Item label="Tài khoản ngân hàng" span={2}>
            {emptyCell(bankInfo)}
          </Descriptions.Item>
        </>
      )}
      <Descriptions.Item label="Nhãn">
        {p.tag_ids.length > 0 ? p.tag_ids.map((t) => <LookupTag key={t} type="PARTNER_TAG" id={t} />) : emptyCell(null)}
      </Descriptions.Item>
      <Descriptions.Item label="Ngày tạo">{fmtDateTime(p.created_at)}</Descriptions.Item>
      <Descriptions.Item label="Ghi chú" span={2}>{emptyCell(p.note)}</Descriptions.Item>
    </Descriptions>
  );
}

/** Số dư, quá hạn, nhóm tuổi nợ của một đối tác (tổng hợp công nợ lọc theo đối tác). */
function useDebtSummary(partnerId: number, side: Side) {
  return useQuery({
    queryKey: ['debt-summary', side, 'partner', partnerId],
    queryFn: async () => {
      const d = (await api.get<{ page: { items: DebtSummary[] }; aging_bounds: number[] }>('/debts/summary', {
        params: { side, partner_id: partnerId, page_size: 1 },
      })).data;
      return { row: d.page.items[0] as DebtSummary | undefined, bounds: d.aging_bounds };
    },
  });
}

function DebtTab({ p, side }: { p: Partner; side: Side }) {
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null]>([null, null]);
  const summary = useDebtSummary(p.id, side);
  const ledger = useCursorPaged<DebtEntry, { opening: string; increase: string; decrease: string; closing: string }>('/debts/ledger', {
    side, partner_id: p.id, from: range[0]?.format('YYYY-MM-DD'), to: range[1]?.format('YYYY-MM-DD'), page_size: 100,
  }, { cursorParam: 'after' });
  const s = summary.data?.row;
  const balance = Number(s?.balance ?? 0);
  const overdue = Number(s?.overdue ?? 0);
  const inTerm = Math.max(0, balance - overdue);
  const creditLimit = p.credit_limit != null ? Number(p.credit_limit) : 0;
  const l = ledger.data;
  return (
    <>
      {side === 'AR' && creditLimit > 0 && (
        <UsageMeter
          title="Mức sử dụng hạn mức công nợ"
          limit={creditLimit}
          formatValue={(v) => `${fmtNumber(v)} ₫`}
          segments={[
            { key: 'in-term', label: 'Nợ trong hạn', value: inTerm, color: 'var(--color-triadic-azure)' },
            { key: 'overdue', label: 'Nợ quá hạn', value: overdue, color: 'var(--color-danger)' },
          ]}
        />
      )}
      <Row gutter={16} className="miho-mb-4">
        <Col span={6}><Statistic title={side === 'AR' ? 'Dư nợ hiện tại' : 'Còn nợ NCC'} value={fmtNumber(balance)} loading={summary.isLoading} /></Col>
        <Col span={6}>
          <Statistic title="Quá hạn" value={fmtNumber(s?.overdue ?? 0)} loading={summary.isLoading}
            className={Number(s?.overdue) > 0 ? 'miho-stat-danger' : undefined} />
        </Col>
        <Col span={6}><Statistic title={side === 'AR' ? 'Khách trả trước' : 'Đã trả trước'} value={fmtNumber(s?.open_advance ?? 0)} loading={summary.isLoading} /></Col>
        {side === 'AR' && (
          <Col span={6}>
            <Statistic title="Hạn mức còn lại" loading={summary.isLoading}
              value={p.credit_limit == null ? 'Không giới hạn' : fmtNumber(Number(p.credit_limit) - balance)}
              className={p.credit_limit != null && Number(p.credit_limit) < balance ? 'miho-stat-danger' : undefined} />
          </Col>
        )}
      </Row>
      <Space className="miho-mb-3" wrap>
        <ResponsiveRangePicker allowClear value={range} onChange={(r) => setRange(r ? [r[0], r[1]] : [null, null])} />
      </Space>
      {l && (
        <Descriptions size="small" bordered column={4} className="miho-mb-3">
          <Descriptions.Item label="Đầu kỳ">{fmtNumber(l.opening)}</Descriptions.Item>
          <Descriptions.Item label="Phát sinh tăng">{fmtNumber(l.increase)}</Descriptions.Item>
          <Descriptions.Item label="Phát sinh giảm">{fmtNumber(l.decrease)}</Descriptions.Item>
          <Descriptions.Item label="Cuối kỳ"><b>{fmtNumber(l.closing)}</b></Descriptions.Item>
        </Descriptions>
      )}
      <Table<DebtEntry>
        rowKey="id" size="small" loading={ledger.isFetching} dataSource={l?.items} pagination={false}
        footer={() => <Pager q={ledger} size={100} />}
        columns={[
          { title: 'Ngày', dataIndex: 'doc_date', width: 100, render: fmtDate },
          { title: 'Chứng từ', dataIndex: 'doc_code', width: 130 },
          { title: 'Loại', dataIndex: 'doc_type', width: 130, render: (v) => DOC_LABEL[v] ?? v },
          { title: 'Diễn giải', dataIndex: 'description' },
          { title: 'Hạn', dataIndex: 'due_date', width: 100, render: fmtDate },
          { title: 'Nợ', dataIndex: 'debit', width: 120, align: 'right', render: amount },
          { title: 'Có', dataIndex: 'credit', width: 120, align: 'right', render: amount },
          { title: 'Còn mở', dataIndex: 'open_amount', width: 110, align: 'right', render: amount },
          { title: 'Số dư', dataIndex: 'balance', width: 130, align: 'right', render: fmtNumber },
        ]}
      />
    </>
  );
}

function AgingTab({ p, side }: { p: Partner; side: Side }) {
  const summary = useDebtSummary(p.id, side);
  // Khoản tăng nợ còn mở: phải thu ở bên Nợ, phải trả ở bên Có.
  const open = useQuery({
    queryKey: ['debt-open-items', side, p.id],
    queryFn: async () => (await api.get<{ items: DebtEntry[] }>('/debts/open-items', {
      params: { side, partner_id: p.id, kind: side === 'AR' ? 'debit' : 'credit' },
    })).data.items,
  });
  const bounds = summary.data?.bounds ?? [0, 30, 60, 90];
  const labels = agingLabels(bounds);
  const today = dayjs().startOf('day');
  const overdueDays = (r: DebtEntry) => today.diff(dayjs(r.due_date ?? r.doc_date), 'day');
  const bucket = (days: number) => {
    if (days <= bounds[0]) return 0;
    const i = bounds.slice(1).findIndex((b) => days <= b);
    return i < 0 ? bounds.length : i + 1;
  };
  return (
    <>
      <Descriptions size="small" bordered column={labels.length} layout="vertical" className="miho-mb-3">
        {labels.map((label, i) => (
          <Descriptions.Item key={label} label={label}>{fmtNumber(summary.data?.row?.aging[i] ?? 0)}</Descriptions.Item>
        ))}
      </Descriptions>
      <Table<DebtEntry>
        rowKey="id" size="small" loading={open.isFetching} dataSource={open.data} pagination={false}
        locale={{ emptyText: 'Không còn khoản nợ mở' }}
        columns={[
          { title: 'Chứng từ', dataIndex: 'doc_code', width: 130 },
          { title: 'Loại', dataIndex: 'doc_type', width: 130, render: (v) => DOC_LABEL[v] ?? v },
          { title: 'Ngày', dataIndex: 'doc_date', width: 100, render: fmtDate },
          { title: 'Hạn', dataIndex: 'due_date', width: 100, render: fmtDate },
          { title: 'Diễn giải', dataIndex: 'description' },
          { title: 'Còn mở', dataIndex: 'open_amount', width: 130, align: 'right', render: fmtNumber },
          { title: 'Quá hạn (ngày)', key: 'days', width: 120, align: 'right', render: (_, r) => {
            const d = overdueDays(r);
            return d > 0 ? <Typography.Text type="danger">{d}</Typography.Text> : '';
          } },
          { title: 'Nhóm tuổi', key: 'bucket', width: 150, render: (_, r) => labels[bucket(overdueDays(r))] },
        ]}
      />
    </>
  );
}

function useStats(p: Partner, kind: PartnerKind) {
  return useQuery({
    queryKey: ['partner-stats', kind, p.id],
    queryFn: async () => (await api.get<{ sales: OrderStats | null; purchase: OrderStats | null }>(
      `/partners/${p.id}/stats`, { params: { kind } },
    )).data,
  });
}

function SalesTab({ p, kind }: { p: Partner; kind: PartnerKind }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const stats = useStats(p, kind);
  const s = stats.data?.sales;
  const list = usePaged<{
    id: number; code: string; order_date: string; channel_name: string; warehouse_name: string; salesperson_name: string | null;
    status: string; payment_status: string; total_amount: string; paid_amount: string;
  }>('/sales-orders', { customer_id: p.id, page, page_size: 20 });
  return (
    <>
      <Row gutter={16} className="miho-mb-4">
        <Col span={6}><Statistic title="Số đơn (trừ nháp, huỷ)" value={s?.order_count ?? 0} loading={stats.isLoading} /></Col>
        <Col span={6}><Statistic title="Tổng mua (đơn đã giao)" value={fmtNumber(s?.total ?? 0)} loading={stats.isLoading} /></Col>
        <Col span={6}>
          <Statistic title="Giá trị TB / đơn đã giao" loading={stats.isLoading}
            value={s?.done_count ? fmtNumber(Math.round(Number(s.total) / s.done_count)) : '—'} />
        </Col>
        <Col span={6}><Statistic title="Lần mua gần nhất" value={s?.last_order ? fmtDate(s.last_order) : '—'} loading={stats.isLoading} /></Col>
      </Row>
      <Table
        rowKey="id" size="small" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        columns={[
          { title: 'Mã đơn', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => navigate(`/sales/orders?open=${r.id}`)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'order_date', width: 140, render: fmtDateTime },
          { title: 'Kênh', dataIndex: 'channel_name', width: 120 },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 120 },
          { title: 'NV bán', dataIndex: 'salesperson_name', width: 140 },
          { title: 'Trạng thái', dataIndex: 'status', width: 140, render: (v) => <LookupTag type="ORDER_STATUS" code={v} /> },
          { title: 'Thanh toán', dataIndex: 'payment_status', width: 130, render: (v) => <LookupTag type="PAYMENT_STATUS" code={v} /> },
          { title: 'Tổng tiền', dataIndex: 'total_amount', width: 120, align: 'right', render: fmtNumber },
          { title: 'Đã thu', dataIndex: 'paid_amount', width: 120, align: 'right', render: fmtNumber },
        ]}
      />
    </>
  );
}

function PurchaseTab({ p, kind }: { p: Partner; kind: PartnerKind }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const stats = useStats(p, kind);
  const s = stats.data?.purchase;
  const list = usePaged<{
    id: number; code: string; order_date: string; expected_date: string | null; warehouse_name: string; buyer_name: string | null;
    status: string; total_amount: string; ordered_qty: string | null; received_qty: string | null;
  }>('/purchase-orders', { supplier_id: p.id, page, page_size: 20 });
  return (
    <>
      <Row gutter={16} className="miho-mb-4">
        <Col span={8}><Statistic title="Số PO (trừ nháp, huỷ)" value={s?.order_count ?? 0} loading={stats.isLoading} /></Col>
        <Col span={8}><Statistic title="Tổng giá trị PO" value={fmtNumber(s?.total ?? 0)} loading={stats.isLoading} /></Col>
        <Col span={8}><Statistic title="Lần đặt gần nhất" value={s?.last_order ? fmtDate(s.last_order) : '—'} loading={stats.isLoading} /></Col>
      </Row>
      <Table
        rowKey="id" size="small" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        columns={[
          { title: 'Mã PO', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => navigate(`/purchase/orders?open=${r.id}`)}>{c}</a> },
          { title: 'Ngày đặt', dataIndex: 'order_date', width: 100, render: fmtDate },
          { title: 'Dự kiến về', dataIndex: 'expected_date', width: 100, render: fmtDate },
          { title: 'Kho nhận', dataIndex: 'warehouse_name', width: 130 },
          { title: 'Người mua', dataIndex: 'buyer_name', width: 140 },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (v) => <LookupTag type="PO_STATUS" code={v} /> },
          { title: 'Đã nhận / đặt', key: 'qty', width: 130, align: 'right',
            render: (_, r) => `${fmtNumber(r.received_qty ?? 0)} / ${fmtNumber(r.ordered_qty ?? 0)}` },
          { title: 'Tổng tiền', dataIndex: 'total_amount', width: 120, align: 'right', render: fmtNumber },
        ]}
      />
    </>
  );
}

function ReturnsTab({ p, supplier }: { p: Partner; supplier: boolean }) {
  const navigate = useNavigate();
  const [type, setType] = useState(supplier ? 'SUPPLIER_RETURN' : 'CUSTOMER_RETURN');
  const [page, setPage] = useState(1);
  const list = usePaged<{
    id: number; code: string; return_date: string; origin_code: string | null; warehouse_name: string; status: string;
    return_amount: string; new_goods_amount: string; difference_amount: string; exchange_order_code: string | null;
  }>('/returns', { return_type: type, partner_id: p.id, page, page_size: 20 });
  const path = { CUSTOMER_RETURN: '/sales/returns', EXCHANGE: '/sales/exchanges', SUPPLIER_RETURN: '/purchase/returns' }[type];
  return (
    <>
      {!supplier && (
        <Segmented className="miho-mb-3" value={type} onChange={(v) => { setType(v as string); setPage(1); }}
          options={[{ value: 'CUSTOMER_RETURN', label: 'Khách trả hàng' }, { value: 'EXCHANGE', label: 'Khách đổi hàng' }]} />
      )}
      <Table
        rowKey="id" size="small" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => navigate(`${path}?open=${r.id}`)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'return_date', width: 100, render: fmtDate },
          { title: supplier ? 'Phiếu nhập gốc' : 'Đơn gốc', dataIndex: 'origin_code', width: 130 },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 130 },
          { title: 'Trạng thái', dataIndex: 'status', width: 120,
            render: (v) => <Tag color={RETURN_STATUS[v]?.[0]}>{RETURN_STATUS[v]?.[1] ?? v}</Tag> },
          { title: 'Giá trị hàng trả', dataIndex: 'return_amount', width: 130, align: 'right', render: fmtNumber },
          ...(type === 'EXCHANGE' ? [
            { title: 'Hàng giao mới', dataIndex: 'new_goods_amount', width: 120, align: 'right' as const, render: fmtNumber },
            { title: 'Chênh lệch', dataIndex: 'difference_amount', width: 120, align: 'right' as const, render: fmtNumber },
            { title: 'Đơn giao đổi', dataIndex: 'exchange_order_code', width: 130 },
          ] : []),
        ]}
      />
    </>
  );
}

function PaymentsTab({ p }: { p: Partner }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const list = usePaged<{
    id: number; code: string; voucher_type: string; posting_date: string; cash_account_name: string; reason: string;
    amount: string; status: string;
  }>('/cash-vouchers', { partner_id: p.id, page, page_size: 20 });
  return (
    <Table
      rowKey="id" size="small" loading={list.isFetching} dataSource={list.data?.items}
      pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
      columns={[
        { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => navigate(`/cash/vouchers?open=${r.id}`)}>{c}</a> },
        { title: 'Loại', dataIndex: 'voucher_type', width: 100, render: (v) => VOUCHER_TYPE[v] ?? v },
        { title: 'Ngày', dataIndex: 'posting_date', width: 100, render: fmtDate },
        { title: 'Quỹ', dataIndex: 'cash_account_name', width: 160 },
        { title: 'Lý do', dataIndex: 'reason' },
        { title: 'Số tiền', dataIndex: 'amount', width: 130, align: 'right', render: fmtNumber },
        { title: 'Trạng thái', dataIndex: 'status', width: 110,
          render: (v) => <Tag color={VOUCHER_STATUS[v]?.[0]}>{VOUCHER_STATUS[v]?.[1] ?? v}</Tag> },
      ]}
    />
  );
}

function LogTab({ p }: { p: Partner }) {
  const log = useCursorPaged<{
    id: number; full_name: string | null; username: string | null; action: string; created_at: string;
    before_data: Record<string, unknown> | null; after_data: Record<string, unknown> | null;
  }>('/monitor/activity', { entity_type: 'partner', entity_id: p.id, page_size: 50 });
  return (
    <Table
      rowKey="id" size="small" loading={log.isFetching} dataSource={log.data?.items} pagination={false}
      footer={() => <Pager q={log} size={50} />}
      columns={[
        { title: 'Thời gian', dataIndex: 'created_at', width: 140, render: fmtDateTime },
        { title: 'Người thao tác', key: 'user', width: 180, render: (_, r) => r.full_name ?? r.username },
        { title: 'Thao tác', dataIndex: 'action', width: 90, render: (a) => ACTIONS[a] ?? a },
        { title: 'Trường thay đổi', key: 'fields', render: (_, r) => {
          if (!r.before_data || !r.after_data) return '';
          const b = r.before_data;
          const a = r.after_data;
          return Object.keys(a).filter((k) => k !== 'version' && JSON.stringify(a[k]) !== JSON.stringify(b[k])).join(', ');
        } },
      ]}
    />
  );
}

function Pager({ q, size }: { q: { pageNo: number; prev?: () => void; next?: () => void; isFetching: boolean }; size: number }) {
  return (
    <Space className="miho-flex-end-full">
      <Typography.Text type="secondary">Trang {q.pageNo} ({size} dòng / trang)</Typography.Text>
      <Button icon={<CaretLeft />} disabled={!q.prev || q.isFetching} onClick={q.prev}>Trước</Button>
      <Button disabled={!q.next || q.isFetching} onClick={q.next}>Sau <CaretRight /></Button>
    </Space>
  );
}
