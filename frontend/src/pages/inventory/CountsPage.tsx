import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Popconfirm, Radio, Row, Select, Space, Switch,
  Table, Tag, Typography,
} from 'antd';
import { Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import ProductPickerPopup, { ProductLineCell, ProductPickerTrigger, type VariantPickerItem } from '@/components/ProductPickerPopup';
import { STOCK_STATUS } from './StockPage';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'COUNTING' | 'REVIEW' | 'APPROVED' | 'CANCELLED';
type Scope = 'ALL' | 'CATEGORY' | 'LOCATION';

interface CountRow {
  id: number;
  code: string;
  warehouse_name: string;
  scope_type: Scope;
  status: Status;
  line_count: number;
  counted_count: number;
  snapshot_at: string | null;
  approved_at: string | null;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
}

interface CountLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: string;
  unit_name: string;
  location_code: string | null;
  lot_no: string | null;
  exp_date: string | null;
  stock_status: string;
  system_qty: string;
  moves_after_snapshot: string;
  counted_qty: string | null;
  diff_qty: string | null;
  unit_cost: string | null;
  diff_value: string | null;
  reason: string | null;
  counted_by_name: string | null;
  counted_at: string | null;
}

interface CountDetail extends CountRow {
  warehouse_id: number;
  scope_ids: number[] | null;
  approved_by_name: string | null;
  adjustment_document_id: number | null;
  adjustment_document_code: string | null;
  surplus_document_id: number | null;
  surplus_document_code: string | null;
  version: number;
  lines: CountLine[];
}

const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  COUNTING: <Tag color="blue">Đang đếm</Tag>,
  REVIEW: <Tag color="orange">Chờ duyệt</Tag>,
  APPROVED: <Tag color="green">Đã duyệt</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

const SCOPE: Record<Scope, string> = { ALL: 'Toàn kho', CATEGORY: 'Theo danh mục', LOCATION: 'Theo vị trí' };

/** Số đang sửa trên màn đếm: id dòng → (SL đếm, nguyên nhân). */
type Edits = Record<number, { counted_qty: number | null; reason: string | null }>;

export default function CountsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [addForm] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [detail, setDetail] = useState<CountDetail | null>(null);
  const [edits, setEdits] = useState<Edits>({});
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [adding, setAdding] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [addVariant, setAddVariant] = useState<VariantPickerItem | null>(null);
  const [asking, setAsking] = useState<'recount' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const wh = Form.useWatch('warehouse_id', form) as number | undefined;
  const scope = Form.useWatch('scope_type', form) as Scope | undefined;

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

  const list = usePaged<CountRow>('/stock-counts', { ...filters, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/stock-counts'] });
  const canExport = can('inventory.count.view') && can('inventory.count.export');
  const canCreate = can('inventory.count.create');
  const status = detail?.status;
  const editable = editing === 'new' ? can('inventory.count.create') : status === 'DRAFT' && can('inventory.count.create');
  const counting = status === 'COUNTING' && can('inventory.count.update');
  const dirty = Object.keys(edits).length > 0;

  const fill = (d: CountDetail) => {
    setDetail(d);
    setEdits({});
    setFormDirty(false);
    form.setFieldsValue({ ...d, scope_ids: d.scope_ids ?? [] });
  };
  const open = async (id: number | 'new') => {
    form.resetFields();
    setOnlyIssues(false);
    if (id === 'new') {
      setDetail(null);
      setEdits({});
      form.setFieldsValue({ scope_type: 'ALL', scope_ids: [] });
    } else {
      fill((await api.get<CountDetail>(`/stock-counts/${id}`)).data);
    }
    setFormDirty(false);
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); setFormDirty(false); };
  useOpenParam(open);

  const done = (d: CountDetail | null, msg: string) => {
    message.success(msg);
    reload();
    if (d) { setEditing(d.id); fill(d); } else close();
  };
  const fail = (e: unknown) => void message.error(problemOf(e).title);

  const save = useMutation({
    mutationFn: async ({ v, thenStart }: { v: Record<string, unknown>; thenStart: boolean }) => {
      const body = { ...v, version: detail?.version };
      const saved = (editing === 'new'
        ? await api.post<CountDetail>('/stock-counts', body)
        : await api.put<CountDetail>(`/stock-counts/${editing}`, body)).data;
      return thenStart ? (await api.post<CountDetail>(`/stock-counts/${saved.id}/start`)).data : saved;
    },
    onSuccess: (d, { thenStart }) => done(d, thenStart ? `Đã chụp sổ, ${d.lines.length} dòng cần đếm` : `Đã lưu ${d.code}`),
    onError: (e) => void message.error(applyFormErrors(form, e) ?? problemOf(e).title),
  });

  /** Lưu các số đếm đã sửa (nếu có), rồi tuỳ chọn gửi duyệt. */
  const saveCounts = useMutation({
    mutationFn: async ({ thenSubmit }: { thenSubmit: boolean }) => {
      const id = detail!.id;
      let d = detail!;
      if (dirty) {
        const lines = Object.entries(edits).map(([line_id, e]) => ({ line_id: Number(line_id), ...e }));
        d = (await api.post<CountDetail>(`/stock-counts/${id}/counts`, { lines })).data;
      }
      return thenSubmit ? (await api.post<CountDetail>(`/stock-counts/${id}/submit`)).data : d;
    },
    onSuccess: (d, { thenSubmit }) => done(d, thenSubmit ? 'Đã gửi duyệt' : 'Đã lưu số đếm'),
    onError: fail,
  });

  const action = useMutation({
    mutationFn: async ({ what, why }: { what: 'approve' | 'recount' | 'cancel' | 'delete'; why?: string }) => {
      const id = detail!.id;
      if (what === 'delete') return api.delete(`/stock-counts/${id}`).then(() => null);
      return (await api.post<CountDetail>(`/stock-counts/${id}/${what}`, why !== undefined ? { reason: why } : {})).data;
    },
    onSuccess: (d, { what }) => {
      setAsking(null);
      done(d, { approve: 'Đã duyệt, đã sinh phiếu điều chỉnh', recount: 'Đã trả về đếm lại', cancel: 'Đã huỷ phiếu', delete: 'Đã xoá nháp' }[what]);
    },
    onError: fail,
  });

  const addLine = useMutation({
    mutationFn: async (v: Record<string, unknown>) => (await api.post<CountDetail>(`/stock-counts/${detail!.id}/lines`, v)).data,
    onSuccess: (d) => { setAdding(false); done(d, 'Đã thêm dòng'); },
    onError: (e) => void message.error(applyFormErrors(addForm, e) ?? problemOf(e).title),
  });

  const counted = (l: CountLine) => (l.id in edits ? edits[l.id].counted_qty : l.counted_qty === null ? null : Number(l.counted_qty));
  const expected = (l: CountLine) => Number(l.system_qty) + Number(l.moves_after_snapshot);
  const diffOf = (l: CountLine) => {
    const c = counted(l);
    return c === null ? null : c - expected(l);
  };
  const setEdit = (l: CountLine, patch: Partial<Edits[number]>) =>
    setEdits({ ...edits, [l.id]: { counted_qty: counted(l), reason: edits[l.id]?.reason ?? l.reason, ...patch } });
  const lines = (detail?.lines ?? []).filter((l) => !onlyIssues || diffOf(l) === null || diffOf(l) !== 0);
  const seeValue = can('inventory.stock.view_value');
  const totalValue = (detail?.lines ?? []).reduce((s, l) => s + Number(l.diff_value ?? 0), 0);
  const docLink = (path: string, id: number | null, code: string | null) =>
    id ? <a onClick={() => navigate(`${path}?open=${id}`)}>{code}</a> : null;

  return (
    <Card title="Kiểm kê"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/stock-counts/export"
              params={exportParams}
              fallbackFilename="kiem-ke.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo phiếu kiểm kê</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, ghi chú" onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="warehouses" placeholder="Kho" className="miho-w-180"
          value={filters.warehouse_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, warehouse_id: v }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={Object.keys(STATUS).map((s) => ({ value: s, label: STATUS[s as Status] }))}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
        <ListFilterTools module="stock-counts" tableKey="stock-counts" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<CountRow> tableKey="stock-counts"
        sorting={{ module: 'stock-counts', value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 160 },
          { title: 'Phạm vi', dataIndex: 'scope_type', width: 130, render: (s: Scope) => SCOPE[s] },
          { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (s: Status) => STATUS[s] },
          { title: 'Đã đếm', key: 'progress', width: 100, align: 'right', render: (_, r) => `${r.counted_count}/${r.line_count}` },
          { title: 'Chụp sổ', dataIndex: 'snapshot_at', width: 140, render: fmtDateTime },
          { title: 'Duyệt', dataIndex: 'approved_at', width: 140, render: fmtDateTime },
          { title: 'Ghi chú', dataIndex: 'note' },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1300} onClose={close} isDirty={dirty || formDirty}
        title={editing === 'new' ? 'Tạo phiếu kiểm kê' : `Phiếu kiểm kê ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {status === 'DRAFT' && can('inventory.count.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail!.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ what: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => form.validateFields().then((v) => save.mutate({ v, thenStart: false })).catch(() => undefined)}>Lưu nháp</Button>}
            {editable && (
              <Popconfirm title="Bắt đầu kiểm? Hệ thống chụp số tồn sổ sách tại thời điểm này; kho vẫn nhập / xuất bình thường."
                okText="Bắt đầu" cancelText="Không"
                onConfirm={() => form.validateFields().then((v) => save.mutate({ v, thenStart: true })).catch(() => undefined)}>
                <Button type="primary" loading={save.isPending}>Lưu & bắt đầu kiểm</Button>
              </Popconfirm>
            )}
            {counting && <Button icon={<Plus />} onClick={() => { addForm.resetFields(); setAddVariant(null); setAdding(true); }}>Thêm dòng</Button>}
            {counting && <Button disabled={!dirty} loading={saveCounts.isPending} onClick={() => saveCounts.mutate({ thenSubmit: false })}>Lưu số đếm</Button>}
            {counting && (
              <Popconfirm title="Gửi duyệt chênh lệch? Mọi dòng phải đã nhập SL đếm." okText="Gửi duyệt" cancelText="Không"
                onConfirm={() => saveCounts.mutateAsync({ thenSubmit: true })}>
                <Button type="primary" loading={saveCounts.isPending}>Lưu & gửi duyệt</Button>
              </Popconfirm>
            )}
            {status === 'REVIEW' && can('inventory.count.approve') && (
              <>
                <Button onClick={() => { setReason(''); setAsking('recount'); }}>Đếm lại</Button>
                <Popconfirm title="Duyệt chênh lệch? Hệ thống sinh phiếu nhập thừa / xuất thiếu và bút toán (3381 / 1381)."
                  okText="Duyệt" cancelText="Không" onConfirm={() => action.mutateAsync({ what: 'approve' })}>
                  <Button type="primary" loading={action.isPending}>Duyệt</Button>
                </Popconfirm>
              </>
            )}
            {(status === 'DRAFT' || status === 'COUNTING' || status === 'REVIEW') && can('inventory.count.cancel') && (
              <Button danger onClick={() => { setReason(''); setAsking('cancel'); }}>Huỷ phiếu</Button>
            )}
          </Space>
        )}>
        {!detail || detail.status === 'DRAFT' ? (
          <Form form={form} layout="vertical" disabled={!editable} onValuesChange={() => setFormDirty(true)}>
            <Row gutter={[12, 0]}>
              <Col xs={24} md={8}>
                <Form.Item name="warehouse_id" label="Kho" rules={[{ required: true, message: 'Chọn kho' }]}>
                  <RefSelect catalog="warehouses" onChange={() => scope === 'LOCATION' && form.setFieldValue('scope_ids', [])} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="scope_type" label="Phạm vi">
                  <Radio.Group className="miho-radio-group-wrap" optionType="button" onChange={() => form.setFieldValue('scope_ids', [])}
                    options={Object.entries(SCOPE).map(([value, label]) => ({ value, label }))} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                {scope === 'CATEGORY' && (
                  <Form.Item name="scope_ids" label="Danh mục (gồm danh mục con)" rules={[{ required: true, message: 'Chọn danh mục' }]}>
                    <RefSelect catalog="product-categories" mode="multiple" />
                  </Form.Item>
                )}
                {scope === 'LOCATION' && (
                  <Form.Item name="scope_ids" label="Vị trí" rules={[{ required: true, message: 'Chọn vị trí' }]}>
                    <RefSelect catalog="warehouse-locations" mode="multiple" params={{ warehouse_id: wh }} disabled={!wh} />
                  </Form.Item>
                )}
              </Col>
              <Col span={24}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
            </Row>
            <Alert type="info" showIcon message={
              'Bắt đầu kiểm sẽ chụp số tồn sổ sách (các dòng tồn Tốt / Lỗi theo SKU × lô) trong phạm vi. Kho không bị khoá: '
              + 'chênh lệch = thực đếm − (sổ lúc chụp + nhập / xuất sau thời điểm chụp).'} />
          </Form>
        ) : (
          <>
            {detail.status === 'COUNTING' && (
              <Alert type="info" showIcon className="miho-mb-3"
                message="Nhập SL thực đếm theo ĐVT cơ sở rồi bấm Lưu số đếm (nhiều người có thể đếm song song các dòng khác nhau). Hàng có mà sổ không có: Thêm dòng." />
            )}
            <Descriptions size="small" column={{ xs: 1, sm: 2, md: 4 }} bordered className="miho-mb-3">
              <Descriptions.Item label="Số phiếu">{detail.code}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">{STATUS[detail.status] ?? detail.status}</Descriptions.Item>
              <Descriptions.Item label="Kho">{detail.warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Phạm vi">{SCOPE[detail.scope_type]}</Descriptions.Item>
              <Descriptions.Item label="Chụp sổ">{fmtDateTime(detail.snapshot_at)}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
              <Descriptions.Item label="Duyệt">
                {detail.approved_by_name ? `${detail.approved_by_name} · ${fmtDateTime(detail.approved_at)}` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="Giá trị chênh lệch">{seeValue ? fmtNumber(totalValue) : ''}</Descriptions.Item>
              <Descriptions.Item label="Phiếu xuất thiếu">{docLink('/inventory/issues', detail.adjustment_document_id, detail.adjustment_document_code)}</Descriptions.Item>
              <Descriptions.Item label="Phiếu nhập thừa">{docLink('/inventory/receipts', detail.surplus_document_id, detail.surplus_document_code)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={2}>{detail.note}</Descriptions.Item>
            </Descriptions>
            <Space className="miho-mb-2">
              <Switch size="small" checked={onlyIssues} onChange={setOnlyIssues} />
              <Typography.Text>Chỉ hiện dòng chưa đếm / lệch</Typography.Text>
              <Typography.Text type="secondary">
                Đã đếm {detail.lines.filter((l) => counted(l) !== null).length}/{detail.lines.length}
              </Typography.Text>
            </Space>
            <Table<CountLine>
              rowKey="id" size="small" className="miho-detail-table" dataSource={lines} scroll={{ x: 'max-content' }} pagination={{ pageSize: 100, showSizeChanger: false, hideOnSinglePage: true }}
              columns={[
                { title: 'Vị trí', dataIndex: 'location_code', width: 80 },
                {
                  title: 'Sản phẩm / SKU',
                  key: 'product',
                  width: 260,
                  render: (_, l) => <ProductLineCell sku={l.sku} name={l.variant_name} imageUrl={l.image_thumb_url} />,
                },
                { title: 'Lô', dataIndex: 'lot_no', width: 90 },
                { title: 'Tình trạng', dataIndex: 'stock_status', width: 80, render: (s: string) => STOCK_STATUS[s] ?? s },
                { title: 'ĐVT', dataIndex: 'unit_name', width: 60 },
                { title: 'Sổ lúc chụp', dataIndex: 'system_qty', width: 90, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Nhập/xuất sau chụp', dataIndex: 'moves_after_snapshot', width: 100, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'Thực đếm', key: 'counted', width: 120, align: 'right', className: 'tabular-nums', render: (_, l) => (counting
                  ? <InputNumber<number> min={0} value={counted(l)} className="miho-w-100"
                      onChange={(v) => setEdit(l, { counted_qty: v ?? null })} />
                  : fmtNumber(l.counted_qty)) },
                { title: 'Chênh lệch', key: 'diff', width: 90, align: 'right', className: 'tabular-nums', render: (_, l) => {
                  const d = diffOf(l);
                  return d === null || d === 0 ? fmtNumber(d) : <Typography.Text type={d < 0 ? 'danger' : 'success'}>{fmtNumber(d)}</Typography.Text>;
                } },
                ...(seeValue ? [{ title: 'Giá trị CL', dataIndex: 'diff_value', width: 100, align: 'right' as const, className: 'tabular-nums', render: fmtNumber }] : []),
                { title: 'Nguyên nhân', key: 'reason', width: 180, render: (_: unknown, l: CountLine) => (counting
                  ? <Input value={edits[l.id]?.reason ?? l.reason ?? ''} onChange={(e) => setEdit(l, { reason: e.target.value })} />
                  : l.reason) },
                { title: 'Người đếm', dataIndex: 'counted_by_name', width: 120 },
              ]}
            />
          </>
        )}
      </CrudPopup>

      <CrudPopup open={adding} variant="compact" title="Thêm dòng đếm được" okText="Thêm" cancelText="Đóng" confirmLoading={addLine.isPending}
        onClose={() => { setAdding(false); setProductPickerOpen(false); }} onOk={() => addForm.validateFields().then((v) => addLine.mutate(v)).catch(() => undefined)}>
        <Form form={addForm} layout="vertical" initialValues={{ stock_status: 'GOOD' }}>
          <Form.Item name="variant_id" label="Sản phẩm / SKU" rules={[{ required: true, message: 'Vui lòng chọn sản phẩm' }]}>
            <ProductPickerTrigger
              product={addVariant}
              placeholder="Nhấn để chọn sản phẩm kiểm kê…"
              onOpen={() => setProductPickerOpen(true)}
              onClear={() => {
                setAddVariant(null);
                addForm.setFieldValue('variant_id', undefined);
              }}
            />
          </Form.Item>
          {addVariant?.tracking_type === 'LOT' && (
            <Form.Item name="lot_no" label="Số lô (lô đã có của SKU)" rules={[{ required: true, message: 'Nhập số lô' }]}><Input /></Form.Item>
          )}
          <Space>
            <Form.Item name="stock_status" label="Tình trạng">
              <Select className="miho-w-120" options={[{ value: 'GOOD', label: 'Tốt' }, { value: 'DEFECTIVE', label: 'Lỗi' }]} />
            </Form.Item>
            <Form.Item name="counted_qty" label="SL đếm (ĐVT cơ sở)" rules={[{ required: true, message: 'Nhập SL' }]}>
              <InputNumber<number> min={0} className="miho-w-140" />
            </Form.Item>
          </Space>
          <Form.Item name="reason" label="Nguyên nhân"><Input /></Form.Item>
        </Form>
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        selectionMode="single"
        selectedId={addVariant?.id ?? null}
        warehouseId={detail?.warehouse_id}
        defaultUnitMode="base"
        showUnit={false}
        showPrice={false}
        showQuantity={false}
        title="Chọn sản phẩm kiểm kê"
        noWarehouseMessage="Chưa xác định Kho của phiếu kiểm kê."
        onClose={() => setProductPickerOpen(false)}
        onConfirm={([item]) => {
          if (!item) return;
          setAddVariant(item.variant);
          addForm.setFieldValue('variant_id', item.variant.id);
        }}
      />

      <CrudPopup open={asking !== null} variant="confirm" title={asking === 'recount' ? 'Yêu cầu đếm lại' : 'Huỷ phiếu kiểm kê'}
        okText={asking === 'recount' ? 'Trả về đếm lại' : 'Huỷ phiếu'} cancelText="Đóng"
        okDanger={asking === 'cancel'} okDisabled={!reason.trim()} confirmLoading={action.isPending}
        onClose={() => setAsking(null)} onOk={() => action.mutate({ what: asking!, why: reason.trim() })}>
        <Input.TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" />
      </CrudPopup>
    </Card>
  );
}
