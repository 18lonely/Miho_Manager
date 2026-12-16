import { useEffect, useRef, type CSSProperties } from 'react';
import { Card, Col, Row } from 'antd';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TitleComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtNumber } from '@/components/common';
import { useThemeMode } from '@/theme';

echarts.use([BarChart, PieChart, GridComponent, LegendComponent, TitleComponent, TooltipComponent, CanvasRenderer]);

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

  // Cầu nối Lợi nhuận (Waterfall Bridge — tái hiện Arc UI mrr-waterfall bằng ECharts 6)
  const otherExpense = profit ? profit.gross_profit - profit.profit_before_tax : 0;
  const profitOption: echarts.EChartsCoreOption = profit
    ? (() => {
      const rev = profit.net_revenue;
      const cogs = profit.cogs;
      const gross = profit.gross_profit;
      const pbt = profit.profit_before_tax;
      const danger = cssVar('--color-danger');

      // Tính chân cột (base) cho từng bước cầu nối
      const cogsBase = Math.min(rev, gross);
      const expBase = Math.min(gross, pbt);
      const expAbs = Math.abs(otherExpense);
      const isExpNegative = otherExpense >= 0; // chi phí làm giảm lãi gộp

      const labels = ['Doanh thu thuần', 'Giá vốn', 'Lãi gộp', isExpNegative ? 'Chi phí HĐ' : 'Thu nhập khác', 'LN trước thuế'];
      const actualValues = [rev, -cogs, gross, -otherExpense, pbt];

      return {
        textStyle: { fontFamily: 'Roboto, sans-serif', color: textSecondary },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          formatter: (params: Array<{ dataIndex?: number }>) => {
            const idx = params[0]?.dataIndex ?? 0;
            const val = actualValues[idx] ?? 0;
            const prefix = idx === 1 || idx === 3 ? (val > 0 ? '+' : '') : '';
            return `<div><b>${labels[idx]}</b><br/>${prefix}${fmtNumber(val)} ₫</div>`;
          },
        },
        grid: { left: 12, right: 12, top: 24, bottom: 8, containLabel: true },
        xAxis: {
          type: 'category',
          data: labels,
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
            name: 'Đệm',
            type: 'bar',
            stack: 'bridge',
            silent: true,
            itemStyle: { borderColor: 'transparent', color: 'transparent' },
            emphasis: { itemStyle: { borderColor: 'transparent', color: 'transparent' } },
            data: [0, Math.max(0, cogsBase), 0, Math.max(0, expBase), 0],
          },
          {
            name: 'Giá trị',
            type: 'bar',
            stack: 'bridge',
            barMaxWidth: 40,
            itemStyle: { borderRadius: [6, 6, 6, 6] },
            data: [
              { value: rev, itemStyle: { color: primary, borderRadius: [6, 6, 0, 0] } },
              { value: Math.abs(cogs), itemStyle: { color: coral } },
              { value: gross, itemStyle: { color: azure, borderRadius: [6, 6, 0, 0] } },
              { value: expAbs, itemStyle: { color: isExpNegative ? amber : emerald } },
              { value: pbt, itemStyle: { color: pbt >= 0 ? emerald : danger, borderRadius: [6, 6, 0, 0] } },
            ],
          },
        ],
      };
    })()
    : {};

  const palette = [amber, primary, emerald, azure, orchid, pink, coral];
  const totalCash = (cashAccounts ?? []).reduce((s, a) => s + Math.max(0, a.balance), 0);
  const cashOption: echarts.EChartsCoreOption = hasCash
    ? {
      textStyle: { fontFamily: 'Roboto, sans-serif', color: textSecondary },
      tooltip: {
        trigger: 'item',
        formatter: (p: { name: string; value: number; percent: number }) =>
          `${p.name}: <b>${fmtNumber(p.value)} ₫</b> (${p.percent}%)`,
      },
      legend: { bottom: 0, textStyle: { color: textSecondary, fontSize: 12 } },
      color: palette,
      title: {
        text: totalCash >= 1_000_000 ? `${(totalCash / 1_000_000).toFixed(1)}tr` : fmtNumber(totalCash),
        subtext: 'Tổng quỹ',
        left: 'center',
        top: '35%',
        textStyle: { fontSize: 16, fontWeight: 700, color: cssVar('--text-primary') },
        subtextStyle: { fontSize: 11, color: textMuted },
      },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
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
