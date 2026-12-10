import { useEffect, useRef } from 'react';
import { Card, Col, Row } from 'antd';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtNumber } from '@/components/common';
import { useThemeMode } from '@/theme';

echarts.use([BarChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

function cssVar(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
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

  return <div ref={ref} style={{ width: '100%', height }} />;
}

/** Biểu đồ Tổng quan tải lười (tách chunk `vendor-charts`), tự đồng bộ màu Light / Dark theo CSS tokens. */
export default function OverviewCharts({
  profit,
  cashAccounts,
}: {
  profit?: { net_revenue: number; cogs: number; gross_profit: number; profit_before_tax: number };
  cashAccounts?: { id: number; name: string; balance: number }[];
}) {
  const { mode } = useThemeMode();
  const textSecondary = cssVar('--text-secondary', mode === 'dark' ? '#c9b2be' : '#644a56');
  const borderSubtle = cssVar('--border-subtle', mode === 'dark' ? '#382734' : '#f3dce5');
  const primary = cssVar('--color-primary', '#e11d48');
  const emerald = cssVar('--color-comp-emerald', '#059669');
  const coral = cssVar('--color-analog-coral', '#ea580c');
  const azure = cssVar('--color-triadic-azure', '#2563eb');
  const amber = cssVar('--color-triadic-amber', '#d97706');
  const orchid = cssVar('--color-analog-orchid', '#9333ea');
  const pink = cssVar('--color-accent-pink', '#ec4899');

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
            { value: profit.cogs, itemStyle: { color: coral } },
            { value: profit.gross_profit, itemStyle: { color: emerald } },
            { value: profit.profit_before_tax, itemStyle: { color: azure } },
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
          itemStyle: { borderRadius: 6, borderWidth: 2, borderColor: cssVar('--bg-surface', '#ffffff') },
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
