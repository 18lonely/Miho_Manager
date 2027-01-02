import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Popconfirm, Radio, Row, Select, Space, Tag,
  Tooltip, Typography,
} from 'antd';
import { Package, Plus, Trash, WarningCircle } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, RefSelect, SELECT_SUFFIX_ICON, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import SalesOrderPickerPopup, { SalesOrderPickerTrigger, type SalesOrderPickerItem, type SalesOrderSummary } from '@/components/SalesOrderPickerPopup';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';
import { useIsMobile } from '@/theme';

type Kind = 'customer' | 'exchange' | 'supplier';
type Status = 'DRAFT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';

interface ReturnRow {
  id: number;
  code: string;
  partner_name: string;
  origin_id: number;
  origin_code: string | null;
  warehouse_name: string;
  return_date: string;
  status: Status;
  settlement: 'REFUND' | 'DEBT_OFFSET' | null;
  return_amount: string;
  /** Khách đổi hàng: tổng hàng giao mới, chênh lệch (> 0 khách trả thêm), đơn giao đổi. */
  new_goods_amount: string;
  difference_amount: string;
  exchange_order_code: string | null;
  exchange_order_status: string | null;
  note: string | null;
  created_by_name: string | null;
}

interface ReturnLine {
  id: number;
  /** IN: hàng nhận về; OUT: hàng xuất trả NCC / hàng giao mới của phiếu đổi (không có dòng gốc). */
  direction: 'IN' | 'OUT';
  origin_line_id: number | null;
  variant_id: number;
  unit_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  unit_name: string;
  qty: string;
  lot_id: number | null;
  lot_no: string | null;
  serial_nos: string[] | null;
  item_condition: 'GOOD' | 'DEFECTIVE';
  unit_price: string;
  discount_alloc: string;
  tax_amount: string;
  line_total: string;
}

interface ReturnDetail extends ReturnRow {
  return_type: string;
  partner_id: number;
  warehouse_id: number;
  reason_id: number | null;
  refund_cash_account_id: number | null;
  refund_voucher_id: number | null;
  refund_voucher_code: string | null;
  stock_document_id: number | null;
  stock_document_code: string | null;
  exchange_order_id: number | null;
  completed_at: string | null;
  created_at: string;
  version: number;
  lines: ReturnLine[];
}

interface OriginLine {
  id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  stock_status: 'GOOD' | 'DEFECTIVE';
  unit_name: string;
  factor: string;
  qty: string;
  lot_no: string | null;
  unit_price: string;
  line_total: string;
  returned_qty: string;
  returnable: string;
  lots: [number, string, string][];
  serials: string[];
}

interface Origin {
  partner_id: number;
  partner_name: string;
  warehouse_id: number;
  code: string;
  lines: OriginLine[];
}

const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

/** Dòng đang nhập trên form: id dòng gốc → SL, tình trạng, lô, serial. */
type Picks = Record<number, { qty: number | null; item_condition: 'GOOD' | 'DEFECTIVE'; lot_id?: number; serial_nos: string[] }>;

const CONDITION_OPTIONS: { value: 'GOOD' | 'DEFECTIVE'; label: string }[] = [
  { value: 'GOOD', label: 'Tốt' },
  { value: 'DEFECTIVE', label: 'Lỗi' },
];

const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  CONFIRMED: <Tag color="blue">Đã xác nhận</Tag>,
  COMPLETED: <Tag color="green">Hoàn tất</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

const TEXT = {
  customer: {
    type: 'CUSTOMER_RETURN', perm: 'sales.return', title: 'Khách trả hàng', partner: 'Khách hàng', origin: 'Đơn bán gốc',
    complete: 'Nhập hàng & hoàn tất', completeHint: 'Nhập hàng trả về kho (giá vốn = giá vốn lúc xuất), ghi giảm công nợ / hoàn tiền và bút toán hàng bán bị trả lại.',
    settlement: { DEBT_OFFSET: 'Trừ công nợ', REFUND: 'Hoàn tiền (lập phiếu chi)' }, condition: 'Tình trạng nhập lại',
    docPath: '/inventory/receipts',
  },
  exchange: {
    type: 'EXCHANGE', perm: 'sales.return', title: 'Khách đổi hàng', partner: 'Khách hàng', origin: 'Đơn bán gốc',
    complete: 'Nhận hàng về & hoàn tất',
    completeHint: 'Nhập hàng khách đổi về kho (giá vốn = giá vốn lúc xuất), cấn trừ giá trị vào đơn giao đổi; phần dư hoàn tiền / trừ công nợ.',
    settlement: { DEBT_OFFSET: 'Trừ công nợ', REFUND: 'Hoàn tiền (lập phiếu chi)' }, condition: 'Tình trạng nhập lại',
    docPath: '/inventory/receipts',
  },
  supplier: {
    type: 'SUPPLIER_RETURN', perm: 'purchase.return', title: 'Trả hàng nhà cung cấp', partner: 'Nhà cung cấp', origin: 'Phiếu nhập gốc',
    complete: 'Xuất trả & hoàn tất', completeHint: 'Xuất hàng trả NCC theo giá nhập của lô / lớp nhập gốc, ghi giảm công nợ phải trả.',
    settlement: { DEBT_OFFSET: 'Trừ công nợ phải trả', REFUND: 'NCC hoàn tiền (lập phiếu thu sau)' }, condition: 'Lấy từ hàng',
    docPath: '/inventory/issues',
  },
} as const;

/** Chênh lệch của phiếu đổi: > 0 khách trả thêm, < 0 hoàn lại / giảm nợ. */
function diffText(v: string | number) {
  const n = Number(v);
  if (n > 0) return `Khách trả thêm ${fmtNumber(n)}`;
  if (n < 0) return `Hoàn lại / giảm nợ ${fmtNumber(-n)}`;
  return 'Ngang giá';
}

/** Ô chọn chứng từ gốc: phiếu nhập kho theo PO (tìm trên máy chủ). */
function OriginSelect({ kind, value, onChange }: { kind: Kind; value?: number; onChange?: (v: number) => void }) {
  const [q, setQ] = useState('');
  const { data, isFetching } = useQuery({
    queryKey: ['return-origins', kind, q],
    queryFn: async () => {
      if (kind !== 'supplier') {
        const r = await api.get<{ items: { id: number; code: string; customer_name: string; status: string }[] }>('/sales-orders', {
          params: { q: q || undefined, page_size: 30 },
        });
        return r.data.items.filter((o) => o.status === 'DELIVERED' || o.status === 'COMPLETED')
          .map((o) => ({ value: o.id, label: `${o.code} · ${o.customer_name}` }));
      }
      const r = await api.get<{ items: { id: number; code: string; partner_name: string | null; source_type: string; status: string; reversal_of_code: string | null }[] }>(
        '/stock-documents', { params: { kind: 'receipt', q: q || undefined, status: 'POSTED', page_size: 30 } });
      return r.data.items.filter((d) => d.source_type === 'PO' && !d.reversal_of_code)
        .map((d) => ({ value: d.id, label: `${d.code} · ${d.partner_name ?? ''}` }));
    },
  });
  return (
    <Select showSearch filterOption={false} onSearch={setQ} value={value} onChange={onChange} loading={isFetching}
      placeholder={kind !== 'supplier' ? 'Tìm đơn đã giao' : 'Tìm phiếu nhập theo PO'} options={data ?? []} className="miho-w-full" />
  );
}

export default function ReturnsPage({ kind }: { kind: Kind }) {
  const t = TEXT[kind];
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<ReturnDetail | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<SalesOrderSummary | null>(null);
  const [orderPickerOpen, setOrderPickerOpen] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const originId = Form.useWatch('origin_id', form) as number | undefined;
  const settlement = Form.useWatch('settlement', form) as string | undefined;
  const exchange = kind === 'exchange';
  const newLines = Form.useWatch('new_lines', form) as Record<string, number | undefined>[] | undefined;
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; available_qty?: string | null }>>({});
  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));
  const canOverride = can('sales.order.price_override');
  const isMobile = useIsMobile();
  const exchangeWarehouseId = origin?.warehouse_id ?? detail?.warehouse_id ?? null;

  const existingNewQuantities = useMemo(() => {
    const map: Record<number, number> = {};
    for (const l of newLines ?? []) {
      const vid = Number(l?.variant_id);
      if (vid) map[vid] = (map[vid] ?? 0) + Number(l?.qty ?? 0);
    }
    return map;
  }, [newLines]);

  const newLinesSummary = useMemo(() => {
    const rows = newLines ?? [];
    let totalQty = 0;
    let subtotal = 0;
    let overStockCount = 0;
    for (const l of rows) {
      const vid = Number(l?.variant_id);
      const qty = Number(l?.qty ?? 0);
      const price = Number(l?.unit_price ?? 0);
      totalQty += qty;
      subtotal += qty * price;
      const avail = variantMeta[vid]?.available_qty ?? null;
      if (avail != null && qty > Number(avail)) overStockCount += 1;
    }
    return { lineCount: rows.length, totalQty, subtotal, overStockCount };
  }, [newLines, variantMeta]);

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

  const exportParams = useMemo(() => ({ ...filters, return_type: t.type, conditions: condParam, sort }), [filters, t.type, condParam, sort]);
  const canExport = can(`${t.perm}.view`) && can(`${t.perm}.export`);
  const canCreate = can(`${t.perm}.create`);

  const list = usePaged<ReturnRow>('/returns', { ...filters, return_type: t.type, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/returns'] });
  const status = detail?.status;
  const editable = editing === 'new' ? can(`${t.perm}.create`) : status === 'DRAFT' && can(`${t.perm}.update`);

  const isSoldDefective = (l?: OriginLine) => kind !== 'supplier' && l?.stock_status === 'DEFECTIVE';

  const loadOrigin = async (id: number, d?: ReturnDetail | null) => {
    const o = (await api.get<Origin>('/returns/origin', { params: { return_type: t.type, origin_id: id } })).data;
    setOrigin(o);
    if (kind !== 'supplier') {
      setSelectedOrder({ id, code: o.code, customer_name: o.partner_name });
    }
    const originById = new Map(o.lines.map((l) => [l.id, l]));
    setPicks(Object.fromEntries((d?.lines ?? []).filter((l) => l.origin_line_id != null).map((l) => {
      const orig = originById.get(l.origin_line_id!);
      return [l.origin_line_id, {
        qty: Number(l.qty),
        item_condition: isSoldDefective(orig) ? 'DEFECTIVE' : l.item_condition,
        lot_id: l.lot_id ?? undefined,
        serial_nos: l.serial_nos ?? [],
      }];
    })));
    return o;
  };

  const fill = async (d: ReturnDetail) => {
    setDetail(d);
    form.setFieldsValue(d);
    if (exchange) {
      const out = d.lines.filter((l) => l.origin_line_id == null);
      form.setFieldsValue({ new_lines: out.map((l) => ({
        variant_id: l.variant_id, unit_id: l.unit_id, qty: Number(l.qty), unit_price: Number(l.unit_price),
      })) });
      remember(await fetchVariants([...new Set(out.map((l) => l.variant_id))]));
      setVariantMeta((m) => ({
        ...m,
        ...Object.fromEntries(out.map((l) => [l.variant_id, { ...m[l.variant_id], image_thumb_url: l.image_thumb_url }])),
      }));
    }
    if (d.status === 'DRAFT') await loadOrigin(d.origin_id, d).catch(() => setOrigin(null));
  };
  const open = async (id: number | 'new', originFrom?: number) => {
    form.resetFields();
    setOrigin(null);
    setSelectedOrder(null);
    setOrderPickerOpen(false);
    setProductPickerOpen(false);
    setPicks({});
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ settlement: 'DEBT_OFFSET', origin_id: originFrom, ...(exchange ? { new_lines: [] } : {}) });
      if (originFrom) await loadOrigin(originFrom).catch((e) => void message.error(problemOf(e).title));
    } else {
      await fill((await api.get<ReturnDetail>(`/returns/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => {
    setEditing(null);
    setDetail(null);
    setSelectedOrder(null);
    setOrderPickerOpen(false);
    setProductPickerOpen(false);
  };
  const handleSelectOrder = (o: SalesOrderPickerItem) => {
    setSelectedOrder({ id: o.id, code: o.code, customer_name: o.customer_name });
    form.setFieldValue('origin_id', o.id);
    setPicks({});
    loadOrigin(o.id)
      .then(async (loaded) => {
        if (!exchange) return;
        const rows = (form.getFieldValue('new_lines') as unknown[] | undefined) ?? [];
        await Promise.all(rows.map((_, i) => loadPrice(i, loaded.partner_id)));
      })
      .catch((e) => { setOrigin(null); fail(e); });
  };
  const handleClearOrder = () => {
    setSelectedOrder(null);
    form.setFieldValue('origin_id', undefined);
    setOrigin(null);
    setPicks({});
  };
  useOpenParam(open);
  // Mở phiếu mới từ đơn bán gốc (`?origin=<id>`).
  useEffect(() => {
    const o = Number(params.get('origin'));
    if (o) {
      setParams({}, { replace: true });
      open('new', o);
    }
  }, [params]);

  const done = (d: ReturnDetail | null, msg: string) => {
    message.success(msg);
    reload();
    if (d) { setEditing(d.id); fill(d); } else close();
  };
  const fail = (e: unknown) => void message.error(problemOf(e).title);

  const save = useMutation({
    mutationFn: async ({ v, thenConfirm }: { v: Record<string, unknown>; thenConfirm: boolean }) => {
      const originById = new Map((origin?.lines ?? []).map((l) => [l.id, l]));
      const lines = Object.entries(picks)
        .filter(([, p]) => p.qty)
        .map(([origin_line_id, p]) => {
          const oid = Number(origin_line_id);
          const locked = isSoldDefective(originById.get(oid));
          return { origin_line_id: oid, ...p, item_condition: locked ? 'DEFECTIVE' : p.item_condition };
        });
      const body = { ...v, return_type: t.type, lines, version: detail?.version };
      const saved = (editing === 'new'
        ? await api.post<ReturnDetail>('/returns', body)
        : await api.put<ReturnDetail>(`/returns/${editing}`, body)).data;
      return thenConfirm ? (await api.post<ReturnDetail>(`/returns/${saved.id}/confirm`)).data : saved;
    },
    onSuccess: (d, { thenConfirm }) => done(d, thenConfirm ? `Đã xác nhận ${d.code}` : `Đã lưu ${d.code}`),
    onError: (e) => {
      const p = problemOf(e);
      const first = p.errors ? Object.entries(p.errors)[0] : undefined;
      message.error(first ? first[1][0] : p.title);
    },
  });

  const action = useMutation({
    mutationFn: async ({ what, why }: { what: 'complete' | 'cancel' | 'delete'; why?: string }) => {
      const id = detail!.id;
      if (what === 'delete') return api.delete(`/returns/${id}`).then(() => null);
      return (await api.post<ReturnDetail>(`/returns/${id}/${what}`, why !== undefined ? { reason: why } : {})).data;
    },
    onSuccess: (d, { what }) => {
      setCancelling(false);
      done(d, { complete: 'Đã hoàn tất phiếu', cancel: 'Đã huỷ phiếu', delete: 'Đã xoá nháp' }[what]);
    },
    onError: fail,
  });

  const submit = (thenConfirm: boolean) => form.validateFields().then((v) => save.mutate({ v, thenConfirm })).catch(() => undefined);
  const pick = (id: number, patch: Partial<Picks[number]>) => {
    const orig = origin?.lines.find((x) => x.id === id);
    const locked = isSoldDefective(orig);
    setPicks((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? { qty: null, item_condition: locked ? 'DEFECTIVE' : 'GOOD', serial_nos: [] }),
        ...patch,
        ...(locked ? { item_condition: 'DEFECTIVE' as const } : {}),
      },
    }));
  };
  /** Giá trị trả ước tính của dòng (máy chủ tính lại khi lưu). */
  const estimate = (l: OriginLine) => {
    const q = picks[l.id]?.qty ?? 0;
    return q ? Math.round((Number(l.line_total) * q) / Number(l.qty)) : 0;
  };
  const docLink = (path: string, id: number | null, code: string | null) =>
    id ? <a onClick={() => navigate(`${path}?open=${id}`)}>{code}</a> : null;
  /** Giá theo bảng giá hiện hành của khách cho dòng hàng giao mới. */
  const loadPrice = async (row: number, partnerIdOverride?: number) => {
    const l = form.getFieldValue(['new_lines', row]) as Record<string, number> | undefined;
    if (!l?.variant_id || !l.unit_id) return;
    try {
      const { data } = await api.get<{ price: string }>('/price-lists/resolve', {
        params: {
          partner_id: partnerIdOverride ?? origin?.partner_id ?? detail?.partner_id ?? undefined,
          variant_id: l.variant_id,
          unit_id: l.unit_id,
        },
      });
      form.setFieldValue(['new_lines', row, 'unit_price'], Number(data.price));
    } catch {
      /* Giữ nguyên đơn giá niêm yết nếu chưa có cấu hình bảng giá / ĐVT quy đổi */
    }
  };

  const handleAddNewProducts = async (pickedItems: PickedProduct[]) => {
    if (pickedItems.length === 0) return;
    remember(pickedItems.map((p) => p.variant));
    setVariantMeta((m) => ({
      ...m,
      ...Object.fromEntries(pickedItems.map((p) => [p.variant.id, {
        image_thumb_url: p.variant.image_thumb_url,
        available_qty: p.variant.available_qty,
      }])),
    }));

    const current = [...((form.getFieldValue('new_lines') as Record<string, unknown>[] | undefined) ?? [])];
    const priceRows: number[] = [];

    for (const item of pickedItems) {
      const idx = current.findIndex(
        (l) => Number(l?.variant_id) === item.variant.id && Number(l?.unit_id) === item.unit_id,
      );
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        const nextIdx = current.length;
        current.push({
          variant_id: item.variant.id,
          unit_id: item.unit_id,
          qty: item.qty,
          unit_price: Number(item.variant.list_price),
        });
        priceRows.push(nextIdx);
      }
    }

    form.setFieldValue('new_lines', current);
    await Promise.all(priceRows.map((row) => loadPrice(row)));
  };

  return (
    <Card title={t.title}
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/returns/export"
              params={exportParams}
              fallbackFilename="tra-doi-hang.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && (
            <Button type="primary" icon={<Plus />} onClick={() => open('new')}>{exchange ? 'Tạo phiếu đổi' : 'Tạo phiếu trả'}</Button>
          )}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder={`Tìm số phiếu, chứng từ, ${t.partner.toLowerCase()}`}
        onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="warehouses" placeholder="Kho" className="miho-w-180"
          value={filters.warehouse_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, warehouse_id: v }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={Object.keys(STATUS).map((s) => ({ value: s, label: STATUS[s as Status] }))}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
        <ListFilterTools module={`returns-${kind}`} tableKey="returns" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<ReturnRow> tableKey="returns"
        sorting={{ module: `returns-${kind}`, value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: t.origin, dataIndex: 'origin_code', width: 140 },
          { title: t.partner, dataIndex: 'partner_name' },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 150 },
          { title: 'Ngày', dataIndex: 'return_date', width: 115, render: (d: string) => (d ? dayjs(d).format('DD/MM/YYYY') : '') },
          { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s: Status) => STATUS[s] },
          { title: 'Hình thức', dataIndex: 'settlement', width: 170, render: (s: keyof typeof t.settlement | null) => (s ? t.settlement[s] : '—') },
          { title: 'Giá trị trả', dataIndex: 'return_amount', width: 120, align: 'right', render: fmtNumber },
          ...(exchange ? [
            { title: 'Hàng mới', dataIndex: 'new_goods_amount', width: 120, align: 'right' as const, render: fmtNumber },
            { title: 'Chênh lệch', dataIndex: 'difference_amount', width: 120, align: 'right' as const, render: fmtNumber },
            { title: 'Đơn giao đổi', dataIndex: 'exchange_order_code', width: 130 },
          ] : []),
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1250} onClose={close}
        title={editing === 'new' ? `Tạo phiếu — ${t.title.toLowerCase()}` : `Phiếu ${exchange ? 'đổi' : 'trả'} ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can(`${t.perm}.delete`) && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ what: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && <Button type="primary" loading={save.isPending} onClick={() => submit(true)}>Lưu & xác nhận</Button>}
            {status === 'CONFIRMED' && can(`${t.perm}.post`) && (
              <Popconfirm title={`${t.completeHint} Tiếp tục?`} okText="Hoàn tất" cancelText="Không"
                onConfirm={() => action.mutateAsync({ what: 'complete' })}>
                <Button type="primary" loading={action.isPending}>{t.complete}</Button>
              </Popconfirm>
            )}
            {(status === 'DRAFT' || status === 'CONFIRMED') && can(`${t.perm}.cancel`) && (
              <Button danger onClick={() => { setReason(''); setCancelling(true); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {detail && detail.status !== 'DRAFT' ? (
          <>
            <Descriptions size="small" column={3} bordered className="miho-mb-3">
              <Descriptions.Item label="Số phiếu">{detail.code}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">{STATUS[detail.status]}</Descriptions.Item>
              <Descriptions.Item label={t.origin}>
                {kind !== 'supplier' ? docLink('/sales/orders', detail.origin_id, detail.origin_code)
                  : docLink('/inventory/receipts', detail.origin_id, detail.origin_code)}
              </Descriptions.Item>
              <Descriptions.Item label={t.partner}>{detail.partner_name}</Descriptions.Item>
              <Descriptions.Item label="Kho">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Hình thức">{detail.settlement ? t.settlement[detail.settlement] : ''}</Descriptions.Item>
              <Descriptions.Item label="Giá trị trả"><b>{fmtNumber(detail.return_amount)}</b></Descriptions.Item>
              {exchange && <Descriptions.Item label="Hàng giao mới">{fmtNumber(detail.new_goods_amount)}</Descriptions.Item>}
              {exchange && <Descriptions.Item label="Chênh lệch"><b>{diffText(detail.difference_amount)}</b></Descriptions.Item>}
              {exchange && (
                <Descriptions.Item label="Đơn giao đổi">
                  {docLink('/sales/orders', detail.exchange_order_id, detail.exchange_order_code)}{' '}
                  {detail.exchange_order_status && <LookupTag type="ORDER_STATUS" code={detail.exchange_order_status} />}
                </Descriptions.Item>
              )}
              <Descriptions.Item label="Phiếu kho">{docLink(t.docPath, detail.stock_document_id, detail.stock_document_code)}</Descriptions.Item>
              <Descriptions.Item label="Phiếu chi hoàn tiền">{docLink('/cash/vouchers', detail.refund_voucher_id, detail.refund_voucher_code)}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name} · {fmtDateTime(detail.created_at)}</Descriptions.Item>
              <Descriptions.Item label="Hoàn tất">{fmtDateTime(detail.completed_at)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={3}>
                <span className="miho-pre-wrap">{detail.note}</span>
              </Descriptions.Item>
            </Descriptions>
            {detail.status === 'COMPLETED' && kind === 'supplier' && detail.settlement === 'REFUND' && (
              <Alert type="info" showIcon className="miho-mb-3"
                message={`Khi NCC hoàn tiền: lập phiếu thu loại "NCC hoàn tiền" (TK 331), cấn trừ vào chứng từ ${detail.code}.`} />
            )}
            {exchange && detail.status === 'CONFIRMED' && (
              <Alert type="info" showIcon className="miho-mb-3"
                message="Hàng giao mới đi theo đơn giao đổi (xuất kho, bàn giao ĐVVC, đã giao / giao thất bại như đơn thường). Khi hàng khách đổi về kho, bấm «Nhận hàng về & hoàn tất»; khách trả thêm chênh lệch bằng phiếu thu / COD trên đơn giao đổi." />
            )}
            {exchange && <Typography.Title level={5}>Hàng nhận về</Typography.Title>}
            <DataTable<ReturnLine>
              tableKey="return-detail-lines"
              fillViewport={false}
              rowKey="id" size="middle" pagination={false}
              className="miho-return-lines-table"
              dataSource={detail.lines.filter((l) => !exchange || l.origin_line_id != null)}
              columns={[
                {
                  title: 'Sản phẩm',
                  key: 'product',
                  width: 280,
                  render: (_, l) => <ProductLineCell sku={l.sku} name={l.variant_name} imageUrl={l.image_thumb_url} />,
                },
                { title: 'ĐVT', dataIndex: 'unit_name', width: 80 },
                { title: 'Lô', dataIndex: 'lot_no', width: 110 },
                { title: 'Serial', dataIndex: 'serial_nos', width: 160, render: (s: string[] | null) => s?.join(', ') },
                { title: t.condition, dataIndex: 'item_condition', width: 130, render: (c: string) => (c === 'GOOD' ? 'Tốt' : 'Lỗi') },
                { title: 'SL trả', dataIndex: 'qty', width: 90, align: 'right', render: fmtNumber },
                { title: 'Thuế', dataIndex: 'tax_amount', width: 110, align: 'right', render: fmtNumber },
                { title: 'Giá trị trả', dataIndex: 'line_total', width: 130, align: 'right', render: fmtNumber },
              ]}
            />
            {exchange && (
              <>
                <Typography.Title level={5} className="miho-mt-4">Hàng giao mới</Typography.Title>
                <DataTable<ReturnLine>
                  tableKey="return-detail-exchange-lines"
                  fillViewport={false}
                  rowKey="id" size="middle" pagination={false}
                  className="miho-return-lines-table"
                  dataSource={detail.lines.filter((l) => l.origin_line_id == null)}
                  columns={[
                    {
                      title: 'Sản phẩm',
                      key: 'product',
                      width: 280,
                      render: (_, l) => <ProductLineCell sku={l.sku} name={l.variant_name} imageUrl={l.image_thumb_url} />,
                    },
                    { title: 'ĐVT', dataIndex: 'unit_name', width: 80 },
                    { title: 'SL', dataIndex: 'qty', width: 90, align: 'right', render: fmtNumber },
                    { title: 'Đơn giá', dataIndex: 'unit_price', width: 120, align: 'right', render: fmtNumber },
                    { title: 'Thuế', dataIndex: 'tax_amount', width: 110, align: 'right', render: fmtNumber },
                    { title: 'Thành tiền', dataIndex: 'line_total', width: 130, align: 'right', render: fmtNumber },
                  ]}
                />
              </>
            )}
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable}>
            <Row gutter={12}>
              <Col xs={24} md={9}>
                <Form.Item name="origin_id" label={t.origin} rules={[{ required: true, message: 'Chọn chứng từ gốc' }]}>
                  {editing === 'new' ? (
                    kind !== 'supplier' ? (
                      <SalesOrderPickerTrigger
                        order={selectedOrder}
                        disabled={!editable}
                        onOpen={() => setOrderPickerOpen(true)}
                        onClear={handleClearOrder}
                      />
                    ) : (
                      <OriginSelect kind={kind} onChange={(v) => { setPicks({}); loadOrigin(v).catch((e) => { setOrigin(null); fail(e); }); }} />
                    )
                  ) : (
                    <Input disabled value={detail?.origin_code ?? ''} />
                  )}
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item label={t.partner}><Input disabled value={origin?.partner_name ?? detail?.partner_name ?? ''} /></Form.Item>
              </Col>
              <Col xs={24} md={7}>
                <Form.Item name="reason_id" label="Lý do"><LookupSelect type="RETURN_REASON" /></Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="settlement" label={exchange ? 'Phần hàng trả vượt giá trị hàng mới' : 'Xử lý tiền'}>
                  <Radio.Group options={Object.entries(t.settlement).map(([value, label]) => ({ value, label }))} />
                </Form.Item>
              </Col>
              {kind !== 'supplier' && settlement === 'REFUND' && (
                <Col xs={24} md={12}>
                  <Form.Item name="refund_cash_account_id" label="Quỹ chi hoàn tiền" rules={[{ required: true, message: 'Chọn quỹ' }]}>
                    <RefSelect catalog="cash-accounts" />
                  </Form.Item>
                </Col>
              )}
              <Col span={24}>
                <Form.Item name="note" label="Ghi chú">
                  <Input.TextArea
                    rows={3}
                    maxLength={1000}
                    placeholder="Nhập ghi chú chi tiết về lý do trả hàng, tình trạng sản phẩm…"
                    className="miho-textarea-resizable"
                  />
                </Form.Item>
              </Col>
            </Row>
            {originId && origin ? (
              <DataTable<OriginLine>
                tableKey="return-create-lines"
                fillViewport={false}
                rowKey="id" size="middle" pagination={false}
                className="miho-return-lines-table" dataSource={origin.lines}
                totals={[
                  {
                    label: 'Giá trị trả ước tính',
                    values: {
                      value: <b>{fmtNumber(origin.lines.reduce((s, l) => s + estimate(l), 0))}</b>,
                    },
                  },
                ]}
                columns={[
                  {
                    title: 'Sản phẩm',
                    key: 'product',
                    width: 260,
                    render: (_, l) => <ProductLineCell sku={l.sku} name={l.variant_name} imageUrl={l.image_thumb_url} />,
                  },
                  { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
                  { title: kind !== 'supplier' ? 'SL bán' : 'SL nhập', dataIndex: 'qty', width: 90, align: 'right', render: fmtNumber },
                  { title: 'Còn trả được', dataIndex: 'returnable', width: 110, align: 'right', render: fmtNumber },
                  { title: 'SL trả', key: 'qty_pick', width: 110, render: (_, l) => (
                    <InputNumber<number> min={0} max={Number(l.returnable)} value={picks[l.id]?.qty} className="miho-w-80"
                      disabled={!editable || Number(l.returnable) <= 0} onChange={(v) => pick(l.id, { qty: v })} />
                  ) },
                  {
                    title: t.condition,
                    key: 'cond',
                    width: 170,
                    render: (_, l) => {
                      const locked = isSoldDefective(l);
                      return (
                        <div className="miho-return-cond-cell">
                          <Select
                            size="small"
                            className="miho-w-80"
                            value={locked ? 'DEFECTIVE' : (picks[l.id]?.item_condition ?? 'GOOD')}
                            disabled={!editable || locked}
                            options={CONDITION_OPTIONS}
                            onChange={(v) => pick(l.id, { item_condition: v })}
                          />
                          {locked && <span className="miho-return-cond-hint">Hàng đã bán thanh lý</span>}
                        </div>
                      );
                    },
                  },
                  { title: 'Lô', key: 'lot', width: 150, render: (_, l) => (l.tracking_type !== 'LOT' ? '' : kind === 'supplier' ? l.lot_no : (
                    <Select size="small" className="miho-w-140" value={picks[l.id]?.lot_id} disabled={!editable} placeholder="Lô đã xuất"
                      options={l.lots.map(([id, no, q]) => ({ value: id, label: `${no} (${fmtNumber(q)})` }))}
                      onChange={(v) => pick(l.id, { lot_id: v })} />
                  )) },
                  { title: 'Serial', key: 'serial', width: 200, render: (_, l) => (l.tracking_type !== 'SERIAL' ? '' : (
                    <Select size="small" mode="multiple" className="miho-w-200" value={picks[l.id]?.serial_nos ?? []} disabled={!editable}
                      options={l.serials.map((s) => ({ value: s, label: s }))} onChange={(v) => pick(l.id, { serial_nos: v })} />
                  )) },
                  { title: 'Giá trị trả', key: 'value', width: 120, align: 'right', render: (_, l) => fmtNumber(estimate(l) || null) },
                ]}
              />
            ) : (
              <Typography.Text type="secondary">Chọn {t.origin.toLowerCase()} để hiện các dòng còn trả được.</Typography.Text>
            )}
            {exchange && (
              <div className="miho-mt-4">
                <FormSection
                  title="Hàng giao mới"
                  description="Chọn sản phẩm giao mới cho khách (giá theo bảng giá hiện hành)"
                  icon={<Package weight="duotone" />}
                  extra={editable && (
                    <Button type="primary" icon={<Plus size={15} />} onClick={() => setProductPickerOpen(true)}>
                      Chọn sản phẩm
                    </Button>
                  )}
                >
                  <Form.List
                    name="new_lines"
                    rules={[{
                      validator: async (_, val) => {
                        if (!Array.isArray(val) || val.length === 0) {
                          throw new Error('Vui lòng chọn ít nhất 1 sản phẩm giao mới');
                        }
                      },
                    }]}
                  >
                    {(fields, { remove }, { errors }) => (
                      <>
                        {fields.length === 0 ? (
                          <div className="miho-order-lines-frame">
                            <div className="miho-order-lines-empty">
                              <EmptyState
                                description="Chưa có sản phẩm giao mới. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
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
                                  <th className="miho-order-lines-col-price">Đơn giá</th>
                                  <th className="miho-order-lines-col-total">Thành tiền</th>
                                  {editable && <th className="miho-order-lines-col-act" aria-label="Thao tác" />}
                                </tr>
                              </thead>
                              <tbody>
                                {fields.map((f, i) => {
                                  const lineVal = newLines?.[f.name];
                                  const vid = Number(lineVal?.variant_id);
                                  const v = variants[vid];
                                  const meta = variantMeta[vid];
                                  const detailOutLines = detail?.lines.filter((l) => l.origin_line_id == null);
                                  const detailLine = detailOutLines?.[i]?.variant_id === vid ? detailOutLines[i] : undefined;
                                  const avail = meta?.available_qty ?? null;
                                  const qty = Number(lineVal?.qty ?? 0);
                                  const price = Number(lineVal?.unit_price ?? 0);
                                  const overStock = avail != null && qty > Number(avail);
                                  const lineAmount = qty * price;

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
                                              · Tồn: {fmtNumber(avail)}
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
                                              onClick={() => remove(f.name)}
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
                              const lineVal = newLines?.[f.name];
                              const vid = Number(lineVal?.variant_id);
                              const v = variants[vid];
                              const meta = variantMeta[vid];
                              const detailOutLines = detail?.lines.filter((l) => l.origin_line_id == null);
                              const detailLine = detailOutLines?.[i]?.variant_id === vid ? detailOutLines[i] : undefined;
                              const avail = meta?.available_qty ?? null;
                              const qty = Number(lineVal?.qty ?? 0);
                              const price = Number(lineVal?.unit_price ?? 0);
                              const lineAmount = qty * price;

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
                                      extra={avail != null ? <span className="tabular-nums">· Tồn: {fmtNumber(avail)}</span> : undefined}
                                    />
                                    {editable && (
                                      <Button
                                        type="text"
                                        size="small"
                                        danger
                                        icon={<Trash size={16} />}
                                        aria-label={`Xoá ${v?.name ?? 'sản phẩm'}`}
                                        onClick={() => remove(f.name)}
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

                  {newLinesSummary.lineCount > 0 && (
                    <div className="miho-order-summary-grid">
                      <div className="miho-order-summary-notes">
                        <div className="tabular-nums">
                          Tổng cộng: <b>{newLinesSummary.lineCount}</b> mặt hàng · <b>{fmtNumber(newLinesSummary.totalQty)}</b> sản phẩm
                        </div>
                        {newLinesSummary.overStockCount > 0 && (
                          <Typography.Text type="danger">
                            <WarningCircle size={14} weight="fill" /> Có {newLinesSummary.overStockCount} dòng có số lượng vượt tồn khả dụng tại kho xuất.
                          </Typography.Text>
                        )}
                        {editable && (
                          <div>
                            <Button size="small" icon={<Plus size={14} />} onClick={() => setProductPickerOpen(true)}>
                              Thêm sản phẩm khác
                            </Button>
                          </div>
                        )}
                      </div>
                      <div className="miho-order-summary-card">
                        <div className="miho-order-summary-row">
                          <span>Tạm tính hàng giao mới (chưa VAT)</span>
                          <span className="miho-order-summary-value tabular-nums">{fmtNumber(newLinesSummary.subtotal)}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </FormSection>

                {detail && (
                  <Alert type="info" showIcon className="miho-mt-3"
                    message={`Lần lưu gần nhất: hàng giao mới ${fmtNumber(detail.new_goods_amount)} (gồm VAT), giá trị hàng trả ${fmtNumber(detail.return_amount)} → ${diffText(detail.difference_amount)}.`} />
                )}
                <Typography.Paragraph type="secondary" className="miho-mt-2">
                  Xác nhận phiếu sẽ tạo đơn giao đổi đã giữ hàng, theo người nhận / ĐVVC của đơn gốc (đơn gốc COD thì COD chỉ thu phần chênh lệch).
                  Đơn giao đổi đi qua xuất kho và giao vận như đơn thường.
                </Typography.Paragraph>
              </div>
            )}
          </Form>
        )}
        <AttachmentsPanel entityType="RETURN_ORDER" entityId={detail?.id ?? null} />
      </CrudPopup>

      {kind !== 'supplier' && (
        <SalesOrderPickerPopup
          open={orderPickerOpen}
          selectedId={selectedOrder?.id ?? originId ?? null}
          onClose={() => setOrderPickerOpen(false)}
          onSelect={handleSelectOrder}
        />
      )}

      {exchange && (
        <ProductPickerPopup
          open={productPickerOpen}
          warehouseId={exchangeWarehouseId}
          existingQuantities={existingNewQuantities}
          title="Chọn hàng giao mới"
          confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm giao mới` : 'Thêm hàng giao mới')}
          noWarehouseMessage="Chưa chọn Đơn bán gốc — chọn đơn bán gốc để xem số tồn khả dụng chính xác theo kho của đơn."
          onClose={() => setProductPickerOpen(false)}
          onConfirm={handleAddNewProducts}
        />
      )}

      <CrudPopup open={cancelling} variant="confirm" title="Huỷ phiếu trả" okText="Huỷ phiếu" cancelText="Đóng" okDanger okDisabled={!reason.trim()}
        confirmLoading={action.isPending} onClose={() => setCancelling(false)} onOk={() => action.mutate({ what: 'cancel', why: reason.trim() })}>
        <Input.TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" />
      </CrudPopup>
    </Card>
  );
}
