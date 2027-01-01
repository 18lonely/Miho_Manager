import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Alert, App, Button, Card, Segmented, type TablePaginationConfig } from 'antd';
import { FileXls, Info } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf, type Problem } from '@/api/client';
import type { Paged } from '@/api/hooks';
import { fmtNumber } from '@/components/common';
import EmptyState from '@/components/ui/EmptyState';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';

type NumStr = string | number;

/** Cấu trúc phản hồi chuẩn của 5 màn báo cáo phân trang ở máy chủ. */
export interface ReportPageResponse<TRow, TTotal = TRow> {
  page: Paged<TRow>;
  totals: TTotal;
}

const REPORT_PAGE_SIZE_OPTIONS = ['20', '50', '100', '200'];
export const DEFAULT_REPORT_PAGE_SIZE = 50;

const DASH = '—';

function defaultReportRange(): [Dayjs, Dayjs] {
  return [dayjs().startOf('month'), dayjs()];
}

function getReportDatePresets(): { label: string; value: [Dayjs, Dayjs] }[] {
  const today = dayjs();
  return [
    { label: 'Hôm nay', value: [today, today] },
    { label: 'Tuần này', value: [today.startOf('week'), today] },
    { label: 'Tháng này', value: [today.startOf('month'), today] },
    {
      label: 'Tháng trước',
      value: [today.subtract(1, 'month').startOf('month'), today.subtract(1, 'month').endOf('month')],
    },
    { label: 'Quý này', value: [today.startOf('month').subtract(today.month() % 3, 'month'), today] },
    { label: 'Năm nay', value: [today.startOf('year'), today] },
  ];
}

const QUICK_PERIODS: { label: string; value: string; range: () => [Dayjs, Dayjs] }[] = [
  { label: '7 ngày', value: '7d', range: () => [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '30 ngày', value: '30d', range: () => [dayjs().subtract(29, 'day'), dayjs()] },
  { label: 'Tháng này', value: 'month', range: () => [dayjs().startOf('month'), dayjs()] },
  {
    label: 'Quý này',
    value: 'quarter',
    range: () => [dayjs().startOf('month').subtract(dayjs().month() % 3, 'month'), dayjs()],
  },
];

/** State kỳ báo cáo mặc định (đầu tháng này đến hôm nay) kèm chọn nhanh giống Tổng quan. */
export function useReportPeriod(onChangePeriod?: () => void) {
  const [range, setRangeState] = useState<[Dayjs, Dayjs]>(defaultReportRange);
  const [quickPeriod, setQuickPeriod] = useState<string>('month');

  const setRange = useCallback(
    (next: [Dayjs, Dayjs]) => {
      setQuickPeriod('');
      setRangeState(next);
      onChangePeriod?.();
    },
    [onChangePeriod],
  );

  const selectQuick = useCallback(
    (key: string) => {
      const found = QUICK_PERIODS.find((p) => p.value === key);
      if (!found) return;
      setQuickPeriod(key);
      setRangeState(found.range());
      onChangePeriod?.();
    },
    [onChangePeriod],
  );

  const resetPeriod = useCallback(() => {
    setQuickPeriod('month');
    setRangeState(defaultReportRange());
    onChangePeriod?.();
  }, [onChangePeriod]);

  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');

  return { range, from, to, quickPeriod, setRange, selectQuick, resetPeriod };
}

/** Bộ chọn kỳ báo cáo dùng chung: mốc chọn nhanh + ResponsiveRangePicker có presets. */
export function ReportPeriodPicker({
  range,
  quickPeriod,
  onRangeChange,
  onQuickChange,
}: {
  range: [Dayjs, Dayjs];
  quickPeriod: string;
  onRangeChange: (next: [Dayjs, Dayjs]) => void;
  onQuickChange: (key: string) => void;
}) {
  const presets = useMemo(() => getReportDatePresets(), []);
  return (
    <>
      <div className="miho-report-quick-period">
        <Segmented
          size="middle"
          value={quickPeriod}
          options={QUICK_PERIODS.map((p) => ({ label: p.label, value: p.value }))}
          onChange={(val) => onQuickChange(String(val))}
        />
      </div>
      <ResponsiveRangePicker value={range} presets={presets} onChange={onRangeChange} />
    </>
  );
}

/** Loại bỏ tham số rỗng / undefined / null trước khi gửi lên API hoặc export Excel. */
export function cleanReportParams(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
}

/**
 * Đọc lỗi RFC 7807 khi gọi API với `responseType: 'blob'`:
 * thân phản hồi lỗi là `Blob` (JSON hoặc text) nên cần đọc ra chuỗi trước khi parse.
 */
async function readBlobProblem(err: unknown): Promise<Problem> {
  const axiosErr = err as AxiosError<unknown>;
  const data = axiosErr?.response?.data;
  const status = axiosErr?.response?.status ?? 0;

  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text) as Partial<Problem>;
      if (parsed && typeof parsed === 'object' && typeof parsed.title === 'string' && parsed.title.trim()) {
        return {
          title: parsed.title,
          status: typeof parsed.status === 'number' ? parsed.status : status,
          code: typeof parsed.code === 'string' ? parsed.code : status === 429 ? 'TOO_MANY_REQUESTS' : 'ERROR',
          errors: parsed.errors,
        };
      }
    } catch {
      // Không phải JSON hợp lệ -> rơi xuống xử lý mặc định theo mã trạng thái
    }
  }

  if (status === 429) {
    return {
      title: 'Bạn xuất Excel quá nhanh (tối đa 10 lần / phút), vui lòng thử lại sau ít phút.',
      status: 429,
      code: 'TOO_MANY_REQUESTS',
    };
  }

  return problemOf(err);
}

/** Trích tên file từ header `Content-Disposition` (vd `attachment; filename="bao-cao.xlsx"`). */
function parseFilename(disposition?: string): string | null {
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() || null;
}

/**
 * Nút "Xuất Excel" dùng chung cho 5 màn báo cáo.
 * Chỉ render khi `allowed = true`; gọi `/export` cùng bộ lọc với `responseType: 'blob'`.
 */
export function ReportExportButton({
  url,
  params,
  fallbackFilename,
  allowed,
  disabled,
}: {
  url: string;
  params: Record<string, unknown>;
  fallbackFilename: string;
  allowed: boolean;
  disabled?: boolean;
}) {
  const { message } = App.useApp();

  const exporter = useMutation({
    mutationFn: async () => {
      const res = await api.get<Blob>(url, {
        params: cleanReportParams(params),
        responseType: 'blob',
        timeout: 120_000,
      });
      const filename = parseFilename(res.headers['content-disposition']) ?? fallbackFilename;
      const blobUrl = URL.createObjectURL(res.data);
      try {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    },
    onError: async (e) => {
      const p = await readBlobProblem(e);
      const firstFieldErr = p.errors ? Object.values(p.errors)[0]?.[0] : undefined;
      message.error(firstFieldErr ?? p.title);
    },
  });

  if (!allowed) return null;

  return (
    <Button
      icon={<FileXls />}
      loading={exporter.isPending}
      disabled={disabled}
      onClick={() => exporter.mutate()}
    >
      Xuất Excel
    </Button>
  );
}

/** Khối thông báo lỗi truy vấn báo cáo, đọc thông điệp bằng `problemOf`. */
export function ReportErrorAlert({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  if (!error) return null;
  const p = problemOf(error);
  const details = p.errors ? Object.values(p.errors).flat().join('; ') : undefined;
  return (
    <Alert
      type="error"
      showIcon
      className="miho-report-error"
      message={p.title}
      description={details || undefined}
      action={
        onRetry && (
          <Button size="small" onClick={onRetry}>
            Thử lại
          </Button>
        )
      }
    />
  );
}

/** Chú thích nghiệp vụ nhất quán trên các màn báo cáo. */
export function ReportNote({ children }: { children: ReactNode }) {
  return (
    <div className="miho-report-note" role="note">
      <Info size={16} weight="regular" className="miho-report-note-icon" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** Màn hình thông báo khi người dùng chưa có quyền xem báo cáo. */
export function ReportNoAccess({ title, description }: { title: string; description: string }) {
  return (
    <Card title={title}>
      <EmptyState description={description} />
    </Card>
  );
}

/** Định dạng chuỗi văn bản: `null` hoặc chuỗi rỗng hiện "—". */
export function fmtText(v?: string | null): string {
  return v == null || v === '' ? DASH : v;
}

/** Định dạng số lượng / số tiền từ chuỗi API: `null` hiện "—" (không hiện 0). */
export function fmtCell(v?: NumStr | null): string {
  return v == null || v === '' ? DASH : fmtNumber(v);
}

/** Định dạng phần trăm từ chuỗi API: `null` hiện "—". */
export function fmtPercentCell(v?: NumStr | null): string {
  return v == null || v === '' ? DASH : `${fmtNumber(v)}%`;
}

/** Định dạng ngày YYYY-MM-DD sang dd/MM/yyyy; `null` hiện "—". */
export function fmtDateCell(v?: string | null): string {
  return v ? dayjs(v).format('DD/MM/YYYY') : DASH;
}

/** Định dạng số có thể âm (doanh thu thuần, lãi gộp, chi phí, số dư cuối công nợ…): số âm tô màu cảnh báo. */
export function fmtSignedCell(v?: NumStr | null, suffix = ''): ReactNode {
  if (v == null || v === '') return DASH;
  const formatted = `${fmtNumber(v)}${suffix}`;
  const isNeg = Number(v) < 0;
  return (
    <span className={isNeg ? 'miho-text-danger tabular-nums' : 'tabular-nums'}>
      {formatted}
    </span>
  );
}

/** Thẻ số tổng dùng chung cho các màn báo cáo. */
export function ReportStatCard({
  label,
  value,
  sub,
  tone,
  valueTone,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'lead' | 'overdue';
  valueTone?: 'danger' | 'success';
}) {
  const cardClass =
    tone === 'lead'
      ? 'miho-report-stat-card miho-report-stat-card--lead'
      : tone === 'overdue'
        ? 'miho-report-stat-card miho-report-stat-card--overdue'
        : 'miho-report-stat-card';
  const valClass =
    valueTone === 'danger'
      ? 'miho-report-stat-value miho-report-stat-value--danger tabular-nums'
      : valueTone === 'success'
        ? 'miho-report-stat-value miho-report-stat-value--success tabular-nums'
        : 'miho-report-stat-value tabular-nums';

  return (
    <div className={cardClass}>
      <span className="miho-report-stat-label">{label}</span>
      <span className={valClass}>{value}</span>
      {sub != null && <span className="miho-report-stat-sub">{sub}</span>}
    </div>
  );
}

/** Tạo cấu hình phân trang phía máy chủ chuẩn cho `DataTable` của các màn báo cáo. */
export function buildReportPagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total?: number;
  onChange: (nextPage: number, nextPageSize: number) => void;
}): TablePaginationConfig {
  return {
    current: page,
    pageSize,
    total: total ?? 0,
    showSizeChanger: true,
    pageSizeOptions: REPORT_PAGE_SIZE_OPTIONS,
    onChange,
  };
}

/** Helper gọn cho phần extra của Card báo cáo. */
export function ReportHeaderExtra({ children }: { children: ReactNode }) {
  return <div className="miho-report-header-controls">{children}</div>;
}
