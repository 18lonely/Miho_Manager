import { useEffect, useRef, type CSSProperties } from 'react';
import { Card, Col, Row } from 'antd';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtNumber } from '@/components/common';
import { useThemeMode } from '@/theme';

echarts.use([BarChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function EChartBox({ option, height = 240 }: { option: echarts.EChartsCoreOption; height?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { mode } = useThemeMode();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el);
    chart.setOption(option);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [option, mode]);

  return <div ref={ref} className="miho-echart-box" style={{ '--miho-chart-h': `${height}px` } as CSSProperties} />;
}

/** Biểu đồ Tổng quan tải lười (tách chunk `vendor-charts`), tự đồng bộ màu Light / Dark theo CSS tokens. */
export default function OverviewCharts({
  profit,
  cashAccounts,
}: {
  profit?: { net_revenue: number; cogs: number; gross_profit: number; profit_before_tax: number };
  cashAccounts?: { id: number; name: string; balance: number }[];
}) {
  useThemeMode();
  const textSecondary = cssVar('--text-secondary');
  const textMuted = cssVar('--text-muted');
  const borderSubtle = cssVar('--border-subtle');
  const borderStrong = cssVar('--border-strong');
  const primary = cssVar('--color-primary');
  const emerald = cssVar('--color-comp-emerald');
  const coral = cssVar('--color-analog-coral');
  const azure = cssVar('--color-triadic-azure');
  const amber = cssVar('--color-triadic-amber');
  const orchid = cssVar('--color-analog-orchid');
  const pink = cssVar('--color-accent-pink');

  const hasProfit = !!profit;
  const hasCash = !!cashAccounts?.length;
  if (!hasProfit && !hasCash) return null;

  const profitOption: echarts.EChartsCoreOption = profit
    ? {
      textStyle: { fontFamily: 'Roboto, sans-serif', color: textSecondary },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        valueFormatter: (v: unknown) => `${fmtNumber(Number(v ?? 0))} đ`,
      },
      grid: { left: 12, right: 12, top: 18, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: ['Doanh thu thuần', 'Giá vốn', 'Lãi gộp', 'LN trước thuế'],
        axisLine: { lineStyle: { color: borderSubtle } },
        axisLabel: { color: textSecondary, fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: borderSubtle, type: 'dashed' } },
        axisLabel: {
          color: textSecondary,
          fontSize: 11,
          formatter: (v: number) => (Math.abs(v) >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}tr` : fmtNumber(v)),
        },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 42,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: [
            { value: profit.net_revenue, itemStyle: { color: primary } },
            { value: profit.cogs, itemStyle: { color: borderStrong } },
            { value: profit.gross_profit, itemStyle: { color: textMuted } },
            { value: profit.profit_before_tax, itemStyle: { color: textSecondary } },
          ],
        },
      ],
    }
    : {};

  const palette = [amber, primary, emerald, azure, orchid, pink, coral];
  const cashOption: echarts.EChartsCoreOption = hasCash
    ? {
      textStyle: { fontFamily: 'Roboto, sans-serif', color: textSecondary },
      tooltip: {
        trigger: 'item',
        formatter: (p: { name: string; value: number; percent: number }) =>
          `${p.name}: <b>${fmtNumber(p.value)} đ</b> (${p.percent}%)`,
      },
      legend: { bottom: 0, textStyle: { color: textSecondary, fontSize: 12 } },
      color: palette,
      series: [
        {
          type: 'pie',
          radius: ['48%', '72%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderWidth: 2, borderColor: cssVar('--bg-surface') },
          label: { show: false },
          data: cashAccounts!
            .filter((a) => a.balance > 0)
            .map((a) => ({ name: a.name, value: a.balance })),
        },
      ],
    }
    : {};

  return (
    <Row gutter={[12, 12]}>
      {hasProfit && (
        <Col xs={24} lg={hasCash ? 14 : 24}>
          <Card size="small" title="Cơ cấu doanh thu & lợi nhuận trong kỳ">
            <EChartBox option={profitOption} />
          </Card>
        </Col>
      )}
      {hasCash && (
        <Col xs={24} lg={hasProfit ? 10 : 24}>
          <Card size="small" title="Phân bổ tiền theo quỹ">
            <EChartBox option={cashOption} />
          </Card>
        </Col>
      )}
    </Row>
  );
}
