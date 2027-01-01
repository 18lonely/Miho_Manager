import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Segmented, Skeleton, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Paged } from '@/api/hooks';
import { FilterBar, RefSelect } from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import {
  DEFAULT_REPORT_PAGE_SIZE,
  ReportErrorAlert,
  ReportExportButton,
  ReportHeaderExtra,
  ReportNote,
  ReportPeriodPicker,
  ReportStatCard,
  buildReportPagination,
  cleanReportParams,
  fmtCell,
  fmtDateCell,
  fmtSignedCell,
  fmtText,
  useReportPeriod,
} from './reportCommon';

export type DebtSide = 'AR' | 'AP';

interface DebtTurnoverRow {
  partner_id: number;
  code: string;
  name: string;
  owner_name: string | null;
  term_days: number | null;
  opening: string;
  flow: string;
  average: string;
  closing: string;
  turnover: string | null;
  days: string | null;
}

interface DebtTurnoverResponse {
  page: Paged<DebtTurnoverRow>;
  totals: DebtTurnoverRow;
  to: string;
  days: number;
}

const SIDE_LABELS: Record<DebtSide, string> = {
  AR: 'Phải thu',
  AP: 'Phải trả',
};

export default function DebtTurnoverTab({
  availableSides,
  canExport,
}: {
  availableSides: DebtSide[];
  canExport: boolean;
}) {
  const [selectedSide, setSelectedSide] = useState<DebtSide>(() => availableSides[0]);
  const activeSide: DebtSide = availableSides.includes(selectedSide) ? selectedSide : availableSides[0];
  const isAR = activeSide === 'AR';

  const [q, setQ] = useState('');
  const [ownerUserId, setOwnerUserId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      side: activeSide,
      from: period.from,
      to: period.to,
      q: q.trim() || undefined,
      owner_user_id: ownerUserId ?? undefined,
    }),
    [activeSide, period.from, period.to, q, ownerUserId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-debt-turnover', queryParams],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<DebtTurnoverResponse>('/reports/debt/turnover', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setQ('');
    setOwnerUserId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const columns = useMemo<ColumnsType<DebtTurnoverRow>>(
    () => [
      { title: 'Mã', dataIndex: 'code', key: 'code', width: 120, fixed: 'left' },
      { title: 'Đối tác', dataIndex: 'name', key: 'name', width: 220, fixed: 'left' },
      {
        title: 'NV phụ trách',
        dataIndex: 'owner_name',
        key: 'owner_name',
        width: 160,
        render: (v: string | null) => fmtText(v),
      },
      {
        title: 'Số ngày được nợ',
        dataIndex: 'term_days',
        key: 'term_days',
        width: 136,
        align: 'right',
        render: (v: number | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Đầu kỳ',
        dataIndex: 'opening',
        key: 'opening',
        width: 135,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: isAR ? 'Doanh số trong kỳ' : 'Giá trị mua trong kỳ',
        dataIndex: 'flow',
        key: 'flow',
        width: 155,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Dư nợ bình quân',
        dataIndex: 'average',
        key: 'average',
        width: 145,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Cuối kỳ',
        dataIndex: 'closing',
        key: 'closing',
        width: 140,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Vòng quay',
        dataIndex: 'turnover',
        key: 'turnover',
        width: 110,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: isAR ? 'Số ngày (DSO)' : 'Số ngày (DPO)',
        dataIndex: 'days',
        key: 'days',
        width: isAR ? 220 : 140,
        align: 'right',
        render: (v: string | null, r: DebtTurnoverRow) => {
          const isOverTerm =
            isAR &&
            r.term_days != null &&
            r.term_days > 0 &&
            v != null &&
            Number(v) > r.term_days;
          if (isOverTerm) {
            return (
              <span className="miho-report-days-overdue tabular-nums">
                <span>{fmtCell(v)}</span>
                <span className="miho-report-overdue-tag">quá hạn thoả thuận</span>
              </span>
            );
          }
          return <span className="tabular-nums">{fmtCell(v)}</span>;
        },
      },
    ],
    [isAR],
  );

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      opening: fmtSignedCell(t.opening),
      flow: fmtSignedCell(t.flow),
      average: fmtCell(t.average),
      closing: fmtSignedCell(t.closing),
      turnover: fmtCell(t.turnover),
      days: fmtCell(t.days),
    };
    return [{ label: 'Tổng cộng', values }];
  }, [query.data]);

  const pagination = useMemo(
    () =>
      buildReportPagination({
        page,
        pageSize,
        total: query.data?.page.total,
        onChange: (nextPage, nextSize) => {
          if (nextSize !== pageSize) {
            setPageSize(nextSize);
            setPage(1);
          } else {
            setPage(nextPage);
          }
        },
      }),
    [page, pageSize, query.data?.page.total],
  );

  const data = query.data;
  const effectiveToEarlier = data != null && data.to < period.to;
  const summaryTotals = data?.totals;

  return (
    <div>
      <div className="miho-report-tab-toolbar">
        <ReportHeaderExtra>
          {availableSides.length > 1 ? (
            <Segmented<DebtSide>
              value={activeSide}
              options={availableSides.map((s) => ({ value: s, label: SIDE_LABELS[s] }))}
              onChange={(next) => {
                setSelectedSide(next);
                setPage(1);
              }}
            />
          ) : (
            <Tag color="blue">{SIDE_LABELS[activeSide]}</Tag>
          )}
          <ReportPeriodPicker
            range={period.range}
            quickPeriod={period.quickPeriod}
            onRangeChange={period.setRange}
            onQuickChange={period.selectQuick}
          />
          <ReportExportButton
            url="/reports/debt/turnover/export"
            params={filterParams}
            fallbackFilename={`${isAR ? 'so-ngay-thu-tien' : 'so-ngay-tra-tien'}-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !data}
          />
        </ReportHeaderExtra>
      </div>

      <FilterBar
        search={q}
        placeholder="Tìm theo mã, tên, SĐT đối tác…"
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        onReload={() => query.refetch()}
        onReset={handleReset}
      >
        <RefSelect
          catalog="users"
          className="miho-w-200"
          placeholder="Tất cả NV phụ trách"
          value={ownerUserId}
          onChange={(v) => {
            setOwnerUserId(v as number | null);
            setPage(1);
          }}
        />
      </FilterBar>

      <ReportNote>
        {isAR ? (
          <>
            DSO = phải thu bình quân × số ngày ÷ doanh số (gồm VAT, đã trừ hàng trả). Đơn thu hộ tính nợ cho đơn vị vận
            chuyển / sàn. Kỳ ngắn hoặc không phát sinh bán thì số ngày không có ý nghĩa hoặc hiện —.
          </>
        ) : (
          <>
            DPO = phải trả bình quân × số ngày ÷ giá trị mua (gồm VAT, đã trừ hàng trả NCC). Kỳ ngắn hoặc không phát
            sinh mua thì số ngày không có ý nghĩa hoặc hiện —.
          </>
        )}
        {effectiveToEarlier && (
          <>
            {' '}
            Tính đến ngày {fmtDateCell(data.to)} ({data.days} ngày).
          </>
        )}
      </ReportNote>

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      {query.isLoading && !summaryTotals ? (
        <Skeleton active paragraph={{ rows: 2 }} className="miho-mb-3" />
      ) : data && summaryTotals ? (
        <div className="miho-report-metrics-grid">
          <ReportStatCard
            tone="lead"
            label={isAR ? 'Số ngày thu tiền bình quân (DSO)' : 'Số ngày trả tiền bình quân (DPO)'}
            value={summaryTotals.days != null ? `${fmtCell(summaryTotals.days)} ngày` : '—'}
            sub={
              effectiveToEarlier
                ? `Tính đến ${fmtDateCell(data.to)} (${data.days} ngày)`
                : `Kỳ ${data.days} ngày`
            }
          />
          <ReportStatCard label="Dư nợ bình quân" value={fmtCell(summaryTotals.average)} />
          <ReportStatCard
            label={isAR ? 'Doanh số trong kỳ' : 'Giá trị mua trong kỳ'}
            value={fmtSignedCell(summaryTotals.flow)}
          />
          <ReportStatCard
            label="Vòng quay"
            value={summaryTotals.turnover != null ? `${fmtCell(summaryTotals.turnover)} lần` : '—'}
          />
        </div>
      ) : null}

      <DataTable<DebtTurnoverRow>
        tableKey={`report-debt-turnover-${activeSide.toLowerCase()}`}
        fillViewport={false}
        rowKey="partner_id"
        size="middle"
        loading={query.isFetching}
        dataSource={data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có dữ liệu công nợ phù hợp bộ lọc" /> }}
      />
    </div>
  );
}
