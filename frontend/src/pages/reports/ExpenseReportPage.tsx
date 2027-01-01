import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Card, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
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
  fmtSignedCell,
  fmtText,
  useReportPeriod,
  type CompareMode,
  type ReportPageResponse,
} from './reportCommon';

type ExpenseGroup = 'category' | 'department' | 'employee' | 'account' | 'month';

interface ExpensePrevious {
  amount: string;
  change: string | null;
}

interface ExpenseRow {
  key: string;
  code: string | null;
  name: string;
  selling: string;
  admin: string;
  amount: string;
  share: string | null;
  previous?: ExpensePrevious | null;
}

const GROUP_OPTIONS: { value: ExpenseGroup; label: string }[] = [
  { value: 'category', label: 'Danh mục chi phí' },
  { value: 'department', label: 'Bộ phận' },
  { value: 'employee', label: 'Nhân viên' },
  { value: 'account', label: 'Tài khoản' },
  { value: 'month', label: 'Tháng' },
];

const GROUP_TITLE: Record<ExpenseGroup, string> = {
  category: 'Danh mục chi phí',
  department: 'Bộ phận',
  employee: 'Nhân viên',
  account: 'Tài khoản',
  month: 'Tháng',
};

export default function ExpenseReportPage() {
  const { can } = useAuth();
  const canView = can('report.expense.view');
  const canExport = can('report.expense.export');

  const [groupBy, setGroupBy] = useState<ExpenseGroup>('category');
  const [compare, setCompare] = useState<CompareMode>('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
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
      compare: compare || undefined,
      category_id: categoryId ?? undefined,
      department_id: departmentId ?? undefined,
    }),
    [period.from, period.to, groupBy, compare, categoryId, departmentId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-expense', queryParams],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<ExpenseRow>>('/reports/expense', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setGroupBy('category');
    setCompare('');
    setCategoryId(null);
    setDepartmentId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const isComparing = compare !== '';
  const isTimeGroup = groupBy === 'month';
  const showCode = !isTimeGroup;
  const prevTitle = compare === 'last_year' ? 'Năm trước' : 'Kỳ trước';

  const columns = useMemo<ColumnsType<ExpenseRow>>(() => {
    const cols: ColumnsType<ExpenseRow> = [
      ...(showCode
        ? [
            {
              title: 'Mã',
              dataIndex: 'code',
              key: 'code',
              width: 130,
              fixed: 'left' as const,
              render: (v: string | null) => fmtText(v),
            },
          ]
        : []),
      {
        title: GROUP_TITLE[groupBy],
        dataIndex: 'name',
        key: 'name',
        width: 240,
        fixed: 'left',
      },
      {
        title: 'Chi phí bán hàng (641)',
        dataIndex: 'selling',
        key: 'selling',
        width: 175,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Chi phí quản lý (642)',
        dataIndex: 'admin',
        key: 'admin',
        width: 175,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Tổng chi phí',
        dataIndex: 'amount',
        key: 'amount',
        width: 155,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
    ];

    if (isComparing) {
      cols.push(
        {
          title: prevTitle,
          key: 'prev_amount',
          width: 145,
          align: 'right',
          render: (_: unknown, r: ExpenseRow) =>
            r.previous ? fmtSignedCell(r.previous.amount) : <span className="miho-text-muted">—</span>,
        },
        {
          title: 'Tăng / giảm',
          key: 'amount_change',
          width: 120,
          align: 'right',
          render: (_: unknown, r: ExpenseRow) => (
            <ChangeCell
              change={r.previous?.change}
              current={r.amount}
              previous={r.previous?.amount}
              goodWhen="down"
              unavailable={!r.previous}
            />
          ),
        },
      );
    }

    cols.push({
      title: 'Tỷ trọng (%)',
      dataIndex: 'share',
      key: 'share',
      width: 120,
      align: 'right',
      render: (v: string | null) => fmtSignedCell(v, '%'),
    });

    return cols;
  }, [groupBy, showCode, isComparing, prevTitle]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      selling: fmtSignedCell(t.selling),
      admin: fmtSignedCell(t.admin),
      amount: fmtSignedCell(t.amount),
      share: fmtSignedCell(t.share, '%'),
    };
    if (isComparing) {
      values.prev_amount = t.previous ? fmtSignedCell(t.previous.amount) : <span className="miho-text-muted">—</span>;
      values.amount_change = (
        <ChangeCell
          change={t.previous?.change}
          current={t.amount}
          previous={t.previous?.amount}
          goodWhen="down"
          unavailable={!t.previous}
        />
      );
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, isComparing]);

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

  if (!canView) {
    return (
      <ReportNoAccess
        title="Báo cáo chi phí"
        description="Bạn chưa được cấp quyền xem báo cáo chi phí. Liên hệ quản trị viên để được cấp quyền."
      />
    );
  }

  const activeFilterCount = [categoryId, departmentId].filter((v) => v != null).length;

  return (
    <Card
      title="Báo cáo chi phí"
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
            url="/reports/expense/export"
            params={filterParams}
            fallbackFilename={`chi-phi-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !query.data}
          />
        </ReportHeaderExtra>
      }
    >
      <FilterBar
        hideSearch
        activeFilterCount={activeFilterCount}
        onReload={() => query.refetch()}
        onReset={handleReset}
      >
        <Select<ExpenseGroup>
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
          catalog="expense-categories"
          className="miho-w-220"
          placeholder="Tất cả danh mục chi phí"
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v as number | null);
            setPage(1);
          }}
        />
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
        Chi phí chưa VAT theo sổ kế toán (TK 641, 642), khớp báo cáo Lãi lỗ; không gồm giá vốn và chi phí tài chính.
      </ReportNote>

      <CompareNote
        compare={isComparing ? query.data?.compare : null}
        extra={isTimeGroup ? 'Nhóm theo ngày / tháng chỉ so sánh ở dòng tổng' : undefined}
      />

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      <DataTable<ExpenseRow>
        tableKey="report-expense"
        rowKey="key"
        size="middle"
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có phát sinh chi phí trong kỳ đã chọn" /> }}
      />
    </Card>
  );
}
