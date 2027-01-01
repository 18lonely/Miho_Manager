import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Button, Card, Col, Row, Segmented, Space, Tag, Typography } from 'antd';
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
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { fmtNumber } from '@/components/common';
import EmptyState from '@/components/ui/EmptyState';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import SplitBar from '@/components/ui/SplitBar';
import { PressableCard, SlidingNumber } from '@/motion/primitives';
import {
  ChangeCell,
  ComparePicker,
  calcChangePercent,
  cleanReportParams,
  formatComparePeriod,
  type CompareMode,
  type CompareRange,
} from './reportCommon';

const OverviewCharts = lazy(() => import('./OverviewCharts'));

type Num = string | number;

interface OverviewProfit {
  net_revenue: Num;
  cogs: Num;
  gross_profit: Num;
  gross_margin: Num | null;
  profit_before_tax: Num;
}

interface OverviewOrders {
  count: Num;
  value: Num;
  aov: Num | null;
  cancelled: Num;
  cancel_rate: Num | null;
  returned: Num;
  return_rate: Num | null;
}

interface Overview {
  profit?: OverviewProfit;
  orders?: OverviewOrders;
  compare?: CompareRange | null;
  previous?: {
    profit?: OverviewProfit;
    orders?: OverviewOrders;
  } | null;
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

const QUICK_PERIODS: { label: string; value: string; range: () => [Dayjs, Dayjs] }[] = [
  { label: '7 ngày', value: '7d', range: () => [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '30 ngày', value: '30d', range: () => [dayjs().subtract(29, 'day'), dayjs()] },
  { label: 'Tháng này', value: 'month', range: () => [dayjs().startOf('month'), dayjs()] },
  { label: 'Quý này', value: 'quarter', range: () => [dayjs().startOf('month').subtract(dayjs().month() % 3, 'month'), dayjs()] },
];

const money = (v?: Num | null) => (v == null ? '—' : fmtNumber(v));
const pct = (v?: Num | null) => (v == null ? '—' : `${fmtNumber(v)}%`);

interface KpiCardProps {
  title: string;
  numericValue?: Num | null;
  textValue?: ReactNode;
  compareLine?: ReactNode;
  sub?: ReactNode;
  icon: ReactNode;
  lead?: boolean;
  index: number;
  onClick?: () => void;
}

function KpiCard({ title, numericValue, textValue, compareLine, sub, icon, lead, index, onClick }: KpiCardProps) {
  const num = numericValue != null && numericValue !== '' ? Number(numericValue) : null;
  return (
    <PressableCard
      index={index}
      onClick={onClick}
      className={onClick ? 'miho-kpi-pressable miho-kpi-pressable--clickable' : 'miho-kpi-pressable'}
    >
      <div className={lead ? 'miho-kpi-card miho-kpi-card--lead' : 'miho-kpi-card'}>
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
        {compareLine && <div className="miho-kpi-compare">{compareLine}</div>}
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
  const [quickPeriod, setQuickPeriod] = useState<string>('month');
  const [compare, setCompare] = useState<CompareMode>('');
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const allowed = can('report.dashboard.view');
  const queryParams = cleanReportParams({ from, to, compare: compare || undefined });
  const { data: d, isFetching } = useQuery({
    queryKey: ['report-overview', from, to, compare],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => (await api.get<Overview>('/reports/overview', { params: queryParams, signal })).data,
    enabled: allowed,
  });

  if (!allowed) {
    return (
      <Card title="Tổng quan">
        <EmptyState description="Bạn chưa được cấp quyền xem báo cáo tổng quan kinh doanh. Liên hệ quản trị viên để được cấp quyền." />
      </Card>
    );
  }

  const isComparing = compare !== '';
  const compareText = isComparing ? formatComparePeriod(d?.compare) : null;
  const prevLabel = compare === 'last_year' ? 'Năm trước' : 'Kỳ trước';
  const prevLower = compare === 'last_year' ? 'năm trước' : 'kỳ trước';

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
          <div className="miho-dash-period-row">
            <Typography.Text className="miho-dash-period">
              Kỳ xem: {range[0].format('DD/MM/YYYY')} — {range[1].format('DD/MM/YYYY')}
            </Typography.Text>
            {compareText && <span className="miho-dash-compare-tag">{compareText}</span>}
          </div>
        </div>
        <div className="miho-dash-controls">
          <div className="miho-report-quick-period">
            <Segmented
              value={quickPeriod}
              options={QUICK_PERIODS.map((p) => ({ label: p.label, value: p.value }))}
              onChange={(val) => {
                const key = String(val);
                setQuickPeriod(key);
                const found = QUICK_PERIODS.find((p) => p.value === key);
                if (found) setRange(found.range());
              }}
            />
          </div>
          <ResponsiveRangePicker
            value={range}
            presets={PRESETS}
            onChange={(next) => {
              setQuickPeriod('');
              setRange(next);
            }}
          />
          <ComparePicker value={compare} onChange={setCompare} />
        </div>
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
                    compareLine={
                      isComparing && d.previous?.profit ? (
                        <>
                          <ChangeCell
                            change={calcChangePercent(d.profit.net_revenue, d.previous.profit.net_revenue)}
                            current={d.profit.net_revenue}
                            previous={d.previous.profit.net_revenue}
                            goodWhen="up"
                          />
                          <span className="miho-kpi-compare-ref tabular-nums">
                            {prevLower}: {money(d.previous.profit.net_revenue)}
                          </span>
                        </>
                      ) : undefined
                    }
                    sub={`Giá vốn ${money(d.profit.cogs)}`}
                    icon={<TrendUp size={18} />}
                    lead
                    onClick={() => navigate('/reports/profit')}
                  />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={1}
                    title="Lãi gộp"
                    numericValue={d.profit.gross_profit}
                    compareLine={
                      isComparing && d.previous?.profit ? (
                        <>
                          <ChangeCell
                            change={calcChangePercent(d.profit.gross_profit, d.previous.profit.gross_profit)}
                            current={d.profit.gross_profit}
                            previous={d.previous.profit.gross_profit}
                            goodWhen="up"
                          />
                          <span className="miho-kpi-compare-ref tabular-nums">
                            {prevLower}: {money(d.previous.profit.gross_profit)}
                          </span>
                        </>
                      ) : undefined
                    }
                    sub={`Biên lãi gộp ${pct(d.profit.gross_margin)}`}
                    icon={<ChartLineUp size={18} />}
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
                    compareLine={
                      isComparing && d.previous?.orders ? (
                        <>
                          <ChangeCell
                            change={calcChangePercent(d.orders.count, d.previous.orders.count)}
                            current={d.orders.count}
                            previous={d.previous.orders.count}
                            goodWhen="up"
                          />
                          <span className="miho-kpi-compare-ref tabular-nums">
                            {prevLower}: {money(d.previous.orders.count)}
                          </span>
                        </>
                      ) : undefined
                    }
                    sub={`Giá trị TB/đơn ${money(d.orders.aov)}`}
                    icon={<ShoppingCart size={18} />}
                    onClick={() => navigate('/sales/orders')}
                  />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <KpiCard
                    index={3}
                    title="Tỷ lệ huỷ / trả"
                    textValue={`${pct(d.orders.cancel_rate)} / ${pct(d.orders.return_rate)}`}
                    compareLine={
                      isComparing && d.previous?.orders ? (
                        <span className="miho-kpi-compare-ref tabular-nums">
                          {prevLabel}: {pct(d.previous.orders.cancel_rate)} / {pct(d.previous.orders.return_rate)}
                        </span>
                      ) : undefined
                    }
                    sub={`${money(d.orders.cancelled)} đơn huỷ · ${money(d.orders.returned)} đơn trả / đổi`}
                    icon={<ArrowsLeftRight size={18} />}
                    onClick={() => navigate('/sales/returns')}
                  />
                </Col>
              </>
            )}
          </Row>
        </section>
      )}

      {d?.cash && d.cash.accounts.filter((a) => Number(a.balance) > 0).length > 1 && (
        <SplitBar
          title="Cơ cấu nguồn tiền theo quỹ"
          totalLabel="Tổng quỹ"
          formatValue={(v) => `${fmtNumber(v)} ₫`}
          items={d.cash.accounts.map((a) => ({
            key: String(a.id),
            label: a.name,
            value: Math.max(0, Number(a.balance) || 0),
          }))}
        />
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
                  <Space size={8} wrap>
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
