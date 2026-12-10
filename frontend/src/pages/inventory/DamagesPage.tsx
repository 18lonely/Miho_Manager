import { useState } from 'react';
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import { useAuth } from '@/auth/AuthContext';
import FileUpload from '@/components/FileUpload';
import { FilterBar, LookupSelect, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import { VariantSelect, fetchVariants, type VariantOption } from '@/components/VariantSelect';
import { LotSelect, SerialPick } from './StockDocumentsPage';
import DataTable from '@/components/DataTable';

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
          <Typography.Text ellipsis style={{ maxWidth: 160 }}>{names[value] ?? `#${value}`}</Typography.Text>
          <MinusCircleOutlined onClick={() => onChange?.(null)} />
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
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [fileNames, setFileNames] = useState<Record<number, string>>({});
  /** Hộp nhập lý do khi trả về / huỷ phiếu. */
  const [asking, setAsking] = useState<'reject' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const wh = Form.useWatch('warehouse_id', form) as number | undefined;
  const disposition = Form.useWatch('disposition', form) as Disposition | undefined;
  const lines = Form.useWatch('lines', form) as Record<string, unknown>[] | undefined;
  const fromStatus = disposition === 'MARK_DEFECTIVE' ? 'GOOD' : 'DEFECTIVE';

  const list = usePaged<ReportRow>('/damage-reports', { ...filters, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/damage-reports'] });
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
      form.setFieldsValue({ disposition: 'MARK_DEFECTIVE', lines: [{ serial_nos: [] }] });
    } else {
      await fill((await api.get<ReportDetail>(`/damage-reports/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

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
    onError: (e) => message.error(problemOf(e).title),
  });

  const submit = (then: 'process' | 'submit' | null) =>
    form.validateFields().then((v) => save.mutate({ v, then })).catch(() => undefined);
  const status = detail?.status;
  const disp = (detail?.disposition ?? disposition) as Disposition | undefined;

  return (
    <Card title="Hàng lỗi / hỏng"
      extra={can('inventory.damage.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>Tạo phiếu</Button>}>
      <FilterBar placeholder="Tìm số phiếu, ghi chú" onSearch={(q) => { setFilters({ ...filters, q }); setPage(1); }} onReload={reload}>
        <RefSelect catalog="warehouses" placeholder="Kho" style={{ width: 170 }}
          onChange={(v) => { setFilters({ ...filters, warehouse_id: v }); setPage(1); }} />
        <Select allowClear placeholder="Cách xử lý" style={{ width: 150 }}
          options={Object.entries(DISPOSITION).map(([value, d]) => ({ value, label: d.label }))}
          onChange={(v) => { setFilters({ ...filters, disposition: v }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" style={{ width: 150 }}
          options={Object.keys(STATUS).map((s) => ({ value: s, label: STATUS[s as Status] }))}
          onChange={(v) => { setFilters({ ...filters, status: v }); setPage(1); }} />
      </FilterBar>
      <DataTable<ReportRow> tableKey="damage-reports"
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
                <Button danger icon={<DeleteOutlined />}>Xoá nháp</Button>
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
              <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Phiếu huỷ hàng lỗi đang chờ duyệt." />
            )}
            <Descriptions size="small" column={3} bordered style={{ marginBottom: 12 }}>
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
              rowKey="id" size="small" pagination={false} dataSource={detail.lines}
              columns={[
                { title: 'SKU', dataIndex: 'sku', width: 140 },
                { title: 'Tên', dataIndex: 'variant_name' },
                { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
                { title: 'Lô', dataIndex: 'lot_no', width: 110 },
                { title: 'Serial', dataIndex: 'serial_nos', width: 180, render: (s: string[] | null) => s?.join(', ') },
                { title: 'Số lượng', dataIndex: 'qty', width: 90, align: 'right', render: fmtNumber },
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
            {disposition && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={DISPOSITION[disposition].hint} />}
            <Typography.Title level={5}>Dòng hàng (số lượng theo ĐVT cơ sở)</Typography.Title>
            <Form.List name="lines">
              {(fields, { add, remove: del }) => (
                <>
                  {fields.map((f) => {
                    const line = lines?.[f.name] ?? {};
                    const v = variants[line.variant_id as number];
                    const tracking = v?.tracking_type ?? 'NONE';
                    return (
                      <Card key={f.key} size="small" style={{ marginBottom: 8 }}>
                        <Space wrap align="start">
                          <Form.Item name={[f.name, 'variant_id']} label="SKU" rules={[{ required: true, message: 'Chọn SKU' }]}>
                            <VariantSelect width={320} onPicked={(p) => {
                              remember([p]);
                              form.setFieldValue(['lines', f.name, 'lot_id'], undefined);
                              form.setFieldValue(['lines', f.name, 'serial_nos'], []);
                            }} />
                          </Form.Item>
                          <Form.Item name={[f.name, 'qty']} label={`SL (${v?.units?.find((u) => u.is_base)?.name ?? 'ĐVT cơ sở'})`}
                            rules={[{ required: true, message: 'Nhập SL' }]}>
                            <InputNumber<number> min={0} style={{ width: 100 }} />
                          </Form.Item>
                          {tracking === 'LOT' && (
                            <Form.Item name={[f.name, 'lot_id']} label="Lô" rules={[{ required: true, message: 'Chọn lô' }]}>
                              <LotSelect variantId={line.variant_id as number} warehouseId={wh} stockStatus={fromStatus}
                                fallback={line.lot_no as string | null} />
                            </Form.Item>
                          )}
                          {tracking === 'SERIAL' && (
                            <Form.Item name={[f.name, 'serial_nos']} label="Serial" rules={[{ required: true, message: 'Chọn serial' }]}>
                              <SerialPick variantId={line.variant_id as number} warehouseId={wh} lotId={line.lot_id as number | undefined}
                                stockStatus={fromStatus} />
                            </Form.Item>
                          )}
                          <Form.Item name={[f.name, 'reason_id']} label="Lý do"
                            rules={[{ required: disposition === 'MARK_DEFECTIVE', message: 'Chọn lý do' }]}>
                            <LookupSelect type="DAMAGE_REASON" style={{ width: 170 }} />
                          </Form.Item>
                          <Form.Item name={[f.name, 'file_id']} label="Ảnh / minh chứng">
                            <PhotoField names={fileNames} onName={(id, n) => setFileNames((m) => ({ ...m, [id]: n }))} />
                          </Form.Item>
                          {editable && fields.length > 1 && <MinusCircleOutlined style={{ marginTop: 38 }} onClick={() => del(f.name)} />}
                        </Space>
                      </Card>
                    );
                  })}
                  {editable && (
                    <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ serial_nos: [] })}>Thêm dòng</Button>
                  )}
                </>
              )}
            </Form.List>
          </Form>
        )}
      </CrudPopup>

      <CrudPopup open={asking !== null} variant="confirm" title={asking === 'reject' ? 'Trả phiếu về nháp' : 'Huỷ phiếu hàng lỗi'}
        okText={asking === 'reject' ? 'Trả về' : 'Huỷ phiếu'} cancelText="Đóng" okDanger={asking === 'cancel'} okDisabled={!reason.trim()}
        confirmLoading={action.isPending} onClose={() => setAsking(null)}
        onOk={() => action.mutate({ what: asking!, why: reason.trim() })}>
        <Input.TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" />
      </CrudPopup>
    </Card>
  );
}
