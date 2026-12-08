import { useEffect } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Typography,
} from 'antd';
import { DeleteOutlined, ImportOutlined, MinusCircleOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useOptions } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { RefSelect, applyFormErrors, fmtDateTime, fmtNumber } from '@/components/common';

interface LineOut {
  account_id: number;
  debit: string;
  credit: string;
  partner_id: number | null;
  description?: string | null;
}

interface Opening {
  entry: {
    id: number;
    code: string;
    entry_date: string;
    period_code: string;
    period_status: string;
    created_by_name: string | null;
    created_at: string;
  } | null;
  lines: LineOut[];
}

interface LineForm {
  account_id?: number;
  debit?: number | null;
  credit?: number | null;
  partner_id?: number | null;
  description?: string;
}

const money = {
  formatter: (x?: number) => (x == null ? '' : Number(x).toLocaleString('vi-VN', { maximumFractionDigits: 2 })),
  parser: (x?: string) => Number((x ?? '').replace(/\./g, '').replace(',', '.')) || 0,
};
const sum = (lines: LineForm[] | undefined, k: 'debit' | 'credit') =>
  Math.round((lines ?? []).reduce((s, l) => s + Number(l?.[k] ?? 0), 0) * 100) / 100;
const toForm = (lines: LineOut[]): LineForm[] => lines.map((l) => ({
  account_id: l.account_id,
  debit: Number(l.debit) || null,
  credit: Number(l.credit) || null,
  partner_id: l.partner_id,
  description: l.description ?? '',
}));

/** Số dư đầu kỳ tài khoản: một bút toán ngày số dư đầu, chỉ TK loại 1–4, tổng Nợ = tổng Có. */
export default function OpeningBalancesPage() {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const { data: accounts } = useOptions('gl-accounts');
  // Chỉ TK chi tiết thuộc bảng cân đối (loại 1–4).
  const postable = (accounts ?? []).filter((a) => a.is_postable && /^[1-4]/.test(a.code));
  const tracks = (id?: number) => !!postable.find((a) => a.id === id)?.track_partner;

  const { data, isFetching } = useQuery({
    queryKey: ['accounting-opening'],
    queryFn: async () => (await api.get<Opening>('/accounting/opening')).data,
  });
  const entry = data?.entry;
  const locked = !!entry && entry.period_status !== 'OPEN';
  const canEdit = can('accounting.opening.update') && !locked;
  const lines = Form.useWatch('lines', form) as LineForm[] | undefined;
  const totalDebit = sum(lines, 'debit');
  const totalCredit = sum(lines, 'credit');

  const fill = (d: Opening) => {
    form.resetFields();
    form.setFieldsValue({
      entry_date: d.entry ? dayjs(d.entry.entry_date) : dayjs(),
      lines: d.lines.length ? toForm(d.lines) : [{}, {}],
    });
  };
  useEffect(() => { if (data) fill(data); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const after = (d: Opening | null, msg: string) => {
    message.success(msg);
    qc.setQueryData(['accounting-opening'], d ?? { entry: null, lines: [] });
    qc.invalidateQueries({ queryKey: ['journal'] });
  };
  const save = useMutation({
    mutationFn: async (v: Record<string, unknown>) => (await api.put<Opening>('/accounting/opening', {
      entry_date: (v.entry_date as Dayjs).format('YYYY-MM-DD'),
      lines: ((v.lines as LineForm[]) ?? []).map((l) => ({
        account_id: l.account_id,
        debit: l.debit ?? 0,
        credit: l.credit ?? 0,
        partner_id: tracks(l.account_id) ? l.partner_id ?? null : null,
        description: l.description || null,
      })),
    })).data,
    onSuccess: (d) => after(d, `Đã lưu số dư đầu kỳ ${d.entry?.code ?? ''}`),
    onError: (e) => message.error(applyFormErrors(form, e) ?? problemOf(e).title),
  });
  const remove = useMutation({
    mutationFn: () => api.delete('/accounting/opening'),
    onSuccess: () => after(null, 'Đã xoá số dư đầu kỳ'),
    onError: (e) => message.error(problemOf(e).title),
  });
  const suggest = async () => {
    try {
      const { lines: s } = (await api.get<{ lines: LineOut[] }>('/accounting/opening/suggest')).data;
      if (!s.length) {
        message.info('Chưa có số dư đầu của quỹ hay công nợ đầu kỳ nào');
        return;
      }
      const apply = () => form.setFieldValue('lines', toForm(s));
      if ((lines ?? []).some((l) => l?.account_id)) {
        modal.confirm({
          title: 'Thay các dòng đang nhập?',
          content: 'Các dòng hiện có sẽ được thay bằng số dư đầu của quỹ và công nợ đầu kỳ.',
          okText: 'Thay', cancelText: 'Không', onOk: apply,
        });
      } else {
        apply();
      }
    } catch (e) {
      message.error(problemOf(e).title);
    }
  };

  return (
    <Card title="Số dư đầu kỳ tài khoản" loading={isFetching && !data}
      extra={(
        <Space>
          {canEdit && <Button icon={<ImportOutlined />} onClick={suggest}>Lấy từ sổ quỹ & công nợ đầu kỳ</Button>}
          {canEdit && entry && (
            <Popconfirm title="Xoá toàn bộ số dư đầu kỳ?" okText="Xoá" cancelText="Không" okButtonProps={{ danger: true }}
              onConfirm={() => remove.mutateAsync()}>
              <Button danger icon={<DeleteOutlined />}>Xoá</Button>
            </Popconfirm>
          )}
          {canEdit && (
            <Button type="primary" icon={<SaveOutlined />} loading={save.isPending}
              onClick={() => form.validateFields().then((v) => save.mutate(v)).catch(() => undefined)}>
              Lưu
            </Button>
          )}
        </Space>
      )}>
      {!entry && (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Chưa nhập số dư đầu kỳ tài khoản"
          description="Nhập số dư các TK loại 1–4 tại ngày bắt đầu dùng hệ thống; phần chênh Nợ / Có ghi vào TK vốn chủ sở hữu (vd 4111) hoặc lợi nhuận chưa phân phối (4211)." />
      )}
      {locked && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message={`Kỳ ${entry!.period_code} chứa ngày số dư đầu đã khoá sổ, không sửa được số dư đầu kỳ. Mở lại kỳ để sửa.`} />
      )}
      {entry && (
        <Descriptions size="small" column={3} bordered style={{ marginBottom: 12 }}>
          <Descriptions.Item label="Số bút toán">{entry.code}</Descriptions.Item>
          <Descriptions.Item label="Kỳ">{entry.period_code}</Descriptions.Item>
          <Descriptions.Item label="Người lập">{entry.created_by_name} · {fmtDateTime(entry.created_at)}</Descriptions.Item>
        </Descriptions>
      )}
      <Form form={form} layout="vertical" disabled={!canEdit}>
        <Row gutter={12}>
          <Col span={5}>
            <Form.Item name="entry_date" label="Ngày số dư đầu" rules={[{ required: true, message: 'Chọn ngày' }]}>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} allowClear={false} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={8} style={{ fontWeight: 500, marginBottom: 4 }}>
          <Col span={7}>Tài khoản</Col>
          <Col span={4}>Dư Nợ</Col>
          <Col span={4}>Dư Có</Col>
          <Col span={4}>Đối tượng</Col>
          <Col span={4}>Ghi chú</Col>
        </Row>
        <Form.List name="lines">
          {(fields, { add, remove: removeLine }) => (
            <>
              {fields.map((f, i) => (
                <Row gutter={8} key={f.key}>
                  <Col span={7}>
                    <Form.Item name={[f.name, 'account_id']} rules={[{ required: true, message: 'Chọn TK' }]}>
                      <Select showSearch optionFilterProp="label" placeholder="TK chi tiết loại 1–4"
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
                      <Button type="text" icon={<MinusCircleOutlined />} onClick={() => removeLine(f.name)} />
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
        Số dư đầu kỳ chỉ ghi vào sổ kế toán (Sổ cái, Bảng cân đối phát sinh tính vào cột số dư đầu kỳ). Số dư đầu của quỹ và công nợ
        đầu kỳ vẫn nhập ở màn Tài khoản quỹ và Công nợ đầu kỳ; nút "Lấy từ sổ quỹ & công nợ đầu kỳ" điền sẵn các dòng đó để TK 111 / 112 /
        131 / 331 khớp báo cáo Đối chiếu sổ. Tồn kho đầu kỳ vào sổ qua phiếu kiểm kê hoặc nhập khác, không nhập ở đây.
      </Typography.Paragraph>
    </Card>
  );
}
