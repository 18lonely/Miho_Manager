import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, Select, Skeleton } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { WarningCircle } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import type { Paged } from '@/api/hooks';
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
  buildReportPagination,
  cleanReportParams,
  fmtCell,
  fmtDateCell,
  fmtPercentCell,
  fmtSignedCell,
  fmtText,
  useReportPeriod,
} from './reportCommon';

type AbcClass = 'A' | 'B' | 'C' | 'N';
type AnalysisSort = 'revenue' | 'closing_value' | 'days_of_stock' | 'idle_days';

interface ClassSummary {
  abc: AbcClass;
  count: number;
  net_revenue: string;
  closing_value: string;
  turnover: string | null;
  days_of_stock: string | null;
}

interface IdleSummary {
  days: number;
  count: number;
  value: string;
}

interface AnalysisRow {
  variant_id: number;
  sku: string;
  name: string;
  unit_name: string;
  abc: AbcClass;
  sold_qty: string;
  net_revenue: string;
  share: string;
  cumulative: string | null;
  cogs: string;
  average_value: string;
  closing_qty: string;
  closing_value: string;
  turnover: string | null;
  days_of_stock: string | null;
  last_sale: string | null;
  idle_days: number | null;
}

interface InventoryAnalysisResponse {
  to: string;
  days: number;
  classes: ClassSummary[];
  idle: IdleSummary;
  page: Paged<AnalysisRow>;
  totals: AnalysisRow;
}

const ABC_CARD_LABEL: Record<AbcClass, string> = {
  A: 'Nhóm A',
  B: 'Nhóm B',
  C: 'Nhóm C',
  N: 'Không bán trong kỳ',
};

const ABC_TAG_LABEL: Record<AbcClass, string> = {
  A: 'Nhóm A',
  B: 'Nhóm B',
  C: 'Nhóm C',
  N: 'Không bán',
};

const ABC_PILL_CLASS: Record<AbcClass, string> = {
  A: 'miho-abc-pill miho-abc-pill--a',
  B: 'miho-abc-pill miho-abc-pill--b',
  C: 'miho-abc-pill miho-abc-pill--c',
  N: 'miho-abc-pill miho-abc-pill--n',
};

const IDLE_FROM_OPTIONS = [
  { value: 30, label: 'Từ 30 ngày' },
  { value: 60, label: 'Từ 60 ngày' },
  { value: 90, label: 'Từ 90 ngày' },
  { value: 180, label: 'Từ 180 ngày' },
];

const SORT_OPTIONS: { value: AnalysisSort; label: string }[] = [
  { value: 'revenue', label: 'Xếp theo: doanh thu' },
  { value: 'closing_value', label: 'Xếp theo: giá trị tồn' },
  { value: 'days_of_stock', label: 'Xếp theo: số ngày tồn' },
  { value: 'idle_days', label: 'Xếp theo: số ngày chưa bán' },
];

const FORBIDDEN_MESSAGE = 'Chỉ số tồn kho cần quyền xem dữ liệu toàn bộ hoặc theo kho';

export default function InventoryAnalysisTab({ canExport }: { canExport: boolean }) {
  const [q, setQ] = useState('');
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [abcFilter, setAbcFilter] = useState<AbcClass | null>(null);
  const [idleFrom, setIdleFrom] = useState<number | null>(null);
  const [sort, setSort] = useState<AnalysisSort>('revenue');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      from: period.from,
      to: period.to,
      warehouse_id: warehouseId ?? undefined,
      category_id: categoryId ?? undefined,
      q: q.trim() || undefined,
      abc: abcFilter ?? undefined,
      idle_from: idleFrom ?? undefined,
      sort,
    }),
    [period.from, period.to, warehouseId, categoryId, q, abcFilter, idleFrom, sort],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-inventory-analysis', queryParams],
    placeholderData: keepPreviousData,
    retry: (failureCount, err) => problemOf(err).status !== 403 && failureCount < 1,
    queryFn: async ({ signal }) =>
      (await api.get<InventoryAnalysisResponse>('/reports/inventory/analysis', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const isForbidden = query.error != null && problemOf(query.error).status === 403;

  const handleReset = useCallback(() => {
    setQ('');
    setWarehouseId(null);
    setCategoryId(null);
    setAbcFilter(null);
    setIdleFrom(null);
    setSort('revenue');
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const handleToggleAbc = useCallback((abc: AbcClass) => {
    setAbcFilter((prev) => (prev === abc ? null : abc));
    setPage(1);
  }, []);

  const columns = useMemo<ColumnsType<AnalysisRow>>(
    () => [
      { title: 'SKU', dataIndex: 'sku', key: 'sku', width: 130, fixed: 'left' },
      { title: 'Tên hàng', dataIndex: 'name', key: 'name', width: 220, fixed: 'left' },
      {
        title: 'Nhóm',
        dataIndex: 'abc',
        key: 'abc',
        width: 120,
        render: (v: AbcClass) => <span className={ABC_PILL_CLASS[v] ?? 'miho-abc-pill miho-abc-pill--n'}>{ABC_TAG_LABEL[v] ?? v}</span>,
      },
      {
        title: 'Doanh thu thuần',
        dataIndex: 'net_revenue',
        key: 'net_revenue',
        width: 145,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Tỷ trọng (%)',
        dataIndex: 'share',
        key: 'share',
        width: 115,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtPercentCell(v)}</span>,
      },
      {
        title: 'Luỹ kế (%)',
        dataIndex: 'cumulative',
        key: 'cumulative',
        width: 115,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtPercentCell(v)}</span>,
      },
      {
        title: 'Giá vốn',
        dataIndex: 'cogs',
        key: 'cogs',
        width: 135,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Tồn bình quân',
        dataIndex: 'average_value',
        key: 'average_value',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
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
        title: 'Số ngày tồn',
        dataIndex: 'days_of_stock',
        key: 'days_of_stock',
        width: 120,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'SL bán',
        dataIndex: 'sold_qty',
        key: 'sold_qty',
        width: 104,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Tồn cuối',
        key: 'closing',
        children: [
          {
            title: 'SL',
            dataIndex: 'closing_qty',
            key: 'closing_qty',
            width: 100,
            align: 'right',
            render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
          },
          {
            title: 'Giá trị',
            dataIndex: 'closing_value',
            key: 'closing_value',
            width: 135,
            align: 'right',
            render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
          },
        ],
      },
      {
        title: 'Bán gần nhất',
        dataIndex: 'last_sale',
        key: 'last_sale',
        width: 120,
        render: (v: string | null) => <span className="tabular-nums">{fmtDateCell(v)}</span>,
      },
      {
        title: 'Số ngày chưa bán',
        dataIndex: 'idle_days',
        key: 'idle_days',
        width: 136,
        align: 'right',
        render: (v: number | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'ĐVT',
        dataIndex: 'unit_name',
        key: 'unit_name',
        width: 84,
        render: (v: string) => fmtText(v),
      },
    ],
    [],
  );

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      net_revenue: fmtSignedCell(t.net_revenue),
      share: fmtPercentCell(t.share),
      cogs: fmtSignedCell(t.cogs),
      average_value: fmtCell(t.average_value),
      turnover: fmtCell(t.turnover),
      days_of_stock: fmtCell(t.days_of_stock),
      sold_qty: fmtSignedCell(t.sold_qty),
      closing_qty: fmtCell(t.closing_qty),
      closing_value: fmtCell(t.closing_value),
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

  const activeFilterCount =
    [warehouseId, categoryId, idleFrom, abcFilter].filter((v) => v != null).length +
    (sort !== 'revenue' ? 1 : 0);

  const data = query.data;
  const effectiveToEarlier = data != null && data.to < period.to;
  const idle = data?.idle;
  const idleActive = idle != null && idleFrom === idle.days;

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
            url="/reports/inventory/analysis/export"
            params={filterParams}
            fallbackFilename={`chi-so-ton-kho-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={isForbidden || (query.isFetching && !data)}
          />
        </ReportHeaderExtra>
      </div>

      {isForbidden ? (
        <Alert type="warning" showIcon className="miho-report-error" message={FORBIDDEN_MESSAGE} />
      ) : (
        <>
          <FilterBar
            search={q}
            placeholder="Tìm theo SKU, tên hàng…"
            activeFilterCount={activeFilterCount}
            onSearch={(v) => {
              setQ(v);
              setPage(1);
            }}
            onReload={() => query.refetch()}
            onReset={handleReset}
          >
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
              catalog="product-categories"
              className="miho-w-180"
              placeholder="Tất cả danh mục"
              value={categoryId}
              onChange={(v) => {
                setCategoryId(v as number | null);
                setPage(1);
              }}
            />
            <Select<number>
              allowClear
              className="miho-w-160"
              placeholder="Chưa bán từ"
              aria-label="Chưa bán từ"
              value={idleFrom ?? undefined}
              options={IDLE_FROM_OPTIONS}
              onChange={(v) => {
                setIdleFrom(v ?? null);
                setPage(1);
              }}
            />
            <Select<AnalysisSort>
              className="miho-w-180"
              aria-label="Sắp xếp theo"
              value={sort}
              options={SORT_OPTIONS}
              onChange={(v) => {
                setSort(v);
                setPage(1);
              }}
            />
          </FilterBar>

          <ReportNote>
            Nhóm A là các SKU đứng đầu tạo ra 80% doanh thu, B là 15% tiếp theo, C là phần còn lại. Số ngày tồn = giá
            trị tồn bình quân × số ngày ÷ giá vốn hàng bán: tồn kho đủ bán trong bao nhiêu ngày.
            {effectiveToEarlier && (
              <>
                {' '}
                Tính đến ngày {fmtDateCell(data.to)} ({data.days} ngày).
              </>
            )}
          </ReportNote>

          <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

          {query.isLoading && !data ? (
            <Skeleton active paragraph={{ rows: 2 }} className="miho-mb-3" />
          ) : data ? (
            <>
              <div className="miho-report-metrics-grid" role="group" aria-label="Lọc theo nhóm ABC">
                {data.classes.map((cls) => {
                  const pressed = abcFilter === cls.abc;
                  return (
                    <button
                      key={cls.abc}
                      type="button"
                      className="miho-abc-card"
                      aria-pressed={pressed}
                      onClick={() => handleToggleAbc(cls.abc)}
                    >
                      <div className="miho-abc-card-head">
                        <span className={ABC_PILL_CLASS[cls.abc] ?? 'miho-abc-pill miho-abc-pill--n'}>
                          {ABC_CARD_LABEL[cls.abc] ?? cls.abc}
                        </span>
                        <span className="miho-abc-card-count tabular-nums">{fmtNumber(cls.count)} SKU</span>
                      </div>
                      <div className="miho-abc-card-rows">
                        <div className="miho-abc-card-row">
                          <span className="miho-abc-card-label">Doanh thu</span>
                          <span className="miho-abc-card-val tabular-nums">{fmtCell(cls.net_revenue)}</span>
                        </div>
                        <div className="miho-abc-card-row">
                          <span className="miho-abc-card-label">Giá trị tồn</span>
                          <span className="miho-abc-card-val tabular-nums">{fmtCell(cls.closing_value)}</span>
                        </div>
                        <div className="miho-abc-card-row">
                          <span className="miho-abc-card-label">Số ngày tồn</span>
                          <span className="miho-abc-card-val tabular-nums">
                            {cls.days_of_stock != null ? `${fmtCell(cls.days_of_stock)} ngày` : '—'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {idle && (
                <div
                  className={
                    idle.count > 0 ? 'miho-report-idle-bar miho-report-idle-bar--warn' : 'miho-report-idle-bar'
                  }
                >
                  <span className="miho-report-idle-text">
                    {idle.count > 0 && (
                      <WarningCircle size={18} weight="fill" className="miho-report-idle-icon" aria-hidden="true" />
                    )}
                    <span>
                      <strong className="tabular-nums">{fmtNumber(idle.count)}</strong> SKU còn tồn chưa bán từ{' '}
                      <span className="tabular-nums">{idle.days}</span> ngày, giá trị{' '}
                      <strong className="tabular-nums">{fmtCell(idle.value)}</strong>
                    </span>
                  </span>
                  <Button
                    size="small"
                    className="miho-report-idle-btn"
                    type={idleActive ? 'primary' : 'default'}
                    aria-pressed={idleActive}
                    disabled={idle.count === 0 && !idleActive}
                    onClick={() => {
                      setIdleFrom(idleActive ? null : idle.days);
                      setPage(1);
                    }}
                  >
                    {idleActive ? `Bỏ lọc từ ${idle.days} ngày` : `Lọc chưa bán từ ${idle.days} ngày`}
                  </Button>
                </div>
              )}
            </>
          ) : null}

          <DataTable<AnalysisRow>
            tableKey="report-inventory-analysis"
            fillViewport={false}
            rowKey="variant_id"
            size="middle"
            bordered
            loading={query.isFetching}
            dataSource={data?.page.items}
            columns={columns}
            totals={totals}
            pagination={pagination}
            locale={{ emptyText: <EmptyState description="Không có dữ liệu chỉ số tồn kho phù hợp bộ lọc" /> }}
          />
        </>
      )}
    </div>
  );
}
