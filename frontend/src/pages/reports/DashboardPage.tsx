import { useState, type ReactNode } from 'react';
import { Card, Col, DatePicker, Empty, List, Row, Space, Statistic, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { fmtNumber } from '@/components/common';

type Num = string | number;

interface Overview {
  profit?: { net_revenue: Num; cogs: Num; gross_profit: Num; gross_margin: Num | null; profit_before_tax: Num };
  orders?: { count: Num; value: Num; aov: Num | null; cancelled: Num; cancel_rate: Num | null; returned: Num; return_rate: Num | null };
  pending_approval?: number;
  cash?: { total: Num; accounts: { id: number; name: string; balance: Num }[] };
  receivable?: { balance: Num; overdue: Num; overdue_partners: number };
  payable?: { balance: Num; overdue: Num; overdue_partners: number };
  stock_value?: Num;
  stock_alerts?: { low: Num; expiring: Num; expired: Num };
}

const PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: 'Hôm nay', value: [dayjs(), dayjs()] },
  { label: 'Tuần này', value: [dayjs().startOf('week'), dayjs()] },
  { label: 'Tháng này', value: [dayjs().startOf('month'), dayjs()] },
  { label: 'Tháng trước', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
  { label: 'Quý này', value: [dayjs().startOf('month').subtract(dayjs().month() % 3, 'month'), dayjs()] },
  { label: 'Năm nay', value: [dayjs().startOf('year'), dayjs()] },
];

const money = (v?: Num | null) => (v == null ? '—' : fmtNumber(v));
const pct = (v?: Num | null) => (v == null ? '—' : `${fmtNumber(v)}%`);

function Kpi({ title, value, sub }: { title: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card size="small" style={{ height: '100%' }}>
      <Statistic title={title} value={value as string} />
      {sub && <Typography.Text type="secondary">{sub}</Typography.Text>}
    </Card>
  );
}

/** Tổng quan: số liệu kinh doanh trong kỳ, tiền / công nợ / tồn kho hiện tại và các cảnh báo; chỉ hiện phần có quyền xem. */
export default function DashboardPage() {
  const { can } = useAuth();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const allowed = can('report.dashboard.view');
  const { data: d, isFetching } = useQuery({
    queryKey: ['report-overview', from, to],
    queryFn: async () => (await api.get<Overview>('/reports/overview', { params: { from, to } })).data,
    enabled: allowed,
  });

  if (!allowed) {
    return <Card title="Tổng quan"><Empty description="Bạn chưa được cấp quyền xem Tổng quan" /></Card>;
  }

  const alerts: { text: string; count: Num; link: string }[] = [];
  if (d?.pending_approval) alerts.push({ text: 'Đơn bán chờ duyệt', count: d.pending_approval, link: '/sales/orders' });
  if (Number(d?.stock_alerts?.low)) alerts.push({ text: 'SKU dưới tồn tối thiểu (theo kho)', count: d!.stock_alerts!.low, link: '/inventory/stock' });
  if (Number(d?.stock_alerts?.expiring)) alerts.push({ text: 'Dòng tồn cận date', count: d!.stock_alerts!.expiring, link: '/inventory/stock' });
  if (Number(d?.stock_alerts?.expired)) alerts.push({ text: 'Dòng tồn đã hết hạn', count: d!.stock_alerts!.expired, link: '/inventory/stock' });
  if (d?.receivable?.overdue_partners) {
    alerts.push({ text: `Khách hàng nợ quá hạn (${money(d.receivable.overdue)} đ)`, count: d.receivable.overdue_partners, link: '/debts/receivable' });
  }
  if (d?.payable?.overdue_partners) {
    alerts.push({ text: `Nhà cung cấp quá hạn trả (${money(d.payable.overdue)} đ)`, count: d.payable.overdue_partners, link: '/debts/payable' });
  }

  return (
    <Card title="Tổng quan" loading={isFetching && !d}
      extra={
        <DatePicker.RangePicker format="DD/MM/YYYY" value={range} allowClear={false} presets={PRESETS}
          onChange={(r) => { if (r?.[0] && r[1]) setRange([r[0], r[1]]); }} />
      }>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {(d?.profit || d?.orders) && (
          <>
            <Typography.Title level={5} style={{ margin: 0 }}>Kinh doanh trong kỳ</Typography.Title>
            <Row gutter={[12, 12]}>
              {d.profit && (
                <>
                  <Col xs={12} md={6}><Kpi title="Doanh thu thuần" value={money(d.profit.net_revenue)} sub={`Giá vốn ${money(d.profit.cogs)}`} /></Col>
                  <Col xs={12} md={6}><Kpi title="Lãi gộp" value={money(d.profit.gross_profit)} sub={`Biên lãi gộp ${pct(d.profit.gross_margin)}`} /></Col>
                </>
              )}
              {d.orders && (
                <>
                  <Col xs={12} md={6}><Kpi title="Số đơn" value={money(d.orders.count)} sub={`Giá trị TB/đơn ${money(d.orders.aov)}`} /></Col>
                  <Col xs={12} md={6}>
                    <Kpi title="Tỷ lệ huỷ / trả" value={`${pct(d.orders.cancel_rate)} / ${pct(d.orders.return_rate)}`}
                      sub={`${money(d.orders.cancelled)} đơn huỷ, ${money(d.orders.returned)} đơn có trả / đổi`} />
                  </Col>
                </>
              )}
            </Row>
          </>
        )}
        {(d?.cash || d?.receivable || d?.payable || d?.stock_value != null) && (
          <>
            <Typography.Title level={5} style={{ margin: 0 }}>Hiện tại</Typography.Title>
            <Row gutter={[12, 12]}>
              {d.cash && (
                <Col xs={12} md={6}>
                  <Kpi title="Tiền các quỹ" value={money(d.cash.total)}
                    sub={d.cash.accounts.map((a) => `${a.name}: ${money(a.balance)}`).join(' · ')} />
                </Col>
              )}
              {d.receivable && (
                <Col xs={12} md={6}><Kpi title="Phải thu" value={money(d.receivable.balance)} sub={`Quá hạn ${money(d.receivable.overdue)}`} /></Col>
              )}
              {d.payable && (
                <Col xs={12} md={6}><Kpi title="Phải trả" value={money(d.payable.balance)} sub={`Quá hạn ${money(d.payable.overdue)}`} /></Col>
              )}
              {d.stock_value != null && <Col xs={12} md={6}><Kpi title="Giá trị tồn kho" value={money(d.stock_value)} /></Col>}
            </Row>
          </>
        )}
        {d && (
          <Card size="small" title="Cảnh báo">
            <List size="small" dataSource={alerts} locale={{ emptyText: 'Không có cảnh báo' }}
              renderItem={(a) => (
                <List.Item extra={<Link to={a.link}>Xem</Link>}>
                  <Typography.Text type="warning" strong>{fmtNumber(a.count)}</Typography.Text>&nbsp; {a.text}
                </List.Item>
              )} />
          </Card>
        )}
      </Space>
    </Card>
  );
}
