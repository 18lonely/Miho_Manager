import { lazy, Suspense, useState, type CSSProperties, type ReactNode } from 'react';
import { Button, Card, Col, Empty, Row, Space, Tag, Typography } from 'antd';
import {
  ArrowRight,
  ArrowsLeftRight,
  Bank,
  ChartLineUp,
  ClipboardText,
  ShoppingCart,
  TrendUp,
  Wallet,
  Warehouse,
  WarningCircle,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { fmtNumber } from '@/components/common';
import EmptyState from '@/components/ui/EmptyState';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { PressableCard, SlidingNumber } from '@/motion/primitives';

const OverviewCharts = lazy(() => import('./OverviewCharts'));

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

interface KpiCardProps {
  title: string;
  numericValue?: Num | null;
  textValue?: ReactNode;
  sub?: ReactNode;
  icon: ReactNode;
  accent: string;
  accentSoft: string;
  index: number;
  onClick?: () => void;
}

function KpiCard({ title, numericValue, textValue, sub, icon, accent, accentSoft, index, onClick }: KpiCardProps) {
  const num = numericValue != null && numericValue !== '' ? Number(numericValue) : null;
  const accentVars = {
    '--miho-kpi-accent': accent,
    '--miho-kpi-accent-soft': accentSoft,
  } as CSSProperties;
  return (
    <PressableCard
      index={index}
      onClick={onClick}
      className={onClick ? 'miho-kpi-pressable miho-kpi-pressable--clickable' : 'miho-kpi-pressable'}
    >
      <div className="miho-kpi-card" style={accentVars}>
        <div className="miho-kpi-head">
          <Typography.Text className="miho-kpi-title">
            {title}
          </Typography.Text>
          <span aria-hidden="true" className="miho-kpi-icon">
            {icon}
          </span>
        </div>
        <div className="miho-kpi-value">
          {textValue !== undefined ? (
            <span className="tabular-nums">{textValue}</span>
          ) : num != null && Number.isFinite(num) ? (
            <SlidingNumber value={num} />
          ) : (
            '—'
          )}
        </div>
        {sub && (
          <Typography.Text className="miho-kpi-sub">
            {sub}
          </Typography.Text>
        )}
      </div>
    </PressableCard>
  );
}

/** Tổng quan: lưới KPI Bento hiện đại, số liệu kinh doanh trong kỳ, tiền / công nợ / tồn kho và cảnh báo hành động nhanh. */
export default function DashboardPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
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
    return (
      <Card title="Tổng quan">
        <Empty description="Bạn chưa được cấp quyền xem Tổng quan" />
      </Card>
    );
  }

  const alerts: { text: string; count: Num; link: string; severity: 'warning' | 'danger' }[] = [];
  if (d?.pending_approval) {
    alerts.push({ text: 'Đơn bán chờ duyệt', count: d.pending_approval, link: '/sales/orders', severity: 'warning' });
  }
  if (Number(d?.stock_alerts?.low)) {
    alerts.push({ text: 'SKU dưới tồn tối thiểu (theo kho)', count: d!.stock_alerts!.low, link: '/inventory/stock', severity: 'warning' });
  }
  if (Number(d?.stock_alerts?.expiring)) {
    alerts.push({ text: 'Dòng tồn cận date', count: d!.stock_alerts!.expiring, link: '/inventory/stock', severity: 'warning' });
  }
  if (Number(d?.stock_alerts?.expired)) {
    alerts.push({ text: 'Dòng tồn đã hết hạn', count: d!.stock_alerts!.expired, link: '/inventory/stock', severity: 'danger' });
  }
  if (d?.receivable?.overdue_partners) {
    alerts.push({
      text: `Khách hàng nợ quá hạn (${money(d.receivable.overdue)} đ)`,
      count: d.receivable.overdue_partners,
      link: '/debts/receivable',
      severity: 'danger',
    });
  }
  if (d?.payable?.overdue_partners) {
    alerts.push({
      text: `Nhà cung cấp quá hạn trả (${money(d.payable.overdue)} đ)`,
      count: d.payable.overdue_partners,
      link: '/debts/payable',
      severity: 'danger',
    });
  }

  return (
    <Space direction="vertical" size={16} className="miho-w-full">
      <div className="miho-dash-header">
        <div>
          <Typography.Title level={4} className="miho-dash-title">
            Tổng quan kinh doanh
          </Typography.Title>
          <Typography.Text className="miho-dash-period">
            Kỳ xem: {range[0].format('DD/MM/YYYY')} — {range[1].format('DD/MM/YYYY')}
          </Typography.Text>
        </div>
        <ResponsiveRangePicker
          value={range}
          presets={PRESETS}
          onChange={setRange}
        />
      </div>

      {isFetching && !d && <Card loading />}

      {(d?.profit || d?.orders) && (
        <section>
          <Typography.Text strong className="miho-dash-section-title">
            Kinh doanh trong kỳ
          </Typography.Text>
          <Row gutter={[12, 12]}>
            {d.profit && (
              <>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={0}
                    title="Doanh thu thuần"
                    numericValue={d.profit.net_revenue}
                    sub={`Giá vốn ${money(d.profit.cogs)}`}
                    icon={<TrendUp size={18} />}
                    accent="var(--color-primary)"
                    accentSoft="var(--color-primary-soft)"
                    onClick={() => navigate('/reports/profit')}
                  />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={1}
                    title="Lãi gộp"
                    numericValue={d.profit.gross_profit}
                    sub={`Biên lãi gộp ${pct(d.profit.gross_margin)}`}
                    icon={<ChartLineUp size={18} />}
                    accent="var(--color-comp-emerald)"
                    accentSoft="var(--color-comp-emerald-soft)"
                    onClick={() => navigate('/reports/profit')}
                  />
                </Col>
              </>
            )}
            {d.orders && (
              <>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={2}
                    title="Số đơn bán"
                    numericValue={d.orders.count}
                    sub={`Giá trị TB/đơn ${money(d.orders.aov)}`}
                    icon={<ShoppingCart size={18} />}
                    accent="var(--color-triadic-azure)"
                    accentSoft="var(--color-triadic-azure-soft)"
                    onClick={() => navigate('/sales/orders')}
                  />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={3}
                    title="Tỷ lệ huỷ / trả"
                    textValue={`${pct(d.orders.cancel_rate)} / ${pct(d.orders.return_rate)}`}
                    sub={`${money(d.orders.cancelled)} đơn huỷ · ${money(d.orders.returned)} đơn trả / đổi`}
                    icon={<ArrowsLeftRight size={18} />}
                    accent="var(--color-analog-coral)"
                    accentSoft="var(--color-analog-coral-soft)"
                    onClick={() => navigate('/sales/returns')}
                  />
                </Col>
              </>
            )}
          </Row>
        </section>
      )}

      {(d?.cash || d?.receivable || d?.payable || d?.stock_value != null) && (
        <section>
          <Typography.Text strong className="miho-dash-section-title">
            Tài chính & Tồn kho hiện tại
          </Typography.Text>
          <Row gutter={[12, 12]}>
            {d.cash && (
              <Col xs={24} sm={12} lg={6}>
                <KpiCard
                  index={4}
                  title="Tiền các quỹ"
                  numericValue={d.cash.total}
                  sub={d.cash.accounts.map((a) => `${a.name}: ${money(a.balance)}`).join(' · ')}
                  icon={<Wallet size={18} />}
                  accent="var(--color-triadic-amber)"
                  accentSoft="var(--color-triadic-amber-soft)"
                  onClick={() => navigate('/cash/book')}
                />
              </Col>
            )}
            {d.receivable && (
              <Col xs={24} sm={12} lg={6}>
                <KpiCard
                  index={5}
                  title="Công nợ phải thu"
                  numericValue={d.receivable.balance}
                  sub={`Quá hạn ${money(d.receivable.overdue)}`}
                  icon={<ClipboardText size={18} />}
                  accent="var(--color-triadic-azure)"
                  accentSoft="var(--color-triadic-azure-soft)"
                  onClick={() => navigate('/debts/receivable')}
                />
              </Col>
            )}
            {d.payable && (
              <Col xs={24} sm={12} lg={6}>
                <KpiCard
                  index={6}
                  title="Công nợ phải trả"
                  numericValue={d.payable.balance}
                  sub={`Quá hạn ${money(d.payable.overdue)}`}
                  icon={<Bank size={18} />}
                  accent="var(--color-analog-orchid)"
                  accentSoft="var(--color-analog-orchid-soft)"
                  onClick={() => navigate('/debts/payable')}
                />
              </Col>
            )}
            {d.stock_value != null && (
              <Col xs={24} sm={12} lg={6}>
                <KpiCard
                  index={7}
                  title="Giá trị tồn kho"
                  numericValue={d.stock_value}
                  sub="Tổng giá vốn hàng tồn"
                  icon={<Warehouse size={18} />}
                  accent="var(--color-comp-emerald)"
                  accentSoft="var(--color-comp-emerald-soft)"
                  onClick={() => navigate('/inventory/stock')}
                />
              </Col>
            )}
          </Row>
        </section>
      )}

      {d && (d.profit || d.cash?.accounts?.length) && (
        <Suspense fallback={<Card loading />}>
          <OverviewCharts
            profit={
              d.profit
                ? {
                  net_revenue: Number(d.profit.net_revenue),
                  cogs: Number(d.profit.cogs),
                  gross_profit: Number(d.profit.gross_profit),
                  profit_before_tax: Number(d.profit.profit_before_tax),
                }
                : undefined
            }
            cashAccounts={d.cash?.accounts.map((a) => ({ id: a.id, name: a.name, balance: Number(a.balance) }))}
          />
        </Suspense>
      )}

      {d && (
        <Card
          title={
            <Space size={8}>
              <WarningCircle className="miho-dash-alert-icon" />
              <span>Cảnh báo cần xử lý</span>
              {alerts.length > 0 && <Tag color="error">{alerts.length}</Tag>}
            </Space>
          }
        >
          {alerts.length === 0 ? (
            <EmptyState description="Không có cảnh báo nào cần xử lý" />
          ) : (
            <div className="miho-dash-alert-list">
              {alerts.map((a) => (
                <div key={a.text} className="miho-dash-alert-row">
                  <Space size={10} wrap>
                    <Tag
                      className={`tabular-nums miho-dash-alert-tag miho-dash-alert-tag--${a.severity}`}
                    >
                      {fmtNumber(a.count)}
                    </Tag>
                    <Typography.Text className="miho-text-primary">{a.text}</Typography.Text>
                  </Space>
                  <Button
                    type="link"
                    size="small"
                    icon={<ArrowRight />}
                    iconPosition="end"
                    onClick={() => navigate(a.link)}
                  >
                    Xử lý
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </Space>
  );
}
