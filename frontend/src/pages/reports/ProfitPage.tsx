import { lazy, Suspense, useMemo, useState } from 'react';
import { Button, Card, DatePicker, Segmented, Space, Switch, Typography } from 'antd';
import { ChartPieSlice, Printer, Table as TableIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { DATE_SUFFIX_ICON, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';

const ProfitAnalytics = lazy(() => import('./ProfitAnalytics'));

interface PnlRow {
  key: string;
  label: string;
  kind: 'GROUP' | 'ACCOUNT' | 'RESULT';
  account_id: number | null;
  code: string | null;
  /** 12 tháng + cả năm. */
  amounts: string[];
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i);
const num = (v: string) => (Number(v) ? fmtNumber(v) : '');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Nhãn dòng: nhóm có số hiệu TK, TK con thụt lề. */
const label = (r: PnlRow) => (r.kind === 'RESULT' ? r.label : `${r.code} - ${r.label}`);

function printPnl(rows: PnlRow[], year: number) {
  const head = MONTHS.map((m) => `<th>T${m + 1}</th>`).join('');
  const body = rows.map((r) => `<tr class="${r.kind === 'ACCOUNT' ? '' : 'b'}"><td style="padding-left:${r.kind === 'ACCOUNT' ? 18 : 5}px">${esc(label(r))}</td>
    ${r.amounts.map((v) => `<td class="r">${esc(num(v))}</td>`).join('')}</tr>`).join('');
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Báo cáo lãi lỗ ${year}</title><style>
    @page{size:A4 landscape}body{font-family:Arial,sans-serif;font-size:10px;margin:12px}h1{text-align:center;font-size:16px;margin:4px 0}
    .c{text-align:center}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #999;padding:2px 4px}
    th{background:#f0f0f0}.r{text-align:right}.b td{font-weight:bold}</style></head><body>
    <h1>BÁO CÁO LÃI LỖ NĂM ${year}</h1><div class="c">Đơn vị tính: đồng</div>
    <table><thead><tr><th>Chỉ tiêu</th>${head}<th>Cả năm</th></tr></thead><tbody>${body}</tbody></table>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

/** Lãi lỗ theo tháng, đọc từ bút toán đã ghi sổ (khớp Bảng cân đối phát sinh). Bấm số tiền của TK để mở Sổ cái. */
export default function ProfitPage() {
  const navigate = useNavigate();
  const [year, setYear] = useState<Dayjs>(dayjs());
  const [hideEmpty, setHideEmpty] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'analytics'>('table');
  const y = year.year();
  const { data, isFetching } = useQuery({
    queryKey: ['report-pnl', y],
    queryFn: async () => (await api.get<{ items: PnlRow[] }>('/reports/pnl', { params: { year: y } })).data,
  });

  const activeMonths = useMemo(() => {
    if (!hideEmpty || !data?.items?.length) return MONTHS;
    const nonEmpty = MONTHS.filter((m) => data.items.some((r) => Number(r.amounts[m]) !== 0));
    return nonEmpty.length ? nonEmpty : MONTHS;
  }, [hideEmpty, data]);

  /** Mở Sổ cái TK trong tháng `m` (0–11) hoặc cả năm (`m` = 12). */
  const openLedger = (r: PnlRow, m: number) => {
    const from = m < 12 ? dayjs(new Date(y, m, 1)) : dayjs(new Date(y, 0, 1));
    const to = m < 12 ? from.endOf('month') : dayjs(new Date(y, 11, 31));
    navigate(`/reports/ledger?account=${r.account_id}&from=${from.format('YYYY-MM-DD')}&to=${to.format('YYYY-MM-DD')}`);
  };

  const cell = (r: PnlRow, m: number) => {
    const v = num(r.amounts[m]);
    const text = r.kind === 'RESULT' && Number(r.amounts[m]) < 0 ? <Typography.Text type="danger">{v}</Typography.Text> : v;
    return r.account_id && v ? <a onClick={() => openLedger(r, m)}>{text}</a> : text;
  };

  return (
    <Card title="Báo cáo lãi lỗ"
      extra={
        <Space wrap>
          <Segmented
            value={viewMode}
            onChange={(v) => setViewMode(v as 'table' | 'analytics')}
            options={[
              {
                value: 'table',
                label: 'Bảng Lãi lỗ',
                icon: <TableIcon size={16} weight={viewMode === 'table' ? 'fill' : 'regular'} />,
              },
              {
                value: 'analytics',
                label: 'Biểu đồ & Tỷ trọng',
                icon: <ChartPieSlice size={16} weight={viewMode === 'analytics' ? 'fill' : 'regular'} />,
              },
            ]}
          />
          {viewMode === 'table' && (
            <Space size={8}>
              <Switch size="small" checked={hideEmpty} onChange={setHideEmpty} />
              <Typography.Text type="secondary">Ẩn tháng trống</Typography.Text>
            </Space>
          )}
          <DatePicker picker="year" value={year} allowClear={false} suffixIcon={DATE_SUFFIX_ICON} onChange={(v) => v && setYear(v)} />
          <Button icon={<Printer />} disabled={!data} onClick={() => data && printPnl(data.items, y)}>In</Button>
        </Space>
      }>
      {viewMode === 'analytics' ? (
        <Suspense fallback={<Card loading />}>
          <ProfitAnalytics rows={data?.items ?? []} />
        </Suspense>
      ) : (
        <DataTable<PnlRow>
          tableKey="report-profit"
          rowKey="key" size="small" loading={isFetching} dataSource={data?.items} pagination={false}
          rowClassName={(r) => (r.kind === 'RESULT' ? 'ant-table-row-selected' : '')}
          columns={[
            { title: 'Chỉ tiêu', key: 'label', fixed: 'left', width: 340, render: (_, r) => (
              r.kind === 'ACCOUNT' ? <span className="miho-pnl-indent">{label(r)}</span> : <b>{label(r)}</b>
            ) },
            ...activeMonths.map((m) => ({
              title: `T${m + 1}`, key: `m${m}`, width: 120, align: 'right' as const, render: (_: unknown, r: PnlRow) => cell(r, m),
            })),
            { title: 'Cả năm', key: 'total', fixed: 'right', width: 135, align: 'right', render: (_, r) => <b>{cell(r, 12)}</b> },
          ]}
        />
      )}
    </Card>
  );
}
