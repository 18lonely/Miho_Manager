import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Select, Skeleton } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { FilterBar, RefSelect, fmtNumber } from '@/components/common';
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
  fmtHours,
  fmtPercentCell,
  fmtText,
  useReportPeriod,
  type ReportPageResponse,
} from './reportCommon';

type FulfillmentGroup = 'carrier' | 'warehouse' | 'channel' | 'day' | 'month';

interface FulfillmentRow {
  key: string;
  code: string | null;
  name: string;
  delivered: number;
  ship_hours: string | null;
  handover_hours: string | null;
  delivery_hours: string | null;
  total_hours: string | null;
  p90_hours: string | null;
  on_time_rate: string | null;
  failed: number;
  fail_rate: string | null;
}

const GROUP_OPTIONS: { value: FulfillmentGroup; label: string }[] = [
  { value: 'carrier', label: 'Đơn vị vận chuyển' },
  { value: 'warehouse', label: 'Kho' },
  { value: 'channel', label: 'Kênh bán' },
  { value: 'day', label: 'Ngày' },
  { value: 'month', label: 'Tháng' },
];

const GROUP_TITLE: Record<FulfillmentGroup, string> = {
  carrier: 'Đơn vị vận chuyển',
  warehouse: 'Kho',
  channel: 'Kênh bán',
  day: 'Ngày',
  month: 'Tháng',
};

const HIGH_FAIL_RATE_THRESHOLD = 10;

function isHighFailRate(v?: string | null): boolean {
  return v != null && v !== '' && Number(v) >= HIGH_FAIL_RATE_THRESHOLD;
}

function renderFailRate(v: string | null): ReactNode {
  return (
    <span className={isHighFailRate(v) ? 'miho-text-danger tabular-nums' : 'tabular-nums'}>
      {fmtPercentCell(v)}
    </span>
  );
}

export default function FulfillmentTab({ canExport }: { canExport: boolean }) {
  const [groupBy, setGroupBy] = useState<FulfillmentGroup>('carrier');
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [channelId, setChannelId] = useState<number | null>(null);
  const [carrierId, setCarrierId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      from: period.from,
      to: period.to,
      group_by: groupBy,
      warehouse_id: warehouseId ?? undefined,
      channel_id: channelId ?? undefined,
      carrier_id: carrierId ?? undefined,
    }),
    [period.from, period.to, groupBy, warehouseId, channelId, carrierId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-sales-fulfillment', queryParams],
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<FulfillmentRow>>('/reports/sales/fulfillment', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setGroupBy('carrier');
    setWarehouseId(null);
    setChannelId(null);
    setCarrierId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const showCode = groupBy !== 'day' && groupBy !== 'month';

  const columns = useMemo<ColumnsType<FulfillmentRow>>(
    () => [
      ...(showCode
        ? [
            {
              title: 'Mã',
              dataIndex: 'code',
              key: 'code',
              width: 120,
              fixed: 'left' as const,
              render: (v: string | null) => fmtText(v),
            },
          ]
        : []),
      {
        title: GROUP_TITLE[groupBy],
        dataIndex: 'name',
        key: 'name',
        width: 220,
        fixed: 'left',
      },
      {
        title: 'Đơn giao xong',
        dataIndex: 'delivered',
        key: 'delivered',
        width: 120,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Thời gian trung bình',
        key: 'avg_time',
        children: [
          {
            title: 'Xuất kho',
            dataIndex: 'ship_hours',
            key: 'ship_hours',
            width: 112,
            align: 'right',
            render: (v: string | null) => <span className="tabular-nums">{fmtHours(v)}</span>,
          },
          {
            title: 'Bàn giao',
            dataIndex: 'handover_hours',
            key: 'handover_hours',
            width: 112,
            align: 'right',
            render: (v: string | null) => <span className="tabular-nums">{fmtHours(v)}</span>,
          },
          {
            title: 'Giao hàng',
            dataIndex: 'delivery_hours',
            key: 'delivery_hours',
            width: 112,
            align: 'right',
            render: (v: string | null) => <span className="tabular-nums">{fmtHours(v)}</span>,
          },
        ],
      },
      {
        title: 'Tổng',
        dataIndex: 'total_hours',
        key: 'total_hours',
        width: 112,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtHours(v)}</span>,
      },
      {
        title: '90% đơn',
        dataIndex: 'p90_hours',
        key: 'p90_hours',
        width: 112,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtHours(v)}</span>,
      },
      {
        title: 'Đúng hẹn (%)',
        dataIndex: 'on_time_rate',
        key: 'on_time_rate',
        width: 120,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtPercentCell(v)}</span>,
      },
      {
        title: 'Lượt thất bại',
        dataIndex: 'failed',
        key: 'failed',
        width: 116,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Tỷ lệ thất bại (%)',
        dataIndex: 'fail_rate',
        key: 'fail_rate',
        width: 136,
        align: 'right',
        render: renderFailRate,
      },
    ],
    [groupBy, showCode],
  );

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    return [
      {
        label: 'Tổng cộng',
        values: {
          delivered: fmtCell(t.delivered),
          ship_hours: fmtHours(t.ship_hours),
          handover_hours: fmtHours(t.handover_hours),
          delivery_hours: fmtHours(t.delivery_hours),
          total_hours: fmtHours(t.total_hours),
          p90_hours: fmtHours(t.p90_hours),
          on_time_rate: fmtPercentCell(t.on_time_rate),
          failed: fmtCell(t.failed),
          fail_rate: renderFailRate(t.fail_rate),
        },
      },
    ];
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

  const activeFilterCount = [warehouseId, channelId, carrierId].filter((v) => v != null).length;
  const data = query.data;
  const summaryTotals = data?.totals;
  const highFailTotal = isHighFailRate(summaryTotals?.fail_rate);

  return (
    <div>
      <div className="miho-report-tab-toolbar">
        <ReportHeaderExtra>
          <ReportPeriodPicker
            range={period.range}
            quickPeriod={period.quickPeriod}
            onRangeChange={period.setRange}
            onQuickChange={period.selectQuick}
          />
          <ReportExportButton
            url="/reports/sales/fulfillment/export"
            params={filterParams}
            fallbackFilename={`xu-ly-don-giao-hang-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !data}
          />
        </ReportHeaderExtra>
      </div>

      <FilterBar
        hideSearch
        activeFilterCount={activeFilterCount}
        onReload={() => query.refetch()}
        onReset={handleReset}
      >
        <Select<FulfillmentGroup>
          className="miho-w-180"
          value={groupBy}
          options={GROUP_OPTIONS}
          onChange={(v) => {
            setGroupBy(v);
            setPage(1);
          }}
          aria-label="Nhóm theo"
        />
        <RefSelect
          catalog="warehouses"
          className="miho-w-180"
          placeholder="Tất cả kho"
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v as number | null);
            setPage(1);
          }}
        />
        <RefSelect
          catalog="sales-channels"
          className="miho-w-180"
          placeholder="Tất cả kênh bán"
          value={channelId}
          onChange={(v) => {
            setChannelId(v as number | null);
            setPage(1);
          }}
        />
        <RefSelect
          catalog="shipping-carriers"
          className="miho-w-200"
          placeholder="Tất cả ĐVVC"
          value={carrierId}
          onChange={(v) => {
            setCarrierId(v as number | null);
            setPage(1);
          }}
        />
      </FilterBar>

      <ReportNote>
        Tính trên các đơn giao xong trong kỳ, từ lúc xác nhận đơn. Đơn giao lại tính từ lần xuất kho đầu tiên. Tỷ lệ
        thất bại = lượt giao thất bại ÷ (lượt thất bại + đơn giao xong), tính cho đơn vị đã nhận giao lượt đó. Giao
        đúng hẹn chỉ tính đơn có ngày hẹn giao.
      </ReportNote>

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      {query.isLoading && !summaryTotals ? (
        <Skeleton active paragraph={{ rows: 2 }} className="miho-mb-3" />
      ) : data && summaryTotals ? (
        <div className="miho-report-metrics-grid">
          <ReportStatCard
            tone="lead"
            label="Thời gian xử lý trung bình"
            value={fmtHours(summaryTotals.total_hours)}
            sub={`90% đơn xong trong ${fmtHours(summaryTotals.p90_hours)}`}
          />
          <ReportStatCard
            label="Xác nhận → xuất kho"
            value={fmtHours(summaryTotals.ship_hours)}
          />
          <ReportStatCard
            tone={highFailTotal ? 'overdue' : undefined}
            valueTone={highFailTotal ? 'danger' : undefined}
            label="Tỷ lệ giao thất bại"
            value={fmtPercentCell(summaryTotals.fail_rate)}
            sub={`${fmtNumber(summaryTotals.failed)} lượt thất bại / ${fmtNumber(summaryTotals.delivered)} đơn giao xong`}
          />
          <ReportStatCard
            label="Giao đúng hẹn"
            value={fmtPercentCell(summaryTotals.on_time_rate)}
          />
        </div>
      ) : null}

      <DataTable<FulfillmentRow>
        tableKey="report-sales-fulfillment"
        fillViewport={false}
        rowKey="key"
        size="middle"
        bordered
        loading={query.isFetching}
        dataSource={data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có dữ liệu xử lý đơn và giao hàng trong kỳ đã chọn" /> }}
      />
    </div>
  );
}
