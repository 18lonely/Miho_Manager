import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Card, Select, Tabs } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect } from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import FulfillmentTab from './FulfillmentTab';
import StaffTab from './StaffTab';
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

type SalesGroup = 'product' | 'category' | 'channel' | 'salesperson' | 'customer' | 'day' | 'month';

interface SalesPrevious {
  net_revenue: string;
  gross_profit: string | null;
  net_revenue_change: string | null;
  gross_profit_change: string | null;
}

interface SalesRow {
  key: number;
  code: string | null;
  name: string;
  orders: number;
  qty: string;
  revenue: string;
  returned_qty: string;
  returned_revenue: string;
  net_revenue: string;
  cogs: string | null;
  gross_profit: string | null;
  gross_margin: string | null;
  previous?: SalesPrevious | null;
}

const GROUP_OPTIONS: { value: SalesGroup; label: string }[] = [
  { value: 'product', label: 'Sản phẩm' },
  { value: 'category', label: 'Danh mục' },
  { value: 'channel', label: 'Kênh bán' },
  { value: 'salesperson', label: 'Nhân viên' },
  { value: 'customer', label: 'Khách hàng' },
  { value: 'day', label: 'Ngày' },
  { value: 'month', label: 'Tháng' },
];

const GROUP_TITLE: Record<SalesGroup, string> = {
  product: 'Sản phẩm',
  category: 'Danh mục',
  channel: 'Kênh bán',
  salesperson: 'Nhân viên',
  customer: 'Khách hàng',
  day: 'Ngày',
  month: 'Tháng',
};

type SalesTabKey = 'revenue' | 'fulfillment' | 'staff';

function SalesRevenueTab({
  canView,
  canExport,
  canViewCost,
}: {
  canView: boolean;
  canExport: boolean;
  canViewCost: boolean;
}) {

  const [groupBy, setGroupBy] = useState<SalesGroup>('product');
  const [compare, setCompare] = useState<CompareMode>('');
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [channelId, setChannelId] = useState<number | null>(null);
  const [salespersonId, setSalespersonId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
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
      warehouse_id: warehouseId ?? undefined,
      channel_id: channelId ?? undefined,
      salesperson_id: salespersonId ?? undefined,
      category_id: categoryId ?? undefined,
    }),
    [period.from, period.to, groupBy, compare, warehouseId, channelId, salespersonId, categoryId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-sales', queryParams],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<SalesRow>>('/reports/sales', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setGroupBy('product');
    setCompare('');
    setWarehouseId(null);
    setChannelId(null);
    setSalespersonId(null);
    setCategoryId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const isComparing = compare !== '';
  const isTimeGroup = groupBy === 'day' || groupBy === 'month';
  const showCode = !isTimeGroup;
  const prevLabel = compare === 'last_year' ? 'năm trước' : 'kỳ trước';

  const columns = useMemo<ColumnsType<SalesRow>>(() => {
    const base: ColumnsType<SalesRow> = [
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
        width: 220,
        fixed: 'left',
      },
      {
        title: 'Số đơn',
        dataIndex: 'orders',
        key: 'orders',
        width: 96,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'SL bán',
        dataIndex: 'qty',
        key: 'qty',
        width: 108,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Doanh thu',
        dataIndex: 'revenue',
        key: 'revenue',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'SL trả',
        dataIndex: 'returned_qty',
        key: 'returned_qty',
        width: 104,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Hàng trả lại',
        dataIndex: 'returned_revenue',
        key: 'returned_revenue',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Doanh thu thuần',
        dataIndex: 'net_revenue',
        key: 'net_revenue',
        width: 150,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
    ];

    if (isComparing) {
      base.push(
        {
          title: `DT thuần ${prevLabel}`,
          key: 'prev_net_revenue',
          width: 150,
          align: 'right',
          render: (_: unknown, r: SalesRow) =>
            r.previous ? fmtSignedCell(r.previous.net_revenue) : <span className="miho-text-muted">—</span>,
        },
        {
          title: 'Tăng / giảm',
          key: 'net_revenue_change',
          width: 120,
          align: 'right',
          render: (_: unknown, r: SalesRow) => (
            <ChangeCell
              change={r.previous?.net_revenue_change}
              current={r.net_revenue}
              previous={r.previous?.net_revenue}
              goodWhen="up"
              unavailable={!r.previous}
            />
          ),
        },
      );
    }

    if (canViewCost) {
      base.push(
        {
          title: 'Giá vốn',
          dataIndex: 'cogs',
          key: 'cogs',
          width: 140,
          align: 'right',
          render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
        },
        {
          title: 'Lãi gộp',
          dataIndex: 'gross_profit',
          key: 'gross_profit',
          width: 140,
          align: 'right',
          render: (v: string | null) => fmtSignedCell(v),
        },
      );

      if (isComparing) {
        base.push(
          {
            title: `Lãi gộp ${prevLabel}`,
            key: 'prev_gross_profit',
            width: 140,
            align: 'right',
            render: (_: unknown, r: SalesRow) =>
              r.previous ? fmtSignedCell(r.previous.gross_profit) : <span className="miho-text-muted">—</span>,
          },
          {
            title: 'Tăng / giảm',
            key: 'gross_profit_change',
            width: 120,
            align: 'right',
            render: (_: unknown, r: SalesRow) => (
              <ChangeCell
                change={r.previous?.gross_profit_change}
                current={r.gross_profit}
                previous={r.previous?.gross_profit}
                goodWhen="up"
                unavailable={!r.previous || r.previous.gross_profit == null}
              />
            ),
          },
        );
      }

      base.push({
        title: 'Biên lãi gộp (%)',
        dataIndex: 'gross_margin',
        key: 'gross_margin',
        width: 136,
        align: 'right',
        render: (v: string | null) => fmtSignedCell(v, '%'),
      });
    }

    if (!isComparing) return base;
    // Đang so sánh: đưa nhóm Doanh thu thuần lên ngay sau tên để thấy tăng / giảm mà không phải cuộn ngang
    const lead = ['net_revenue', 'prev_net_revenue', 'net_revenue_change'];
    const heads = ['code', 'name'];
    const pick = (keys: string[]) => base.filter((c) => keys.includes(String(c.key)));
    return [...pick(heads), ...pick(lead), ...base.filter((c) => ![...heads, ...lead].includes(String(c.key)))];
  }, [groupBy, showCode, canViewCost, isComparing, prevLabel]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      orders: fmtCell(t.orders),
      qty: fmtCell(t.qty),
      revenue: fmtCell(t.revenue),
      returned_qty: fmtCell(t.returned_qty),
      returned_revenue: fmtCell(t.returned_revenue),
      net_revenue: fmtSignedCell(t.net_revenue),
    };
    if (isComparing) {
      values.prev_net_revenue = t.previous ? (
        fmtSignedCell(t.previous.net_revenue)
      ) : (
        <span className="miho-text-muted">—</span>
      );
      values.net_revenue_change = (
        <ChangeCell
          change={t.previous?.net_revenue_change}
          current={t.net_revenue}
          previous={t.previous?.net_revenue}
          goodWhen="up"
          unavailable={!t.previous}
        />
      );
    }
    if (canViewCost) {
      values.cogs = fmtCell(t.cogs);
      values.gross_profit = fmtSignedCell(t.gross_profit);
      if (isComparing) {
        values.prev_gross_profit = t.previous ? (
          fmtSignedCell(t.previous.gross_profit)
        ) : (
          <span className="miho-text-muted">—</span>
        );
        values.gross_profit_change = (
          <ChangeCell
            change={t.previous?.gross_profit_change}
            current={t.gross_profit}
            previous={t.previous?.gross_profit}
            goodWhen="up"
            unavailable={!t.previous || t.previous.gross_profit == null}
          />
        );
      }
      values.gross_margin = fmtSignedCell(t.gross_margin, '%');
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, canViewCost, isComparing]);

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

  const activeFilterCount = [warehouseId, channelId, salespersonId, categoryId].filter((v) => v != null).length;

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
          <ComparePicker
            value={compare}
            onChange={(v) => {
              setCompare(v);
              setPage(1);
            }}
          />
          <ReportExportButton
            url="/reports/sales/export"
            params={filterParams}
            fallbackFilename={`bao-cao-ban-hang-${period.from}-${period.to}.xlsx`}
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
        <Select<SalesGroup>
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
          catalog="users"
          className="miho-w-180"
          placeholder="Tất cả nhân viên"
          value={salespersonId}
          onChange={(v) => {
            setSalespersonId(v as number | null);
            setPage(1);
          }}
        />
        <RefSelect
          catalog="product-categories"
          className="miho-w-200"
          placeholder="Tất cả danh mục"
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v as number | null);
            setPage(1);
          }}
        />
      </FilterBar>

      <ReportNote>
        Doanh thu chưa VAT, không gồm phí ship, ghi theo ngày giao; hàng trả ghi theo ngày hoàn tất phiếu trả.
      </ReportNote>

      <CompareNote
        compare={isComparing ? query.data?.compare : null}
        extra={isTimeGroup ? 'Nhóm theo ngày / tháng chỉ so sánh ở dòng tổng' : undefined}
      />

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      <DataTable<SalesRow>
        tableKey="report-sales"
        rowKey="key"
        size="middle"
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có dữ liệu bán hàng trong kỳ đã chọn" /> }}
      />
    </div>
  );
}

export default function SalesReportPage() {
  const { can } = useAuth();
  const canView = can('report.sales.view');
  const canExport = can('report.sales.export');
  const canViewCost = can('sales.order.view_cost');

  const [activeTab, setActiveTab] = useState<SalesTabKey>('revenue');

  if (!canView) {
    return (
      <ReportNoAccess
        title="Báo cáo bán hàng"
        description="Bạn chưa được cấp quyền xem báo cáo bán hàng. Liên hệ quản trị viên để được cấp quyền."
      />
    );
  }

  return (
    <Card title="Báo cáo bán hàng">
      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as SalesTabKey)}
        destroyOnHidden
        items={[
          {
            key: 'revenue',
            label: 'Doanh số',
            children: (
              <SalesRevenueTab
                canView={canView}
                canExport={canExport}
                canViewCost={canViewCost}
              />
            ),
          },
          {
            key: 'fulfillment',
            label: 'Xử lý đơn & giao hàng',
            children: <FulfillmentTab canExport={canExport} />,
          },
          {
            key: 'staff',
            label: 'Hiệu suất nhân viên',
            children: <StaffTab canExport={canExport} />,
          },
        ]}
      />
    </Card>
  );
}
