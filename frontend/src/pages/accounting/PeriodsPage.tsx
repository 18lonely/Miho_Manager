import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, List, Space, Spin, Tag, Typography } from 'antd';
import { CheckCircle, WarningCircle, XCircle } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { applyFormErrors, fmtDateTime, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';

interface Period {
  id: number;
  code: string;
  fiscal_year: number;
  start_date: string;
  end_date: string;
  status: 'OPEN' | 'CLOSED' | 'LOCKED';
  cost_method: string;
  closed_by_name: string | null;
  closed_at: string | null;
  entry_count: number;
}

interface Check {
  key: string;
  label: string;
  ok: boolean;
  blocking: boolean;
  detail: string;
  items?: [string, number][];
}

interface Checklist {
  status: string;
  checks: Check[];
  profit: string;
  can_close: boolean;
}

const STATUS: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Đang mở', color: 'green' },
  CLOSED: { label: 'Đã đóng', color: 'orange' },
  LOCKED: { label: 'Khoá vĩnh viễn', color: 'red' },
};

const COST_METHOD: Record<string, string> = {
  FIFO: 'FIFO',
  AVG_MOVING: 'Bình quân di động',
  AVG_PERIOD: 'Bình quân cuối kỳ',
};

const fmtDate = (d: string) => dayjs(d).format('DD/MM/YYYY');

/** Định dạng các số nguyên/thập phân dài (>= 4 chữ số hoặc có phần thập phân) trong chuỗi mô tả từ API. */
function formatDetailNumbers(text: string): string {
  return text.replace(/(?<![\d.,-])(\d{4,}(?:\.\d+)?|\d+\.\d+)(?![\d.,])/g, (m) => fmtNumber(m));
}

function CheckIcon({ c }: { c: Check }) {
  if (c.ok) return <CheckCircle style={{ color: 'var(--color-comp-emerald)' }} />;
  if (c.blocking) return <XCircle style={{ color: 'var(--color-danger)' }} />;
  return <WarningCircle style={{ color: 'var(--color-triadic-amber)' }} />;
}

/** Hộp thoại đóng kỳ: chạy checklist, hiện lãi / lỗ dự kiến, xác nhận để kết chuyển 911 và đóng kỳ. */
function CloseModal({ period, onClose }: { period: Period; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const check = useQuery({
    queryKey: ['period-checklist', period.id],
    queryFn: async () => (await api.get<Checklist>(`/accounting/periods/${period.id}/checklist`)).data,
  });
  const close = useMutation({
    mutationFn: async () => (await api.post<{ profit: string }>(`/accounting/periods/${period.id}/close`)).data,
    onSuccess: (r) => {
      const p = Number(r.profit);
      message.success(`Đã đóng kỳ ${period.code}: ${p >= 0 ? 'lãi' : 'lỗ'} ${fmtNumber(Math.abs(p))}`);
      qc.invalidateQueries({ queryKey: ['periods'] });
      qc.invalidateQueries({ queryKey: ['journal'] });
      onClose();
    },
    onError: (e) => message.error(problemOf(e).title),
  });
  const d = check.data;
  const profit = Number(d?.profit ?? 0);

  return (
    <CrudPopup open variant="compact" title={`Đóng kỳ ${period.code}`} onClose={onClose} width={640}
      okText="Kết chuyển & đóng kỳ" cancelText="Huỷ"
      okDisabled={!d?.can_close} confirmLoading={close.isPending} onOk={() => close.mutate()}>
      {check.isLoading || !d ? <Spin /> : (
        <>
          <List size="small" dataSource={d.checks} renderItem={(c) => (
            <List.Item>
              <Space align="start">
                <CheckIcon c={c} />
                <div>
                  <b>{c.label}</b>
                  <div><Typography.Text type="secondary" className="tabular-nums">{formatDetailNumbers(c.detail)}</Typography.Text></div>
                  {c.items?.map(([label, n]) => <div key={label}>• {label}: {n}</div>)}
                </div>
              </Space>
            </List.Item>
          )} />
          <Alert style={{ marginTop: 12 }} type={profit >= 0 ? 'success' : 'warning'} showIcon
            message={`Kết quả kỳ dự kiến: ${profit >= 0 ? 'lãi' : 'lỗ'} ${fmtNumber(Math.abs(profit))}`}
            description="Khi đóng: kết chuyển số dư TK doanh thu, chi phí (loại 5–8) sang TK 911 và kết chuyển lãi / lỗ sang TK 421, ngày cuối kỳ. Sau đó mọi chứng từ có ngày trong kỳ bị chặn." />
        </>
      )}
    </CrudPopup>
  );
}

function ReopenModal({ period, onClose }: { period: Period; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<{ reason: string }>();
  const reopen = useMutation({
    mutationFn: async (v: { reason: string }) => (await api.post(`/accounting/periods/${period.id}/reopen`, v)).data,
    onSuccess: () => {
      message.success(`Đã mở lại kỳ ${period.code}, bút toán kết chuyển của kỳ đã được xoá`);
      qc.invalidateQueries({ queryKey: ['periods'] });
      qc.invalidateQueries({ queryKey: ['journal'] });
      onClose();
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });
  return (
    <CrudPopup open variant="compact" title={`Mở lại kỳ ${period.code}`} onClose={onClose}
      okText="Mở lại" cancelText="Huỷ" confirmLoading={reopen.isPending} onOk={() => form.submit()}>
      <Form form={form} layout="vertical" onFinish={(v) => reopen.mutate(v)}>
        <Form.Item name="reason" label="Lý do mở lại" rules={[{ required: true, whitespace: true, message: 'Nhập lý do mở lại kỳ' }]}>
          <Input.TextArea rows={3} maxLength={500} />
        </Form.Item>
      </Form>
    </CrudPopup>
  );
}

export default function PeriodsPage() {
  const { can } = useAuth();
  const [closing, setClosing] = useState<Period | null>(null);
  const [reopening, setReopening] = useState<Period | null>(null);
  const { data, isFetching } = useQuery({
    queryKey: ['periods'],
    queryFn: async () => (await api.get<{ items: Period[] }>('/accounting/periods')).data.items,
  });

  return (
    <Card title="Kỳ kế toán">
      <Typography.Paragraph type="secondary">
        Kỳ theo tháng, tự tạo khi có chứng từ đầu tiên trong tháng. Đóng kỳ theo thứ tự thời gian; chỉ mở lại được kỳ đã đóng gần nhất.
      </Typography.Paragraph>
      <DataTable<Period> tableKey="accounting-periods" rowKey="id" size="small" loading={isFetching} dataSource={data} pagination={false}
        columns={[
          { title: 'Kỳ', dataIndex: 'code', width: 100 },
          { title: 'Từ ngày', dataIndex: 'start_date', width: 110, render: fmtDate },
          { title: 'Đến ngày', dataIndex: 'end_date', width: 110, render: fmtDate },
          { title: 'Giá vốn', dataIndex: 'cost_method', width: 150, render: (v: string) => COST_METHOD[v] ?? v },
          { title: 'Bút toán', dataIndex: 'entry_count', width: 100, align: 'right' },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (v: string) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.label ?? v}</Tag> },
          {
            title: 'Đóng bởi', key: 'closed', render: (_, p) => p.closed_at ? `${p.closed_by_name ?? ''} · ${fmtDateTime(p.closed_at)}` : '',
          },
          {
            title: '', key: 'actions', width: 120, render: (_, p) => (
              <Space>
                {p.status === 'OPEN' && can('accounting.period.close') && <Button size="small" onClick={() => setClosing(p)}>Đóng kỳ</Button>}
                {p.status === 'CLOSED' && can('accounting.period.reopen') && <Button size="small" danger onClick={() => setReopening(p)}>Mở lại</Button>}
              </Space>
            ),
          },
        ]} />
      {closing && <CloseModal period={closing} onClose={() => setClosing(null)} />}
      {reopening && <ReopenModal period={reopening} onClose={() => setReopening(null)} />}
    </Card>
  );
}
