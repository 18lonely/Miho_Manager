import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Card, Segmented, Tabs, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect } from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import DebtTurnoverTab, { type DebtSide } from './DebtTurnoverTab';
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
  fmtSignedCell,
  fmtText,
  useReportPeriod,
  type ReportPageResponse,
} from './reportCommon';

interface DebtRow {
  partner_id: number;
  code: string;
  name: string;
  owner_name: string | null;
  opening: string;
  increase: string;
  decrease: string;
  closing: string;
  overdue: string;
  aging: string[];
}

interface DebtReportResponse extends ReportPageResponse<DebtRow> {
  aging_titles: string[];
  aging_as_of: string;
}

type DebtTabKey = 'summary' | 'turnover';

const SIDE_LABELS: Record<DebtSide, string> = {
  AR: 'Phải thu',
  AP: 'Phải trả',
};

function DebtSummaryTab({
  availableSides,
  canExport,
}: {
  availableSides: DebtSide[];
  canExport: boolean;
}) {
  const [selectedSide, setSelectedSide] = useState<DebtSide>(() => availableSides[0]);
  const activeSide: DebtSide = availableSides.includes(selectedSide) ? selectedSide : availableSides[0];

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
    queryKey: ['report-debt', queryParams],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<DebtReportResponse>('/reports/debt', {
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

  const agingTitles = query.data?.aging_titles ?? [];

  const columns = useMemo<ColumnsType<DebtRow>>(() => {
    const base: ColumnsType<DebtRow> = [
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
        title: 'Đầu kỳ',
        dataIndex: 'opening',
        key: 'opening',
        width: 135,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Tăng trong kỳ',
        dataIndex: 'increase',
        key: 'increase',
        width: 135,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Giảm trong kỳ',
        dataIndex: 'decrease',
        key: 'decrease',
        width: 135,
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
        title: 'Quá hạn',
        dataIndex: 'overdue',
        key: 'overdue',
        width: 135,
        align: 'right',
        render: (v: string) => (
          <span className={Number(v) > 0 ? 'miho-text-danger tabular-nums' : 'tabular-nums'}>
            {fmtCell(v)}
          </span>
        ),
      },
      ...agingTitles.map((title, i) => ({
        title,
        key: `aging_${i}`,
        width: 140,
        align: 'right' as const,
        render: (_: unknown, r: DebtRow) => (
          <span className="tabular-nums">{fmtCell(r.aging[i])}</span>
        ),
      })),
    ];
    return base;
  }, [agingTitles]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      opening: fmtSignedCell(t.opening),
      increase: fmtCell(t.increase),
      decrease: fmtCell(t.decrease),
      closing: fmtSignedCell(t.closing),
      overdue: (
        <span className={Number(t.overdue) > 0 ? 'miho-text-danger tabular-nums' : 'tabular-nums'}>
          {fmtCell(t.overdue)}
        </span>
      ),
    };
    agingTitles.forEach((_, i) => {
      values[`aging_${i}`] = fmtCell(t.aging[i]);
    });
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, agingTitles]);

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

  const asOfLabel = query.data?.aging_as_of
    ? dayjs(query.data.aging_as_of).format('DD/MM/YYYY')
    : 'hôm nay';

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
            url="/reports/debt/export"
            params={filterParams}
            fallbackFilename={`${activeSide === 'AR' ? 'cong-no-phai-thu' : 'cong-no-phai-tra'}-${period.from}-${period.to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !query.data}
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
        Cột Quá hạn và các cột tuổi nợ là số liệu còn mở <strong>hiện tại</strong> tính đến ngày{' '}
        <strong>{asOfLabel}</strong> (không phụ thuộc kỳ lọc). Số dư cuối kỳ âm thể hiện đối tác trả trước / trả thừa.
      </ReportNote>

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      <DataTable<DebtRow>
        tableKey={`report-debt-${activeSide.toLowerCase()}`}
        rowKey="partner_id"
        size="middle"
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có dữ liệu công nợ phù hợp bộ lọc" /> }}
      />
    </div>
  );
}

export default function DebtReportPage() {
  const { can } = useAuth();
  const canViewReport = can('report.debt.view');
  const canAR = can('debt.receivable.view');
  const canAP = can('debt.payable.view');
  const canExport = can('report.debt.export');

  const availableSides = useMemo<DebtSide[]>(() => {
    const sides: DebtSide[] = [];
    if (canAR) sides.push('AR');
    if (canAP) sides.push('AP');
    return sides;
  }, [canAR, canAP]);

  const [activeTab, setActiveTab] = useState<DebtTabKey>('summary');

  if (!canViewReport || availableSides.length === 0) {
    return (
      <ReportNoAccess
        title="Báo cáo công nợ"
        description="Bạn cần có quyền xem báo cáo công nợ cùng ít nhất một phía công nợ (Phải thu hoặc Phải trả). Liên hệ quản trị viên để được cấp quyền."
      />
    );
  }

  return (
    <Card
      title={
        availableSides.length === 1
          ? `Báo cáo công nợ — ${SIDE_LABELS[availableSides[0]]}`
          : 'Báo cáo công nợ'
      }
    >
      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as DebtTabKey)}
        destroyOnHidden
        items={[
          {
            key: 'summary',
            label: 'Tổng hợp công nợ',
            children: <DebtSummaryTab availableSides={availableSides} canExport={canExport} />,
          },
          {
            key: 'turnover',
            label: 'Số ngày thu / trả tiền',
            children: <DebtTurnoverTab availableSides={availableSides} canExport={canExport} />,
          },
        ]}
      />
    </Card>
  );
}
