import { useCallback, useMemo, useState } from 'react';
import { App, Button, Card, Select, Space, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CaretLeft, CaretRight, Copy } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import type { Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useCursorPaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, fmtDateTime, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportNoAccess, ReportStatCard } from '@/pages/reports/reportCommon';

type LogLevel = 'ERROR' | 'WARN';

interface Row {
  id: number;
  ts: string;
  level: LogLevel;
  service: string;
  request_id: string | null;
  method: string | null;
  path: string | null;
  status_code: number | null;
  duration_ms: number | null;
  message: string;
  stack: string | null;
}

interface Stats {
  errors_24h: number;
  warnings_24h: number;
  keep_days: number;
  window_minutes: number;
  recent: {
    minutes: number;
    requests: number;
    per_minute: number;
    p95_ms: number | null;
    server_errors: number;
    rate_limited: number;
    rate_limited_ips: [string, number][];
  };
}

const LEVELS: Record<LogLevel, { label: string; color: string }> = {
  ERROR: { label: 'Lỗi', color: 'red' },
  WARN: { label: 'Cảnh báo', color: 'orange' },
};

const LEVEL_OPTIONS: { value: LogLevel; label: string }[] = [
  { value: 'ERROR', label: 'Lỗi' },
  { value: 'WARN', label: 'Cảnh báo' },
];

const PAGE_SIZE_OPTIONS = [20, 50, 100, 200].map((n) => ({ value: n, label: `${n} / trang` }));

const DASH = '—';

export default function TechLogsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const canView = can('monitor.tech.view');

  const [q, setQ] = useState('');
  const [level, setLevel] = useState<LogLevel | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [pageSize, setPageSize] = useState(50);

  const listParams = useMemo(
    () => ({
      q: q || undefined,
      level,
      from: range?.[0]?.format('YYYY-MM-DD'),
      to: range?.[1]?.format('YYYY-MM-DD'),
      page_size: pageSize,
    }),
    [q, level, range, pageSize],
  );

  const list = useCursorPaged<Row>('/monitor/tech', listParams, { enabled: canView });

  const stats = useQuery({
    queryKey: ['monitor-tech-stats'],
    enabled: canView,
    queryFn: async ({ signal }) => (await api.get<Stats>('/monitor/tech/stats', { signal })).data,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const handleReload = useCallback(() => {
    void list.refetch();
    void stats.refetch();
  }, [list, stats]);

  const handleCopyRequestId = useCallback(
    async (requestId: string) => {
      try {
        await navigator.clipboard.writeText(requestId);
        message.success('Đã sao chép mã yêu cầu');
      } catch {
        message.error('Không thể sao chép vào clipboard');
      }
    },
    [message],
  );

  const handleFilterRequestId = useCallback((requestId: string) => {
    setQ(requestId);
  }, []);

  const columns = useMemo<ColumnsType<Row>>(
    () => [
      { title: 'Thời gian', dataIndex: 'ts', width: 150, render: fmtDateTime },
      {
        title: 'Mức',
        dataIndex: 'level',
        width: 110,
        render: (lv: LogLevel) => <Tag color={LEVELS[lv]?.color}>{LEVELS[lv]?.label ?? lv}</Tag>,
      },
      { title: 'Thông điệp', dataIndex: 'message', width: 280 },
      {
        title: 'Yêu cầu',
        key: 'request',
        width: 240,
        render: (_, r) => [r.method, r.path].filter(Boolean).join(' '),
      },
      {
        title: 'Mã trả về',
        dataIndex: 'status_code',
        width: 100,
        align: 'right',
        render: (v: number | null) => (v == null ? '' : <span className="tabular-nums">{v}</span>),
      },
      {
        title: 'Xử lý',
        dataIndex: 'duration_ms',
        width: 110,
        align: 'right',
        render: (v: number | null) => (v == null ? '' : <span className="tabular-nums">{fmtNumber(v)} ms</span>),
      },
    ],
    [],
  );

  if (!canView) {
    return (
      <ReportNoAccess
        title="Nhật ký kỹ thuật"
        description="Bạn không có quyền xem nhật ký kỹ thuật."
      />
    );
  }

  const stat = stats.data;
  const windowLabel = stat ? `${stat.window_minutes} phút gần nhất` : undefined;
  const rateLimitedIps = stat?.recent.rate_limited_ips ?? [];

  return (
    <Card
      title="Nhật ký kỹ thuật"
      extra={
        stat && (
          <Typography.Text type="secondary">
            Lưu {stat.keep_days} ngày gần nhất
          </Typography.Text>
        )
      }
    >
      <div className="miho-report-forecast-grid">
        <ReportStatCard
          label="Lỗi 24 giờ"
          value={stat ? fmtNumber(stat.errors_24h) : DASH}
          tone={stat && stat.errors_24h > 0 ? 'overdue' : undefined}
          valueTone={stat && stat.errors_24h > 0 ? 'danger' : undefined}
        />
        <ReportStatCard
          label="Cảnh báo 24 giờ"
          value={stat ? fmtNumber(stat.warnings_24h) : DASH}
        />
        <ReportStatCard
          label="Request / phút"
          value={stat ? fmtNumber(stat.recent.per_minute) : DASH}
          sub={windowLabel}
        />
        <ReportStatCard
          label="Thời gian xử lý p95"
          value={stat?.recent.p95_ms != null ? `${fmtNumber(stat.recent.p95_ms)} ms` : DASH}
          sub={windowLabel}
        />
        <ReportStatCard
          label="Bị giới hạn tần suất (429)"
          value={stat ? fmtNumber(stat.recent.rate_limited) : DASH}
          tone={stat && stat.recent.rate_limited > 0 ? 'overdue' : undefined}
          valueTone={stat && stat.recent.rate_limited > 0 ? 'danger' : undefined}
          sub={
            windowLabel ? (
              <>
                {windowLabel}
                {rateLimitedIps.length > 0 && (
                  <div className="miho-tech-log-ips">
                    {rateLimitedIps.map(([ip, n]) => `${ip} (${fmtNumber(n)})`).join(', ')}
                  </div>
                )}
              </>
            ) : undefined
          }
        />
      </div>

      <FilterBar
        search={q}
        placeholder="Mã yêu cầu, thông điệp, đường dẫn"
        onSearch={(v) => setQ(v)}
        onReload={handleReload}
      >
        <ResponsiveRangePicker
          allowClear
          value={range}
          onChange={(r) => setRange(r)}
        />
        <Select<LogLevel>
          allowClear
          placeholder="Mức"
          className="miho-w-140"
          value={level}
          options={LEVEL_OPTIONS}
          onChange={(v) => setLevel(v)}
        />
      </FilterBar>

      <DataTable<Row>
        tableKey="tech-logs"
        fillViewport={false}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={false}
        locale={{ emptyText: <EmptyState description="Không có lỗi hay cảnh báo nào" /> }}
        footer={() => (
          <Space wrap className="miho-flex-end-full">
            <Typography.Text type="secondary">Trang {list.pageNo}</Typography.Text>
            <Button icon={<CaretLeft />} disabled={!list.prev || list.isFetching} onClick={list.prev}>
              Trước
            </Button>
            <Button disabled={!list.next || list.isFetching} onClick={list.next}>
              Sau <CaretRight />
            </Button>
            <Select
              value={pageSize}
              onChange={setPageSize}
              className="miho-w-120"
              options={PAGE_SIZE_OPTIONS}
            />
          </Space>
        )}
        expandable={{
          columnWidth: 48,
          expandedRowRender: (r) => (
            <div className="miho-tech-log-expand">
              <div className="miho-tech-log-section">
                <span className="miho-tech-log-label">Thông điệp</span>
                <p className="miho-tech-log-message">{r.message}</p>
              </div>
              <div className="miho-tech-log-section">
                <span className="miho-tech-log-label">Mã yêu cầu</span>
                {r.request_id ? (
                  <div className="miho-tech-log-req-row">
                    <Tooltip title="Bấm để lọc theo mã yêu cầu này">
                      <button
                        type="button"
                        className="miho-tech-log-req-btn"
                        onClick={() => handleFilterRequestId(r.request_id!)}
                      >
                        {r.request_id}
                      </button>
                    </Tooltip>
                    <Tooltip title="Sao chép mã yêu cầu">
                      <Button
                        size="small"
                        type="text"
                        icon={<Copy size={14} />}
                        aria-label="Sao chép mã yêu cầu"
                        onClick={() => void handleCopyRequestId(r.request_id!)}
                      />
                    </Tooltip>
                  </div>
                ) : null}
              </div>
              {r.stack && (
                <div className="miho-tech-log-section">
                  <span className="miho-tech-log-label">Chi tiết</span>
                  <pre className="miho-tech-log-stack">{r.stack}</pre>
                </div>
              )}
            </div>
          ),
        }}
        columns={columns}
      />
    </Card>
  );
}
