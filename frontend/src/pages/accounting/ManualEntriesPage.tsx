import { useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select, Space,
  Tag, Typography,
} from 'antd';
import { DeleteOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useOptions, usePaged } from '@/api/hooks';
import CrudPopup from '@/components/ui/CrudPopup';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import DataTable from '@/components/DataTable';

type State = 'DRAFT' | 'PENDING' | 'REJECTED' | 'POSTED' | 'REVERSED';
const STATE: Record<State, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  PENDING: <Tag color="gold">Chờ duyệt</Tag>,
  REJECTED: <Tag color="volcano">Bị từ chối</Tag>,
  POSTED: <Tag color="green">Đã ghi sổ</Tag>,
  REVERSED: <Tag color="red">Đã huỷ</Tag>,
};

interface EntryRow {
  id: number;
  code: string;
  entry_date: string;
  description: string;
  state: State;
  amount: string;
  reversal_of_id: number | null;
  reversal_of_code: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
}

interface LineOut {
  account_id: number;
  account_code: string;
  account_name: string;
  debit: string;
  credit: string;
  partner_id: number | null;
  partner_name: string | null;
  description: string | null;
}

interface Detail extends EntryRow {
  reversed_by_id: number | null;
  reversed_by_code: string | null;
  created_by: number | null;
  created_at: string;
  submitted_by_name: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  reject_reason: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  version: number;
  lines: LineOut[];
}

interface LineForm {
  account_id?: number;
  debit?: number | null;
  credit?: number | null;
  partner_id?: number | null;
  description?: string;
}

const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const money = {
  formatter: (x?: number) => (x == null ? '' : Number(x).toLocaleString('vi-VN', { maximumFractionDigits: 2 })),
  parser: (x?: string) => Number((x ?? '').replace(/\./g, '').replace(',', '.')) || 0,
};
const sum = (lines: LineForm[] | undefined, k: 'debit' | 'credit') =>
  Math.round((lines ?? []).reduce((s, l) => s + Number(l?.[k] ?? 0), 0) * 100) / 100;

/** Bút toán thủ công có duyệt: Nháp → Chờ duyệt → Đã ghi sổ (từ chối thì sửa lại), huỷ bằng bút toán đảo. */
export default function ManualEntriesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [asking, setAsking] = useState<'reject' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const { data: accounts } = useOptions('gl-accounts');
  const postable = (accounts ?? []).filter((a) => a.is_postable);
  const tracks = (id?: number) => !!postable.find((a) => a.id === id)?.track_partner;

  const list = usePaged<EntryRow>('/accounting/manual-entries', { ...filters, page, page_size: 20 });
  const reload = () => {
    qc.invalidateQueries({ queryKey: ['paged', '/accounting/manual-entries'] });
    qc.invalidateQueries({ queryKey: ['journal'] });
  };
  const state = detail?.state;
  const editable = editing === 'new' || (!!detail && (state === 'DRAFT' || state === 'REJECTED') && !detail.reversal_of_id);
  const canEdit = editable && can('accounting.journal.create');
  const lines = Form.useWatch('lines', form) as LineForm[] | undefined;
  const totalDebit = sum(lines, 'debit');
  const totalCredit = sum(lines, 'credit');
  const setFilter = (k: string, v: unknown) => { setFilters({ ...filters, [k]: v }); setPage(1); };

  const fill = (d: Detail) => {
    setDetail(d);
    form.setFieldsValue({
      entry_date: dayjs(d.entry_date),
      description: d.description,
      lines: d.lines.map((l) => ({
        account_id: l.account_id,
        debit: Number(l.debit) || null,
        credit: Number(l.credit) || null,
        partner_id: l.partner_id,
        description: l.description ?? '',
      })),
    });
  };
  const open = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetail(null);
      form.setFieldsValue({ entry_date: dayjs(), lines: [{}, {}] });
    } else {
      fill((await api.get<Detail>(`/accounting/manual-entries/${id}`)).data);
    }
    setEditing(id);
  };
  const close = () => { setEditing(null); setDetail(null); };
  useOpenParam(open);

  const save = useMutation({
    mutationFn: async ({ v, send }: { v: Record<string, unknown>; send: boolean }) => {
      const body = {
        entry_date: (v.entry_date as Dayjs).format('YYYY-MM-DD'),
        description: v.description,
        lines: ((v.lines as LineForm[]) ?? []).map((l) => ({
          account_id: l.account_id,
          debit: l.debit ?? 0,
          credit: l.credit ?? 0,
          partner_id: tracks(l.account_id) ? l.partner_id ?? null : null,
          description: l.description || null,
        })),
        version: detail?.version,
      };
      const saved = (editing === 'new'
        ? await api.post<Detail>('/accounting/manual-entries', body)
        : await api.put<Detail>(`/accounting/manual-entries/${editing}`, body)).data;
      return send ? (await api.post<Detail>(`/accounting/manual-entries/${saved.id}/submit`)).data : saved;
    },
    onSuccess: (d, { send }) => {
      message.success(send ? `Đã gửi duyệt ${d.code}` : `Đã lưu ${d.code}`);
      setEditing(d.id);
      fill(d);
      reload();
    },
    onError: (e) => {
      message.error(applyFormErrors(form, e) ?? problemOf(e).title);
      reload();
    },
  });
  const action = useMutation({
    mutationFn: async (what: 'approve' | 'reject' | 'cancel' | 'delete') => {
      const url = `/accounting/manual-entries/${detail!.id}`;
      if (what === 'delete') return api.delete(url).then(() => null);
      return (await api.post<Detail>(`${url}/${what}`, what === 'approve' ? {} : { reason })).data;
    },
    onSuccess: (d, what) => {
      message.success({ approve: 'Đã duyệt, bút toán đã ghi sổ', reject: 'Đã từ chối', cancel: 'Đã huỷ bằng bút toán đảo', delete: 'Đã xoá nháp' }[what]);
      setAsking(null);
      reload();
      if (d) fill(d); else close();
    },
    onError: (e) => message.error(problemOf(e).title),
  });
  const submit = (send: boolean) => form.validateFields().then((v) => save.mutate({ v, send })).catch(() => undefined);

  return (
    <Card title="Bút toán thủ công"
      extra={can('accounting.journal.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>Thêm bút toán</Button>}>
      <FilterBar placeholder="Số bút toán, diễn giải" onSearch={(q) => setFilter('q', q)} onReload={reload}>
        <DatePicker.RangePicker format="DD/MM/YYYY"
          onChange={(r) => { setFilters({ ...filters, from: r?.[0]?.format('YYYY-MM-DD'), to: r?.[1]?.format('YYYY-MM-DD') }); setPage(1); }} />
        <Select allowClear placeholder="Trạng thái" style={{ width: 140 }} onChange={(v) => setFilter('state', v)}
          options={[
            { value: 'DRAFT', label: 'Nháp' }, { value: 'PENDING', label: 'Chờ duyệt' }, { value: 'REJECTED', label: 'Bị từ chối' },
            { value: 'POSTED', label: 'Đã ghi sổ' }, { value: 'REVERSED', label: 'Đã huỷ' },
          ]} />
      </FilterBar>
      <DataTable<EntryRow> tableKey="manual-entries"
        rowKey="id" size="middle" loading={list.isFetching} dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        columns={[
          { title: 'Số bút toán', dataIndex: 'code', width: 150, render: (c, r) => <a onClick={() => open(r.id)}>{c}</a> },
          { title: 'Ngày', dataIndex: 'entry_date', width: 100, render: fmtDate },
          { title: 'Diễn giải', dataIndex: 'description', render: (v, r) => (
            <>{r.reversal_of_code && <Tag color="red">Đảo {r.reversal_of_code}</Tag>}{v}</>
          ) },
          { title: 'Số tiền', dataIndex: 'amount', width: 140, align: 'right', render: fmtNumber },
          { title: 'Người lập', dataIndex: 'created_by_name', width: 150 },
          { title: 'Người duyệt', dataIndex: 'approved_by_name', width: 150 },
          { title: 'Trạng thái', dataIndex: 'state', width: 110, render: (s: State) => STATE[s] },
        ]}
      />

      <CrudPopup open={editing !== null} variant="wide" width={1100} onClose={close}
        title={editing === 'new' ? 'Thêm bút toán thủ công' : `Bút toán ${detail?.code ?? ''}`}
        extra={(
          <Space>
            {detail && editable && can('accounting.journal.create') && (
              <Popconfirm title={`Xoá bút toán nháp ${detail.code}?`} okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
                onConfirm={() => action.mutateAsync('delete')}>
                <Button danger icon={<DeleteOutlined />}>Xoá nháp</Button>
              </Popconfirm>
            )}
            {canEdit && <Button loading={save.isPending} onClick={() => submit(false)}>Lưu nháp</Button>}
            {canEdit && (
              <Button type="primary" loading={save.isPending} onClick={() => submit(true)}>Lưu & gửi duyệt</Button>
            )}
            {state === 'PENDING' && can('accounting.journal.approve') && (
              <>
                <Button danger onClick={() => { setReason(''); setAsking('reject'); }}>Từ chối</Button>
                <Popconfirm title="Duyệt và ghi sổ bút toán này?" okText="Duyệt" cancelText="Không"
                  onConfirm={() => action.mutateAsync('approve')}>
                  <Button type="primary">Duyệt & ghi sổ</Button>
                </Popconfirm>
              </>
            )}
            {state === 'POSTED' && !detail?.reversal_of_id && can('accounting.journal.cancel') && (
              <Button danger onClick={() => { setReason(''); setAsking('cancel'); }}>Huỷ bút toán</Button>
            )}
          </Space>
        )}>
        {state === 'REJECTED' && (
          <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`Bị từ chối: ${detail!.reject_reason ?? ''}`}
            description="Sửa lại rồi gửi duyệt lần nữa." />
        )}
        {state === 'REVERSED' && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }}
            message={`Đã huỷ ${fmtDateTime(detail!.cancelled_at)} bằng bút toán đảo ${detail!.reversed_by_code ?? ''}: ${detail!.cancel_reason ?? ''}`} />
        )}
        {detail?.reversal_of_code && (
          <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`Bút toán đảo của ${detail.reversal_of_code}`} />
        )}
        <Form form={form} layout="vertical" disabled={!canEdit}>
          <Row gutter={12}>
            <Col span={5}>
              <Form.Item name="entry_date" label="Ngày hạch toán" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} allowClear={false} />
              </Form.Item>
            </Col>
            <Col span={19}>
              <Form.Item name="description" label="Diễn giải" rules={[{ required: true, whitespace: true, message: 'Nhập diễn giải' }]}>
                <Input maxLength={512} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={8} style={{ fontWeight: 500, marginBottom: 4 }}>
            <Col span={7}>Tài khoản</Col>
            <Col span={4}>Nợ</Col>
            <Col span={4}>Có</Col>
            <Col span={4}>Đối tượng</Col>
            <Col span={4}>Diễn giải dòng</Col>
          </Row>
          <Form.List name="lines">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, i) => (
                  <Row gutter={8} key={f.key}>
                    <Col span={7}>
                      <Form.Item name={[f.name, 'account_id']} rules={[{ required: true, message: 'Chọn TK' }]}>
                        <Select showSearch optionFilterProp="label" placeholder="TK chi tiết"
                          options={postable.map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))} />
                      </Form.Item>
                    </Col>
                    <Col span={4}>
                      <Form.Item name={[f.name, 'debit']}>
                        <InputNumber min={0} style={{ width: '100%' }} {...money}
                          onChange={(v) => { if (v) form.setFieldValue(['lines', f.name, 'credit'], null); }} />
                      </Form.Item>
                    </Col>
                    <Col span={4}>
                      <Form.Item name={[f.name, 'credit']}>
                        <InputNumber min={0} style={{ width: '100%' }} {...money}
                          onChange={(v) => { if (v) form.setFieldValue(['lines', f.name, 'debit'], null); }} />
                      </Form.Item>
                    </Col>
                    <Col span={4}>
                      <Form.Item name={[f.name, 'partner_id']}>
                        <RefSelect catalog="partners" placeholder={tracks(lines?.[i]?.account_id) ? 'Chọn đối tượng' : 'TK không theo dõi'}
                          disabled={!canEdit || !tracks(lines?.[i]?.account_id)} />
                      </Form.Item>
                    </Col>
                    <Col span={4}>
                      <Form.Item name={[f.name, 'description']}><Input maxLength={512} /></Form.Item>
                    </Col>
                    <Col span={1}>
                      {canEdit && fields.length > 2 && (
                        <Button type="text" icon={<MinusCircleOutlined />} onClick={() => remove(f.name)} />
                      )}
                    </Col>
                  </Row>
                ))}
                <Row gutter={8} style={{ marginBottom: 12 }}>
                  <Col span={7}>
                    {canEdit && <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({})}>Thêm dòng</Button>}
                  </Col>
                  <Col span={4}><Typography.Text strong>{fmtNumber(totalDebit)}</Typography.Text></Col>
                  <Col span={4}><Typography.Text strong>{fmtNumber(totalCredit)}</Typography.Text></Col>
                  <Col span={9}>
                    {totalDebit !== totalCredit
                      ? <Typography.Text type="danger">Lệch {fmtNumber(Math.abs(totalDebit - totalCredit))}</Typography.Text>
                      : totalDebit > 0 && <Typography.Text type="success">Nợ = Có</Typography.Text>}
                  </Col>
                </Row>
              </>
            )}
          </Form.List>
        </Form>
        <Typography.Paragraph type="secondary">
          Bút toán tay chỉ ghi vào sổ kế toán, không ghi sổ công nợ, sổ quỹ hay thẻ kho; điều chỉnh TK 131, 331, 111, 112, 156
          sẽ hiện thành chênh lệch trên báo cáo Đối chiếu sổ.
        </Typography.Paragraph>

        {detail && (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="Người lập">{detail.created_by_name} · {fmtDateTime(detail.created_at)}</Descriptions.Item>
            <Descriptions.Item label="Gửi duyệt">
              {detail.submitted_by_name && `${detail.submitted_by_name} · ${fmtDateTime(detail.submitted_at)}`}
            </Descriptions.Item>
            <Descriptions.Item label="Người duyệt">
              {detail.approved_by_name && `${detail.approved_by_name} · ${fmtDateTime(detail.approved_at)}`}
            </Descriptions.Item>
            <Descriptions.Item label="Trạng thái">{STATE[detail.state]}</Descriptions.Item>
          </Descriptions>
        )}
      </CrudPopup>

      <CrudPopup open={asking !== null} variant="confirm" okText={asking === 'reject' ? 'Từ chối' : 'Huỷ bút toán'} cancelText="Đóng"
        title={asking === 'reject' ? `Từ chối bút toán ${detail?.code ?? ''}` : `Huỷ bút toán ${detail?.code ?? ''}`}
        okDanger okDisabled={!reason.trim()} confirmLoading={action.isPending}
        onClose={() => setAsking(null)} onOk={() => action.mutateAsync(asking!)}>
        {asking === 'cancel' && (
          <Typography.Paragraph type="secondary">Hệ thống ghi bút toán đảo ngày hôm nay; bút toán gốc giữ nguyên trên sổ.</Typography.Paragraph>
        )}
        <Input.TextArea rows={3} placeholder={asking === 'reject' ? 'Lý do từ chối' : 'Lý do huỷ'} value={reason}
          onChange={(e) => setReason(e.target.value)} />
      </CrudPopup>
    </Card>
  );
}
