import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Button, Card, InputNumber, Segmented, Select, Skeleton, Space, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ArrowClockwise } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect } from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import {
  ChangeCell,
  CompareNote,
  ComparePicker,
  DEFAULT_REPORT_PAGE_SIZE,
  ReportErrorAlert,
  ReportExportButton,
  ReportHeaderExtra,
  ReportNoAccess,
  ReportNote,
  ReportPeriodPicker,
  buildReportPagination,
  cleanReportParams,
  fmtCell,
  fmtSignedCell,
  fmtText,
  useReportPeriod,
  type CompareMode,
  type ReportPageResponse,
} from './reportCommon';

type CashGroup = 'day' | 'month' | 'account' | 'type';

interface CashPrevious {
  receipts: string;
  payments: string;
  receipts_change: string | null;
  payments_change: string | null;
}

interface CashRow {
  key: string;
  code: string | null;
  name: string;
  opening: string | null;
  receipts: string;
  payments: string;
  transfer_in: string;
  transfer_out: string;
  net: string;
  closing: string | null;
  previous?: CashPrevious | null;
}

interface ForecastSide {
  receivable: string | null;
  payable: string | null;
}

interface ForecastItem {
  date: string;
  receivable: string | null;
  payable: string | null;
}

interface CashForecast {
  as_of: string;
  to: string;
  balance: string;
  overdue: ForecastSide;
  totals: ForecastSide;
  items: ForecastItem[];
}

const GROUP_OPTIONS: { value: CashGroup; label: string }[] = [
  { value: 'day', label: 'Ngày' },
  { value: 'month', label: 'Tháng' },
  { value: 'account', label: 'Quỹ' },
  { value: 'type', label: 'Loại thu / chi' },
];

const GROUP_TITLE: Record<CashGroup, string> = {
  day: 'Ngày',
  month: 'Tháng',
  account: 'Quỹ',
  type: 'Loại thu / chi',
};

const FORECAST_PRESETS = [7, 30, 60, 90, 180];

export default function CashReportPage() {
  const { can } = useAuth();
  const canView = can('report.cash.view');
  const canExport = can('report.cash.export');

  const [groupBy, setGroupBy] = useState<CashGroup>('day');
  const [compare, setCompare] = useState<CompareMode>('');
  const [cashAccountId, setCashAccountId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);
  const [forecastDays, setForecastDays] = useState<number>(30);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      from: period.from,
      to: period.to,
      group_by: groupBy,
      compare: compare || undefined,
      cash_account_id: cashAccountId ?? undefined,
    }),
    [period.from, period.to, groupBy, compare, cashAccountId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-cash', queryParams],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<CashRow>>('/reports/cash', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const forecastQuery = useQuery({
    queryKey: ['report-cash-forecast', forecastDays],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<CashForecast>('/reports/cash/forecast', {
        params: { days: forecastDays },
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setGroupBy('day');
    setCompare('');
    setCashAccountId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const isComparing = compare !== '';
  const isTimeGroup = groupBy === 'day' || groupBy === 'month';
  const prevLabel = compare === 'last_year' ? 'năm trước' : 'kỳ trước';
  const showBalances = groupBy !== 'type';
  const showCode = groupBy === 'account';

  const columns = useMemo<ColumnsType<CashRow>>(() => {
    const cols: ColumnsType<CashRow> = [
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
        width: 210,
        fixed: 'left',
      },
    ];

    if (showBalances) {
      cols.push({
        title: 'Số dư đầu',
        dataIndex: 'opening',
        key: 'opening',
        width: 140,
        align: 'right',
        render: (v: string | null) => fmtSignedCell(v),
      });
    }

    cols.push({
      title: 'Thu',
      dataIndex: 'receipts',
      key: 'receipts',
      width: 135,
      align: 'right',
      render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
    });

    if (isComparing) {
      cols.push(
        {
          title: `Thu ${prevLabel}`,
          key: 'prev_receipts',
          width: 135,
          align: 'right',
          render: (_: unknown, r: CashRow) =>
            r.previous ? (
              <span className="tabular-nums">{fmtCell(r.previous.receipts)}</span>
            ) : (
              <span className="miho-text-muted">—</span>
            ),
        },
        {
          title: 'Tăng / giảm',
          key: 'receipts_change',
          width: 120,
          align: 'right',
          render: (_: unknown, r: CashRow) => (
            <ChangeCell
              change={r.previous?.receipts_change}
              current={r.receipts}
              previous={r.previous?.receipts}
              goodWhen="up"
              unavailable={!r.previous}
            />
          ),
        },
      );
    }

    cols.push({
      title: 'Chi',
      dataIndex: 'payments',
      key: 'payments',
      width: 135,
      align: 'right',
      render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
    });

    if (isComparing) {
      cols.push(
        {
          title: `Chi ${prevLabel}`,
          key: 'prev_payments',
          width: 135,
          align: 'right',
          render: (_: unknown, r: CashRow) =>
            r.previous ? (
              <span className="tabular-nums">{fmtCell(r.previous.payments)}</span>
            ) : (
              <span className="miho-text-muted">—</span>
            ),
        },
        {
          title: 'Tăng / giảm',
          key: 'payments_change',
          width: 120,
          align: 'right',
          render: (_: unknown, r: CashRow) => (
            <ChangeCell
              change={r.previous?.payments_change}
              current={r.payments}
              previous={r.previous?.payments}
              goodWhen="down"
              unavailable={!r.previous}
            />
          ),
        },
      );
    }

    cols.push(
      {
        title: 'Chuyển quỹ đến',
        dataIndex: 'transfer_in',
        key: 'transfer_in',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Chuyển quỹ đi',
        dataIndex: 'transfer_out',
        key: 'transfer_out',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Dòng tiền thuần',
        dataIndex: 'net',
        key: 'net',
        width: 145,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
    );

    if (showBalances) {
      cols.push({
        title: 'Số dư cuối',
        dataIndex: 'closing',
        key: 'closing',
        width: 145,
        align: 'right',
        render: (v: string | null) => fmtSignedCell(v),
      });
    }

    return cols;
  }, [groupBy, showCode, showBalances, isComparing, prevLabel]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      receipts: fmtCell(t.receipts),
      payments: fmtCell(t.payments),
      transfer_in: fmtCell(t.transfer_in),
      transfer_out: fmtCell(t.transfer_out),
      net: fmtSignedCell(t.net),
    };
    if (isComparing) {
      values.prev_receipts = t.previous ? fmtCell(t.previous.receipts) : <span className="miho-text-muted">—</span>;
      values.receipts_change = (
        <ChangeCell
          change={t.previous?.receipts_change}
          current={t.receipts}
          previous={t.previous?.receipts}
          goodWhen="up"
          unavailable={!t.previous}
        />
      );
      values.prev_payments = t.previous ? fmtCell(t.previous.payments) : <span className="miho-text-muted">—</span>;
      values.payments_change = (
        <ChangeCell
          change={t.previous?.payments_change}
          current={t.payments}
          previous={t.previous?.payments}
          goodWhen="down"
          unavailable={!t.previous}
        />
      );
    }
    if (showBalances) {
      values.opening = fmtSignedCell(t.opening);
      values.closing = fmtSignedCell(t.closing);
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, showBalances, isComparing]);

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

  const forecast = forecastQuery.data;
  const showAr = forecast != null && (forecast.totals.receivable !== null || forecast.overdue.receivable !== null);
  const showAp = forecast != null && (forecast.totals.payable !== null || forecast.overdue.payable !== null);

  const forecastColumns = useMemo<ColumnsType<ForecastItem>>(() => {
    const cols: ColumnsType<ForecastItem> = [
      {
        title: 'Ngày đến hạn',
        dataIndex: 'date',
        key: 'date',
        width: 140,
        render: (v: string) => <span className="tabular-nums">{dayjs(v).format('DD/MM/YYYY')}</span>,
      },
    ];
    if (showAr) {
      cols.push({
        title: 'Dự kiến thu',
        dataIndex: 'receivable',
        key: 'receivable',
        width: 160,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      });
    }
    if (showAp) {
      cols.push({
        title: 'Dự kiến chi',
        dataIndex: 'payable',
        key: 'payable',
        width: 160,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      });
    }
    return cols;
  }, [showAr, showAp]);

  const forecastTotals = useMemo<TotalRow[] | undefined>(() => {
    if (!forecast || !forecast.items.length || (!showAr && !showAp)) return undefined;
    const values: Record<string, ReactNode> = {};
    if (showAr) values.receivable = fmtCell(forecast.totals.receivable);
    if (showAp) values.payable = fmtCell(forecast.totals.payable);
    return [{ label: `Tổng dự kiến (${forecastDays} ngày tới)`, values }];
  }, [forecast, showAr, showAp, forecastDays]);

  if (!canView) {
    return (
      <ReportNoAccess
        title="Báo cáo dòng tiền"
        description="Bạn chưa được cấp quyền xem báo cáo dòng tiền. Liên hệ quản trị viên để được cấp quyền."
      />
    );
  }

  return (
    <div className="miho-w-full">
      <Card
        title="Báo cáo dòng tiền"
        extra={
          <ReportHeaderExtra>
            <ReportPeriodPicker
              range={period.range}
              quickPeriod={period.quickPeriod}
              onRangeChange={period.setRange}
              onQuickChange={period.selectQuick}
            />
            <ComparePicker
              value={compare}
              onChange={(v) => {
                setCompare(v);
                setPage(1);
              }}
            />
            <ReportExportButton
              url="/reports/cash/export"
              params={filterParams}
              fallbackFilename={`dong-tien-${period.from}-${period.to}.xlsx`}
              allowed={canExport}
              disabled={query.isFetching && !query.data}
            />
          </ReportHeaderExtra>
        }
      >
        <FilterBar
          hideSearch
          activeFilterCount={cashAccountId != null ? 1 : 0}
          onReload={() => query.refetch()}
          onReset={handleReset}
        >
          <Select<CashGroup>
            className="miho-w-160"
            value={groupBy}
            options={GROUP_OPTIONS}
            onChange={(v) => {
              setGroupBy(v);
              setPage(1);
            }}
            aria-label="Nhóm theo"
          />
          <RefSelect
            catalog="cash-accounts"
            className="miho-w-220"
            placeholder="Tất cả quỹ"
            value={cashAccountId}
            onChange={(v) => {
              setCashAccountId(v as number | null);
              setPage(1);
            }}
          />
        </FilterBar>

        <ReportNote>
          Chuyển quỹ nội bộ tách cột riêng, không cộng vào Thu / Chi; khi xem mọi quỹ, hai cột chuyển quỹ bằng nhau.
          Chỉ hiển thị ngày / tháng có phát sinh.
        </ReportNote>

        <CompareNote
          compare={isComparing ? query.data?.compare : null}
          extra={isTimeGroup ? 'Nhóm theo ngày / tháng chỉ so sánh ở dòng tổng' : undefined}
        />

        <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

        <DataTable<CashRow>
          tableKey="report-cash"
          fillViewport={false}
          rowKey="key"
          size="middle"
          loading={query.isFetching}
          dataSource={query.data?.page.items}
          columns={columns}
          totals={totals}
          pagination={pagination}
          locale={{ emptyText: <EmptyState description="Không có phát sinh dòng tiền trong kỳ đã chọn" /> }}
        />
      </Card>

      <Card
        className="miho-report-section-card"
        title="Dự kiến thu / chi"
        extra={
          <Space wrap size={8}>
            <div className="miho-report-quick-period">
              <Segmented
                value={FORECAST_PRESETS.includes(forecastDays) ? forecastDays : undefined}
                options={FORECAST_PRESETS.map((d) => ({ value: d, label: `${d} ngày` }))}
                onChange={(v) => setForecastDays(Number(v))}
              />
            </div>
            <InputNumber<number>
              className="miho-w-140"
              min={1}
              max={180}
              precision={0}
              value={forecastDays}
              addonAfter="ngày"
              aria-label="Số ngày dự kiến"
              onChange={(v) => {
                if (typeof v === 'number' && Number.isFinite(v)) {
                  setForecastDays(Math.min(180, Math.max(1, Math.round(v))));
                }
              }}
            />
            <Tooltip title="Tải lại dự kiến">
              <Button
                icon={<ArrowClockwise />}
                loading={forecastQuery.isFetching}
                aria-label="Tải lại dự kiến"
                onClick={() => forecastQuery.refetch()}
              />
            </Tooltip>
          </Space>
        }
      >
        <ReportNote>
          Dự kiến thu / chi tính từ các khoản công nợ còn mở theo hạn thanh toán trong{' '}
          <strong>{forecastDays} ngày tới</strong>
          {forecast
            ? ` (${dayjs(forecast.as_of).format('DD/MM/YYYY')} — ${dayjs(forecast.to).format('DD/MM/YYYY')})`
            : ''}
          , không phụ thuộc kỳ lọc ở trên. Phần đã quá hạn được tách riêng, không cộng vào tổng dự kiến.
        </ReportNote>

        <ReportErrorAlert error={forecastQuery.error} onRetry={() => forecastQuery.refetch()} />

        {forecastQuery.isLoading && !forecast ? (
          <Skeleton active paragraph={{ rows: 4 }} />
        ) : forecast ? (
          <>
            <div className="miho-report-forecast-grid">
              <div className="miho-report-stat-card miho-report-stat-card--lead">
                <span className="miho-report-stat-label">Tiền hiện có các quỹ</span>
                <span className="miho-report-stat-value tabular-nums">{fmtCell(forecast.balance)}</span>
                <span className="miho-report-stat-sub">
                  Tính đến {dayjs(forecast.as_of).format('DD/MM/YYYY')}
                </span>
              </div>

              {showAr && (
                <>
                  <div className="miho-report-stat-card">
                    <span className="miho-report-stat-label">Dự kiến thu ({forecastDays} ngày tới)</span>
                    <span className="miho-report-stat-value miho-report-stat-value--success tabular-nums">
                      {fmtCell(forecast.totals.receivable)}
                    </span>
                    <span className="miho-report-stat-sub">Không gồm nợ quá hạn</span>
                  </div>
                  <div
                    className={
                      Number(forecast.overdue.receivable) > 0
                        ? 'miho-report-stat-card miho-report-stat-card--overdue'
                        : 'miho-report-stat-card'
                    }
                  >
                    <span className="miho-report-stat-label">Phải thu đã quá hạn</span>
                    <span
                      className={
                        Number(forecast.overdue.receivable) > 0
                          ? 'miho-report-stat-value miho-report-stat-value--danger tabular-nums'
                          : 'miho-report-stat-value tabular-nums'
                      }
                    >
                      {fmtCell(forecast.overdue.receivable)}
                    </span>
                    <span className="miho-report-stat-sub">
                      Trước {dayjs(forecast.as_of).format('DD/MM/YYYY')}
                    </span>
                  </div>
                </>
              )}

              {showAp && (
                <>
                  <div className="miho-report-stat-card">
                    <span className="miho-report-stat-label">Dự kiến chi ({forecastDays} ngày tới)</span>
                    <span className="miho-report-stat-value tabular-nums">
                      {fmtCell(forecast.totals.payable)}
                    </span>
                    <span className="miho-report-stat-sub">Không gồm nợ quá hạn</span>
                  </div>
                  <div
                    className={
                      Number(forecast.overdue.payable) > 0
                        ? 'miho-report-stat-card miho-report-stat-card--overdue'
                        : 'miho-report-stat-card'
                    }
                  >
                    <span className="miho-report-stat-label">Phải trả đã quá hạn</span>
                    <span
                      className={
                        Number(forecast.overdue.payable) > 0
                          ? 'miho-report-stat-value miho-report-stat-value--danger tabular-nums'
                          : 'miho-report-stat-value tabular-nums'
                      }
                    >
                      {fmtCell(forecast.overdue.payable)}
                    </span>
                    <span className="miho-report-stat-sub">
                      Trước {dayjs(forecast.as_of).format('DD/MM/YYYY')}
                    </span>
                  </div>
                </>
              )}
            </div>

            {showAr || showAp ? (
              <DataTable<ForecastItem>
                tableKey="report-cash-forecast"
                fillViewport={false}
                rowKey="date"
                size="small"
                loading={forecastQuery.isFetching}
                dataSource={forecast.items}
                columns={forecastColumns}
                totals={forecastTotals}
                pagination={false}
                locale={{
                  emptyText: (
                    <EmptyState
                      description={`Không có khoản công nợ nào đến hạn trong ${forecastDays} ngày tới`}
                    />
                  ),
                }}
              />
            ) : (
              <EmptyState description="Bạn chưa có quyền xem công nợ phải thu hoặc phải trả nên không hiển thị lịch dự kiến thu / chi." />
            )}
          </>
        ) : null}
      </Card>
    </div>
  );
}
