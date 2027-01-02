import { useCallback, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Grid, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag, Tooltip, Typography,
} from 'antd';
import { Package, Plus, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, SELECT_SUFFIX_ICON, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import { LotSelect, SerialPick } from './StockDocumentsPage';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import DataTable from '@/components/DataTable';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type Status = 'DRAFT' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';

interface TransferRow {
  id: number;
  code: string;
  from_warehouse_name: string;
  to_warehouse_name: string;
  status: Status;
  line_count: number;
  has_shortage: boolean;
  shipped_at: string | null;
  received_at: string | null;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
}

interface TransferLine {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  tracking_type: string;
  unit_id: number;
  unit_name: string;
  lot_id: number | null;
  lot_no: string | null;
  exp_date: string | null;
  qty_sent: string;
  qty_received: string | null;
  serial_nos: string[] | null;
}

interface TransferDetail extends TransferRow {
  from_warehouse_id: number;
  to_warehouse_id: number;
  out_document_id: number | null;
  out_document_code: string | null;
  in_document_id: number | null;
  in_document_code: string | null;
  shortage_document_id: number | null;
  shortage_document_code: string | null;
  return_document_id: number | null;
  return_document_code: string | null;
  version: number;
  lines: TransferLine[];
}

const STATUS: Record<Status, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  IN_TRANSIT: <Tag color="blue">Đang chuyển</Tag>,
  RECEIVED: <Tag color="green">Đã nhận</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

export default function TransfersPage() {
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
  const [detail, setDetail] = useState<TransferDetail | null>(null);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; available_qty?: string | null }>>({});
  /** SL thực nhận theo id dòng khi nhận hàng. */
  const [received, setReceived] = useState<Record<number, number>>({});
  const fromWh = Form.useWatch('from_warehouse_id', form) as number | undefined;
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

  const list = usePaged<TransferRow>('/stock-transfers', { ...filters, conditions: condParam, sort, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/stock-transfers'] });
  const canExport = can('inventory.transfer.view') && can('inventory.transfer.export');
  const canCreate = can('inventory.transfer.create');
  const editable = editing === 'new' ? can('inventory.transfer.create') : detail?.status === 'DRAFT' && can('inventory.transfer.update');
  const remember = (vs: VariantOption[]) => setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const fill = async (d: TransferDetail) => {
    setDetail(d);
    setReceived(Object.fromEntries(d.lines.map((l) => [l.id, Number(l.qty_received ?? l.qty_sent)])));
    remember(await fetchVariants([...new Set(d.lines.map((l) => l.variant_id))]));
    form.setFieldsValue({
      ...d,
      lines: d.lines.map((l) => ({
        variant_id: l.variant_id, unit_id: l.unit_id, qty: Number(l.qty_sent), lot_id: l.lot_id, lot_no: l.lot_no, serial_nos: l.serial_nos ?? [],
      })),
    });
  };

  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ lines: [] });
    } else {
      await fill((await api.get<TransferDetail>(`/stock-transfers/${id}`)).data);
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
        ? current.findIndex((l) => Number(l?.variant_id) === item.variant.id && Number(l?.unit_id) === item.unit_id)
        : -1;
      if (idx >= 0) {
        current[idx] = { ...current[idx], qty: Number(current[idx].qty ?? 0) + item.qty };
      } else {
        current.push({
          variant_id: item.variant.id,
          unit_id: item.unit_id,
          qty: item.qty,
          serial_nos: [],
        });
      }
    }
    form.setFieldValue('lines', current);
  };

  const save = useMutation({
    mutationFn: async ({ v, thenShip }: { v: Record<string, unknown>; thenShip: boolean }) => {
      const body = { ...v, version: detail?.version };
      const saved = (editing === 'new'
        ? await api.post<TransferDetail>('/stock-transfers', body)
        : await api.put<TransferDetail>(`/stock-transfers/${editing}`, body)).data;
      return thenShip ? (await api.post<TransferDetail>(`/stock-transfers/${saved.id}/ship`)).data : saved;
    },
    onSuccess: async (d, { thenShip }) => {
      message.success(thenShip ? `Đã xuất chuyển ${d.code}` : `Đã lưu ${d.code}`);
      setEditing(d.id);
      await fill(d);
      reload();
    },
    onError: (e) => void message.error(applyFormErrors(form, e) ?? 'Dữ liệu chưa hợp lệ'),
  });

  const action = useMutation({
    mutationFn: async ({ what }: { what: 'ship' | 'receive' | 'cancel' | 'delete' }) => {
      const id = detail!.id;
      if (what === 'delete') return api.delete(`/stock-transfers/${id}`).then(() => null);
      const body = what === 'receive' ? { lines: detail!.lines.map((l) => ({ line_id: l.id, qty_received: received[l.id] ?? 0 })) } : {};
      return (await api.post<TransferDetail>(`/stock-transfers/${id}/${what}`, body)).data;
    },
    onSuccess: async (d, { what }) => {
      message.success({ ship: 'Đã xuất chuyển', receive: 'Đã nhận hàng', cancel: 'Đã huỷ phiếu chuyển', delete: 'Đã xoá nháp' }[what]);
      reload();
      if (d) await fill(d);
      else close();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const submit = (thenShip: boolean) => form.validateFields().then((v) => save.mutate({ v, thenShip })).catch(() => undefined);
  const docLink = (path: string, id: number | null, code: string | null) =>
    id ? <a onClick={() => navigate(`${path}?open=${id}`)}>{code}</a> : null;
  const shortage = detail?.lines.some((l) => (received[l.id] ?? 0) < Number(l.qty_sent));

  return (
    <Card title="Chuyển kho"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/stock-transfers/export"
              params={exportParams}
              fallbackFilename="chuyen-kho.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => open('new')}>Tạo phiếu chuyển</Button>}
        </Space>
      )}>
      <FilterBar search={filters.q as string | undefined} placeholder="Tìm số phiếu, ghi chú" onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="warehouses" placeholder="Kho nguồn" className="miho-w-180"
          value={filters.from_warehouse_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, from_warehouse_id: v }); setPage(1); }} />
        <RefSelect catalog="warehouses" placeholder="Kho đích" className="miho-w-180"
          value={filters.to_warehouse_id as number | null | undefined}
          onChange={(v) => { setFilters({ ...filters, to_warehouse_id: v }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          value={filters.status as Status | undefined}
          options={Object.keys(STATUS).map((s) => ({ value: s, label: STATUS[s as Status] }))}
          onChange={(status) => { setFilters({ ...filters, status }); setPage(1); }} />
        <ListFilterTools module="stock-transfers" tableKey="stock-transfers" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<TransferRow> tableKey="stock-transfers"
        sorting={{ module: 'stock-transfers', value: sort, onChange: handleSortChange }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số phiếu', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Kho nguồn', dataIndex: 'from_warehouse_name', width: 160 },
          { title: 'Kho đích', dataIndex: 'to_warehouse_name', width: 160 },
          { title: 'Số dòng', dataIndex: 'line_count', width: 80, align: 'right' },
          { title: 'Trạng thái', dataIndex: 'status', width: 170,
            render: (s: Status, r) => <>{STATUS[s]}{r.has_shortage && <Tag color="orange">Thiếu hàng</Tag>}</> },
          { title: 'Xuất đi', dataIndex: 'shipped_at', width: 140, render: fmtDateTime },
          { title: 'Nhận', dataIndex: 'received_at', width: 140, render: fmtDateTime },
          { title: 'Ghi chú', dataIndex: 'note' },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 140 },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1150} onClose={close}
        title={editing === 'new' ? 'Tạo phiếu chuyển kho' : `Phiếu chuyển kho ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {detail?.status === 'DRAFT' && can('inventory.transfer.delete') && (
              <Popconfirm title={`Xoá phiếu nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync({ what: 'delete' })}>
                <Button danger icon={<Trash />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {editable && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {editable && can('inventory.transfer.ship') && (
              <Popconfirm title="Xuất chuyển? Hàng trừ khỏi kho nguồn và chuyển sang trạng thái đang chuyển." okText="Xuất chuyển"
                cancelText="Không" onConfirm={() => submit(true)}>
                <Button type="primary" loading={save.isPending}>Lưu & xuất chuyển</Button>
              </Popconfirm>
            )}
            {detail?.status === 'IN_TRANSIT' && can('inventory.transfer.receive') && (
              <Popconfirm title={shortage ? 'SL thực nhận ít hơn SL chuyển: phần thiếu ghi xuất kho hàng thiếu chờ xử lý (TK 1381). Nhận hàng?' : 'Nhận đủ hàng?'}
                okText="Nhận hàng" cancelText="Không" onConfirm={() => action.mutateAsync({ what: 'receive' })}>
                <Button type="primary" loading={action.isPending}>Nhận hàng</Button>
              </Popconfirm>
            )}
            {(detail?.status === 'DRAFT' || detail?.status === 'IN_TRANSIT') && can('inventory.transfer.cancel') && (
              <Popconfirm title={detail.status === 'IN_TRANSIT' ? 'Huỷ chuyển kho? Hàng đang chuyển về lại kho nguồn.' : 'Huỷ phiếu chuyển?'}
                okText="Huỷ phiếu" cancelText="Không" okButtonProps={{ danger: true }} onConfirm={() => action.mutateAsync({ what: 'cancel' })}>
                <Button danger>Huỷ phiếu</Button>
              </Popconfirm>
            )}
          </Space>
        )}>
        {detail && detail.status !== 'DRAFT' ? (
          <>
            {detail.status === 'IN_TRANSIT' && can('inventory.transfer.receive') && (
              <Alert type="info" showIcon className="miho-mb-3"
                message="Nhập SL thực nhận từng dòng rồi bấm Nhận hàng. Hàng theo dõi serial phải nhận đủ." />
            )}
            <Descriptions size="small" column={3} bordered className="miho-mb-3">
              <Descriptions.Item label="Số phiếu">{detail.code}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">{STATUS[detail.status]}</Descriptions.Item>
              <Descriptions.Item label="Người lập">{detail.created_by_name}</Descriptions.Item>
              <Descriptions.Item label="Kho nguồn">{detail.from_warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Kho đích">{detail.to_warehouse_name}</Descriptions.Item>
              <Descriptions.Item label="Xuất / nhận">{fmtDateTime(detail.shipped_at)} → {fmtDateTime(detail.received_at)}</Descriptions.Item>
              <Descriptions.Item label="Phiếu xuất chuyển">{docLink('/inventory/issues', detail.out_document_id, detail.out_document_code)}</Descriptions.Item>
              <Descriptions.Item label="Phiếu nhận chuyển">{docLink('/inventory/receipts', detail.in_document_id, detail.in_document_code)}</Descriptions.Item>
              <Descriptions.Item label="Hàng thiếu / huỷ">
                {docLink('/inventory/issues', detail.shortage_document_id, detail.shortage_document_code)}
                {docLink('/inventory/issues', detail.return_document_id, detail.return_document_code)}
              </Descriptions.Item>
              <Descriptions.Item label="Ghi chú" span={3}>{detail.note}</Descriptions.Item>
            </Descriptions>
            <Table<TransferLine>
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
                { title: 'SL chuyển', dataIndex: 'qty_sent', width: 100, align: 'right', className: 'tabular-nums', render: fmtNumber },
                { title: 'SL thực nhận', key: 'recv', width: 140, align: 'right', className: 'tabular-nums', render: (_, l) => (
                  detail.status === 'IN_TRANSIT' && can('inventory.transfer.receive')
                    ? <InputNumber<number> min={0} max={Number(l.qty_sent)} value={received[l.id]} disabled={l.tracking_type === 'SERIAL'}
                        onChange={(v) => setReceived({ ...received, [l.id]: v ?? 0 })} className="miho-w-120" />
                    : fmtNumber(l.qty_received)
                ) },
                { title: 'Thiếu', key: 'short', width: 90, align: 'right', className: 'tabular-nums', render: (_, l) => {
                  const got = detail.status === 'IN_TRANSIT' ? received[l.id] ?? 0 : Number(l.qty_received ?? l.qty_sent);
                  const diff = Number(l.qty_sent) - got;
                  return diff > 0 && detail.status !== 'CANCELLED' ? <Typography.Text type="danger">{fmtNumber(diff)}</Typography.Text> : '';
                } },
              ]}
            />
          </>
        ) : (
          <Form form={form} layout="vertical" disabled={!editable}>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="from_warehouse_id" label="Kho nguồn" rules={[{ required: true, message: 'Chọn kho nguồn' }]}>
                  <RefSelect catalog="warehouses" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="to_warehouse_id" label="Kho đích" rules={[{ required: true, message: 'Chọn kho đích' }]}>
                  <RefSelect catalog="warehouses" />
                </Form.Item>
              </Col>
              <Col span={12}><Form.Item name="note" label="Ghi chú"><Input /></Form.Item></Col>
            </Row>
            <FormSection
              title="Chi tiết hàng hoá chuyển kho"
              description="Chọn sản phẩm chuyển từ kho nguồn sang kho đích, điều chỉnh số lượng và lô/serial (nếu có)"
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
                      throw new Error('Vui lòng chọn ít nhất 1 sản phẩm để chuyển kho');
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
                            description="Chưa có sản phẩm trong phiếu chuyển kho. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
                            actionLabel={editable ? 'Chọn sản phẩm' : undefined}
                            onAction={editable ? () => setProductPickerOpen(true) : undefined}
                          />
                        </div>
                      </div>
                    ) : !isMobile ? (
                      <div className="miho-order-lines-frame">
                        <table className="miho-order-lines-table miho-order-lines-table--compact">
                          <thead>
                            <tr>
                              <th className="miho-order-lines-col-idx">#</th>
                              <th className="miho-order-lines-col-product">Sản phẩm / SKU</th>
                              <th className="miho-order-lines-col-unit">ĐVT</th>
                              <th className="miho-order-lines-col-qty">Số lượng</th>
                              {hasTrackedLine && <th>Lô / Serial</th>}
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
                              const overStock = avail != null && Number(line.qty ?? 0) > Number(avail);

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
                                          {avail != null && (
                                            <span className={`tabular-nums ${overStock ? 'miho-stock-out' : 'miho-stock-ok'}`}>
                                              · Tồn kho nguồn: {fmtNumber(avail)}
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
                                  {hasTrackedLine && (
                                    <td>
                                      {tracking === 'LOT' && (
                                        <Form.Item name={[f.name, 'lot_id']} rules={[{ required: true, message: 'Chọn lô' }]}>
                                          <LotSelect variantId={vid} warehouseId={fromWh} stockStatus="GOOD"
                                            fallback={line.lot_no as string | null} />
                                        </Form.Item>
                                      )}
                                      {tracking === 'SERIAL' && (
                                        <Form.Item name={[f.name, 'serial_nos']} rules={[{ required: true, message: 'Chọn serial' }]}>
                                          <SerialPick variantId={vid} warehouseId={fromWh} lotId={line.lot_id as number | undefined} />
                                        </Form.Item>
                                      )}
                                      {tracking === 'NONE' && <Typography.Text type="secondary">—</Typography.Text>}
                                    </td>
                                  )}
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
                                {tracking === 'LOT' && (
                                  <Form.Item name={[f.name, 'lot_id']} label="Lô" rules={[{ required: true, message: 'Chọn lô' }]}>
                                    <LotSelect variantId={vid} warehouseId={fromWh} stockStatus="GOOD"
                                      fallback={line.lot_no as string | null} />
                                  </Form.Item>
                                )}
                                {tracking === 'SERIAL' && (
                                  <Form.Item name={[f.name, 'serial_nos']} label="Serial" rules={[{ required: true, message: 'Chọn serial' }]}>
                                    <SerialPick variantId={vid} warehouseId={fromWh} lotId={line.lot_id as number | undefined} />
                                  </Form.Item>
                                )}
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
        <AttachmentsPanel entityType="STOCK_TRANSFER" entityId={detail?.id ?? null} />
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        warehouseId={fromWh}
        existingQuantities={existingQuantities}
        defaultUnitMode="base"
        showPrice={false}
        title="Chọn sản phẩm chuyển kho"
        confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm cần chuyển` : 'Thêm vào phiếu chuyển')}
        noWarehouseMessage="Chưa chọn Kho nguồn — chọn kho nguồn để xem số tồn khả dụng chính xác theo từng sản phẩm."
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />
    </Card>
  );
}
