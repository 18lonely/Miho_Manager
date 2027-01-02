import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Grid, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag, Tooltip,
  Typography,
} from 'antd';
import { MinusCircle, Package, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import { useAuth } from '@/auth/AuthContext';
import FileUpload from '@/components/FileUpload';
import { FilterBar, LookupSelect, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import { LotSelect, SerialPick } from './StockDocumentsPage';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'DONE' | 'CANCELLED';
type Disposition = 'MARK_DEFECTIVE' | 'REPAIR' | 'DESTROY';

interface ReportRow {
  id: number;
  code: string;
  warehouse_name: string;
  disposition: Disposition;
  status: Status;
  line_count: number;
  total_qty: string;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
  approved_by_name: string | null;
  done_at: string | null;
}

interface ReportLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: string;
  unit_name: string;
  lot_id: number | null;
  lot_no: string | null;
  exp_date: string | null;
  qty: string;
  serial_nos: string[] | null;
  reason_id: number | null;
  reason_name: string | null;
  file_id: number | null;
  file_name: string | null;
  file_url: string | null;
}

interface ReportDetail extends ReportRow {
  warehouse_id: number;
  approved_at: string | null;
  document_id: number | null;
  document_code: string | null;
  document_type: string | null;
  document_value: string | null;
  version: number;
  lines: ReportLine[];
}

const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  PENDING_APPROVAL: <Tag color="orange">Chờ duyệt</Tag>,
  APPROVED: <Tag color="blue">Đã duyệt</Tag>,
  DONE: <Tag color="green">Đã xử lý</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

const DISPOSITION: Record<Disposition, { label: string; hint: string }> = {
  MARK_DEFECTIVE: { label: 'Ghi nhận lỗi', hint: 'Chuyển hàng Tốt sang tình trạng Lỗi trong cùng kho (không đổi giá vốn).' },
  REPAIR: { label: 'Sửa xong', hint: 'Chuyển hàng Lỗi đã sửa về tình trạng Tốt.' },
  DESTROY: { label: 'Huỷ hàng', hint: 'Xuất huỷ hàng Lỗi, ghi Nợ 632. Phải gửi duyệt và được duyệt trước khi xử lý.' },
};

/** Ảnh / file minh chứng của dòng: lưu id file, hiện tên file đã tải. */
function PhotoField({ value, onChange, names, onName }: {
  value?: number | null;
  onChange?: (v: number | null) => void;
  names: Record<number, string>;
  onName: (id: number, name: string) => void;
}) {
  return (
    <Space>
      <FileUpload label="Ảnh" accept=".jpg,.jpeg,.png,.webp,.pdf" onUploaded={(f) => { onName(f.id, f.original_name); onChange?.(f.id); }} />
      {value ? (
        <>
          <Typography.Text ellipsis className="miho-max-w-160">{names[value] ?? `#${value}`}</Typography.Text>
          <MinusCircle onClick={() => onChange?.(null)} />
        </>
      ) : null}
    </Space>
  );
}

export default function DamagesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; available_qty?: string | null }>>({});
  const [fileNames, setFileNames] = useState<Record<number, string>>({});
  /** Hộp nhập lý do khi trả về / huỷ phiếu. */
  const [asking, setAsking] = useState<'reject' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const wh = Form.useWatch('warehouse_id', form) as number | undefined;
  const disposition = Form.useWatch('disposition', form) as Disposition | undefined;
  const lines = Form.useWatch('lines', form) as Record<string, unknown>[] | undefined;
  const fromStatus = disposition === 'MARK_DEFECTIVE' ? 'GOOD' : 'DEFECTIVE';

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

  const list = usePaged<ReportRow>('/damage-reports', { ...filters, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/damage-reports'] });
  const canExport = can('inventory.damage.view') && can('inventory.damage.export');
  const canCreate = can('inventory.damage.create');
  const editable = editing === 'new' ? can('inventory.damage.create') : detail?.status === 'DRAFT' && can('inventory.damage.update');
  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const fill = async (d: ReportDetail) => {
    setDetail(d);
    setFileNames((m) => ({ ...m, ...Object.fromEntries(d.lines.filter((l) => l.file_id).map((l) => [l.file_id, l.file_name ?? ''])) }));
    remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
    form.setFieldsValue({
      ...d,
      lines: d.lines.map((l) => ({
        variant_id: l.variant_id, qty: Number(l.qty), lot_id: l.lot_id, lot_no: l.lot_no, serial_nos: l.serial_nos ?? [],
        reason_id: l.reason_id, file_id: l.file_id,
      })),
    });
  };

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ disposition: 'MARK_DEFECTIVE', lines: [] });
    } else {
      await fill((await api.get<ReportDetail>(`/damage-reports/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => {
    setEditing(null);
    setDetail(null);
    setProductPickerOpen(false);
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
        ? current.findIndex((l) => Number(l?.variant_id) === item.variant.id)
        : -1;
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        current.push({
          variant_id: item.variant.id,
          qty: item.qty,
          serial_nos: [],
        });
      }
    }
    form.setFieldValue('lines', current);
  };

  /** Lưu nháp, rồi tuỳ chọn xử lý ngay (ghi nhận lỗi / sửa xong) hoặc gửi duyệt (huỷ hàng). */
  const save = useMutation({
    mutationFn: async ({ v, then }: { v: Record<string, unknown>; then: 'process' | 'submit' | null }) => {
      const body = { ...v, version: detail?.version };
      const saved = (editing === 'new'
        ? await api.post<ReportDetail>('/damage-reports', body)
        : await api.put<ReportDetail>(`/damage-reports/${editing}`, body)).data;
      return then ? (await api.post<ReportDetail>(`/damage-reports/${saved.id}/${then}`)).data : saved;
    },
    onSuccess: async (d, { then }) => {
      message.success(then === 'process' ? `Đã xử lý ${d.code}` : then === 'submit' ? `Đã gửi duyệt ${d.code}` : `Đã lưu ${d.code}`);
      setEditing(d.id);
      await fill(d);
      reload();
    },
    onError: async (e) => {
      message.error(applyFormErrors(form, e) ?? problemOf(e).title);
      reload();
    },
  });

  const action = useMutation({
    mutationFn: async ({ what, why }: { what: 'approve' | 'reject' | 'process' | 'cancel' | 'delete'; why?: string }) => {
      const id = detail!.id;
      if (what === 'delete') return api.delete(`/damage-reports/${id}`).then(() => null);
      return (await api.post<ReportDetail>(`/damage-reports/${id}/${what}`, why !== undefined ? { reason: why } : {})).data;
    },
    onSuccess: async (d, { what }) => {
      message.success({ approve: 'Đã duyệt', reject: 'Đã trả về nháp', process: 'Đã xử lý', cancel: 'Đã huỷ phiếu', delete: 'Đã xoá nháp' }[what]);
      setAsking(null);
      reload();
      if (d) await fill(d);
      else close();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const submit = (then: 'process' | 'submit' | null) =>
    form.validateFields().then((v) => save.mutate({ v, then })).catch(() => undefined);
  const status = detail?.status;
  const disp = (detail?.disposition ?? disposition) as Disposition | undefined;

  return (
    <Card title="Hàng lỗi / hỏng"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/damage-reports/export"
              params={exportParams}
              fallbackFilename="hang-loi.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo phiếu</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, ghi chú" onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="warehouses" placeholder="Kho" className="miho-w-180"
          value={filters.warehouse_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, warehouse_id: v }); setPage(1); }} />
        <Select allowClear placeholder="Cách xử lý" className="miho-w-160"
          value={filters.disposition as Disposition | undefined}
          options={Object.entries(DISPOSITION).map(([value, d]) => ({ value, label: d.label }))}
          onChange={(v) => { setFilters({ ...filters, disposition: v }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={Object.keys(STATUS).map((s) => ({ value: s, label: STATUS[s as Status] }))}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
        <ListFilterTools module="damage-reports" tableKey="damage-reports" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<ReportRow> tableKey="damage-reports"
        sorting={{ module: 'damage-reports', value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 160 },
          { title: 'Cách xử lý', dataIndex: 'disposition', width: 130, render: (d: Disposition) => DISPOSITION[d]?.label ?? d },
          { title: 'Số dòng', dataIndex: 'line_count', width: 80, align: 'right' },
          { title: 'Tổng SL', dataIndex: 'total_qty', width: 90, align: 'right', render: fmtNumber },
          { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s: Status) => STATUS[s] },
          { title: 'Người duyệt', dataIndex: 'approved_by_name', width: 140 },
          { title: 'Xử lý lúc', dataIndex: 'done_at', width: 140, render: fmtDateTime },
          { title: 'Ghi chú', dataIndex: 'note' },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1200} onClose={close}
        title={editing === 'new' ? 'Tạo phiếu hàng lỗi / hỏng' : `Phiếu hàng lỗi ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can('inventory.damage.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ what: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(null)}>Lưu nháp</Button>}
            {editable && disp !== 'DESTROY' && can('inventory.damage.post') && (
              <Popconfirm title={`${disp ? DISPOSITION[disp].hint : ''} Xử lý ngay?`} okText="Xử lý" cancelText="Không"
                onConfirm={() => submit('process')}>
                <Button type="primary" loading={save.isPending}>Lưu & xử lý</Button>
              </Popconfirm>
            )}
            {editable && disp === 'DESTROY' && (
              <Button type="primary" loading={save.isPending} onClick={() => submit('submit')}>Lưu & gửi duyệt</Button>
            )}
            {status === 'PENDING_APPROVAL' && can('inventory.damage.approve') && (
              <>
                <Button onClick={() => { setReason(''); setAsking('reject'); }}>Trả về</Button>
                <Popconfirm title="Duyệt huỷ hàng lỗi?" okText="Duyệt" cancelText="Không" onConfirm={() => action.mutateAsync({ what: 'approve' })}>
                  <Button type="primary" loading={action.isPending}>Duyệt</Button>
                </Popconfirm>
              </>
            )}
            {status === 'APPROVED' && can('inventory.damage.post') && (
              <Popconfirm title="Xuất huỷ hàng lỗi? Hàng ra khỏi kho, giá vốn ghi Nợ 632." okText="Xuất huỷ" cancelText="Không"
                onConfirm={() => action.mutateAsync({ what: 'process' })}>
                <Button type="primary" danger loading={action.isPending}>Xuất huỷ</Button>
              </Popconfirm>
            )}
            {(status === 'DRAFT' || status === 'PENDING_APPROVAL' || status === 'APPROVED') && can('inventory.damage.cancel') && (
              <Button danger onClick={() => { setReason(''); setAsking('cancel'); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {detail && detail.status !== 'DRAFT' ? (
          <>
            {detail.status === 'PENDING_APPROVAL' && (
              <Alert type="warning" showIcon className="miho-mb-3" message="Phiếu huỷ hàng lỗi đang chờ duyệt." />
            )}
            <Descriptions size="small" column={3} bordered className="miho-mb-3">
              <Descriptions.Item label="Số phiếu">{detail.code}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">{STATUS[detail.status]}</Descriptions.Item>
              <Descriptions.Item label="Cách xử lý">{DISPOSITION[detail.disposition]?.label}</Descriptions.Item>
              <Descriptions.Item label="Kho">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name} · {fmtDateTime(detail.created_at)}</Descriptions.Item>
              <Descriptions.Item label="Người duyệt">
                {detail.approved_by_name ? `${detail.approved_by_name} · ${fmtDateTime(detail.approved_at)}` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="Phiếu kho">
                {detail.document_type === 'DAMAGE'
                  ? <a onClick={() => navigate(`/inventory/issues?open=${detail.document_id}`)}>{detail.document_code}</a>
                  : detail.document_code}
              </Descriptions.Item>
              <Descriptions.Item label="Giá trị">{can('inventory.stock.view_value') ? fmtNumber(detail.document_value) : ''}</Descriptions.Item>
              <Descriptions.Item label="Xử lý lúc">{fmtDateTime(detail.done_at)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={3}>{detail.note}</Descriptions.Item>
            </Descriptions>
            <Table<ReportLine>
              rowKey="id" size="small" className="miho-detail-table" pagination={false} scroll={{ x: 'max-content' }} dataSource={detail.lines}
              columns={[
                {
                  title: 'Sản phẩm / SKU',
                  key: 'product',
                  width: 260,
                  render: (_, l) => <ProductLineCell sku={l.sku} name={l.variant_name} imageUrl={l.image_thumb_url} />,
                },
                { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
                { title: 'Lô', dataIndex: 'lot_no', width: 110 },
                { title: 'Serial', dataIndex: 'serial_nos', width: 180, render: (s: string[] | null) => s?.join(', ') },
                { title: 'Số lượng', dataIndex: 'qty', width: 90, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Lý do', dataIndex: 'reason_name', width: 140 },
                { title: 'Ảnh', dataIndex: 'file_url', width: 140,
                  render: (u: string | null, l) => (u ? <a href={u} target="_blank" rel="noreferrer">{l.file_name ?? 'Xem'}</a> : '') },
              ]}
            />
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable}>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="warehouse_id" label="Kho" rules={[{ required: true, message: 'Chọn kho' }]}>
                  <RefSelect catalog="warehouses" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="disposition" label="Cách xử lý" rules={[{ required: true, message: 'Chọn cách xử lý' }]}>
                  <Select options={Object.entries(DISPOSITION).map(([value, d]) => ({ value, label: d.label }))}
                    onChange={() => (lines ?? []).forEach((_, i) => {
                      form.setFieldValue(['lines', i, 'lot_id'], undefined);
                      form.setFieldValue(['lines', i, 'serial_nos'], []);
                    })} />
                </Form.Item>
              </Col>
              <Col span={12}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
            </Row>
            {disposition && <Alert type="info" showIcon className="miho-mb-3" message={DISPOSITION[disposition].hint} />}
            <FormSection
              title="Chi tiết hàng lỗi"
              description="Chọn sản phẩm xử lý (số lượng tính theo ĐVT cơ sở), lý do và ảnh minh chứng"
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
                      throw new Error('Vui lòng chọn ít nhất 1 sản phẩm cho phiếu hàng lỗi');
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
                            description="Chưa có sản phẩm trong phiếu hàng lỗi. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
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
                              <th className="miho-order-lines-col-qty">SL (ĐVT cơ sở)</th>
                              {hasTrackedLine && <th>Lô / Serial</th>}
                              <th>Lý do</th>
                              <th>Ảnh / minh chứng</th>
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
                              const baseUnitName = v?.units?.find((u) => u.is_base)?.name ?? detailLine?.unit_name ?? '';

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
                                          {baseUnitName && <span>· ĐVT: {baseUnitName}</span>}
                                          {tracking !== 'NONE' && (
                                            <Tag>{tracking === 'LOT' ? 'Theo lô' : 'Serial'}</Tag>
                                          )}
                                        </>
                                      )}
                                    />
                                  </td>
                                  <td className="miho-order-lines-col-qty">
                                    <Form.Item name={[f.name, 'qty']} rules={[{ required: true, message: 'Nhập SL' }]}>
                                      <InputNumber<number> min={0} placeholder="SL" className="miho-w-full miho-num-right tabular-nums" />
                                    </Form.Item>
                                  </td>
                                  {hasTrackedLine && (
                                    <td>
                                      {tracking === 'LOT' && (
                                        <Form.Item name={[f.name, 'lot_id']} rules={[{ required: true, message: 'Chọn lô' }]}>
                                          <LotSelect variantId={vid} warehouseId={wh} stockStatus={fromStatus}
                                            fallback={line.lot_no as string | null} />
                                        </Form.Item>
                                      )}
                                      {tracking === 'SERIAL' && (
                                        <Form.Item name={[f.name, 'serial_nos']} rules={[{ required: true, message: 'Chọn serial' }]}>
                                          <SerialPick variantId={vid} warehouseId={wh} lotId={line.lot_id as number | undefined}
                                            stockStatus={fromStatus} />
                                        </Form.Item>
                                      )}
                                      {tracking === 'NONE' && <Typography.Text type="secondary">—</Typography.Text>}
                                    </td>
                                  )}
                                  <td>
                                    <Form.Item name={[f.name, 'reason_id']}
                                      rules={[{ required: disposition === 'MARK_DEFECTIVE', message: 'Chọn lý do' }]}>
                                      <LookupSelect type="DAMAGE_REASON" className="miho-w-180" />
                                    </Form.Item>
                                  </td>
                                  <td>
                                    <Form.Item name={[f.name, 'file_id']}>
                                      <PhotoField names={fileNames} onName={(id, n) => setFileNames((m) => ({ ...m, [id]: n }))} />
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
                          const baseUnitName = v?.units?.find((u) => u.is_base)?.name ?? detailLine?.unit_name ?? 'ĐVT cơ sở';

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
                                <Form.Item name={[f.name, 'qty']} label={`SL (${baseUnitName})`} rules={[{ required: true, message: 'Nhập SL' }]}>
                                  <InputNumber<number> min={0} className="miho-w-full miho-num-right tabular-nums" />
                                </Form.Item>
                                <Form.Item name={[f.name, 'reason_id']} label="Lý do"
                                  rules={[{ required: disposition === 'MARK_DEFECTIVE', message: 'Chọn lý do' }]}>
                                  <LookupSelect type="DAMAGE_REASON" />
                                </Form.Item>
                                {tracking === 'LOT' && (
                                  <Form.Item name={[f.name, 'lot_id']} label="Lô" rules={[{ required: true, message: 'Chọn lô' }]}>
                                    <LotSelect variantId={vid} warehouseId={wh} stockStatus={fromStatus}
                                      fallback={line.lot_no as string | null} />
                                  </Form.Item>
                                )}
                                {tracking === 'SERIAL' && (
                                  <Form.Item name={[f.name, 'serial_nos']} label="Serial" rules={[{ required: true, message: 'Chọn serial' }]}>
                                    <SerialPick variantId={vid} warehouseId={wh} lotId={line.lot_id as number | undefined}
                                      stockStatus={fromStatus} />
                                  </Form.Item>
                                )}
                                <Form.Item name={[f.name, 'file_id']} label="Ảnh / minh chứng">
                                  <PhotoField names={fileNames} onName={(id, n) => setFileNames((m) => ({ ...m, [id]: n }))} />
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
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        warehouseId={wh}
        existingQuantities={existingQuantities}
        defaultUnitMode="base"
        showUnit={false}
        showPrice={false}
        title="Chọn sản phẩm báo hàng lỗi"
        confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm vào phiếu` : 'Thêm vào phiếu')}
        noWarehouseMessage="Chưa chọn Kho — chọn kho để xem số tồn khả dụng tham khảo theo từng sản phẩm."
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />

      <CrudPopup open={asking !== null} variant="confirm" title={asking === 'reject' ? 'Trả phiếu về nháp' : 'Huỷ phiếu hàng lỗi'}
        okText={asking === 'reject' ? 'Trả về' : 'Huỷ phiếu'} cancelText="Đóng" okDanger={asking === 'cancel'} okDisabled={!reason.trim()}
        confirmLoading={action.isPending} onClose={() => setAsking(null)}
        onOk={() => action.mutate({ what: asking!, why: reason.trim() })}>
        <Input.TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" />
      </CrudPopup>
    </Card>
  );
}
