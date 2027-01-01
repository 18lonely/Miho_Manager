import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Segmented } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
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
  buildReportPagination,
  cleanReportParams,
  fmtCell,
  fmtPercentCell,
  fmtSignedCell,
  fmtText,
  useReportPeriod,
  type ReportPageResponse,
} from './reportCommon';

type StaffGroup = 'employee' | 'department';

interface StaffRow {
  key: string;
  code: string | null;
  name: string;
  department_name: string | null;
  orders: number;
  order_value: string;
  average_order: string | null;
  cancelled: number;
  cancel_rate: string | null;
  net_revenue: string;
  gross_profit: string | null;
  gross_margin: string | null;
  overdue: string | null;
  expense: string | null;
  expense_rate: string | null;
}

const GROUP_OPTIONS: { value: StaffGroup; label: string }[] = [
  { value: 'employee', label: 'Nhân viên' },
  { value: 'department', label: 'Bộ phận' },
];

function renderOverdue(v: string | null): ReactNode {
  return (
    <span className={v != null && Number(v) > 0 ? 'miho-text-danger tabular-nums' : 'tabular-nums'}>
      {fmtCell(v)}
    </span>
  );
}

export default function StaffTab({ canExport }: { canExport: boolean }) {
  const { can } = useAuth();
  const canViewCost = can('sales.order.view_cost');
  const canViewDebt = can('debt.receivable.view');
  const canViewExpense = can('report.expense.view');

  const [groupBy, setGroupBy] = useState<StaffGroup>('employee');
  const [departmentId, setDepartmentId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      from: period.from,
      to: period.to,
      group_by: groupBy,
      department_id: departmentId ?? undefined,
    }),
    [period.from, period.to, groupBy, departmentId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-sales-staff', queryParams],
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<StaffRow>>('/reports/sales/staff', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setDepartmentId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const byDepartment = groupBy === 'department';

  const columns = useMemo<ColumnsType<StaffRow>>(() => {
    const base: ColumnsType<StaffRow> = [
      {
        title: 'Mã',
        dataIndex: 'code',
        key: 'code',
        width: 120,
        fixed: 'left',
        render: (v: string | null) => fmtText(v),
      },
      {
        title: byDepartment ? 'Bộ phận' : 'Nhân viên',
        dataIndex: 'name',
        key: 'name',
        width: 200,
        fixed: 'left',
      },
    ];

    if (!byDepartment) {
      base.push({
        title: 'Bộ phận',
        dataIndex: 'department_name',
        key: 'department_name',
        width: 160,
        render: (v: string | null) => fmtText(v),
      });
    }

    base.push(
      {
        title: 'Số đơn',
        dataIndex: 'orders',
        key: 'orders',
        width: 96,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Giá trị đơn',
        dataIndex: 'order_value',
        key: 'order_value',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Giá trị TB/đơn',
        dataIndex: 'average_order',
        key: 'average_order',
        width: 140,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Đơn huỷ',
        dataIndex: 'cancelled',
        key: 'cancelled',
        width: 96,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Tỷ lệ huỷ (%)',
        dataIndex: 'cancel_rate',
        key: 'cancel_rate',
        width: 120,
        align: 'right',
        render: (v: string | null) => <span className="tabular-nums">{fmtPercentCell(v)}</span>,
      },
      {
        title: 'Doanh thu thuần',
        dataIndex: 'net_revenue',
        key: 'net_revenue',
        width: 150,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
    );

    if (canViewCost) {
      base.push(
        {
          title: 'Lãi gộp',
          dataIndex: 'gross_profit',
          key: 'gross_profit',
          width: 140,
          align: 'right',
          render: (v: string | null) => fmtSignedCell(v),
        },
        {
          title: 'Biên lãi gộp (%)',
          dataIndex: 'gross_margin',
          key: 'gross_margin',
          width: 136,
          align: 'right',
          render: (v: string | null) => fmtSignedCell(v, '%'),
        },
      );
    }

    if (canViewDebt) {
      base.push({
        title: 'Nợ quá hạn hiện tại',
        dataIndex: 'overdue',
        key: 'overdue',
        width: 156,
        align: 'right',
        render: renderOverdue,
      });
    }

    if (byDepartment && canViewExpense) {
      base.push(
        {
          title: 'Chi phí (641, 642)',
          dataIndex: 'expense',
          key: 'expense',
          width: 150,
          align: 'right',
          render: (v: string | null) => fmtSignedCell(v),
        },
        {
          title: 'Chi phí / doanh thu (%)',
          dataIndex: 'expense_rate',
          key: 'expense_rate',
          width: 168,
          align: 'right',
          render: (v: string | null) => <span className="tabular-nums">{fmtPercentCell(v)}</span>,
        },
      );
    }

    return base;
  }, [byDepartment, canViewCost, canViewDebt, canViewExpense]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      orders: fmtCell(t.orders),
      order_value: fmtCell(t.order_value),
      average_order: fmtCell(t.average_order),
      cancelled: fmtCell(t.cancelled),
      cancel_rate: fmtPercentCell(t.cancel_rate),
      net_revenue: fmtSignedCell(t.net_revenue),
    };
    if (canViewCost) {
      values.gross_profit = fmtSignedCell(t.gross_profit);
      values.gross_margin = fmtSignedCell(t.gross_margin, '%');
    }
    if (canViewDebt) {
      values.overdue = renderOverdue(t.overdue);
    }
    if (byDepartment && canViewExpense) {
      values.expense = fmtSignedCell(t.expense);
      values.expense_rate = fmtPercentCell(t.expense_rate);
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, canViewCost, canViewDebt, canViewExpense, byDepartment]);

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

  const activeFilterCount = departmentId != null ? 1 : 0;

  return (
    <div>
      <div className="miho-report-tab-toolbar">
        <ReportHeaderExtra>
          <Segmented<StaffGroup>
            value={groupBy}
            options={GROUP_OPTIONS}
            onChange={(next) => {
              setGroupBy(next);
              setPage(1);
            }}
          />
          <ReportPeriodPicker
            range={period.range}
            quickPeriod={period.quickPeriod}
            onRangeChange={period.setRange}
            onQuickChange={period.selectQuick}
          />
          <ReportExportButton
            url="/reports/sales/staff/export"
            params={filterParams}
            fallbackFilename={`hieu-suat-ban-hang-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !query.data}
          />
        </ReportHeaderExtra>
      </div>

      <FilterBar
        hideSearch
        activeFilterCount={activeFilterCount}
        onReload={() => query.refetch()}
        onReset={handleReset}
      >
        <RefSelect
          catalog="departments"
          className="miho-w-200"
          placeholder="Tất cả bộ phận"
          value={departmentId}
          onChange={(v) => {
            setDepartmentId(v as number | null);
            setPage(1);
          }}
        />
      </FilterBar>

      <ReportNote>
        Số đơn tính theo ngày đặt đơn, không gồm đơn nháp; doanh thu thuần tính theo ngày giao và trừ hàng trả nên hai
        số có thể lệch kỳ. Nợ quá hạn là số hiện tại của khách nhân viên phụ trách.
        {byDepartment && ' Bộ phận lấy theo hồ sơ nhân viên hiện tại.'}
      </ReportNote>

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      <DataTable<StaffRow>
        tableKey={`report-sales-staff-${groupBy}`}
        rowKey="key"
        size="middle"
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{
          emptyText: (
            <EmptyState
              description={
                byDepartment
                  ? 'Không có dữ liệu hiệu suất bộ phận trong kỳ đã chọn'
                  : 'Không có dữ liệu hiệu suất nhân viên trong kỳ đã chọn'
              }
            />
          ),
        }}
      />
    </div>
  );
}
