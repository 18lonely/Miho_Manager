import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Card, Col, Row, Table, Typography } from 'antd';
import * as echarts from 'echarts/core';
import { SankeyChart, SunburstChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtNumber } from '@/components/common';
import EmptyState from '@/components/ui/EmptyState';
import { useThemeMode } from '@/theme';

echarts.use([SankeyChart, SunburstChart, TooltipComponent, CanvasRenderer]);

export interface PnlAnalyticsRow {
  key: string;
  label: string;
  kind: 'GROUP' | 'ACCOUNT' | 'RESULT';
  account_id: number | null;
  code: string | null;
  amounts: string[];
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function ChartFrame({ option, height = 300 }: { option: echarts.EChartsCoreOption; height?: number }) {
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

/**
 * Góc nhìn phân tích trực quan cho Báo cáo Lãi lỗ (tải lười, tách vào chunk `vendor-charts`):
 * - SankeyFlow (ECharts 6 `type: 'sankey'`, `focus: 'trajectory'`): Luồng Doanh thu → Giá vốn / Chi phí / Lợi nhuận.
 * - Sunburst (ECharts 6 `type: 'sunburst'`, `nodeClick: 'rootToNode'`): Cơ cấu đa cấp Nhóm chi phí → TK con.
 * - Bảng Tỷ trọng Bullet Bar (tham chiếu Arc UI `budget-variance`): So sánh từng nhóm khoản mục theo % Doanh thu thuần.
 */
export default function ProfitAnalytics({ rows }: { rows: PnlAnalyticsRow[] }) {
  useThemeMode();

  const textPrimary = cssVar('--text-primary');
  const bgSurface = cssVar('--bg-surface');
  const primary = cssVar('--color-primary');
  const emerald = cssVar('--color-comp-emerald');
  const coral = cssVar('--color-analog-coral');
  const azure = cssVar('--color-triadic-azure');
  const amber = cssVar('--color-triadic-amber');
  const orchid = cssVar('--color-analog-orchid');
  const danger = cssVar('--color-danger');

  const computed = useMemo(() => {
    const groups = rows.filter((r) => r.kind === 'GROUP');
    const results = rows.filter((r) => r.kind === 'RESULT');

    const totalOf = (r?: PnlAnalyticsRow) => (r ? Math.abs(Number(r.amounts[12] ?? 0)) : 0);
    const signedOf = (r?: PnlAnalyticsRow) => (r ? Number(r.amounts[12] ?? 0) : 0);

    const revGroup = groups.find((g) => g.code?.startsWith('511')) ?? groups[0];
    const cogsGroup = groups.find((g) => g.code?.startsWith('632'));
    const sellGroup = groups.find((g) => g.code?.startsWith('641'));
    const adminGroup = groups.find((g) => g.code?.startsWith('642'));
    const otherExpGroup = groups.find((g) => g.code?.startsWith('811') || g.code?.startsWith('635'));
    const grossRow = results.find((r) => r.label.toLowerCase().includes('lãi gộp') || r.label.toLowerCase().includes('gộp'));
    const pbtRow = results[results.length - 1];

    const rev = totalOf(revGroup);
    const cogs = totalOf(cogsGroup);
    const sell = totalOf(sellGroup);
    const admin = totalOf(adminGroup);
    const otherExp = totalOf(otherExpGroup);
    const gross = Math.max(0, signedOf(grossRow) || rev - cogs);
    const pbt = signedOf(pbtRow);

    // Xây cây Sunburst chi phí: Nhóm TK 6xx/8xx → TK con
    const expenseGroups = groups.filter((g) => g.code && (g.code.startsWith('6') || g.code.startsWith('8')));
    const palette = [coral, amber, orchid, primary, azure];
    const sunburstData = expenseGroups
      .map((g, idx) => {
        const gIdx = rows.indexOf(g);
        const children: { name: string; value: number }[] = [];
        for (let i = gIdx + 1; i < rows.length; i += 1) {
          if (rows[i].kind !== 'ACCOUNT') break;
          const v = totalOf(rows[i]);
          if (v > 0) children.push({ name: `${rows[i].code} - ${rows[i].label}`, value: v });
        }
        const gVal = totalOf(g);
        if (gVal <= 0 && children.length === 0) return null;
        return {
          name: `${g.code} - ${g.label}`,
          value: children.length === 0 ? gVal : undefined,
          itemStyle: { color: palette[idx % palette.length] },
          children: children.length > 0 ? children : undefined,
        };
      })
      .filter(Boolean);

    // Dữ liệu SankeyFlow
    const sankeyNodes: { name: string; itemStyle?: { color: string } }[] = [];
    const sankeyLinks: { source: string; target: string; value: number }[] = [];
    if (rev > 0) {
      sankeyNodes.push({ name: 'Doanh thu thuần', itemStyle: { color: primary } });
      if (cogs > 0) {
        sankeyNodes.push({ name: 'Giá vốn (632)', itemStyle: { color: coral } });
        sankeyLinks.push({ source: 'Doanh thu thuần', target: 'Giá vốn (632)', value: cogs });
      }
      if (gross > 0) {
        sankeyNodes.push({ name: 'Lãi gộp', itemStyle: { color: azure } });
        sankeyLinks.push({ source: 'Doanh thu thuần', target: 'Lãi gộp', value: gross });
        if (sell > 0) {
          sankeyNodes.push({ name: 'CP bán hàng (641)', itemStyle: { color: amber } });
          sankeyLinks.push({ source: 'Lãi gộp', target: 'CP bán hàng (641)', value: sell });
        }
        if (admin > 0) {
          sankeyNodes.push({ name: 'CP QLDN (642)', itemStyle: { color: orchid } });
          sankeyLinks.push({ source: 'Lãi gộp', target: 'CP QLDN (642)', value: admin });
        }
        if (otherExp > 0) {
          sankeyNodes.push({ name: 'CP khác', itemStyle: { color: danger } });
          sankeyLinks.push({ source: 'Lãi gộp', target: 'CP khác', value: otherExp });
        }
        if (pbt > 0) {
          sankeyNodes.push({ name: 'LN trước thuế', itemStyle: { color: emerald } });
          sankeyLinks.push({ source: 'Lãi gộp', target: 'LN trước thuế', value: pbt });
        }
      }
    }

    // Bảng Bullet Variance theo tỷ trọng trên Doanh thu thuần
    const bulletRows = [
      ...groups.map((g) => ({
        key: g.key,
        name: `${g.code} - ${g.label}`,
        amount: signedOf(g),
        pct: rev > 0 ? (Math.abs(signedOf(g)) / rev) * 100 : 0,
        tone: g.code?.startsWith('5') || g.code?.startsWith('7') ? 'positive' : 'expense',
      })),
      ...results.map((r) => ({
        key: r.key,
        name: r.label,
        amount: signedOf(r),
        pct: rev > 0 ? (Math.abs(signedOf(r)) / rev) * 100 : 0,
        tone: signedOf(r) >= 0 ? 'result' : 'danger',
      })),
    ].filter((r) => r.amount !== 0);

    return { rev, sankeyNodes, sankeyLinks, sunburstData, bulletRows };
  }, [rows, primary, emerald, coral, azure, amber, orchid, danger]);

  if (!computed.bulletRows.length) {
    return <EmptyState description="Chưa có dữ liệu lãi lỗ trong năm này để phân tích trực quan." />;
  }

  const sankeyOption: echarts.EChartsCoreOption = {
    textStyle: { fontFamily: 'Roboto, sans-serif', color: textPrimary },
    tooltip: {
      trigger: 'item',
      formatter: (p: { name?: string; value?: number; data?: { source?: string; target?: string; value?: number } }) => {
        if (p.data?.source && p.data?.target) {
          return `${p.data.source} → ${p.data.target}<br/><b>${fmtNumber(p.data.value ?? 0)} ₫</b>`;
        }
        return `${p.name ?? ''}<br/><b>${fmtNumber(p.value ?? 0)} ₫</b>`;
      },
    },
    series: [
      {
        type: 'sankey',
        left: 8,
        right: 120,
        top: 12,
        bottom: 12,
        nodeGap: 14,
        nodeWidth: 14,
        emphasis: { focus: 'trajectory' },
        lineStyle: { color: 'gradient', curveness: 0.45, opacity: 0.4 },
        label: { color: textPrimary, fontSize: 12 },
        data: computed.sankeyNodes,
        links: computed.sankeyLinks,
      },
    ],
  };

  const sunburstOption: echarts.EChartsCoreOption = {
    textStyle: { fontFamily: 'Roboto, sans-serif', color: textPrimary },
    tooltip: {
      trigger: 'item',
      formatter: (p: { name?: string; value?: number }) => `${p.name ?? ''}<br/><b>${fmtNumber(p.value ?? 0)} ₫</b>`,
    },
    series: [
      {
        type: 'sunburst',
        radius: ['22%', '88%'],
        nodeClick: 'rootToNode',
        sort: 'desc',
        itemStyle: { borderRadius: 6, borderWidth: 2, borderColor: bgSurface },
        label: {
          color: textPrimary,
          fontSize: 11,
          minAngle: 20,
          rotate: 'tangential',
          overflow: 'truncate',
          width: 72,
          formatter: (p: { name?: string }) => String(p.name ?? '').split(' - ')[0],
        },
        data: computed.sunburstData,
      },
    ],
  };

  return (
    <div className="miho-profit-analytics">
      <Row gutter={[16, 16]}>
        {computed.sankeyLinks.length > 0 && (
          <Col xs={24} xl={14}>
            <Card size="small" title="Luồng phân bổ Doanh thu & Lợi nhuận (Sankey)">
              <ChartFrame option={sankeyOption} height={300} />
            </Card>
          </Col>
        )}
        {computed.sunburstData.length > 0 && (
          <Col xs={24} xl={computed.sankeyLinks.length > 0 ? 10 : 24}>
            <Card size="small" title="Cơ cấu chi phí đa cấp — bấm cung để phóng to (Sunburst)">
              <ChartFrame option={sunburstOption} height={300} />
            </Card>
          </Col>
        )}
      </Row>

      <Card size="small" title="Phân tích tỷ trọng khoản mục trên Doanh thu thuần (Bullet Scale)" className="miho-mt-4">
        <Table
          size="small"
          pagination={false}
          rowKey="key"
          dataSource={computed.bulletRows}
          columns={[
            {
              title: 'Khoản mục',
              dataIndex: 'name',
              width: 280,
              render: (v: string, r) => (r.tone === 'result' || r.tone === 'danger' ? <b>{v}</b> : v),
            },
            {
              title: 'Tỷ trọng / Doanh thu thuần (0% — 100%)',
              key: 'bullet',
              render: (_, r) => {
                const clamped = Math.min(100, Math.max(0, r.pct));
                const barColor =
                  r.tone === 'positive'
                    ? 'var(--color-primary)'
                    : r.tone === 'result'
                      ? 'var(--color-comp-emerald)'
                      : r.tone === 'danger'
                        ? 'var(--color-danger)'
                        : 'var(--color-analog-coral)';
                return (
                  <div className="miho-bullet-cell">
                    <div className="miho-bullet-track">
                      <div
                        className="miho-bullet-fill"
                        style={{ '--miho-bullet-w': `${clamped}%`, '--miho-bullet-color': barColor } as CSSProperties}
                      />
                    </div>
                    <Typography.Text className="miho-bullet-pct tabular-nums">
                      {r.pct.toFixed(1)}%
                    </Typography.Text>
                  </div>
                );
              },
            },
            {
              title: 'Số tiền cả năm',
              dataIndex: 'amount',
              width: 160,
              align: 'right',
              render: (v: number, r) => (
                <span className={r.tone === 'danger' ? 'tabular-nums miho-stat-danger' : 'tabular-nums'}>
                  {r.tone === 'result' || r.tone === 'danger' ? <b>{fmtNumber(v)} ₫</b> : `${fmtNumber(v)} ₫`}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
