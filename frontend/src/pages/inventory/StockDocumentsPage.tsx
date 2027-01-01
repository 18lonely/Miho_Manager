import { useEffect, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Grid, Input, InputNumber, Popconfirm, Row, Select, Space,
  Table, Tag, Tooltip, Typography,
} from 'antd';
import { Package, Plus, Printer, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useCompany, useLookups, usePaged } from '@/api/hooks';
import type { CompanyInfo } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { FilterBar, LookupSelect, LookupTag, RefSelect, SELECT_SUFFIX_ICON, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import DataTable from '@/components/DataTable';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import ImportExcel from '@/components/ImportExcel';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Kind = 'receipt' | 'issue';

interface PreviewChange {
  document_id: number;
  code: string;
  doc_date: string;
  sku: string;
  old_value: string | null;
  new_value: string | null;
}

interface PostPreview {
  variants: number;
  changes: PreviewChange[];
}

interface DocRow {
  id: number;
  code: string;
  doc_type: string;
  source_type: string | null;
  reason_id: number | null;
  warehouse_name: string;
  partner_name: string | null;
  doc_date: string;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  total_value: string | null;
  line_count: number;
  reversal_of_code: string | null;
  note: string | null;
  created_by_name: string | null;
}

interface DocLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: string;
  unit_id: number;
  unit_name: string;
  qty: string;
  base_qty: string;
  lot_id: number | null;
  lot_no: string | null;
  mfg_date: string | null;
  exp_date: string | null;
  serial_nos: string[] | null;
  stock_status: string;
  unit_price: string | null;
  unit_cost: string | null;
  total_cost: string | null;
  note: string | null;
}

interface DocDetail extends Omit<DocRow, 'warehouse_name' | 'line_count'> {
  kind: Kind;
  warehouse_id: number;
  warehouse_name: string;
  partner_id: number | null;
  supplier_invoice_no: string | null;
  supplier_invoice_date: string | null;
  reversal_of_id: number | null;
  reversed_by_id: number | null;
  reversed_by_code: string | null;
  posted_at: string | null;
  posted_by_name: string | null;
  version: number;
  total_in_words: string | null;
  lines: DocLine[];
}

interface LotOption {
  id: number;
  lot_no: string;
  exp_date: string | null;
  qty_available: string;
  expired: boolean;
}

const DATE = 'YYYY-MM-DD';
/** Trần đếm của máy chủ (`common::COUNT_CAP`): tổng lớn hơn số này nghĩa là "hơn 10.000". */
const COUNT_CAP = 10_000;
const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');

const STATUS: Record<DocRow['status'], JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  POSTED: <Tag color="green">Đã ghi sổ</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

const TEXT: Record<Kind, { title: string; noun: string; reasonType: string; perm: string }> = {
  receipt: { title: 'Phiếu nhập kho', noun: 'phiếu nhập', reasonType: 'STOCK_IN_REASON', perm: 'inventory.receipt' },
  issue: { title: 'Phiếu xuất kho', noun: 'phiếu xuất', reasonType: 'STOCK_OUT_REASON', perm: 'inventory.issue' },
};

/** In phiếu nhập kho (01-VT) / phiếu xuất kho (02-VT) qua hộp thoại in của trình duyệt. */
function printDoc(d: DocDetail, reason: string, company?: CompanyInfo) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const n = (v: string | number | null | undefined) => (v == null ? '' : esc(fmtNumber(v)));
  const receipt = d.kind === 'receipt';
  const rows = d.lines.map((l, i) => {
    const extra = [
      l.lot_no && `Lô ${l.lot_no}${l.exp_date ? ` · HSD ${fmtDate(l.exp_date)}` : ''}`,
      l.serial_nos?.length && `Serial: ${l.serial_nos.join(', ')}`,
      l.stock_status === 'DEFECTIVE' && 'Hàng lỗi',
      l.note,
    ].filter(Boolean).map((x) => `<div class="s">${esc(x)}</div>`).join('');
    // Đơn giá theo ĐVT trên dòng: phiếu nhập lấy giá nhập, phiếu xuất suy từ giá vốn đã chốt.
    const price = receipt ? l.unit_price : l.total_cost != null && Number(l.qty) ? Number(l.total_cost) / Number(l.qty) : null;
    return `<tr><td class="c">${i + 1}</td><td>${esc(l.variant_name)}${extra}</td><td>${esc(l.sku)}</td><td class="c">${esc(l.unit_name)}</td>
      <td class="r">${n(l.qty)}</td><td class="r">${n(price == null ? null : Math.round(Number(price)))}</td><td class="r">${n(l.total_cost)}</td></tr>`;
  }).join('');
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(d.code)}</title><style>
    body{font-family:'Times New Roman',serif;font-size:14px;margin:24px}h1{text-align:center;font-size:20px;margin:4px 0}
    .c{text-align:center}.r{text-align:right}.row{margin:4px 0}.s{font-size:12px;font-style:italic}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #333;padding:4px 6px;vertical-align:top}
    .sign{display:flex;justify-content:space-between;margin-top:24px;text-align:center}.sign div{flex:1}</style></head><body>
    <div style="display:flex;justify-content:space-between"><div><b>Đơn vị:</b> ${esc(company?.name ?? 'Miho')}${company?.address ? `<br><b>Địa chỉ:</b> ${esc(company.address)}` : ''}<br><b>Kho:</b> ${esc(d.warehouse_name)}</div>
    <div class="c"><b>Mẫu số ${receipt ? '01-VT' : '02-VT'}</b></div></div>
    <h1>${receipt ? 'PHIẾU NHẬP KHO' : 'PHIẾU XUẤT KHO'}</h1>
    <div class="c">Ngày ${esc(fmtDate(d.doc_date))} — Số: <b>${esc(d.code)}</b></div>
    ${d.reversal_of_code ? `<div class="c"><i>Phiếu đảo, huỷ phiếu ${esc(d.reversal_of_code)}</i></div>` : ''}
    ${d.status === 'CANCELLED' || d.reversed_by_code ? `<div class="c"><i>Đã huỷ${d.reversed_by_code ? ` bằng phiếu ${esc(d.reversed_by_code)}` : ''}</i></div>` : ''}
    <div class="row">${receipt ? 'Họ tên người giao' : 'Họ tên người nhận hàng'}: <b>${esc(d.partner_name)}</b></div>
    <div class="row">${receipt ? 'Lý do nhập' : 'Lý do xuất kho'}: ${esc(reason)}${d.note ? ` — ${esc(d.note)}` : ''}</div>
    ${receipt && d.supplier_invoice_no ? `<div class="row">Theo hoá đơn số ${esc(d.supplier_invoice_no)} ngày ${esc(fmtDate(d.supplier_invoice_date))}</div>` : ''}
    <div class="row">${receipt ? 'Nhập tại kho' : 'Xuất tại kho'}: ${esc(d.warehouse_name)}</div>
    <table><thead><tr><th>STT</th><th>Tên, nhãn hiệu, quy cách, phẩm chất</th><th>Mã số</th><th>ĐVT</th><th>Số lượng</th>
    <th>Đơn giá</th><th>Thành tiền</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td colspan="6" class="r"><b>Cộng</b></td><td class="r"><b>${n(d.total_value)}</b></td></tr></tfoot></table>
    ${d.total_in_words ? `<div class="row">Tổng số tiền (viết bằng chữ): <i>${esc(d.total_in_words)}</i></div>` : ''}
    <div class="row">Số chứng từ gốc kèm theo: ................</div>
    <div class="r"><i>Ngày ..... tháng ..... năm .........</i></div>
    <div class="sign"><div><b>Người lập phiếu</b><br><i>(Ký, họ tên)</i><br><br><br><br>${esc(d.created_by_name)}</div>
    <div><b>${receipt ? 'Người giao hàng' : 'Người nhận hàng'}</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Thủ kho</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Kế toán trưởng</b><br><i>(Ký, họ tên)</i></div>
    ${receipt ? '' : '<div><b>Giám đốc</b><br><i>(Ký, họ tên)</i></div>'}</div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

/** Tên loại chứng từ kho; phiếu nhập tay là "Nhập khác" / "Xuất khác", phiếu đảo ghi "Huỷ …". */
export function DocTypeLabel({ doc_type, source_type, reversal_of_code }: {
  doc_type: string; source_type: string | null; reversal_of_code?: string | null;
}) {
  const manual = source_type === 'MANUAL' && (doc_type === 'RECEIPT' || doc_type === 'ISSUE');
  return (
    <>
      {reversal_of_code && <Tag color="red">Huỷ {reversal_of_code}</Tag>}
      {manual ? <Tag>{doc_type === 'RECEIPT' ? 'Nhập khác' : 'Xuất khác'}</Tag> : <LookupTag type="STOCK_DOC_TYPE" code={doc_type} />}
    </>
  );
}

/** Lô còn hàng trong kho, sắp theo hạn dùng gần nhất (FEFO); tự chọn lô chưa hết hạn đầu tiên. */
export function LotSelect({ variantId, warehouseId, stockStatus, value, onChange, fallback }: {
  variantId?: number;
  warehouseId?: number;
  stockStatus?: string;
  value?: number;
  onChange?: (v: number | undefined) => void;
  fallback?: string | null;
}) {
  const { data, isFetching } = useQuery({
    queryKey: ['lots', variantId, warehouseId, stockStatus],
    enabled: !!variantId && !!warehouseId,
    queryFn: async () => (await api.get<{ items: LotOption[] }>('/inventory/lots', {
      params: { variant_id: variantId, warehouse_id: warehouseId, stock_status: stockStatus },
    })).data.items,
  });
  useEffect(() => {
    if (!value && data) {
      const first = data.find((l) => !l.expired);
      if (first) onChange?.(first.id);
    }
  }, [data]);
  const options = (data ?? []).map((l) => ({
    value: l.id,
    disabled: l.expired,
    label: `${l.lot_no}${l.exp_date ? ` · HSD ${fmtDate(l.exp_date)}` : ''} · còn ${fmtNumber(l.qty_available)}${l.expired ? ' (hết hạn)' : ''}`,
  }));
  if (value && !options.some((o) => o.value === value)) options.push({ value, disabled: false, label: fallback ?? `#${value}` });
  return (
    <Select value={value} onChange={onChange} loading={isFetching} placeholder={warehouseId ? 'Chọn lô' : 'Chọn kho trước'}
      className="miho-w-300" options={options} />
  );
}

/** Serial đang có trong kho để chọn khi xuất. */
export function SerialPick({ variantId, warehouseId, lotId, stockStatus, value, onChange }: {
  variantId?: number;
  warehouseId?: number;
  lotId?: number;
  stockStatus?: string;
  value?: string[];
  onChange?: (v: string[]) => void;
}) {
  const { data, isFetching } = useQuery({
    queryKey: ['serials', variantId, warehouseId, lotId, stockStatus],
    enabled: !!variantId && !!warehouseId,
    queryFn: async () => (await api.get<{ items: { id: number; serial_no: string }[] }>('/inventory/serials', {
      params: { variant_id: variantId, warehouse_id: warehouseId, lot_id: lotId, stock_status: stockStatus },
    })).data.items,
  });
  return (
    <Select mode="multiple" value={value} onChange={onChange} loading={isFetching} placeholder="Chọn serial"
      className="miho-w-420" options={(data ?? []).map((s) => ({ value: s.serial_no, label: s.serial_no }))} />
  );
}

export default function StockDocumentsPage({ kind }: { kind: Kind }) {
  const t = TEXT[kind];
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const { data: lookups } = useLookups();
  const { data: company } = useCompany();
  const [form] = Form.useForm();
  // Mặc định 90 ngày gần đây (§3.5 đặc tả); xoá khoảng ngày để xem toàn bộ.
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(() => [dayjs().subtract(89, 'day'), dayjs()]);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [detail, setDetail] = useState<DocDetail | null>(null);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  // Thông tin SKU trên các dòng (ĐVT, kiểu theo dõi lô/serial).
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; available_qty?: string | null }>>({});
  const warehouseId = Form.useWatch('warehouse_id', form) as number | undefined;
  const lines = Form.useWatch('lines', form) as Record<string, unknown>[] | undefined;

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
  const hasTrackedLine = useMemo(() => (lines ?? []).some((l) => {
    const v = variants[Number(l?.variant_id)];
    return v && v.tracking_type !== 'NONE';
  }), [lines, variants]);

  const exportParams = useMemo(
    () => ({ kind, ...filters, from: range?.[0].format(DATE), to: range?.[1].format(DATE) }),
    [kind, filters, range],
  );
  const canExport = can(`${t.perm}.view`) && can(`${t.perm}.export`);
  const canCreate = can(`${t.perm}.create`);

  const list = usePaged<DocRow>('/stock-documents', {
    kind, ...filters, from: range?.[0].format(DATE), to: range?.[1].format(DATE), page, page_size: 20,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/stock-documents'] });
  const isDraft = editing === 'new' || detail?.status === 'DRAFT';
  const editable = isDraft && (editing === 'new' ? can(`${t.perm}.create`) : can(`${t.perm}.update`));

  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ doc_date: dayjs(), lines: [] });
    } else {
      const d = (await api.get<DocDetail>(`/stock-documents/${id}`)).data;
      setDetail(d);
      // Thông tin SKU chỉ cần cho form nháp; phiếu đã ghi sổ (vd phiếu import tồn kho nhiều dòng) không tải.
      if (d.status === 'DRAFT') remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
      form.setFieldsValue({
        ...d,
        doc_date: dayjs(d.doc_date),
        supplier_invoice_date: d.supplier_invoice_date ? dayjs(d.supplier_invoice_date) : null,
        lines: d.lines.map((l) => ({
          ...l,
          qty: Number(l.qty),
          unit_price: l.unit_price == null ? undefined : Number(l.unit_price),
          mfg_date: l.mfg_date ? dayjs(l.mfg_date) : null,
          exp_date: l.exp_date ? dayjs(l.exp_date) : null,
          serial_nos: l.serial_nos ?? [],
        })),
      });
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
      const idx = item.variant.tracking_type === 'NONE'
        ? current.findIndex(
            (l) => Number(l?.variant_id) === item.variant.id
              && Number(l?.unit_id) === item.unit_id
              && (l?.stock_status ?? 'GOOD') === 'GOOD',
          )
        : -1;
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        current.push({
          variant_id: item.variant.id,
          unit_id: item.unit_id,
          qty: item.qty,
          stock_status: 'GOOD',
          serial_nos: [],
        });
      }
    }
    form.setFieldValue('lines', current);
    setFormDirty(true);
  };

  const toBody = (v: Record<string, unknown>) => ({
    ...v,
    kind,
    version: detail?.version,
    doc_date: (v.doc_date as Dayjs | null)?.format(DATE) ?? null,
    supplier_invoice_date: (v.supplier_invoice_date as Dayjs | null)?.format(DATE) ?? null,
    lines: ((v.lines as Record<string, unknown>[]) ?? []).map((l) => ({
      ...l,
      qty: String(l.qty ?? 0),
      unit_price: l.unit_price == null ? null : String(l.unit_price),
      mfg_date: (l.mfg_date as Dayjs | null)?.format(DATE) ?? null,
      exp_date: (l.exp_date as Dayjs | null)?.format(DATE) ?? null,
    })),
  });

  // Ghi lùi ngày: xem trước các phiếu sau ngày chứng từ có giá vốn bị tính lại, hỏi lại trước khi ghi sổ.
  const confirmBackdated = async (id: number) => {
    const p = (await api.get<PostPreview>(`/stock-documents/${id}/post-preview`)).data;
    if (!p.variants) return true;
    const money = (v: string | null) => (v == null ? '—' : fmtNumber(Math.round(Number(v))));
    return new Promise<boolean>((resolve) => modal.confirm({
      title: 'Ghi lùi ngày: tính lại giá vốn',
      width: 720,
      okText: 'Ghi sổ',
      cancelText: 'Không ghi sổ',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
      content: (
        <Space direction="vertical" className="miho-w-full">
          <Typography.Text>
            {p.variants} SKU của phiếu đã có phát sinh sau ngày chứng từ. Ghi sổ sẽ tính lại giá vốn các phát sinh đó và dựng lại
            sổ các kỳ đang mở.
          </Typography.Text>
          {p.changes.length === 0 ? (
            <Typography.Text type="secondary">Không phiếu nào khác đổi giá vốn.</Typography.Text>
          ) : (
            <Table<PreviewChange> size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }}
              rowKey={(c) => `${c.document_id}-${c.sku}-${c.old_value}-${c.new_value}`} dataSource={p.changes}
              columns={[
                { title: 'Phiếu', dataIndex: 'code' },
                { title: 'Ngày', dataIndex: 'doc_date', render: (v: string) => dayjs(v).format('DD/MM/YYYY') },
                { title: 'SKU', dataIndex: 'sku' },
                { title: 'Giá vốn cũ', dataIndex: 'old_value', align: 'right', render: money },
                { title: 'Giá vốn mới', dataIndex: 'new_value', align: 'right', render: money },
              ]} />
          )}
        </Space>
      ),
    }));
  };

  const save = useMutation({
    mutationFn: async ({ values, post }: { values: Record<string, unknown>; post: boolean }) => {
      const body = toBody(values);
      const saved = (editing === 'new'
        ? await api.post<DocDetail>('/stock-documents', body)
        : await api.put<DocDetail>(`/stock-documents/${editing}`, body)).data;
      setEditing(saved.id);
      setDetail(saved);
      // Máy chủ quyết định có ghi lùi ngày không (không dựa vào ngày / múi giờ của trình duyệt).
      if (!post || !(await confirmBackdated(saved.id))) return false;
      await api.post(`/stock-documents/${saved.id}/post`);
      return true;
    },
    onSuccess: (posted) => {
      message.success(posted ? `Đã ghi sổ ${t.noun}` : `Đã lưu nháp ${t.noun}`);
      close();
      reload();
    },
    onError: (e) => {
      reload();
      const msg = applyFormErrors(form, e);
      message.error(msg ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ');
    },
  });

  const action = useMutation({
    mutationFn: ({ id, what }: { id: number; what: 'post' | 'cancel' | 'delete' }) =>
      what === 'delete' ? api.delete(`/stock-documents/${id}`) : api.post(`/stock-documents/${id}/${what}`),
    onSuccess: (_, { what }) => {
      message.success(what === 'post' ? 'Đã ghi sổ' : what === 'cancel' ? 'Đã huỷ phiếu bằng phiếu đảo' : 'Đã xoá phiếu nháp');
      close();
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const submit = (post: boolean) => form.validateFields().then((values) => save.mutate({ values, post })).catch(() => undefined);

  const receiptTotal = kind === 'receipt'
    ? (lines ?? []).reduce((s, l) => s + Number(l?.qty ?? 0) * Number(l?.unit_price ?? 0), 0)
    : 0;

  return (
    <Card
      title={t.title}
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canCreate && kind === 'receipt' && can('inventory.receipt.post') && (
            <ImportExcel kind="stock_receipt" label="Import tồn kho"
              onDone={(r) => { reload(); if (r.document) open(r.document.id); }} />
          )}
          {canExport && (
            <ReportExportButton
              url="/stock-documents/export"
              params={exportParams}
              fallbackFilename="phieu-kho.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && (
            <Button type="primary" icon={<Plus />} onClick={() => open('new')}>
              {kind === 'receipt' ? 'Nhập khác' : 'Xuất khác'}
            </Button>
          )}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm số phiếu, ghi chú"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <RefSelect catalog="warehouses" placeholder="Kho" className="miho-w-180"
          onChange={(v) => { setFilters((f) => ({ ...f, warehouse_id: v })); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-140"
          onChange={(v) => { setFilters((f) => ({ ...f, status: v })); setPage(1); }}
          options={[{ value: 'DRAFT', label: 'Nháp' }, { value: 'POSTED', label: 'Đã ghi sổ' }, { value: 'CANCELLED', label: 'Đã huỷ' }]} />
        <ResponsiveRangePicker allowClear value={range}
          onChange={(v) => { setRange(v); setPage(1); }} />
      </FilterBar>
      <DataTable<DocRow> tableKey={`stock-documents-${kind}`}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{
          current: page, pageSize: 20, total: list.data?.total, onChange: setPage,
          showTotal: (n) => (n > COUNT_CAP ? `Hơn ${fmtNumber(COUNT_CAP)} phiếu` : `${fmtNumber(n)} phiếu`),
        }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 120, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'doc_date', width: 130, render: fmtDateTime },
          { title: 'Loại', key: 'type', width: 170, render: (_, r) => <DocTypeLabel {...r} /> },
          { title: 'Lý do', dataIndex: 'reason_id', width: 130, render: (id) => (id ? <LookupTag type={t.reasonType} id={id} /> : <Typography.Text type="secondary">—</Typography.Text>) },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 140 },
          { title: 'Đối tác', dataIndex: 'partner_name' },
          { title: 'Số dòng', dataIndex: 'line_count', width: 80, align: 'right' },
          { title: 'Giá trị', dataIndex: 'total_value', width: 130, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (s: DocRow['status']) => STATUS[s] },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={1200}
        title={editing === 'new' ? `Thêm ${t.noun}` : `${t.title} ${detail?.code ?? ''}`}
        onClose={close}
        isDirty={formDirty}
        extra={(
          <Space>
            {detail && detail.status !== 'DRAFT' && can(`${t.perm}.print`) && (
              <Button icon={<Printer />} onClick={() => printDoc(detail, (
                lookups?.[t.reasonType]?.find((x) => x.id === detail.reason_id)
                ?? lookups?.STOCK_DOC_TYPE?.find((x) => x.code === detail.doc_type)
              )?.name ?? '', company)}>In</Button>
            )}
            {detail?.status === 'DRAFT' && can(`${t.perm}.delete`) && (
              <Popconfirm title={`Xoá ${t.noun} nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ id: detail.id, what: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && can(`${t.perm}.post`) && (
              <Popconfirm title="Ghi sổ phiếu? Sau khi ghi sổ không sửa được, chỉ huỷ bằng phiếu đảo." okText="Ghi sổ" cancelText="Không"
                onConfirm={() => submit(true)}>
                <Button type="primary" loading={save.isPending}>Lưu & ghi sổ</Button>
              </Popconfirm>
            )}
            {detail?.status === 'POSTED' && !detail.reversal_of_id && can(`${t.perm}.cancel`) && (
              <Popconfirm title={`Huỷ ${t.noun} ${detail.code}? Hệ thống tạo phiếu đảo ghi ngày hôm nay.`} okText="Huỷ phiếu"
                cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ id: detail.id, what: 'cancel' })}>
                <Button danger>Huỷ phiếu</Button>
              </Popconfirm>
            )}
          </Space>
        )}
      >
        {detail && detail.status !== 'DRAFT' ? (
          <>
            {detail.reversal_of_code && <Alert type="warning" showIcon className="miho-mb-3"
              message={`Phiếu đảo, dùng để huỷ phiếu ${detail.reversal_of_code}`} />}
            {detail.reversed_by_code && <Alert type="error" showIcon className="miho-mb-3"
              message={`Phiếu đã bị huỷ bằng phiếu đảo ${detail.reversed_by_code}`} />}
            <Descriptions size="small" column={3} bordered className="miho-mb-3">
              <Descriptions.Item label="Số phiếu">{detail.code}</Descriptions.Item>
              <Descriptions.Item label="Ngày">{fmtDateTime(detail.doc_date)}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">{STATUS[detail.status]}</Descriptions.Item>
              <Descriptions.Item label="Kho">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Lý do"><LookupTag type={t.reasonType} id={detail.reason_id} /></Descriptions.Item>
              <Descriptions.Item label="Đối tác">{detail.partner_name}</Descriptions.Item>
              {kind === 'receipt' && (
                <Descriptions.Item label="Hoá đơn NCC">
                  {detail.supplier_invoice_no} {fmtDate(detail.supplier_invoice_date)}
                </Descriptions.Item>
              )}
              <Descriptions.Item label="Ghi sổ">{detail.posted_by_name} {fmtDateTime(detail.posted_at)}</Descriptions.Item>
              <Descriptions.Item label="Giá trị">{fmtNumber(detail.total_value)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={3}>{detail.note}</Descriptions.Item>
            </Descriptions>
            <Table<DocLine>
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
                { title: 'SL', dataIndex: 'qty', width: 80, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Lô', dataIndex: 'lot_no', width: 100 },
                { title: 'HSD', dataIndex: 'exp_date', width: 100, render: fmtDate },
                { title: 'Serial', dataIndex: 'serial_nos', width: 160, render: (s: string[] | null) => s?.join(', ') },
                { title: 'Tình trạng', dataIndex: 'stock_status', width: 100, render: (s: string) => ({ GOOD: 'Tốt', DEFECTIVE: 'Lỗi', IN_TRANSIT: 'Đang chuyển' }[s] ?? s) },
                ...(kind === 'receipt'
                  ? [{ title: 'Đơn giá nhập', dataIndex: 'unit_price', width: 120, align: 'right' as const, className: 'tabular-nums', render: fmtNumber }]
                  : [{ title: 'Giá vốn / ĐVT cơ sở', dataIndex: 'unit_cost', width: 140, align: 'right' as const, className: 'tabular-nums', render: fmtNumber }]),
                { title: 'Thành tiền', dataIndex: 'total_cost', width: 130, align: 'right', className: 'tabular-nums', render: fmtNumber },
              ]}
            />
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable} onValuesChange={() => setFormDirty(true)}>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="warehouse_id" label="Kho" rules={[{ required: true, message: 'Chọn kho' }]}>
                  <RefSelect catalog="warehouses" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="reason_id" label="Lý do" rules={[{ required: true, message: 'Chọn lý do' }]}>
                  <LookupSelect type={t.reasonType} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="doc_date" label="Ngày chứng từ" extra="Ngày trước hôm nay: SKU đã có phát sinh sau ngày đó thì ghi sổ sẽ tính lại giá vốn các phát sinh đó (xem trước trước khi ghi)">
                  <DatePicker format="DD/MM/YYYY" className="miho-w-full" allowClear={false}
                    disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="partner_id" label="Đối tác"><RefSelect catalog="partners" /></Form.Item>
              </Col>
              {kind === 'receipt' && (
                <>
                  <Col span={6}><Form.Item name="supplier_invoice_no" label="Số hoá đơn NCC"><Input /></Form.Item></Col>
                  <Col span={6}>
                    <Form.Item name="supplier_invoice_date" label="Ngày hoá đơn">
                      <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
                    </Form.Item>
                  </Col>
                </>
              )}
              <Col span={kind === 'receipt' ? 12 : 24}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
            </Row>
            <FormSection
              title="Chi tiết hàng hoá"
              description={kind === 'receipt'
                ? 'Chọn sản phẩm nhập kho, nhập số lượng, đơn giá nhập và thông tin lô/serial (nếu có)'
                : 'Chọn sản phẩm xuất kho, nhập số lượng và thông tin lô/serial (nếu có)'}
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
                      throw new Error(`Vui lòng chọn ít nhất 1 sản phẩm cho ${t.noun}`);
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
                            description={`Chưa có sản phẩm trong ${t.noun}. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc.`}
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
                              {kind === 'receipt' && <th className="miho-order-lines-col-price">Đơn giá nhập</th>}
                              <th className="miho-order-lines-col-unit">Tình trạng</th>
                              {hasTrackedLine && <th>Lô / Serial</th>}
                              <th>Ghi chú dòng</th>
                              {editable && <th className="miho-order-lines-col-act" aria-label="Thao tác" />}
                            </tr>
                          </thead>
                          <tbody>
                            {fields.map((f, i) => {
                              const line = lines?.[f.name] ?? {};
                              const vid = Number(line.variant_id);
                              const v = variants[vid];
                              const meta = variantMeta[vid];
                              const detailLine = detail?.lines[i]?.variant_id === vid ? detail?.lines[i] : undefined;
                              const tracking = v?.tracking_type ?? detailLine?.tracking_type ?? 'NONE';
                              const avail = meta?.available_qty ?? null;
                              const overStock = kind === 'issue' && avail != null && Number(line.qty ?? 0) > Number(avail);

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
                                      extra={(
                                        <>
                                          {kind === 'issue' && avail != null && (
                                            <span className={`tabular-nums ${overStock ? 'miho-stock-out' : 'miho-stock-ok'}`}>
                                              · Tồn: {fmtNumber(avail)}
                                            </span>
                                          )}
                                          {tracking !== 'NONE' && (
                                            <Tag>{tracking === 'LOT' ? 'Theo lô' : 'Serial'}</Tag>
                                          )}
                                        </>
                                      )}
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
                                      <InputNumber<number> min={0} placeholder="SL" className="miho-w-full miho-num-right tabular-nums" />
                                    </Form.Item>
                                  </td>
                                  {kind === 'receipt' && (
                                    <td className="miho-order-lines-col-price">
                                      <Form.Item name={[f.name, 'unit_price']}>
                                        <InputNumber<number>
                                          min={0}
                                          placeholder="Đơn giá"
                                          className="miho-w-full miho-num-right tabular-nums"
                                          formatter={(x) => fmtNumber(x as number)}
                                          parser={(x) => Number((x ?? '').replace(/\D/g, ''))}
                                        />
                                      </Form.Item>
                                    </td>
                                  )}
                                  <td className="miho-order-lines-col-unit">
                                    <Form.Item name={[f.name, 'stock_status']}>
                                      <Select
                                        suffixIcon={SELECT_SUFFIX_ICON}
                                        className="miho-w-full"
                                        options={[{ value: 'GOOD', label: 'Tốt' }, { value: 'DEFECTIVE', label: 'Lỗi' }]}
                                      />
                                    </Form.Item>
                                  </td>
                                  {hasTrackedLine && (
                                    <td>
                                      {tracking === 'LOT' && kind === 'receipt' && (
                                        <Space size={8} wrap>
                                          <Form.Item name={[f.name, 'lot_no']} rules={[{ required: true, message: 'Nhập số lô' }]}>
                                            <Input placeholder="Số lô" className="miho-w-120" />
                                          </Form.Item>
                                          <Form.Item name={[f.name, 'mfg_date']}>
                                            <DatePicker format="DD/MM/YYYY" placeholder="NSX" className="miho-w-120" />
                                          </Form.Item>
                                          <Form.Item name={[f.name, 'exp_date']}>
                                            <DatePicker format="DD/MM/YYYY" placeholder="HSD" className="miho-w-120" />
                                          </Form.Item>
                                        </Space>
                                      )}
                                      {tracking === 'LOT' && kind === 'issue' && (
                                        <Form.Item name={[f.name, 'lot_id']} rules={[{ required: true, message: 'Chọn lô' }]}>
                                          <LotSelect
                                            variantId={vid}
                                            warehouseId={warehouseId}
                                            stockStatus={line.stock_status as string}
                                            fallback={line.lot_no as string | null}
                                          />
                                        </Form.Item>
                                      )}
                                      {tracking === 'SERIAL' && (
                                        <Form.Item name={[f.name, 'serial_nos']} rules={[{ required: true, message: 'Nhập serial' }]}>
                                          {kind === 'receipt'
                                            ? <Select mode="tags" tokenSeparators={[',', ' ', '\n']} open={false} className="miho-w-260"
                                                placeholder="Gõ/quét serial, Enter để thêm" />
                                            : <SerialPick variantId={vid} warehouseId={warehouseId}
                                                lotId={line.lot_id as number | undefined} />}
                                        </Form.Item>
                                      )}
                                      {tracking === 'NONE' && <Typography.Text type="secondary">—</Typography.Text>}
                                    </td>
                                  )}
                                  <td>
                                    <Form.Item name={[f.name, 'note']}>
                                      <Input placeholder="Ghi chú" className="miho-w-160" />
                                    </Form.Item>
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
                          const line = lines?.[f.name] ?? {};
                          const vid = Number(line.variant_id);
                          const v = variants[vid];
                          const detailLine = detail?.lines[i]?.variant_id === vid ? detail?.lines[i] : undefined;
                          const tracking = v?.tracking_type ?? detailLine?.tracking_type ?? 'NONE';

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
                                  <Select suffixIcon={SELECT_SUFFIX_ICON} options={(v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }))} />
                                </Form.Item>
                                <Form.Item name={[f.name, 'qty']} label="Số lượng" rules={[{ required: true, message: 'Nhập SL' }]}>
                                  <InputNumber<number> min={0} className="miho-w-full miho-num-right tabular-nums" />
                                </Form.Item>
                                {kind === 'receipt' && (
                                  <Form.Item name={[f.name, 'unit_price']} label="Đơn giá nhập">
                                    <InputNumber<number>
                                      min={0}
                                      className="miho-w-full miho-num-right tabular-nums"
                                      formatter={(x) => fmtNumber(x as number)}
                                      parser={(x) => Number((x ?? '').replace(/\D/g, ''))}
                                    />
                                  </Form.Item>
                                )}
                                <Form.Item name={[f.name, 'stock_status']} label="Tình trạng">
                                  <Select suffixIcon={SELECT_SUFFIX_ICON} options={[{ value: 'GOOD', label: 'Tốt' }, { value: 'DEFECTIVE', label: 'Lỗi' }]} />
                                </Form.Item>
                                {tracking === 'LOT' && kind === 'receipt' && (
                                  <>
                                    <Form.Item name={[f.name, 'lot_no']} label="Số lô" rules={[{ required: true, message: 'Nhập số lô' }]}>
                                      <Input />
                                    </Form.Item>
                                    <Form.Item name={[f.name, 'mfg_date']} label="NSX">
                                      <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
                                    </Form.Item>
                                    <Form.Item name={[f.name, 'exp_date']} label="Hạn dùng">
                                      <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
                                    </Form.Item>
                                  </>
                                )}
                                {tracking === 'LOT' && kind === 'issue' && (
                                  <Form.Item name={[f.name, 'lot_id']} label="Lô" rules={[{ required: true, message: 'Chọn lô' }]}>
                                    <LotSelect variantId={vid} warehouseId={warehouseId}
                                      stockStatus={line.stock_status as string} fallback={line.lot_no as string | null} />
                                  </Form.Item>
                                )}
                                {tracking === 'SERIAL' && (
                                  <Form.Item name={[f.name, 'serial_nos']} label="Serial" rules={[{ required: true, message: 'Nhập serial' }]}>
                                    {kind === 'receipt'
                                      ? <Select mode="tags" tokenSeparators={[',', ' ', '\n']} open={false} placeholder="Gõ/quét serial" />
                                      : <SerialPick variantId={vid} warehouseId={warehouseId} lotId={line.lot_id as number | undefined} />}
                                  </Form.Item>
                                )}
                                <Form.Item name={[f.name, 'note']} label="Ghi chú dòng">
                                  <Input />
                                </Form.Item>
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

              {lineCount > 0 && (
                <div className="miho-order-lines-footer">
                  <div className="tabular-nums">
                    Tổng cộng: <b>{lineCount}</b> dòng · <b>{fmtNumber(totalQty)}</b> sản phẩm
                    {kind === 'receipt' && (
                      <> · Tổng giá trị nhập: <b>{fmtNumber(Math.round(receiptTotal))}</b></>
                    )}
                  </div>
                  {editable && (
                    <Button size="small" icon={<Plus size={14} />} onClick={() => setProductPickerOpen(true)}>
                      Thêm sản phẩm khác
                    </Button>
                  )}
                </div>
              )}
            </FormSection>
          </Form>
        )}
        <AttachmentsPanel entityType="STOCK_DOCUMENT" entityId={detail?.id ?? null} />
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        warehouseId={warehouseId}
        existingQuantities={existingQuantities}
        defaultUnitMode="base"
        showPrice={false}
        showStock={kind === 'issue'}
        title={kind === 'receipt' ? 'Chọn sản phẩm nhập kho' : 'Chọn sản phẩm xuất kho'}
        confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm vào phiếu` : 'Thêm vào phiếu')}
        noWarehouseMessage="Chưa chọn Kho — chọn kho để xem số tồn khả dụng chính xác theo từng sản phẩm."
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />
    </Card>
  );
}
