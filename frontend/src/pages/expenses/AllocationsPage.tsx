import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  TreeSelect,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ArrowCounterClockwise,
  CalendarBlank,
  ChartLineUp,
  Eye,
  Funnel,
  ListChecks,
  PencilSimple,
  Play,
  Plus,
  SlidersHorizontal,
  Trash,
  Warning,
} from '@phosphor-icons/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useOptions, type OptionItem, type Paged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import {
  ActiveTag,
  DATE_SUFFIX_ICON,
  FilterBar,
  SELECT_SUFFIX_ICON,
  applyFormErrors,
  fmtDateTime,
  fmtNumber,
} from '@/components/common';
import DataTable, { type TotalRow } from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import {
  DEFAULT_REPORT_PAGE_SIZE,
  ReportErrorAlert,
  ReportExportButton,
  ReportNote,
  buildReportPagination,
  cleanReportParams,
  fmtCell,
  fmtSignedCell,
  fmtText,
} from '@/pages/reports/reportCommon';

type TargetType = 'CHANNEL' | 'PRODUCT';
type AllocationBasis = 'REVENUE' | 'QTY';
type RunStatus = 'CONFIRMED' | 'REVERSED';

interface AllocationRule {
  id: number;
  code: string;
  name: string;
  target_type: TargetType;
  basis: AllocationBasis;
  target_ids: number[];
  category_ids: number[];
  department_ids: number[];
  priority: number;
  is_active: boolean;
  version: number;
  run_count: number;
}

interface AllocationPeriod {
  id: number;
  code: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface CostCell {
  category_id: number | null;
  category_name: string | null;
  department_id: number | null;
  department_name: string | null;
  amount: string;
}

interface AllocationSnapshot {
  target_type: TargetType;
  basis: AllocationBasis;
  pool: CostCell[];
}

interface AllocationRun {
  id: number;
  period_id: number;
  rule_id: number;
  pool_amount: string;
  basis_total: string;
  status: RunStatus;
  run_by_name: string | null;
  run_at: string;
  reversed_by_name: string | null;
  reversed_at: string | null;
  reverse_reason: string | null;
  snapshot: AllocationSnapshot;
}

interface AllocationIssue {
  code: string;
  message: string;
}

interface PeriodRuleItem {
  rule: AllocationRule;
  pool_amount: string;
  basis_total: string;
  target_count: number;
  issue: AllocationIssue | null;
  run: AllocationRun | null;
  changed: boolean;
  warnings: string[];
}

interface PeriodOverview {
  period: AllocationPeriod;
  items: PeriodRuleItem[];
  reversed: AllocationRun[];
}

interface AllocationResultRow {
  target_id: number;
  code: string | null;
  name: string | null;
  basis_value: string;
  ratio: string;
  amount: string;
}

interface PreviewResponse {
  period: AllocationPeriod;
  rule: AllocationRule;
  pool: CostCell[];
  pool_amount: string;
  basis_total: string;
  results: AllocationResultRow[];
  issue: AllocationIssue | null;
}

interface RunDetailResponse {
  run: AllocationRun;
  period: AllocationPeriod;
  rule_code: string;
  rule_name: string;
  results: AllocationResultRow[];
}

interface AllocationProfitRow {
  key: number;
  code: string | null;
  name: string;
  net_qty: string;
  net_revenue: string;
  cogs: string;
  gross_profit: string;
  shipping_revenue: string | null;
  order_costs: string | null;
  allocated: string;
  profit: string;
  margin: string | null;
}

interface AllocationProfitSummary {
  total_expense: string;
  order_costs: string;
  allocated: string;
  unallocated: string;
  shipping_revenue: string;
}

interface AllocationReportResponse {
  page: Paged<AllocationProfitRow>;
  totals: AllocationProfitRow;
  summary: AllocationProfitSummary;
}

interface TreeNode {
  value: number;
  title: string;
  children?: TreeNode[];
}

interface RuleFormValues {
  code: string;
  name: string;
  target_type: TargetType;
  basis: AllocationBasis;
  category_ids: number[];
  department_ids: number[];
  target_ids: number[];
  priority: number;
  is_active: boolean;
}

const TARGET_LABEL: Record<TargetType, string> = {
  CHANNEL: 'Kênh bán',
  PRODUCT: 'Sản phẩm (SKU)',
};

const BASIS_LABEL: Record<AllocationBasis, string> = {
  REVENUE: 'Doanh thu thuần',
  QTY: 'Số lượng bán thuần',
};

const TARGET_OPTIONS: { value: TargetType; label: string }[] = [
  { value: 'CHANNEL', label: 'Kênh bán' },
  { value: 'PRODUCT', label: 'Sản phẩm (SKU)' },
];

const REPORT_TARGET_OPTIONS: { value: TargetType; label: string }[] = [
  { value: 'CHANNEL', label: 'Kênh bán' },
  { value: 'PRODUCT', label: 'Sản phẩm' },
];

const BASIS_OPTIONS: { value: AllocationBasis; label: string }[] = [
  { value: 'REVENUE', label: 'Doanh thu thuần' },
  { value: 'QTY', label: 'Số lượng bán thuần' },
];

/** Quy tắc có thể trỏ tới mục đã ngừng dùng: lấy cả mục đó để hiện tên và vẫn chọn được. */
const WITH_INACTIVE = { all: 1 };

const fmtDate = (d?: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '—');

function fmtRatio(ratio?: string | number | null): string {
  if (ratio == null || ratio === '') return '—';
  const pct = Number(ratio) * 100;
  if (!Number.isFinite(pct)) return '—';
  return `${pct.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;
}

function buildTreeData(items?: OptionItem[]): TreeNode[] {
  if (!items?.length) return [];
  const byId = new Map<number, TreeNode>();
  const parentOf = new Map<number, number | null>();
  for (const item of items) {
    byId.set(item.id, {
      value: item.id,
      title: item.name ? `${item.code} - ${item.name}` : item.code,
    });
    parentOf.set(item.id, item.parent_id ?? null);
  }
  const roots: TreeNode[] = [];
  for (const item of items) {
    const node = byId.get(item.id)!;
    const pid = parentOf.get(item.id);
    if (pid != null && pid !== item.id && byId.has(pid)) {
      const parent = byId.get(pid)!;
      if (!parent.children) parent.children = [];
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function optionNameMap(items?: OptionItem[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const item of items ?? []) {
    map.set(item.id, item.name || item.code);
  }
  return map;
}

function formatPeriodOption(p: AllocationPeriod): string {
  const range = `${fmtDate(p.start_date)} – ${fmtDate(p.end_date)}`;
  return p.status === 'OPEN' ? `${p.code} (${range})` : `${p.code} (${range}) · Đã đóng`;
}

/** Bảng nguồn chi phí dùng chung cho popup Xem trước và Xem kết quả. */
function PoolTable({ rows, totalAmount }: { rows: CostCell[]; totalAmount: string }) {
  const columns = useMemo<ColumnsType<CostCell>>(
    () => [
      {
        title: 'Danh mục chi phí',
        dataIndex: 'category_name',
        key: 'category_name',
        render: (v: string | null) => v || 'Không gắn danh mục',
      },
      {
        title: 'Bộ phận',
        dataIndex: 'department_name',
        key: 'department_name',
        render: (v: string | null) => v || 'Không gắn bộ phận',
      },
      {
        title: 'Số tiền',
        dataIndex: 'amount',
        key: 'amount',
        width: 150,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
    ],
    [],
  );

  return (
    <Table<CostCell>
      size="small"
      rowKey={(r) => `${r.category_id ?? 'none'}-${r.department_id ?? 'none'}`}
      columns={columns}
      dataSource={rows}
      pagination={false}
      scroll={{ x: 'max-content' }}
      locale={{ emptyText: <EmptyState description="Không có chi phí nguồn phù hợp trong kỳ" /> }}
      summary={() =>
        rows.length > 0 ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={2}>
              <Typography.Text strong>Tổng chi phí nguồn</Typography.Text>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right">
              <Typography.Text strong className="tabular-nums">
                {fmtNumber(totalAmount)}
              </Typography.Text>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        ) : null
      }
    />
  );
}

/** Bảng kết quả phân bổ dùng chung cho popup Xem trước và Xem kết quả. */
function ResultTable({
  rows,
  targetType,
  basis,
  basisTotal,
  poolAmount,
}: {
  rows: AllocationResultRow[];
  targetType: TargetType;
  basis: AllocationBasis;
  basisTotal: string;
  poolAmount: string;
}) {
  const columns = useMemo<ColumnsType<AllocationResultRow>>(
    () => [
      {
        title: 'Mã',
        dataIndex: 'code',
        key: 'code',
        width: 120,
        render: (v: string | null) => fmtText(v),
      },
      {
        title: targetType === 'CHANNEL' ? 'Tên kênh bán' : 'Tên sản phẩm',
        dataIndex: 'name',
        key: 'name',
        render: (v: string | null) => fmtText(v),
      },
      {
        title: BASIS_LABEL[basis],
        dataIndex: 'basis_value',
        key: 'basis_value',
        width: 150,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Tỷ lệ',
        dataIndex: 'ratio',
        key: 'ratio',
        width: 100,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtRatio(v)}</span>,
      },
      {
        title: 'Số tiền phân bổ',
        dataIndex: 'amount',
        key: 'amount',
        width: 150,
        align: 'right',
        render: (v: string) => (
          <Typography.Text strong className="tabular-nums">
            {fmtNumber(v)}
          </Typography.Text>
        ),
      },
    ],
    [targetType, basis],
  );

  return (
    <Table<AllocationResultRow>
      size="small"
      rowKey="target_id"
      columns={columns}
      dataSource={rows}
      pagination={{ defaultPageSize: 50, hideOnSinglePage: true, showSizeChanger: false }}
      scroll={{ x: 'max-content' }}
      locale={{ emptyText: <EmptyState description="Không có đích nhận phân bổ trong kỳ" /> }}
      summary={() =>
        rows.length > 0 ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={2}>
              <Typography.Text strong>Tổng cộng</Typography.Text>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right">
              <Typography.Text strong className="tabular-nums">
                {fmtNumber(basisTotal)}
              </Typography.Text>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={3} align="right">
              <Typography.Text strong className="tabular-nums">
                100%
              </Typography.Text>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={4} align="right">
              <Typography.Text strong className="tabular-nums">
                {fmtNumber(poolAmount)}
              </Typography.Text>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        ) : null
      }
    />
  );
}

/** Popup xem trước phân bổ 1 quy tắc và xác nhận chạy. */
function PreviewPopup({
  open,
  periodId,
  ruleId,
  canRun,
  onClose,
  onConfirmed,
}: {
  open: boolean;
  periodId: number | null;
  ruleId: number | null;
  canRun: boolean;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ['allocation-preview', periodId, ruleId],
    enabled: open && periodId != null && ruleId != null,
    staleTime: 0,
    queryFn: async ({ signal }) =>
      (await api.get<PreviewResponse>('/allocations/preview', {
        params: { period_id: periodId, rule_id: ruleId },
        signal,
      })).data,
  });

  const confirmMutation = useMutation({
    mutationFn: async (data: PreviewResponse) =>
      (await api.post<{ run_ids: number[] }>('/allocations/runs', {
        period_id: data.period.id,
        items: [
          {
            rule_id: data.rule.id,
            pool_amount: data.pool_amount,
            basis_total: data.basis_total,
          },
        ],
      })).data,
    onSuccess: () => {
      message.success('Đã xác nhận phân bổ chi phí');
      onConfirmed();
      onClose();
    },
    onError: (e) => {
      const p = problemOf(e);
      void message.error(p.title);
      if (p.code === 'ALLOCATION_OUTDATED') {
        void query.refetch();
        if (periodId != null) {
          qc.invalidateQueries({ queryKey: ['allocation-period', periodId] });
        }
      }
    },
  });

  const data = query.data;
  const isPeriodOpen = data?.period.status === 'OPEN';
  const canConfirm = Boolean(
    data && canRun && isPeriodOpen && !data.issue && data.results.length > 0 && !query.isFetching,
  );

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="wide"
      loading={query.isLoading}
      title={data ? `Xem trước phân bổ: ${data.rule.code} – ${data.rule.name}` : 'Xem trước phân bổ'}
      footer={
        <div className="miho-crud-footer">
          <Button onClick={onClose} disabled={confirmMutation.isPending}>
            Đóng
          </Button>
          {canRun && isPeriodOpen && (
            <Button
              type="primary"
              icon={<Play />}
              disabled={!canConfirm}
              loading={confirmMutation.isPending}
              onClick={() => data && confirmMutation.mutate(data)}
            >
              Xác nhận phân bổ
            </Button>
          )}
        </div>
      }
    >
      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      {data && (
        <>
          {!isPeriodOpen && (
            <Alert type="info" showIcon className="miho-mb-3" message="Kỳ đã đóng, chỉ xem" />
          )}

          {data.issue && (
            <Alert type="warning" showIcon className="miho-mb-3" message={data.issue.message} />
          )}

          <div className="miho-alloc-popup-summary">
            <div className="miho-report-stat-card miho-report-stat-card--lead">
              <span className="miho-report-stat-label">Tổng chi phí nguồn</span>
              <span className="miho-report-stat-value tabular-nums">{fmtNumber(data.pool_amount)}</span>
              <span className="miho-report-stat-sub">Kỳ {data.period.code}</span>
            </div>
            <div className="miho-report-stat-card">
              <span className="miho-report-stat-label">Tổng {BASIS_LABEL[data.rule.basis].toLowerCase()}</span>
              <span className="miho-report-stat-value tabular-nums">{fmtNumber(data.basis_total)}</span>
              <span className="miho-report-stat-sub">{TARGET_LABEL[data.rule.target_type]}</span>
            </div>
            <div className="miho-report-stat-card">
              <span className="miho-report-stat-label">Số đích nhận phân bổ</span>
              <span className="miho-report-stat-value tabular-nums">{fmtNumber(data.results.length)}</span>
              <span className="miho-report-stat-sub">
                {fmtDate(data.period.start_date)} – {fmtDate(data.period.end_date)}
              </span>
            </div>
          </div>

          <FormSection
            title="Nguồn chi phí"
            description="Các dòng chi phí 641 / 642 khớp quy tắc trong kỳ"
            icon={<Funnel size={16} />}
          >
            <PoolTable rows={data.pool} totalAmount={data.pool_amount} />
          </FormSection>

          <FormSection
            title="Kết quả phân bổ dự kiến"
            description="Phần dư làm tròn được dồn vào đích có giá trị tiêu thức lớn nhất"
            icon={<ListChecks size={16} />}
          >
            <ResultTable
              rows={data.results}
              targetType={data.rule.target_type}
              basis={data.rule.basis}
              basisTotal={data.basis_total}
              poolAmount={data.pool_amount}
            />
          </FormSection>
        </>
      )}
    </CrudPopup>
  );
}

/** Popup xem kết quả một lượt phân bổ đã lưu (GET /runs/{id}). */
function RunDetailPopup({
  open,
  runId,
  canRun,
  onClose,
  onRequestReverse,
}: {
  open: boolean;
  runId: number | null;
  canRun: boolean;
  onClose: () => void;
  onRequestReverse: (run: AllocationRun, ruleLabel: string) => void;
}) {
  const query = useQuery({
    queryKey: ['allocation-run-detail', runId],
    enabled: open && runId != null,
    queryFn: async ({ signal }) =>
      (await api.get<RunDetailResponse>(`/allocations/runs/${runId}`, { signal })).data,
  });

  const data = query.data;
  const run = data?.run;
  const canReverse = Boolean(data && run && canRun && data.period.status === 'OPEN' && run.status === 'CONFIRMED');

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="wide"
      loading={query.isLoading}
      title={data ? `Kết quả phân bổ: ${data.rule_code} – ${data.rule_name}` : 'Kết quả phân bổ'}
      footer={
        <div className="miho-crud-footer">
          <Button onClick={onClose}>Đóng</Button>
          {canReverse && data && run && (
            <Button
              danger
              icon={<ArrowCounterClockwise />}
              onClick={() => {
                onClose();
                onRequestReverse(run, `${data.rule_code} – ${data.rule_name}`);
              }}
            >
              Đảo lượt này
            </Button>
          )}
        </div>
      }
    >
      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      {data && run && (
        <>
          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }} className="miho-mb-4">
            <Descriptions.Item label="Kỳ kế toán">
              {data.period.code} ({fmtDate(data.period.start_date)} – {fmtDate(data.period.end_date)})
            </Descriptions.Item>
            <Descriptions.Item label="Trạng thái">
              {run.status === 'CONFIRMED' ? (
                <Tag color="green">Đã phân bổ</Tag>
              ) : (
                <Tag color="red">Đã đảo</Tag>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="Đích phân bổ">{TARGET_LABEL[run.snapshot.target_type]}</Descriptions.Item>
            <Descriptions.Item label="Tiêu thức">{BASIS_LABEL[run.snapshot.basis]}</Descriptions.Item>
            <Descriptions.Item label="Tổng chi phí nguồn">
              <Typography.Text strong className="tabular-nums">
                {fmtNumber(run.pool_amount)}
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="Tổng tiêu thức">
              <span className="tabular-nums">{fmtNumber(run.basis_total)}</span>
            </Descriptions.Item>
            <Descriptions.Item label="Người chạy / lúc chạy">
              {run.run_by_name || '—'} · <span className="tabular-nums">{fmtDateTime(run.run_at)}</span>
            </Descriptions.Item>
            {run.status === 'REVERSED' && (
              <Descriptions.Item label="Người đảo / lúc đảo">
                {run.reversed_by_name || '—'} · <span className="tabular-nums">{fmtDateTime(run.reversed_at)}</span>
              </Descriptions.Item>
            )}
            {run.reverse_reason && (
              <Descriptions.Item label="Lý do đảo" span={2}>
                {run.reverse_reason}
              </Descriptions.Item>
            )}
          </Descriptions>

          <FormSection
            title="Nguồn chi phí tại thời điểm phân bổ"
            icon={<Funnel size={16} />}
          >
            <PoolTable rows={run.snapshot.pool} totalAmount={run.pool_amount} />
          </FormSection>

          <FormSection
            title="Kết quả đã phân bổ"
            icon={<ListChecks size={16} />}
          >
            <ResultTable
              rows={data.results}
              targetType={run.snapshot.target_type}
              basis={run.snapshot.basis}
              basisTotal={run.basis_total}
              poolAmount={run.pool_amount}
            />
          </FormSection>
        </>
      )}
    </CrudPopup>
  );
}

/** Tab 1: Phân bổ theo kỳ. */
function PeriodTab({
  canView,
  canRun,
  rulesById,
}: {
  canView: boolean;
  canRun: boolean;
  rulesById: Map<number, AllocationRule>;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();

  const [selectedPeriodId, setSelectedPeriodId] = useState<number | null>(null);
  const [previewRuleId, setPreviewRuleId] = useState<number | null>(null);
  const [viewRunId, setViewRunId] = useState<number | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [reversing, setReversing] = useState<{ run: AllocationRun; label: string } | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const periodsQuery = useQuery({
    queryKey: ['allocation-periods'],
    enabled: canView,
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: AllocationPeriod[] }>('/allocations/periods', { signal })).data.items,
  });

  const periods = periodsQuery.data ?? [];
  const activePeriodId = selectedPeriodId ?? periods[0]?.id ?? null;

  const overviewQuery = useQuery({
    queryKey: ['allocation-period', activePeriodId],
    enabled: canView && activePeriodId != null,
    staleTime: 0,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<PeriodOverview>(`/allocations/periods/${activePeriodId}`, { signal })).data,
  });

  const overview = overviewQuery.data;
  const isPeriodOpen = overview?.period.status === 'OPEN';

  const runnableItems = useMemo(
    () => (overview?.items ?? []).filter((x) => x.rule.is_active && !x.run && !x.issue),
    [overview?.items],
  );

  const batchWarnings = useMemo(() => {
    const out: string[] = [];
    for (const item of runnableItems) {
      for (const w of item.warnings) {
        out.push(`${item.rule.code} (${item.rule.name}): ${w}`);
      }
    }
    return out;
  }, [runnableItems]);

  const invalidateAfterRun = useCallback(() => {
    if (activePeriodId != null) {
      qc.invalidateQueries({ queryKey: ['allocation-period', activePeriodId] });
    }
    qc.invalidateQueries({ queryKey: ['allocation-rules'] });
    qc.invalidateQueries({ queryKey: ['allocation-report'] });
  }, [qc, activePeriodId]);

  const batchRunMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ run_ids: number[] }>('/allocations/runs', {
        period_id: activePeriodId,
        items: runnableItems.map((x) => ({
          rule_id: x.rule.id,
          pool_amount: x.pool_amount,
          basis_total: x.basis_total,
        })),
      })).data,
    onSuccess: (res) => {
      message.success(`Đã phân bổ thành công ${res.run_ids.length} quy tắc`);
      setBatchOpen(false);
      invalidateAfterRun();
    },
    onError: (e) => {
      const p = problemOf(e);
      void message.error(p.title);
      if (p.code === 'ALLOCATION_OUTDATED') {
        setBatchOpen(false);
        invalidateAfterRun();
      }
    },
  });

  const reverseMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean }>(`/allocations/runs/${reversing!.run.id}/reverse`, {
        reason: reverseReason.trim(),
      })).data,
    onSuccess: () => {
      message.success('Đã đảo lượt phân bổ');
      setReversing(null);
      setReverseReason('');
      invalidateAfterRun();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const openReverse = useCallback((run: AllocationRun, label: string) => {
    setReverseReason('');
    setReversing({ run, label });
  }, []);

  const periodOptions = useMemo(
    () => periods.map((p) => ({ value: p.id, label: formatPeriodOption(p) })),
    [periods],
  );

  const columns = useMemo<ColumnsType<PeriodRuleItem>>(
    () => [
      {
        title: 'Mã',
        key: 'code',
        width: 110,
        fixed: 'left',
        render: (_, r) => r.rule.code,
      },
      {
        title: 'Tên quy tắc',
        key: 'name',
        width: 240,
        fixed: 'left',
        render: (_, r) => (
          <div>
            <div className="miho-alloc-rule-name">{r.rule.name}</div>
            {!r.rule.is_active && <span className="miho-alloc-sub">Quy tắc đã ngừng dùng</span>}
          </div>
        ),
      },
      {
        title: 'Trạng thái',
        key: 'status',
        width: 280,
        render: (_, r) => (
          <div className="miho-alloc-status-cell">
            {r.run ? (
              r.changed ? (
                <>
                  <Tag color="orange">Cần chạy lại</Tag>
                  <span className="miho-alloc-hint">
                    Chi phí, doanh thu hoặc quy tắc đã đổi sau khi phân bổ: đảo rồi chạy lại
                  </span>
                </>
              ) : (
                <Tag color="green">Đã phân bổ</Tag>
              )
            ) : r.issue ? (
              <>
                <Tag>Không chạy được</Tag>
                <span className="miho-alloc-issue">{r.issue.message}</span>
              </>
            ) : (
              <Tag>Chưa chạy</Tag>
            )}
            {r.warnings.length > 0 && (
              <div className="miho-alloc-warning-list" role="alert">
                {r.warnings.map((w, idx) => (
                  <div key={`${r.rule.id}-w-${idx}`} className="miho-alloc-warning-item">
                    <span className="miho-alloc-warning-icon" aria-hidden="true">
                      <Warning size={14} weight="fill" />
                    </span>
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ),
      },
      {
        title: 'Đích',
        key: 'target_type',
        width: 136,
        render: (_, r) => TARGET_LABEL[r.rule.target_type],
      },
      {
        title: 'Tiêu thức',
        key: 'basis',
        width: 156,
        render: (_, r) => BASIS_LABEL[r.rule.basis],
      },
      {
        title: 'Chi phí nguồn',
        key: 'pool_amount',
        width: 150,
        align: 'right',
        render: (_, r) => {
          const shown = r.run ? r.run.pool_amount : r.pool_amount;
          return (
            <div>
              <span className="tabular-nums">{fmtNumber(shown)}</span>
              {r.run && r.changed && r.run.pool_amount !== r.pool_amount && (
                <span className="miho-alloc-sub tabular-nums">Hiện tại: {fmtNumber(r.pool_amount)}</span>
              )}
            </div>
          );
        },
      },
      {
        title: 'Số đích',
        dataIndex: 'target_count',
        key: 'target_count',
        width: 92,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Người chạy / lúc chạy',
        key: 'run_info',
        width: 180,
        render: (_, r) =>
          r.run ? (
            <div>
              <div>{r.run.run_by_name || '—'}</div>
              <span className="miho-alloc-sub tabular-nums">{fmtDateTime(r.run.run_at)}</span>
            </div>
          ) : (
            '—'
          ),
      },
      {
        title: 'Thao tác',
        key: 'actions',
        width: 196,
        fixed: 'right',
        render: (_, r) =>
          r.run ? (
            <Space size={8} wrap>
              <Button size="small" icon={<Eye />} onClick={() => setViewRunId(r.run!.id)}>
                Xem kết quả
              </Button>
              {canRun && isPeriodOpen && (
                <Button
                  size="small"
                  danger
                  icon={<ArrowCounterClockwise />}
                  onClick={() => openReverse(r.run!, `${r.rule.code} – ${r.rule.name}`)}
                >
                  Đảo
                </Button>
              )}
            </Space>
          ) : (
            <Button
              size="small"
              icon={<Eye />}
              onClick={() => setPreviewRuleId(r.rule.id)}
            >
              Xem trước
            </Button>
          ),
      },
    ],
    [canRun, isPeriodOpen, openReverse],
  );

  const reversedColumns = useMemo<ColumnsType<AllocationRun>>(
    () => [
      {
        title: 'Quy tắc',
        key: 'rule',
        width: 240,
        render: (_, r) => {
          const rule = rulesById.get(r.rule_id);
          const label = rule ? `${rule.code} – ${rule.name}` : `Quy tắc #${r.rule_id}`;
          return <a onClick={() => setViewRunId(r.id)}>{label}</a>;
        },
      },
      {
        title: 'Số tiền',
        dataIndex: 'pool_amount',
        key: 'pool_amount',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Người / lúc đảo',
        key: 'reversed_info',
        width: 190,
        render: (_, r) => (
          <div>
            <div>{r.reversed_by_name || '—'}</div>
            <span className="miho-alloc-sub tabular-nums">{fmtDateTime(r.reversed_at)}</span>
          </div>
        ),
      },
      {
        title: 'Lý do',
        dataIndex: 'reverse_reason',
        key: 'reverse_reason',
        render: (v: string | null) => v || '—',
      },
    ],
    [rulesById],
  );

  return (
    <div>
      <FilterBar
        hideSearch
        onReload={() => {
          void periodsQuery.refetch();
          if (activePeriodId != null) void overviewQuery.refetch();
        }}
        extra={
          canRun && isPeriodOpen ? (
            <Button
              type="primary"
              icon={<Play />}
              disabled={runnableItems.length === 0 || overviewQuery.isFetching}
              onClick={() => setBatchOpen(true)}
            >
              Chạy tất cả ({runnableItems.length})
            </Button>
          ) : null
        }
      >
        <Select<number>
          className="miho-w-280"
          loading={periodsQuery.isLoading}
          value={activePeriodId ?? undefined}
          options={periodOptions}
          placeholder="Chọn kỳ kế toán"
          suffixIcon={SELECT_SUFFIX_ICON}
          onChange={(v) => setSelectedPeriodId(v)}
          aria-label="Chọn kỳ kế toán"
        />
      </FilterBar>

      <ReportErrorAlert
        error={periodsQuery.error || overviewQuery.error}
        onRetry={() => {
          void periodsQuery.refetch();
          if (activePeriodId != null) void overviewQuery.refetch();
        }}
      />

      {overview && !isPeriodOpen && (
        <Alert type="info" showIcon className="miho-mb-3" message="Kỳ đã đóng, chỉ xem" />
      )}

      {!periodsQuery.isLoading && periods.length === 0 ? (
        <EmptyState description="Chưa có kỳ kế toán nào. Vui lòng tạo kỳ kế toán trước khi phân bổ chi phí." />
      ) : (
        <DataTable<PeriodRuleItem>
          tableKey="allocation-period-rules"
          fillViewport={false}
          rowKey={(r) => r.rule.id}
          size="middle"
          loading={periodsQuery.isLoading || overviewQuery.isFetching}
          dataSource={overview?.items}
          columns={columns}
          pagination={false}
          locale={{
            emptyText: (
              <EmptyState description="Chưa có quy tắc phân bổ nào đang sử dụng. Chuyển sang tab Quy tắc để tạo quy tắc mới." />
            ),
          }}
        />
      )}

      {overview && overview.reversed.length > 0 && (
        <section className="miho-alloc-reversed-section">
          <h4 className="miho-alloc-section-heading">Lượt đã đảo</h4>
          <Table<AllocationRun>
            size="small"
            rowKey="id"
            columns={reversedColumns}
            dataSource={overview.reversed}
            pagination={false}
            scroll={{ x: 'max-content' }}
          />
        </section>
      )}

      <PreviewPopup
        open={previewRuleId != null}
        periodId={activePeriodId}
        ruleId={previewRuleId}
        canRun={canRun}
        onClose={() => setPreviewRuleId(null)}
        onConfirmed={invalidateAfterRun}
      />

      <RunDetailPopup
        open={viewRunId != null}
        runId={viewRunId}
        canRun={canRun}
        onClose={() => setViewRunId(null)}
        onRequestReverse={openReverse}
      />

      <CrudPopup
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        variant="confirm"
        width={520}
        title={`Chạy phân bổ kỳ ${overview?.period.code ?? ''}`}
        okText={`Chạy ${runnableItems.length} quy tắc`}
        onOk={() => batchRunMutation.mutate()}
        okDisabled={runnableItems.length === 0}
        confirmLoading={batchRunMutation.isPending}
      >
        <Typography.Paragraph className="miho-mb-3">
          Xác nhận chạy phân bổ cho <strong>{runnableItems.length}</strong> quy tắc sau:
        </Typography.Paragraph>

        <ul className="miho-alloc-batch-list">
          {runnableItems.map((item) => (
            <li key={item.rule.id} className="miho-alloc-batch-item">
              <span className="miho-alloc-batch-name">
                <strong>{item.rule.code}</strong> – {item.rule.name}
              </span>
              <span className="miho-alloc-batch-amount tabular-nums">{fmtNumber(item.pool_amount)}</span>
            </li>
          ))}
        </ul>

        {batchWarnings.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message="Cảnh báo trùng nguồn chi phí"
            description={
              <div className="miho-alloc-warning-list">
                {batchWarnings.map((w, idx) => (
                  <div key={`bw-${idx}`}>{w}</div>
                ))}
              </div>
            }
          />
        )}
      </CrudPopup>

      <CrudPopup
        open={reversing != null}
        onClose={() => setReversing(null)}
        variant="confirm"
        title="Đảo lượt phân bổ"
        okText="Xác nhận đảo"
        okDanger
        okDisabled={!reverseReason.trim()}
        confirmLoading={reverseMutation.isPending}
        onOk={() => reverseMutation.mutate()}
      >
        {reversing && (
          <>
            <Typography.Paragraph className="miho-mb-3">
              Đảo lượt phân bổ của quy tắc <strong>{reversing.label}</strong> trong kỳ{' '}
              <strong>{overview?.period.code}</strong> (số tiền{' '}
              <strong className="tabular-nums">{fmtNumber(reversing.run.pool_amount)}</strong>)? Sau khi đảo bạn có thể
              chạy lại phân bổ.
            </Typography.Paragraph>
            <Form layout="vertical">
              <Form.Item label="Lý do đảo" required>
                <Input.TextArea
                  rows={3}
                  maxLength={512}
                  showCount
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="Nhập lý do đảo phân bổ..."
                />
              </Form.Item>
            </Form>
          </>
        )}
      </CrudPopup>
    </div>
  );
}

/** Popup thêm / sửa quy tắc phân bổ. */
function RuleFormPopup({
  open,
  editing,
  expenseTree,
  departmentTree,
  productCatTree,
  channelOptions,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: AllocationRule | null;
  expenseTree: TreeNode[];
  departmentTree: TreeNode[];
  productCatTree: TreeNode[];
  channelOptions: { value: number; label: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<RuleFormValues>();
  const [isDirty, setIsDirty] = useState(false);

  const targetType = (Form.useWatch('target_type', form) as TargetType | undefined) ?? 'CHANNEL';

  useEffect(() => {
    if (!open) return;
    setIsDirty(false);
    if (editing) {
      form.setFieldsValue({
        code: editing.code,
        name: editing.name,
        target_type: editing.target_type,
        basis: editing.basis,
        category_ids: editing.category_ids,
        department_ids: editing.department_ids,
        target_ids: editing.target_ids,
        priority: editing.priority,
        is_active: editing.is_active,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({
        code: '',
        name: '',
        target_type: 'CHANNEL',
        basis: 'REVENUE',
        category_ids: [],
        department_ids: [],
        target_ids: [],
        priority: 0,
        is_active: true,
      });
    }
  }, [open, editing, form]);

  const saveMutation = useMutation({
    mutationFn: async (v: RuleFormValues) => {
      const body = {
        code: v.code.trim(),
        name: v.name.trim(),
        target_type: v.target_type,
        basis: v.basis,
        category_ids: v.category_ids ?? [],
        department_ids: v.department_ids ?? [],
        target_ids: v.target_ids ?? [],
        priority: Number(v.priority ?? 0),
        is_active: Boolean(v.is_active),
        ...(editing ? { version: editing.version } : {}),
      };
      if (editing) {
        return (await api.put<{ id: number }>(`/allocations/rules/${editing.id}`, body)).data;
      }
      return (await api.post<{ id: number }>('/allocations/rules', body)).data;
    },
    onSuccess: () => {
      message.success(editing ? 'Đã cập nhật quy tắc phân bổ' : 'Đã tạo quy tắc phân bổ');
      setIsDirty(false);
      onSaved();
      onClose();
    },
    onError: (e) => {
      const general = applyFormErrors(form, e);
      if (general) void message.error(general);
    },
  });

  const handleSubmit = () => {
    form
      .validateFields()
      .then((values) => {
        if ((values.category_ids?.length ?? 0) === 0 && (values.department_ids?.length ?? 0) === 0) {
          form.setFields([
            {
              name: 'category_ids',
              errors: ['Chọn ít nhất một danh mục chi phí hoặc bộ phận'],
            },
          ]);
          return;
        }
        saveMutation.mutate(values);
      })
      .catch(() => {
        void message.error('Vui lòng kiểm tra lại các trường bắt buộc');
      });
  };

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="compact"
      width={640}
      title={editing ? `Sửa quy tắc: ${editing.code}` : 'Thêm quy tắc phân bổ'}
      okText={editing ? 'Cập nhật' : 'Tạo quy tắc'}
      onOk={handleSubmit}
      confirmLoading={saveMutation.isPending}
      isDirty={isDirty}
    >
      <Form<RuleFormValues>
        form={form}
        layout="vertical"
        onValuesChange={() => setIsDirty(true)}
      >
        <FormSection title="Thông tin quy tắc" icon={<SlidersHorizontal size={16} />}>
          <Row gutter={12}>
            <Col xs={24} sm={9}>
              <Form.Item
                name="code"
                label="Mã quy tắc"
                rules={[
                  { required: true, whitespace: true, message: 'Nhập mã quy tắc' },
                  { max: 64, message: 'Tối đa 64 ký tự' },
                ]}
              >
                <Input placeholder="VD: MKT-KENH" maxLength={64} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={15}>
              <Form.Item
                name="name"
                label="Tên quy tắc"
                rules={[
                  { required: true, whitespace: true, message: 'Nhập tên quy tắc' },
                  { max: 255, message: 'Tối đa 255 ký tự' },
                ]}
              >
                <Input placeholder="VD: Phân bổ chi phí marketing theo kênh bán" maxLength={255} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                name="target_type"
                label="Đích phân bổ"
                rules={[{ required: true, message: 'Chọn đích phân bổ' }]}
              >
                <Select<TargetType>
                  options={TARGET_OPTIONS}
                  suffixIcon={SELECT_SUFFIX_ICON}
                  onChange={() => {
                    form.setFieldValue('target_ids', []);
                  }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="basis"
                label="Tiêu thức phân bổ"
                rules={[{ required: true, message: 'Chọn tiêu thức phân bổ' }]}
              >
                <Select<AllocationBasis> options={BASIS_OPTIONS} suffixIcon={SELECT_SUFFIX_ICON} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item name="priority" label="Ưu tiên" extra="Số nhỏ hiển thị trước">
                <InputNumber className="miho-full-width" precision={0} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <div className="miho-switch-row">
                <div>
                  <div className="miho-switch-row-label">Đang sử dụng</div>
                  <div className="miho-switch-row-desc">Tắt để ngừng hiện ở bảng chạy theo kỳ</div>
                </div>
                <Form.Item name="is_active" valuePropName="checked">
                  <Switch />
                </Form.Item>
              </div>
            </Col>
          </Row>
        </FormSection>

        <FormSection title="Nguồn chi phí & Phạm vi đích" icon={<Funnel size={16} />}>
          <Alert
            type="info"
            showIcon
            className="miho-mb-3"
            message="Chọn cả danh mục và bộ phận thì chỉ lấy chi phí khớp cả hai. Chọn mục cha là gồm mọi mục con."
          />

          {/* Dùng `multiple`, không dùng ô tích: ô tích gộp "đủ mọi mục con" thành mục cha, lấy thừa chi phí ghi thẳng vào cha. */}
          <Form.Item name="category_ids" label="Danh mục chi phí">
            <TreeSelect
              treeData={expenseTree}
              multiple
              allowClear
              showSearch
              treeNodeFilterProp="title"
              treeDefaultExpandAll
              maxTagCount="responsive"
              suffixIcon={SELECT_SUFFIX_ICON}
              placeholder="Chọn một hoặc nhiều danh mục chi phí (dạng cây)"
            />
          </Form.Item>

          <Form.Item name="department_ids" label="Bộ phận">
            <TreeSelect
              treeData={departmentTree}
              multiple
              allowClear
              showSearch
              treeNodeFilterProp="title"
              treeDefaultExpandAll
              maxTagCount="responsive"
              suffixIcon={SELECT_SUFFIX_ICON}
              placeholder="Chọn một hoặc nhiều bộ phận"
            />
          </Form.Item>

          <Form.Item
            name="target_ids"
            label={targetType === 'CHANNEL' ? 'Phạm vi kênh bán' : 'Phạm vi danh mục sản phẩm'}
            extra="Để trống để phân bổ cho tất cả đích có phát sinh bán hàng trong kỳ"
          >
            {targetType === 'CHANNEL' ? (
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="label"
                maxTagCount="responsive"
                suffixIcon={SELECT_SUFFIX_ICON}
                placeholder="Tất cả kênh bán"
                options={channelOptions}
              />
            ) : (
              <TreeSelect
                treeData={productCatTree}
                multiple
                allowClear
                showSearch
                treeNodeFilterProp="title"
                treeDefaultExpandAll
                maxTagCount="responsive"
                suffixIcon={SELECT_SUFFIX_ICON}
                placeholder="Tất cả danh mục sản phẩm"
              />
            )}
          </Form.Item>
        </FormSection>
      </Form>
    </CrudPopup>
  );
}

/** Tab 2: Quản lý quy tắc phân bổ. */
function RulesTab({
  rules,
  loading,
  error,
  canCreate,
  canUpdate,
  canDelete,
  onReload,
}: {
  rules: AllocationRule[];
  loading: boolean;
  error: unknown;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onReload: () => void;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [targetFilter, setTargetFilter] = useState<TargetType | undefined>();
  const [popupOpen, setPopupOpen] = useState(false);
  const [editing, setEditing] = useState<AllocationRule | null>(null);

  const { data: expenseCats } = useOptions('expense-categories', WITH_INACTIVE);
  const { data: departments } = useOptions('departments', WITH_INACTIVE);
  const { data: channels } = useOptions('sales-channels', WITH_INACTIVE);
  const { data: productCats } = useOptions('product-categories', WITH_INACTIVE);

  const expenseTree = useMemo(() => buildTreeData(expenseCats), [expenseCats]);
  const departmentTree = useMemo(() => buildTreeData(departments), [departments]);
  const productCatTree = useMemo(() => buildTreeData(productCats), [productCats]);
  const channelOptions = useMemo(
    () => (channels ?? []).map((c) => ({ value: c.id, label: c.name ? `${c.code} - ${c.name}` : c.code })),
    [channels],
  );

  const expenseMap = useMemo(() => optionNameMap(expenseCats), [expenseCats]);
  const departmentMap = useMemo(() => optionNameMap(departments), [departments]);
  const channelMap = useMemo(() => optionNameMap(channels), [channels]);
  const productCatMap = useMemo(() => optionNameMap(productCats), [productCats]);

  const invalidateAll = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['allocation-rules'] });
    qc.invalidateQueries({ queryKey: ['allocation-period'] });
  }, [qc]);

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/allocations/rules/${id}`),
    onSuccess: () => {
      message.success('Đã xoá quy tắc phân bổ');
      invalidateAll();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const filteredRules = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return rules.filter((r) => {
      if (targetFilter && r.target_type !== targetFilter) return false;
      if (!q) return true;
      return r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q);
    });
  }, [rules, deferredSearch, targetFilter]);

  const openCreate = useCallback(() => {
    setEditing(null);
    setPopupOpen(true);
  }, []);

  const openEdit = useCallback((rule: AllocationRule) => {
    setEditing(rule);
    setPopupOpen(true);
  }, []);

  const columns = useMemo<ColumnsType<AllocationRule>>(
    () => [
      {
        title: 'Ưu tiên',
        dataIndex: 'priority',
        key: 'priority',
        width: 84,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{v}</span>,
      },
      {
        title: 'Mã',
        dataIndex: 'code',
        key: 'code',
        width: 112,
        fixed: 'left',
      },
      {
        title: 'Tên quy tắc',
        dataIndex: 'name',
        key: 'name',
        width: 220,
        fixed: 'left',
      },
      {
        title: 'Đích',
        dataIndex: 'target_type',
        key: 'target_type',
        width: 136,
        render: (v: TargetType) => TARGET_LABEL[v],
      },
      {
        title: 'Tiêu thức',
        dataIndex: 'basis',
        key: 'basis',
        width: 156,
        render: (v: AllocationBasis) => BASIS_LABEL[v],
      },
      {
        title: 'Nguồn chi phí',
        key: 'sources',
        width: 240,
        render: (_, r) => (
          <div className="miho-alloc-rule-tags">
            {r.category_ids.map((id) => (
              <Tag key={`cat-${id}`}>{expenseMap.get(id) ?? `DM #${id}`}</Tag>
            ))}
            {r.department_ids.map((id) => (
              <Tag key={`dept-${id}`} color="blue">
                {departmentMap.get(id) ?? `BP #${id}`}
              </Tag>
            ))}
          </div>
        ),
      },
      {
        title: 'Phạm vi đích',
        key: 'target_ids',
        width: 200,
        render: (_, r) => {
          if (r.target_ids.length === 0) return <span className="miho-text-muted">Tất cả</span>;
          const map = r.target_type === 'CHANNEL' ? channelMap : productCatMap;
          return (
            <div className="miho-alloc-rule-tags">
              {r.target_ids.map((id) => (
                <Tag key={`tgt-${id}`}>{map.get(id) ?? `#${id}`}</Tag>
              ))}
            </div>
          );
        },
      },
      {
        title: 'Trạng thái',
        dataIndex: 'is_active',
        key: 'is_active',
        width: 128,
        render: (v: boolean) => <ActiveTag active={v} />,
      },
      {
        title: 'Lượt chạy',
        dataIndex: 'run_count',
        key: 'run_count',
        width: 96,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Thao tác',
        key: 'actions',
        width: 120,
        fixed: 'right',
        render: (_, r) => (
          <Space size={8}>
            {canUpdate && (
              <Tooltip title="Sửa quy tắc">
                <Button
                  size="small"
                  icon={<PencilSimple />}
                  aria-label={`Sửa quy tắc ${r.code}`}
                  onClick={() => openEdit(r)}
                />
              </Tooltip>
            )}
            {canDelete && r.run_count === 0 && (
              <Popconfirm
                title={`Xoá quy tắc "${r.code}"?`}
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={() => deleteMutation.mutate(r.id)}
              >
                <Tooltip title="Xoá quy tắc">
                  <Button
                    size="small"
                    danger
                    icon={<Trash />}
                    aria-label={`Xoá quy tắc ${r.code}`}
                    loading={deleteMutation.isPending && deleteMutation.variables === r.id}
                  />
                </Tooltip>
              </Popconfirm>
            )}
          </Space>
        ),
      },
    ],
    [
      expenseMap,
      departmentMap,
      channelMap,
      productCatMap,
      canUpdate,
      canDelete,
      openEdit,
      deleteMutation,
    ],
  );

  return (
    <div>
      <FilterBar
        search={search}
        onSearch={setSearch}
        placeholder="Tìm theo mã, tên quy tắc..."
        onReload={onReload}
        onReset={() => {
          setSearch('');
          setTargetFilter(undefined);
        }}
        extra={
          canCreate ? (
            <Button type="primary" icon={<Plus />} onClick={openCreate}>
              Thêm quy tắc
            </Button>
          ) : null
        }
      >
        <Select<TargetType>
          allowClear
          className="miho-w-180"
          placeholder="Tất cả đích"
          value={targetFilter}
          options={TARGET_OPTIONS}
          onChange={(v) => setTargetFilter(v)}
          aria-label="Lọc theo đích phân bổ"
        />
      </FilterBar>

      <ReportErrorAlert error={error} onRetry={onReload} />

      <DataTable<AllocationRule>
        tableKey="allocation-rules"
        fillViewport={false}
        rowKey="id"
        size="middle"
        loading={loading}
        dataSource={filteredRules}
        columns={columns}
        pagination={false}
        locale={{
          emptyText: (
            <EmptyState
              description="Chưa có quy tắc phân bổ nào"
              actionLabel={canCreate ? 'Thêm quy tắc' : undefined}
              onAction={canCreate ? openCreate : undefined}
            />
          ),
        }}
      />

      <RuleFormPopup
        open={popupOpen}
        editing={editing}
        expenseTree={expenseTree}
        departmentTree={departmentTree}
        productCatTree={productCatTree}
        channelOptions={channelOptions}
        onClose={() => setPopupOpen(false)}
        onSaved={invalidateAll}
      />
    </div>
  );
}

/** Tab 3: Báo cáo lãi lỗ sau phân bổ theo Kênh bán / Sản phẩm. */
function ProfitReportTab({ canExport }: { canExport: boolean }) {
  const [targetType, setTargetType] = useState<TargetType>('CHANNEL');
  const [fromMonth, setFromMonth] = useState<Dayjs>(() => dayjs().startOf('month'));
  const [toMonth, setToMonth] = useState<Dayjs>(() => dayjs().startOf('month'));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE);

  const from = fromMonth.format('YYYY-MM');
  const to = toMonth.format('YYYY-MM');

  const filterParams = useMemo(
    () => ({ from, to, target_type: targetType }),
    [from, to, targetType],
  );

  const queryParams = useMemo(
    () => ({ ...filterParams, page, page_size: pageSize }),
    [filterParams, page, pageSize],
  );

  const query = useQuery({
    queryKey: ['allocation-report', queryParams],
    staleTime: 0,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<AllocationReportResponse>('/allocations/report', {
        params: cleanReportParams(queryParams),
        signal,
      })).data,
  });

  const handleFromChange = useCallback(
    (val: Dayjs | null) => {
      if (!val) return;
      const next = val.startOf('month');
      setFromMonth(next);
      if (next.isAfter(toMonth, 'month')) {
        setToMonth(next);
      }
      setPage(1);
    },
    [toMonth],
  );

  const handleToChange = useCallback(
    (val: Dayjs | null) => {
      if (!val) return;
      const next = val.startOf('month');
      setToMonth(next);
      if (next.isBefore(fromMonth, 'month')) {
        setFromMonth(next);
      }
      setPage(1);
    },
    [fromMonth],
  );

  const handleReset = useCallback(() => {
    const now = dayjs().startOf('month');
    setTargetType('CHANNEL');
    setFromMonth(now);
    setToMonth(now);
    setPage(1);
  }, []);

  const isChannel = targetType === 'CHANNEL';

  const columns = useMemo<ColumnsType<AllocationProfitRow>>(() => {
    const cols: ColumnsType<AllocationProfitRow> = [
      {
        title: 'Mã',
        dataIndex: 'code',
        key: 'code',
        width: 120,
        fixed: 'left',
        render: (v: string | null) => fmtText(v),
      },
      {
        title: isChannel ? 'Kênh bán' : 'Sản phẩm',
        dataIndex: 'name',
        key: 'name',
        width: 220,
        fixed: 'left',
      },
      {
        title: 'SL thuần',
        dataIndex: 'net_qty',
        key: 'net_qty',
        width: 104,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Doanh thu thuần',
        dataIndex: 'net_revenue',
        key: 'net_revenue',
        width: 148,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Giá vốn',
        dataIndex: 'cogs',
        key: 'cogs',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Lãi gộp',
        dataIndex: 'gross_profit',
        key: 'gross_profit',
        width: 140,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
    ];

    if (isChannel) {
      cols.push(
        {
          title: 'Phí ship thu khách',
          dataIndex: 'shipping_revenue',
          key: 'shipping_revenue',
          width: 148,
          align: 'right',
          render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
        },
        {
          title: 'Chi phí đơn hàng',
          dataIndex: 'order_costs',
          key: 'order_costs',
          width: 148,
          align: 'right',
          render: (v: string | null) => <span className="tabular-nums">{fmtCell(v)}</span>,
        },
      );
    }

    cols.push(
      {
        title: 'Chi phí phân bổ',
        dataIndex: 'allocated',
        key: 'allocated',
        width: 148,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtCell(v)}</span>,
      },
      {
        title: 'Lãi sau phân bổ',
        dataIndex: 'profit',
        key: 'profit',
        width: 152,
        align: 'right',
        render: (v: string) => fmtSignedCell(v),
      },
      {
        title: 'Biên lãi (%)',
        dataIndex: 'margin',
        key: 'margin',
        width: 116,
        align: 'right',
        render: (v: string | null) => fmtSignedCell(v, '%'),
      },
    );

    return cols;
  }, [isChannel]);

  const totals = useMemo<TotalRow[] | undefined>(() => {
    const t = query.data?.totals;
    if (!t || !query.data?.page.total) return undefined;
    const values: Record<string, ReactNode> = {
      net_qty: fmtCell(t.net_qty),
      net_revenue: fmtSignedCell(t.net_revenue),
      cogs: fmtCell(t.cogs),
      gross_profit: fmtSignedCell(t.gross_profit),
      allocated: fmtCell(t.allocated),
      profit: fmtSignedCell(t.profit),
      margin: fmtSignedCell(t.margin, '%'),
    };
    if (isChannel) {
      values.shipping_revenue = fmtCell(t.shipping_revenue);
      values.order_costs = fmtCell(t.order_costs);
    }
    return [{ label: 'Tổng cộng', values }];
  }, [query.data, isChannel]);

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

  const summary = query.data?.summary;
  const unallocatedNegative = summary != null && Number(summary.unallocated) < 0;

  return (
    <div>
      <FilterBar
        hideSearch
        onReload={() => query.refetch()}
        onReset={handleReset}
        extra={
          <ReportExportButton
            url="/allocations/report/export"
            params={filterParams}
            fallbackFilename={`${isChannel ? 'lai-lo-theo-kenh' : 'lai-lo-theo-san-pham'}-${from}-${to}.xlsx`}
            allowed={canExport}
            disabled={query.isFetching && !query.data}
          />
        }
      >
        <Segmented<TargetType>
          value={targetType}
          options={REPORT_TARGET_OPTIONS}
          onChange={(v) => {
            setTargetType(v);
            setPage(1);
          }}
        />
        <div className="miho-alloc-month-pair">
          <DatePicker
            picker="month"
            format="MM/YYYY"
            allowClear={false}
            className="miho-alloc-month-picker"
            suffixIcon={DATE_SUFFIX_ICON}
            value={fromMonth}
            onChange={handleFromChange}
            aria-label="Từ tháng"
          />
          <span className="miho-text-muted">đến</span>
          <DatePicker
            picker="month"
            format="MM/YYYY"
            allowClear={false}
            className="miho-alloc-month-picker"
            suffixIcon={DATE_SUFFIX_ICON}
            value={toMonth}
            onChange={handleToChange}
            aria-label="Đến tháng"
          />
        </div>
      </FilterBar>

      {!isChannel && (
        <ReportNote>
          Phí ship và chi phí đơn hàng gắn theo đơn nên không chia cho từng sản phẩm; chọn Kênh bán để xem đủ.
        </ReportNote>
      )}

      <ReportErrorAlert error={query.error} onRetry={() => query.refetch()} />

      {query.isLoading && !summary ? (
        <Skeleton active paragraph={{ rows: 2 }} className="miho-mb-4" />
      ) : summary ? (
        <>
          {unallocatedNegative && (
            <Alert
              type="warning"
              showIcon
              className="miho-mb-3"
              message="Đã phân bổ nhiều hơn chi phí thực tế: có quy tắc trùng nguồn hoặc cần chạy lại"
            />
          )}

          <div className="miho-alloc-summary-grid">
            <div className="miho-report-stat-card miho-report-stat-card--lead">
              <span className="miho-report-stat-label">Tổng chi phí 641 / 642</span>
              <span className="miho-report-stat-value tabular-nums">{fmtCell(summary.total_expense)}</span>
            </div>
            <div className="miho-report-stat-card">
              <span className="miho-report-stat-label">Chi phí đơn hàng</span>
              <span className="miho-report-stat-value tabular-nums">{fmtCell(summary.order_costs)}</span>
            </div>
            <div className="miho-report-stat-card">
              <span className="miho-report-stat-label">Đã phân bổ</span>
              <span className="miho-report-stat-value tabular-nums">{fmtCell(summary.allocated)}</span>
            </div>
            <div
              className={
                unallocatedNegative
                  ? 'miho-report-stat-card miho-report-stat-card--overdue'
                  : 'miho-report-stat-card'
              }
            >
              <span className="miho-report-stat-label">Chưa phân bổ</span>
              <span
                className={
                  unallocatedNegative
                    ? 'miho-report-stat-value miho-report-stat-value--danger tabular-nums'
                    : 'miho-report-stat-value tabular-nums'
                }
              >
                {fmtCell(summary.unallocated)}
              </span>
            </div>
          </div>
        </>
      ) : null}

      <DataTable<AllocationProfitRow>
        key={targetType}
        tableKey={isChannel ? 'allocation-report-channel' : 'allocation-report-product'}
        fillViewport={false}
        rowKey="key"
        size="middle"
        loading={query.isFetching}
        dataSource={query.data?.page.items}
        columns={columns}
        totals={totals}
        pagination={pagination}
        locale={{ emptyText: <EmptyState description="Không có dữ liệu lãi lỗ trong khoảng tháng đã chọn" /> }}
      />
    </div>
  );
}

/** Phân bổ chi phí quản trị: chạy theo kỳ, cấu hình quy tắc và xem lãi lỗ sau phân bổ. */
export default function AllocationsPage() {
  const { can } = useAuth();

  const canView = can('expense.allocation.view');
  const canCreate = can('expense.allocation.create');
  const canUpdate = can('expense.allocation.update');
  const canDelete = can('expense.allocation.delete');
  const canRun = can('expense.allocation.run');
  const canViewReport = can('report.profit.view') && can('sales.order.view_cost');
  const canExportReport = can('report.profit.export') && can('sales.order.view_cost');

  const [activeTab, setActiveTab] = useState('period');

  const rulesQuery = useQuery({
    queryKey: ['allocation-rules'],
    enabled: canView,
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: AllocationRule[] }>('/allocations/rules', { signal })).data.items,
  });

  const rules = rulesQuery.data ?? [];
  const rulesById = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);

  if (!canView) {
    return (
      <Card title="Phân bổ chi phí quản trị">
        <EmptyState description="Bạn chưa được cấp quyền xem phân bổ chi phí. Liên hệ quản trị viên để được cấp quyền." />
      </Card>
    );
  }

  const tabItems = [
    {
      key: 'period',
      label: (
        <Space size={8}>
          <CalendarBlank size={16} aria-hidden="true" />
          <span>Theo kỳ</span>
        </Space>
      ),
      children: <PeriodTab canView={canView} canRun={canRun} rulesById={rulesById} />,
    },
    {
      key: 'rules',
      label: (
        <Space size={8}>
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>Quy tắc</span>
        </Space>
      ),
      children: (
        <RulesTab
          rules={rules}
          loading={rulesQuery.isFetching}
          error={rulesQuery.error}
          canCreate={canCreate}
          canUpdate={canUpdate}
          canDelete={canDelete}
          onReload={() => void rulesQuery.refetch()}
        />
      ),
    },
    ...(canViewReport
      ? [
          {
            key: 'report',
            label: (
              <Space size={8}>
                <ChartLineUp size={16} aria-hidden="true" />
                <span>Lãi lỗ sau phân bổ</span>
              </Space>
            ),
            children: <ProfitReportTab canExport={canExportReport} />,
          },
        ]
      : []),
  ];

  return (
    <Card title="Phân bổ chi phí quản trị">
      <ReportNote>Phân bổ chỉ phục vụ báo cáo quản trị, không sinh bút toán.</ReportNote>
      <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} destroyOnHidden />
    </Card>
  );
}
