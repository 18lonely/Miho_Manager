import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Card, Tabs } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect } from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import InventoryAnalysisTab from './InventoryAnalysisTab';
import {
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
  useReportPeriod,
  type ReportPageResponse,
} from './reportCommon';

interface StockAmounts {
  opening_qty: string;
  in_qty: string;
  out_qty: string;
  closing_qty: string;
  opening_value: string | null;
  in_value: string | null;
  out_value: string | null;
  closing_value: string | null;
}

interface InventoryRow extends StockAmounts {
  variant_id: number;
  warehouse_id: number;
  sku: string;
  variant_name: string;
  unit_name: string;
  warehouse_name: string;
}

type InventoryTabKey = 'stock' | 'analysis';

function InventoryStockTab({
  canView,
  canExport,
  canViewValue,
  inTabs,
}: {
  canView: boolean;
  canExport: boolean;
  canViewValue: boolean;
  inTabs: boolean;
}) {
  const [q, setQ] = useState('');
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const period = useReportPeriod(resetPage);

  const filterParams = useMemo(
    () => ({
      from: period.from,
      to: period.to,
      q: q.trim() || undefined,
      warehouse_id: warehouseId ?? undefined,
      category_id: categoryId ?? undefined,
    }),
    [period.from, period.to, q, warehouseId, categoryId],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['report-inventory', queryParams],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<ReportPageResponse<InventoryRow, StockAmounts>>('/reports/inventory', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleReset = useCallback(() => {
    setQ('');
    setWarehouseId(null);
    setCategoryId(null);
    period.resetPeriod();
    setPage(1);
  }, [period]);

  const columns = useMemo<ColumnsType<InventoryRow>>(() => {
    const qtyCol = (dataIndex: keyof StockAmounts) => ({
      title: 'SL',
      dataIndex,
      key: dataIndex,
      width: 100,
      align: 'right' as const,
      render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
    });
    const valCol = (dataIndex: keyof StockAmounts) => ({
      title: 'Giá trị',
      dataIndex,
      key: dataIndex,
      width: 135,
      align: 'right' as const,
      render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
    });

    const group = (key: string, title: string, qtyKey: keyof StockAmounts, valKey: keyof StockAmounts) => ({
      title,
      key,
      children: canViewValue ? [qtyCol(qtyKey), valCol(valKey)] : [qtyCol(qtyKey)],
    });

    return [
      { title: 'SKU', dataIndex: 'sku', key: 'sku', width: 130, fixed: 'left' },
      { title: 'Tên hàng', dataIndex: 'variant_name', key: 'variant_name', width: 220, fixed: 'left' },
      { title: 'ĐVT', dataIndex: 'unit_name', key: 'unit_name', width: 84 },
      { title: 'Kho', dataIndex: 'warehouse_name', key: 'warehouse_name', width: 160 },
      group('opening', 'Tồn đầu', 'opening_qty', 'opening_value'),
      group('in', 'Nhập', 'in_qty', 'in_value'),
      group('out', 'Xuất', 'out_qty', 'out_value'),
      group('closing', 'Tồn cuối', 'closing_qty', 'closing_value'),
    ];
  }, [canViewValue]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      opening_qty: fmtCell(t.opening_qty),
      in_qty: fmtCell(t.in_qty),
      out_qty: fmtCell(t.out_qty),
      closing_qty: fmtCell(t.closing_qty),
    };
    if (canViewValue) {
      values.opening_value = fmtCell(t.opening_value);
      values.in_value = fmtCell(t.in_value);
      values.out_value = fmtCell(t.out_value);
      values.closing_value = fmtCell(t.closing_value);
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, canViewValue]);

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

  const controls = (
    <ReportHeaderExtra>
      <ReportPeriodPicker
        range={period.range}
        quickPeriod={period.quickPeriod}
        onRangeChange={period.setRange}
        onQuickChange={period.selectQuick}
      />
      <ReportExportButton
        url="/reports/inventory/export"
        params={filterParams}
        fallbackFilename={`xuat-nhap-ton-${period.from}-${period.to}.xlsx`}
        allowed={canExport}
        disabled={query.isFetching && !query.data}
      />
    </ReportHeaderExtra>
  );

  const body = (
    <>
      {inTabs && <div className="miho-report-tab-toolbar">{controls}</div>}

      <FilterBar
        search={q}
        placeholder="Tìm theo SKU, tên hàng, barcode…"
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        onReload={() => query.refetch()}
        onReset={handleReset}
      >
        <RefSelect
          catalog="warehouses"
          className="miho-w-200"
          placeholder="Tất cả kho"
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v as number | null);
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

      {canViewValue && (
        <ReportNote>
          Giá trị nhập gồm cả chi phí mua hàng phân bổ vào tồn kho (có thể phát sinh giá trị nhập dù SL nhập bằng 0).
        </ReportNote>
      )}

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      <DataTable<InventoryRow>
        tableKey="report-inventory"
        rowKey={(r) => `${r.variant_id}-${r.warehouse_id}`}
        size="middle"
        bordered
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có phát sinh hoặc tồn kho phù hợp bộ lọc" /> }}
      />
    </>
  );

  if (inTabs) return body;

  return (
    <Card title="Báo cáo xuất nhập tồn" extra={controls}>
      {body}
    </Card>
  );
}

export default function InventoryReportPage() {
  const { can } = useAuth();
  const canView = can('report.inventory.view');
  const canExport = can('report.inventory.export');
  const canViewValue = can('inventory.stock.view_value');
  const canViewAnalysis =
    canView && can('report.sales.view') && can('sales.order.view_cost') && canViewValue;

  const [activeTab, setActiveTab] = useState<InventoryTabKey>('stock');

  if (!canView) {
    return (
      <ReportNoAccess
        title="Báo cáo xuất nhập tồn"
        description="Bạn chưa được cấp quyền xem báo cáo xuất nhập tồn. Liên hệ quản trị viên để được cấp quyền."
      />
    );
  }

  if (!canViewAnalysis) {
    return (
      <InventoryStockTab
        canView={canView}
        canExport={canExport}
        canViewValue={canViewValue}
        inTabs={false}
      />
    );
  }

  return (
    <Card title="Báo cáo xuất nhập tồn">
      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as InventoryTabKey)}
        destroyOnHidden
        items={[
          {
            key: 'stock',
            label: 'Xuất nhập tồn',
            children: (
              <InventoryStockTab
                canView={canView}
                canExport={canExport}
                canViewValue={canViewValue}
                inTabs
              />
            ),
          },
          {
            key: 'analysis',
            label: 'Vòng quay & ABC',
            children: <InventoryAnalysisTab canExport={canExport} />,
          },
        ]}
      />
    </Card>
  );
}
