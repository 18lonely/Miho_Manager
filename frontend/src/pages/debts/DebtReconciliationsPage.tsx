import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CheckCircle,
  FileText,
  NotePencil,
  PaperPlaneTilt,
  Plus,
  Printer,
  Scales,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useCompany, type CompanyInfo, type Paged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import AttachmentsPanel from '@/components/AttachmentsPanel';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, fmtNumber, useOpenParam } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { DOC_LABEL } from '@/pages/debts/DebtsPage';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type ReconSide = 'AR' | 'AP';
type ReconStatus = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'DISPUTED';

interface ReconRow {
  id: number;
  code: string;
  side: ReconSide;
  partner_id: number;
  partner_code: string;
  partner_name: string;
  from_date: string;
  to_date: string;
  opening_balance: string;
  increase_amount: string;
  decrease_amount: string;
  closing_balance: string;
  partner_balance: string | null;
  status: ReconStatus;
  sent_at: string | null;
  confirmed_at: string | null;
  created_by_name: string | null;
  created_at: string;
}

interface ReconLine {
  doc_type: string;
  doc_code: string;
  doc_date: string;
  description: string | null;
  increase: string;
  decrease: string;
  balance: string;
}

interface ReconDetail extends ReconRow {
  partner_tax_code: string | null;
  partner_address: string | null;
  partner_phone: string | null;
  note: string | null;
  response_note: string | null;
  version: number;
  lines: ReconLine[];
  changed: boolean;
  current_closing: string;
  closing_in_words: string;
}

const SIDE_META: Record<ReconSide, { short: string; full: string; color: string }> = {
  AR: { short: 'Phải thu', full: 'Công nợ phải thu', color: 'blue' },
  AP: { short: 'Phải trả', full: 'Công nợ phải trả', color: 'purple' },
};

const STATUS_META: Record<ReconStatus, { label: string; color?: string }> = {
  DRAFT: { label: 'Nháp' },
  SENT: { label: 'Đã gửi', color: 'processing' },
  CONFIRMED: { label: 'Đã xác nhận', color: 'green' },
  DISPUTED: { label: 'Có chênh lệch', color: 'orange' },
};

const STATUS_OPTIONS = (Object.keys(STATUS_META) as ReconStatus[]).map((k) => ({
  value: k,
  label: STATUS_META[k].label,
}));

const fmtDate = (d: string | null | undefined) => (d ? dayjs(d).format('DD/MM/YYYY') : '—');

function fmtSignedDiff(diff: number): string {
  if (diff > 0) return `+${fmtNumber(diff)}`;
  return fmtNumber(diff);
}

/** Mặc định khoảng ngày lập biên bản: trọn tháng trước. */
function defaultPrevMonthRange(): [Dayjs, Dayjs] {
  const prev = dayjs().subtract(1, 'month');
  return [prev.startOf('month'), prev.endOf('month')];
}

function getQuickRanges(): { key: string; label: string; value: [Dayjs, Dayjs] }[] {
  const today = dayjs();
  const prev = today.subtract(1, 'month');
  return [
    { key: 'this_month', label: 'Tháng này', value: [today.startOf('month'), today] },
    { key: 'prev_month', label: 'Tháng trước', value: [prev.startOf('month'), prev.endOf('month')] },
    {
      key: 'this_quarter',
      label: 'Quý này',
      value: [today.startOf('month').subtract(today.month() % 3, 'month'), today],
    },
    { key: 'this_year', label: 'Năm nay', value: [today.startOf('year'), today] },
  ];
}

const disableAfterToday = (d: Dayjs) => d.isAfter(dayjs(), 'day');

function formatSignedInt(v?: string | number): string {
  if (v === undefined || v === null || v === '') return '';
  const raw = String(v).trim();
  if (raw === '-') return '-';
  const neg = raw.startsWith('-');
  const digits = raw.replace(/\D/g, '');
  if (!digits) return neg ? '-' : '';
  const formatted = Number(digits).toLocaleString('vi-VN');
  return neg ? `-${formatted}` : formatted;
}

function parseSignedInt(v?: string): string {
  if (!v) return '';
  const trimmed = v.trim();
  const neg = trimmed.startsWith('-');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return neg ? '-' : '';
  return neg ? `-${digits}` : digits;
}

function escHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  }[c]!));
}

function conclusionText(detail: ReconDetail): string {
  const closing = Number(detail.closing_balance);
  const absFormatted = fmtNumber(Math.abs(closing));
  const words = detail.closing_in_words ? ` (Bằng chữ: ${detail.closing_in_words})` : '';
  if (closing === 0) {
    return `Tính đến hết ngày ${fmtDate(detail.to_date)}, hai bên không còn nợ nhau.`;
  }
  const bOwesA = (detail.side === 'AR' && closing > 0) || (detail.side === 'AP' && closing < 0);
  const relation = bOwesA ? 'Bên B còn nợ Bên A' : 'Bên A còn nợ Bên B';
  return `Tính đến hết ngày ${fmtDate(detail.to_date)}, ${relation} số tiền là: ${absFormatted} đồng${words}.`;
}

/** In mẫu A4 Biên bản đối chiếu công nợ qua hộp thoại in trình duyệt. */
function printReconciliation(detail: ReconDetail, company?: CompanyInfo): boolean {
  const n = (v: string | number) => escHtml(fmtNumber(v));
  const isDraft = detail.status === 'DRAFT';

  const lineRows = detail.lines.length > 0
    ? detail.lines
      .map((l) => `<tr>
          <td class="c">${escHtml(fmtDate(l.doc_date))}</td>
          <td>${escHtml(l.doc_code)}</td>
          <td>${escHtml(l.description ?? (DOC_LABEL[l.doc_type] ?? l.doc_type))}</td>
          <td class="r">${Number(l.increase) !== 0 ? n(l.increase) : ''}</td>
          <td class="r">${Number(l.decrease) !== 0 ? n(l.decrease) : ''}</td>
          <td class="r">${n(l.balance)}</td>
        </tr>`)
      .join('')
    : `<tr><td colspan="6" class="c muted">Không có phát sinh trong kỳ đối chiếu</td></tr>`;

  const companyName = company?.name?.trim() || 'Đơn vị';
  const sideTitle = detail.side === 'AR' ? 'Công nợ phải thu' : 'Công nợ phải trả';

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>${escHtml(detail.code)} - Biên bản đối chiếu công nợ</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Times New Roman', Times, serif;
      font-size: 13px;
      line-height: 1.45;
      color: #111;
      margin: 0;
      padding: 16px 20px;
      position: relative;
    }
    .watermark {
      position: fixed;
      top: 44%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-30deg);
      font-size: 72px;
      font-weight: 700;
      color: rgba(180, 0, 0, 0.12);
      letter-spacing: 6px;
      pointer-events: none;
      z-index: 0;
      white-space: nowrap;
    }
    .sheet { position: relative; z-index: 1; }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 12px;
    }
    .company { max-width: 72%; }
    .company-name { font-weight: 700; font-size: 14px; text-transform: uppercase; }
    .draft-badge {
      border: 2px solid #b91c1c;
      color: #b91c1c;
      font-weight: 700;
      font-size: 13px;
      padding: 4px 10px;
      letter-spacing: 1px;
      white-space: nowrap;
    }
    h1 {
      text-align: center;
      font-size: 19px;
      margin: 8px 0 4px;
      letter-spacing: 0.4px;
    }
    .sub { text-align: center; margin: 2px 0; }
    .parties {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin: 14px 0 12px;
    }
    .party {
      border: 1px solid #999;
      padding: 8px 10px;
    }
    .party-title {
      font-weight: 700;
      margin-bottom: 4px;
      text-transform: uppercase;
      font-size: 12.5px;
    }
    .party-row { margin: 2px 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 8px;
      font-size: 12.5px;
    }
    th, td {
      border: 1px solid #666;
      padding: 5px 6px;
      vertical-align: top;
    }
    th {
      background: #f2f2f2;
      text-align: center;
      font-weight: 700;
    }
    .c { text-align: center; }
    .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .b { font-weight: 700; }
    .muted { color: #555; font-style: italic; }
    .conclusion {
      margin: 12px 0 6px;
      font-size: 13.5px;
    }
    .note { margin: 6px 0; }
    .legal { margin: 10px 0 18px; font-style: italic; }
    .sign {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-top: 20px;
      text-align: center;
      page-break-inside: avoid;
    }
    .sign-title { font-weight: 700; text-transform: uppercase; }
    .sign-hint { font-style: italic; font-size: 12px; margin-top: 2px; }
    .sign-space { height: 78px; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  ${isDraft ? '<div class="watermark">BẢN NHÁP</div>' : ''}
  <div class="sheet">
    <div class="head">
      <div class="company">
        <div class="company-name">${escHtml(companyName)}</div>
        ${company?.address ? `<div>Địa chỉ: ${escHtml(company.address)}</div>` : ''}
        ${company?.tax_code ? `<div>MST: ${escHtml(company.tax_code)}</div>` : ''}
      </div>
      ${isDraft ? '<div class="draft-badge">BẢN NHÁP</div>' : ''}
    </div>

    <h1>BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ</h1>
    <div class="sub">Số: <b>${escHtml(detail.code)}</b> · ${escHtml(sideTitle)}</div>
    <div class="sub">Kỳ đối chiếu: Từ ngày <b>${escHtml(fmtDate(detail.from_date))}</b> đến ngày <b>${escHtml(fmtDate(detail.to_date))}</b></div>

    <div class="parties">
      <div class="party">
        <div class="party-title">Bên A (Đơn vị lập biên bản)</div>
        <div class="party-row"><b>Tên đơn vị:</b> ${escHtml(companyName)}</div>
        <div class="party-row"><b>Địa chỉ:</b> ${escHtml(company?.address || '—')}</div>
        <div class="party-row"><b>Mã số thuế:</b> ${escHtml(company?.tax_code || '—')}</div>
        ${company?.phone ? `<div class="party-row"><b>Điện thoại:</b> ${escHtml(company.phone)}</div>` : ''}
      </div>
      <div class="party">
        <div class="party-title">Bên B (Đối tác đối chiếu)</div>
        <div class="party-row"><b>Tên đối tác:</b> ${escHtml(detail.partner_name)} (${escHtml(detail.partner_code)})</div>
        <div class="party-row"><b>Địa chỉ:</b> ${escHtml(detail.partner_address || '—')}</div>
        <div class="party-row"><b>Mã số thuế:</b> ${escHtml(detail.partner_tax_code || '—')}</div>
        <div class="party-row"><b>Điện thoại:</b> ${escHtml(detail.partner_phone || '—')}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:12%">Ngày</th>
          <th style="width:16%">Số chứng từ</th>
          <th>Diễn giải</th>
          <th style="width:15%">Phát sinh tăng</th>
          <th style="width:15%">Phát sinh giảm</th>
          <th style="width:16%">Số dư</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td colspan="5" class="b">Số dư đầu kỳ</td>
          <td class="r b">${n(detail.opening_balance)}</td>
        </tr>
        ${lineRows}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3" class="b">Cộng phát sinh trong kỳ</td>
          <td class="r b">${n(detail.increase_amount)}</td>
          <td class="r b">${n(detail.decrease_amount)}</td>
          <td></td>
        </tr>
        <tr>
          <td colspan="5" class="b">Số dư cuối kỳ</td>
          <td class="r b">${n(detail.closing_balance)}</td>
        </tr>
      </tfoot>
    </table>

    <div class="conclusion"><b>Kết luận:</b> ${escHtml(conclusionText(detail))}</div>
    ${detail.note ? `<div class="note"><b>Ghi chú:</b> ${escHtml(detail.note)}</div>` : ''}
    <div class="legal">Biên bản lập thành 02 bản, mỗi bên giữ 01 bản có giá trị như nhau.</div>

    <div class="sign">
      <div>
        <div class="sign-title">Đại diện Bên A</div>
        <div class="sign-hint">(Ký, ghi rõ họ tên, đóng dấu)</div>
        <div class="sign-space"></div>
      </div>
      <div>
        <div class="sign-title">Đại diện Bên B</div>
        <div class="sign-hint">(Ký, ghi rõ họ tên, đóng dấu)</div>
        <div class="sign-space"></div>
      </div>
    </div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;

  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  return true;
}

/** Bộ chọn khoảng ngày có 4 mốc chọn nhanh (Tháng này / Tháng trước / Quý này / Năm nay), chặn ngày sau hôm nay. */
function PeriodRangeInput({
  value,
  onChange,
}: {
  value?: [Dayjs, Dayjs];
  onChange?: (next: [Dayjs, Dayjs]) => void;
}) {
  const quickRanges = useMemo(() => getQuickRanges(), []);
  const presets = useMemo(
    () => quickRanges.map((q) => ({ label: q.label, value: q.value })),
    [quickRanges],
  );
  const current = value ?? defaultPrevMonthRange();

  return (
    <div>
      <div className="miho-recon-quick-periods">
        {quickRanges.map((q) => {
          const active =
            current[0].isSame(q.value[0], 'day') && current[1].isSame(q.value[1], 'day');
          return (
            <Button
              key={q.key}
              size="small"
              type={active ? 'primary' : 'default'}
              ghost={active}
              onClick={() => onChange?.(q.value)}
            >
              {q.label}
            </Button>
          );
        })}
      </div>
      <ResponsiveRangePicker
        value={current}
        presets={presets}
        disabledDate={disableAfterToday}
        className="miho-w-full"
        onChange={(next) => onChange?.(next)}
      />
    </div>
  );
}

/** Màn hình Biên bản đối chiếu công nợ (phải thu AR / phải trả AP). */
export default function DebtReconciliationsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const { data: company } = useCompany();
  const qc = useQueryClient();

  const canView = can('debt.reconciliation.view');
  const canAr = can('debt.receivable.view');
  const canAp = can('debt.payable.view');
  const allowedSides = useMemo<ReconSide[]>(() => {
    const arr: ReconSide[] = [];
    if (canAr) arr.push('AR');
    if (canAp) arr.push('AP');
    return arr;
  }, [canAr, canAp]);

  const canCreate = can('debt.reconciliation.create') && allowedSides.length > 0;
  const canUpdate = can('debt.reconciliation.update');
  const canDelete = can('debt.reconciliation.delete');
  const canPost = can('debt.reconciliation.post');
  const canCancel = can('debt.reconciliation.cancel');
  const canPrint = can('debt.reconciliation.print');
  const canExport = can('debt.reconciliation.export');

  // Bộ lọc danh sách
  const [q, setQ] = useState('');
  const [sideFilter, setSideFilter] = useState<ReconSide | undefined>();
  const [statusFilter, setStatusFilter] = useState<ReconStatus | undefined>();
  const [partnerFilter, setPartnerFilter] = useState<number | null>(null);
  const [page, setPage] = useState(1);

  // Popup lập mới & chi tiết
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);

  // Popup thao tác phụ: xác nhận, báo chênh lệch, mở lại
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);

  const [createForm] = Form.useForm();
  const [draftForm] = Form.useForm();
  const [confirmForm] = Form.useForm();
  const [disputeForm] = Form.useForm();
  const [reopenForm] = Form.useForm();

  const createSide = (Form.useWatch('side', createForm) as ReconSide | undefined) ?? allowedSides[0];
  const disputeBalanceRaw = Form.useWatch('partner_balance', disputeForm) as string | undefined;

  const listParams = useMemo(
    () => ({
      q: q.trim() || undefined,
      side: sideFilter,
      status: statusFilter,
      partner_id: partnerFilter ?? undefined,
      page,
      page_size: 20,
    }),
    [q, sideFilter, statusFilter, partnerFilter, page],
  );

  const listQuery = useQuery({
    queryKey: ['paged', '/debt-reconciliations', listParams],
    enabled: canView && allowedSides.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get<Paged<ReconRow>>('/debt-reconciliations', { params: listParams, signal })).data,
  });

  const detailQuery = useQuery({
    queryKey: ['debt-reconciliation', openId],
    enabled: openId !== null,
    staleTime: 0,
    queryFn: async ({ signal }) =>
      (await api.get<ReconDetail>(`/debt-reconciliations/${openId}`, { signal })).data,
  });

  const detail = detailQuery.data ?? null;

  const syncDraftForm = useCallback(
    (d: ReconDetail) => {
      draftForm.setFieldsValue({
        range: [dayjs(d.from_date), dayjs(d.to_date)],
        note: d.note ?? '',
      });
      setDraftDirty(false);
    },
    [draftForm],
  );

  useEffect(() => {
    if (detail) {
      syncDraftForm(detail);
    }
  }, [detail, syncDraftForm]);

  const reloadList = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['paged', '/debt-reconciliations'] });
  }, [qc]);

  const applyUpdatedDetail = useCallback(
    (d: ReconDetail) => {
      qc.setQueryData(['debt-reconciliation', d.id], d);
      syncDraftForm(d);
      reloadList();
    },
    [qc, reloadList, syncDraftForm],
  );

  const openDetail = useCallback((id: number) => {
    setDraftDirty(false);
    setOpenId(id);
  }, []);

  useOpenParam(openDetail);

  const closeDetail = useCallback(() => {
    setOpenId(null);
    setDraftDirty(false);
    setConfirmOpen(false);
    setDisputeOpen(false);
    setReopenOpen(false);
  }, []);

  const openCreate = useCallback(() => {
    createForm.resetFields();
    createForm.setFieldsValue({
      side: allowedSides[0],
      partner_id: null,
      range: defaultPrevMonthRange(),
      note: '',
    });
    setCreating(true);
  }, [allowedSides, createForm]);

  // Mutations
  const createMutation = useMutation({
    mutationFn: async (v: {
      side: ReconSide;
      partner_id: number;
      range: [Dayjs, Dayjs];
      note?: string;
    }) =>
      (
        await api.post<ReconDetail>('/debt-reconciliations', {
          side: v.side,
          partner_id: v.partner_id,
          from_date: v.range[0].format('YYYY-MM-DD'),
          to_date: v.range[1].format('YYYY-MM-DD'),
          note: v.note?.trim() || null,
        })
      ).data,
    onSuccess: (d) => {
      message.success(`Đã lập biên bản ${d.code}`);
      setCreating(false);
      qc.setQueryData(['debt-reconciliation', d.id], d);
      setOpenId(d.id);
      reloadList();
    },
    onError: (e) => {
      const general = applyFormErrors(createForm, e, { from_date: 'range', to_date: 'range' });
      void message.error(general ?? 'Dữ liệu chưa hợp lệ, vui lòng kiểm tra các ô báo đỏ');
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (v: { range: [Dayjs, Dayjs]; note?: string }) =>
      (
        await api.put<ReconDetail>(`/debt-reconciliations/${detail!.id}`, {
          from_date: v.range[0].format('YYYY-MM-DD'),
          to_date: v.range[1].format('YYYY-MM-DD'),
          note: v.note?.trim() || null,
          version: detail!.version,
        })
      ).data,
    onSuccess: (d) => {
      message.success(`Đã cập nhật số liệu biên bản ${d.code}`);
      applyUpdatedDetail(d);
    },
    onError: (e) => {
      const general = applyFormErrors(draftForm, e, { from_date: 'range', to_date: 'range' });
      void message.error(general ?? problemOf(e).title);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await api.delete(`/debt-reconciliations/${detail!.id}`);
    },
    onSuccess: () => {
      message.success(`Đã xoá biên bản nháp ${detail?.code ?? ''}`);
      if (detail) {
        qc.removeQueries({ queryKey: ['debt-reconciliation', detail.id] });
      }
      closeDetail();
      reloadList();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const sendMutation = useMutation({
    mutationFn: async () =>
      (await api.post<ReconDetail>(`/debt-reconciliations/${detail!.id}/send`, {})).data,
    onSuccess: (d) => {
      message.success(`Đã đánh dấu đã gửi biên bản ${d.code}`);
      applyUpdatedDetail(d);
    },
    onError: (e) => {
      const p = problemOf(e);
      void message.error(p.title);
      if (p.code === 'RECONCILIATION_OUTDATED' && openId !== null) {
        void qc.invalidateQueries({ queryKey: ['debt-reconciliation', openId] });
      }
    },
  });

  const confirmMutation = useMutation({
    mutationFn: async (v: { note?: string }) =>
      (
        await api.post<ReconDetail>(`/debt-reconciliations/${detail!.id}/confirm`, {
          note: v.note?.trim() || null,
        })
      ).data,
    onSuccess: (d) => {
      message.success(`Đã ghi nhận đối tác xác nhận biên bản ${d.code}`);
      setConfirmOpen(false);
      applyUpdatedDetail(d);
    },
    onError: (e) => {
      const general = applyFormErrors(confirmForm, e);
      void message.error(general ?? problemOf(e).title);
    },
  });

  const disputeMutation = useMutation({
    mutationFn: async (v: { partner_balance: string; note?: string }) =>
      (
        await api.post<ReconDetail>(`/debt-reconciliations/${detail!.id}/dispute`, {
          partner_balance: v.partner_balance.trim(),
          note: v.note?.trim() || null,
        })
      ).data,
    onSuccess: (d) => {
      message.success(`Đã ghi nhận chênh lệch cho biên bản ${d.code}`);
      setDisputeOpen(false);
      applyUpdatedDetail(d);
    },
    onError: (e) => {
      const general = applyFormErrors(disputeForm, e);
      void message.error(general ?? problemOf(e).title);
    },
  });

  const reopenMutation = useMutation({
    mutationFn: async (v: { reason: string }) =>
      (
        await api.post<ReconDetail>(`/debt-reconciliations/${detail!.id}/reopen`, {
          reason: v.reason.trim(),
        })
      ).data,
    onSuccess: (d) => {
      message.success(`Đã mở lại biên bản ${d.code} về Nháp`);
      setReopenOpen(false);
      applyUpdatedDetail(d);
    },
    onError: (e) => {
      const general = applyFormErrors(reopenForm, e);
      void message.error(general ?? problemOf(e).title);
    },
  });

  const handleUpdateDraft = useCallback(() => {
    draftForm
      .validateFields()
      .then((v) => updateMutation.mutate(v as { range: [Dayjs, Dayjs]; note?: string }))
      .catch(() => undefined);
  }, [draftForm, updateMutation]);

  const handlePrint = useCallback(() => {
    if (!detail) return;
    if (!printReconciliation(detail, company)) {
      void message.warning('Trình duyệt đang chặn cửa sổ in, vui lòng cho phép mở popup');
    }
  }, [company, detail, message]);

  const openConfirmPopup = useCallback(() => {
    confirmForm.resetFields();
    setConfirmOpen(true);
  }, [confirmForm]);

  const openDisputePopup = useCallback(() => {
    disputeForm.resetFields();
    disputeForm.setFieldsValue({
      partner_balance: detail?.partner_balance != null ? String(Math.round(Number(detail.partner_balance))) : '',
      note: detail?.status === 'DISPUTED' ? detail.response_note ?? '' : '',
    });
    setDisputeOpen(true);
  }, [detail, disputeForm]);

  const openReopenPopup = useCallback(() => {
    reopenForm.resetFields();
    setReopenOpen(true);
  }, [reopenForm]);

  const listColumns = useMemo<ColumnsType<ReconRow>>(
    () => [
      {
        title: 'Số biên bản',
        dataIndex: 'code',
        key: 'code',
        width: 145,
        fixed: 'left',
        render: (c: string, r: ReconRow) => <a onClick={() => openDetail(r.id)}>{c}</a>,
      },
      {
        title: 'Phía',
        dataIndex: 'side',
        key: 'side',
        width: 100,
        render: (s: ReconSide) => <Tag color={SIDE_META[s].color}>{SIDE_META[s].short}</Tag>,
      },
      {
        title: 'Đối tác',
        dataIndex: 'partner_name',
        key: 'partner_name',
        width: 220,
        render: (name: string, r: ReconRow) => (
          <div>
            <div>{name}</div>
            <span className="miho-recon-partner-sub">{r.partner_code}</span>
          </div>
        ),
      },
      {
        title: 'Kỳ đối chiếu',
        key: 'period',
        width: 216,
        render: (_, r: ReconRow) => (
          <span className="tabular-nums">
            {fmtDate(r.from_date)} – {fmtDate(r.to_date)}
          </span>
        ),
      },
      {
        title: 'Cuối kỳ',
        dataIndex: 'closing_balance',
        key: 'closing_balance',
        width: 135,
        align: 'right',
        render: (v: string) => <Typography.Text strong className="tabular-nums">{fmtNumber(v)}</Typography.Text>,
      },
      {
        title: 'Trạng thái',
        dataIndex: 'status',
        key: 'status',
        width: 165,
        render: (s: ReconStatus, r: ReconRow) => {
          const meta = STATUS_META[s];
          const diff =
            s === 'DISPUTED' && r.partner_balance != null
              ? Number(r.partner_balance) - Number(r.closing_balance)
              : null;
          return (
            <div className="miho-recon-status-cell">
              <Tag color={meta.color}>{meta.label}</Tag>
              {diff !== null && (
                <span className="miho-recon-diff-sub tabular-nums">Lệch: {fmtSignedDiff(diff)}</span>
              )}
            </div>
          );
        },
      },
      {
        title: 'Đầu kỳ',
        dataIndex: 'opening_balance',
        key: 'opening_balance',
        width: 130,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Tăng',
        dataIndex: 'increase_amount',
        key: 'increase_amount',
        width: 125,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Giảm',
        dataIndex: 'decrease_amount',
        key: 'decrease_amount',
        width: 125,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Ngày gửi / xác nhận',
        key: 'timeline',
        width: 165,
        render: (_, r: ReconRow) => {
          if (r.confirmed_at) {
            return (
              <span className="tabular-nums">
                <span className="miho-text-muted">XN: </span>
                {fmtDateTime(r.confirmed_at)}
              </span>
            );
          }
          if (r.sent_at) {
            return (
              <span className="tabular-nums">
                <span className="miho-text-muted">Gửi: </span>
                {fmtDateTime(r.sent_at)}
              </span>
            );
          }
          return <span className="miho-text-muted">—</span>;
        },
      },
    ],
    [openDetail],
  );

  const lineColumns = useMemo<ColumnsType<ReconLine>>(
    () => [
      {
        title: 'Ngày',
        dataIndex: 'doc_date',
        key: 'doc_date',
        width: 105,
        render: (d: string) => <span className="tabular-nums">{fmtDate(d)}</span>,
      },
      {
        title: 'Số chứng từ',
        dataIndex: 'doc_code',
        key: 'doc_code',
        width: 140,
      },
      {
        title: 'Loại',
        dataIndex: 'doc_type',
        key: 'doc_type',
        width: 135,
        render: (t: string) => DOC_LABEL[t] ?? t,
      },
      {
        title: 'Diễn giải',
        dataIndex: 'description',
        key: 'description',
        render: (v: string | null) => v || '—',
      },
      {
        title: 'Phát sinh tăng',
        dataIndex: 'increase',
        key: 'increase',
        width: 130,
        align: 'right',
        render: (v: string) => (
          <span className="tabular-nums">{Number(v) !== 0 ? fmtNumber(v) : ''}</span>
        ),
      },
      {
        title: 'Phát sinh giảm',
        dataIndex: 'decrease',
        key: 'decrease',
        width: 130,
        align: 'right',
        render: (v: string) => (
          <span className="tabular-nums">{Number(v) !== 0 ? fmtNumber(v) : ''}</span>
        ),
      },
      {
        title: 'Số dư',
        dataIndex: 'balance',
        key: 'balance',
        width: 135,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
    ],
    [],
  );

  const listPartnerParams = useMemo(() => {
    if (sideFilter === 'AP' || (!canAr && canAp)) return { kind: 'supplier' };
    return undefined;
  }, [sideFilter, canAr, canAp]);

  const createPartnerParams = useMemo(
    () => (createSide === 'AP' ? { kind: 'supplier' } : undefined),
    [createSide],
  );

  const canReopen = useMemo(() => {
    if (!detail) return false;
    if (detail.status === 'SENT' || detail.status === 'DISPUTED') return canUpdate;
    if (detail.status === 'CONFIRMED') return canUpdate && canCancel;
    return false;
  }, [detail, canUpdate, canCancel]);

  const disputePreview = useMemo(() => {
    if (!detail) return null;
    const closing = Number(detail.closing_balance);
    const trimmed = (disputeBalanceRaw ?? '').trim();
    const valid = trimmed !== '' && trimmed !== '-' && Number.isFinite(Number(trimmed));
    const partnerVal = valid ? Math.round(Number(trimmed)) : null;
    const diff = partnerVal !== null ? partnerVal - closing : null;
    return { closing, partnerVal, diff };
  }, [detail, disputeBalanceRaw]);

  if (!canView || allowedSides.length === 0) {
    return (
      <Card title="Đối chiếu công nợ">
        <EmptyState description="Bạn chưa được cấp quyền xem biên bản đối chiếu công nợ hoặc chưa có quyền xem phía công nợ nào." />
      </Card>
    );
  }

  const isBusy =
    updateMutation.isPending ||
    deleteMutation.isPending ||
    sendMutation.isPending ||
    confirmMutation.isPending ||
    disputeMutation.isPending ||
    reopenMutation.isPending;

  const detailFooter = detail ? (
    <div className="miho-recon-footer-actions">
      {detail.status === 'DRAFT' && canDelete && (
        <Popconfirm
          title={`Xoá biên bản nháp ${detail.code}?`}
          okText="Xoá"
          cancelText="Không"
          okButtonProps={{ danger: true }}
          onConfirm={() => deleteMutation.mutateAsync()}
        >
          <Button danger icon={<Trash />} loading={deleteMutation.isPending} disabled={isBusy && !deleteMutation.isPending}>
            Xoá
          </Button>
        </Popconfirm>
      )}

      {canPrint && (
        <Button icon={<Printer />} onClick={handlePrint}>
          In
        </Button>
      )}

      <ReportExportButton
        url={`/debt-reconciliations/${detail.id}/export`}
        params={{}}
        fallbackFilename={`${detail.code}.xlsx`}
        allowed={canExport}
      />

      {detail.status === 'DRAFT' && canUpdate && (
        <Button
          icon={<ArrowClockwise />}
          loading={updateMutation.isPending}
          disabled={isBusy && !updateMutation.isPending}
          onClick={handleUpdateDraft}
        >
          Cập nhật số liệu
        </Button>
      )}

      {detail.status === 'DRAFT' && canPost && (
        <Popconfirm
          title="Đánh dấu đã gửi đối tác?"
          description="Hệ thống không tự gửi: hãy in hoặc xuất Excel gửi đối tác."
          okText="Đánh dấu đã gửi"
          cancelText="Huỷ"
          disabled={draftDirty}
          onConfirm={() => sendMutation.mutateAsync()}
        >
          <Button
            type="primary"
            icon={<PaperPlaneTilt />}
            loading={sendMutation.isPending}
            disabled={draftDirty || (isBusy && !sendMutation.isPending)}
            title={draftDirty ? 'Hãy bấm Cập nhật số liệu để lưu thay đổi trước khi đánh dấu đã gửi' : undefined}
          >
            Đánh dấu đã gửi
          </Button>
        </Popconfirm>
      )}

      {canReopen && (
        <Button
          icon={<ArrowCounterClockwise />}
          disabled={isBusy}
          onClick={openReopenPopup}
        >
          Mở lại
        </Button>
      )}

      {(detail.status === 'SENT' || detail.status === 'DISPUTED') && canPost && (
        <>
          <Button
            danger
            icon={<WarningCircle />}
            disabled={isBusy}
            onClick={openDisputePopup}
          >
            Báo chênh lệch
          </Button>
          <Button
            type="primary"
            icon={<CheckCircle />}
            disabled={isBusy}
            onClick={openConfirmPopup}
          >
            Đối tác xác nhận
          </Button>
        </>
      )}
    </div>
  ) : null;

  const detailDisputeDiff =
    detail && detail.status === 'DISPUTED' && detail.partner_balance != null
      ? Number(detail.partner_balance) - Number(detail.closing_balance)
      : null;

  return (
    <Card
      title="Đối chiếu công nợ"
      extra={
        canCreate && (
          <Button type="primary" icon={<Plus />} onClick={openCreate}>
            Lập biên bản
          </Button>
        )
      }
    >
      <FilterBar
        search={q}
        placeholder="Tìm số biên bản, mã hoặc tên đối tác"
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        onReload={() => void listQuery.refetch()}
        onReset={() => {
          setQ('');
          setSideFilter(undefined);
          setStatusFilter(undefined);
          setPartnerFilter(null);
          setPage(1);
        }}
      >
        {allowedSides.length > 1 && (
          <Select
            allowClear
            placeholder="Phía công nợ"
            className="miho-w-140"
            value={sideFilter}
            options={allowedSides.map((s) => ({ value: s, label: SIDE_META[s].short }))}
            onChange={(v: ReconSide | undefined) => {
              setSideFilter(v);
              setPartnerFilter(null);
              setPage(1);
            }}
          />
        )}
        <Select
          allowClear
          placeholder="Trạng thái"
          className="miho-w-160"
          value={statusFilter}
          options={STATUS_OPTIONS}
          onChange={(v: ReconStatus | undefined) => {
            setStatusFilter(v);
            setPage(1);
          }}
        />
        <RefSelect
          catalog="partners"
          params={listPartnerParams}
          placeholder="Đối tác"
          className="miho-w-220"
          value={partnerFilter}
          onChange={(v) => {
            setPartnerFilter(typeof v === 'number' ? v : null);
            setPage(1);
          }}
        />
      </FilterBar>

      <DataTable<ReconRow>
        tableKey="debt-reconciliations"
        rowKey="id"
        size="middle"
        loading={listQuery.isFetching}
        dataSource={listQuery.data?.items}
        scroll={{ x: 1180 }}
        pagination={{
          current: page,
          pageSize: 20,
          total: listQuery.data?.total ?? 0,
          onChange: setPage,
          showTotal: (n) => `${fmtNumber(n)} biên bản`,
        }}
        onRow={(r) => ({ onDoubleClick: () => openDetail(r.id) })}
        columns={listColumns}
      />

      {/* Popup Lập biên bản mới */}
      <CrudPopup
        open={creating}
        variant="compact"
        width={560}
        title="Lập biên bản đối chiếu công nợ"
        okText="Lập biên bản"
        confirmLoading={createMutation.isPending}
        onClose={() => setCreating(false)}
        onOk={() => {
          createForm
            .validateFields()
            .then((v) =>
              createMutation.mutate(
                v as { side: ReconSide; partner_id: number; range: [Dayjs, Dayjs]; note?: string },
              ),
            )
            .catch(() => undefined);
        }}
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="side"
            label="Phía công nợ"
            rules={[{ required: true, message: 'Chọn phía công nợ' }]}
          >
            <Segmented
              block
              options={allowedSides.map((s) => ({ value: s, label: SIDE_META[s].full }))}
              onChange={() => {
                createForm.setFieldValue('partner_id', null);
              }}
            />
          </Form.Item>

          <Form.Item
            name="partner_id"
            label={createSide === 'AP' ? 'Nhà cung cấp' : 'Đối tác'}
            rules={[{ required: true, message: 'Chọn đối tác đối chiếu' }]}
          >
            <RefSelect
              catalog="partners"
              params={createPartnerParams}
              placeholder={createSide === 'AP' ? 'Tìm mã, tên nhà cung cấp…' : 'Tìm mã, tên đối tác…'}
            />
          </Form.Item>

          <Form.Item
            name="range"
            label="Kỳ đối chiếu"
            rules={[
              { required: true, message: 'Chọn khoảng ngày đối chiếu' },
              {
                validator: (_, val?: [Dayjs, Dayjs]) => {
                  if (!val?.[0] || !val?.[1]) {
                    return Promise.reject(new Error('Chọn đủ ngày bắt đầu và ngày kết thúc'));
                  }
                  if (val[0].isAfter(val[1], 'day')) {
                    return Promise.reject(new Error('Ngày bắt đầu không được sau ngày kết thúc'));
                  }
                  if (val[1].isAfter(dayjs(), 'day')) {
                    return Promise.reject(new Error('Ngày kết thúc không được sau hôm nay'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <PeriodRangeInput />
          </Form.Item>

          <Form.Item name="note" label="Ghi chú (in trên biên bản)">
            <Input.TextArea rows={2} placeholder="Ghi chú nội dung đối chiếu (tuỳ chọn)" maxLength={500} />
          </Form.Item>
        </Form>
      </CrudPopup>

      {/* Popup Chi tiết biên bản */}
      <CrudPopup
        open={openId !== null}
        variant="wide"
        width={1040}
        loading={detailQuery.isLoading && !detail}
        isDirty={draftDirty}
        onClose={closeDetail}
        title={
          detail ? (
            <Space wrap size={8}>
              <span>Biên bản {detail.code}</span>
              <Tag color={SIDE_META[detail.side].color}>{SIDE_META[detail.side].short}</Tag>
              <Tag color={STATUS_META[detail.status].color}>{STATUS_META[detail.status].label}</Tag>
            </Space>
          ) : (
            'Chi tiết biên bản đối chiếu'
          )
        }
        footer={detailFooter}
      >
        {detailQuery.isError && !detail ? (
          <Alert
            type="error"
            showIcon
            message="Không tải được biên bản đối chiếu"
            description={problemOf(detailQuery.error).title}
            action={
              <Button size="small" onClick={() => void detailQuery.refetch()}>
                Thử lại
              </Button>
            }
          />
        ) : detail ? (
          <>
            {detail.changed && (
              <Alert
                type="warning"
                showIcon
                className="miho-form-alert"
                message={`Sổ công nợ đã thay đổi so với biên bản: số dư cuối kỳ theo sổ hiện tại là ${fmtNumber(detail.current_closing)}`}
                description={
                  detail.status === 'DRAFT'
                    ? 'Hãy bấm "Cập nhật số liệu" để đồng bộ lại theo sổ công nợ trước khi gửi đối tác.'
                    : 'Biên bản đã gửi không tự thay đổi số liệu. Hãy mở lại biên bản về Nháp để cập nhật số liệu mới và gửi lại.'
                }
                action={
                  detail.status === 'DRAFT' && canUpdate ? (
                    <Button
                      size="small"
                      type="primary"
                      loading={updateMutation.isPending}
                      onClick={handleUpdateDraft}
                    >
                      Cập nhật số liệu
                    </Button>
                  ) : canReopen ? (
                    <Button size="small" onClick={openReopenPopup}>
                      Mở lại
                    </Button>
                  ) : undefined
                }
              />
            )}

            {detail.status === 'DISPUTED' && detailDisputeDiff !== null && (
              <Alert
                type="error"
                showIcon
                className="miho-form-alert"
                message={`Đối tác báo chênh lệch ${fmtSignedDiff(detailDisputeDiff)} (số dư theo đối tác: ${fmtNumber(detail.partner_balance)})`}
                description={detail.response_note ? `Ý kiến đối tác: ${detail.response_note}` : undefined}
              />
            )}

            <div className="miho-recon-summary-grid">
              <div className="miho-recon-stat-card">
                <span className="miho-recon-stat-label">Số dư đầu kỳ</span>
                <span className="miho-recon-stat-value tabular-nums">{fmtNumber(detail.opening_balance)}</span>
                {Number(detail.opening_balance) < 0 && (
                  <span className="miho-recon-stat-sub">Đối tác trả trước / trả thừa</span>
                )}
              </div>
              <div className="miho-recon-stat-card">
                <span className="miho-recon-stat-label">Phát sinh tăng</span>
                <span className="miho-recon-stat-value tabular-nums">{fmtNumber(detail.increase_amount)}</span>
              </div>
              <div className="miho-recon-stat-card">
                <span className="miho-recon-stat-label">Phát sinh giảm</span>
                <span className="miho-recon-stat-value tabular-nums">{fmtNumber(detail.decrease_amount)}</span>
              </div>
              <div className="miho-recon-stat-card miho-recon-stat-card--closing">
                <span className="miho-recon-stat-label">Số dư cuối kỳ</span>
                <span className="miho-recon-stat-value tabular-nums">{fmtNumber(detail.closing_balance)}</span>
                {Number(detail.closing_balance) < 0 ? (
                  <span className="miho-recon-stat-sub">Đối tác trả trước / trả thừa</span>
                ) : (
                  <span className="miho-recon-stat-sub">{detail.closing_in_words}</span>
                )}
              </div>
            </div>

            <FormSection
              title="Thông tin đối tác & biên bản"
              icon={<Scales weight="duotone" />}
            >
              <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }}>
                <Descriptions.Item label="Đối tác">
                  <b>{detail.partner_name}</b> ({detail.partner_code})
                </Descriptions.Item>
                <Descriptions.Item label="Mã số thuế">{detail.partner_tax_code || '—'}</Descriptions.Item>
                <Descriptions.Item label="Điện thoại">{detail.partner_phone || '—'}</Descriptions.Item>
                <Descriptions.Item label="Kỳ đối chiếu">
                  <span className="tabular-nums">
                    {fmtDate(detail.from_date)} – {fmtDate(detail.to_date)}
                  </span>
                </Descriptions.Item>
                <Descriptions.Item label="Địa chỉ" span={2}>
                  {detail.partner_address || '—'}
                </Descriptions.Item>
                <Descriptions.Item label="Người lập">
                  {detail.created_by_name || '—'}
                  {detail.created_at ? ` · ${fmtDateTime(detail.created_at)}` : ''}
                </Descriptions.Item>
                <Descriptions.Item label="Thời điểm gửi / xác nhận">
                  {detail.confirmed_at
                    ? `Xác nhận: ${fmtDateTime(detail.confirmed_at)}`
                    : detail.sent_at
                      ? `Đã gửi: ${fmtDateTime(detail.sent_at)}`
                      : 'Chưa gửi'}
                </Descriptions.Item>
                {detail.partner_balance != null && (
                  <Descriptions.Item label="Số dư theo đối tác" span={2}>
                    <span className="tabular-nums">{fmtNumber(detail.partner_balance)}</span>
                    {detailDisputeDiff !== null && (
                      <span className="miho-text-danger tabular-nums">
                        {' '}
                        (Chênh lệch: {fmtSignedDiff(detailDisputeDiff)})
                      </span>
                    )}
                  </Descriptions.Item>
                )}
              </Descriptions>
            </FormSection>

            {detail.status === 'DRAFT' && canUpdate && (
              <FormSection
                title="Điều chỉnh kỳ đối chiếu & ghi chú"
                description="Khi bấm Cập nhật số liệu, hệ thống tự lấy lại toàn bộ dòng phát sinh theo sổ công nợ hiện tại"
                icon={<NotePencil weight="duotone" />}
              >
                <Form
                  form={draftForm}
                  layout="vertical"
                  onValuesChange={() => setDraftDirty(true)}
                >
                  <Row gutter={[16, 0]}>
                    <Col xs={24} md={14}>
                      <Form.Item
                        name="range"
                        label="Khoảng ngày đối chiếu"
                        rules={[
                          { required: true, message: 'Chọn khoảng ngày đối chiếu' },
                          {
                            validator: (_, val?: [Dayjs, Dayjs]) => {
                              if (!val?.[0] || !val?.[1]) {
                                return Promise.reject(new Error('Chọn đủ ngày bắt đầu và ngày kết thúc'));
                              }
                              if (val[0].isAfter(val[1], 'day')) {
                                return Promise.reject(new Error('Ngày bắt đầu không được sau ngày kết thúc'));
                              }
                              if (val[1].isAfter(dayjs(), 'day')) {
                                return Promise.reject(new Error('Ngày kết thúc không được sau hôm nay'));
                              }
                              return Promise.resolve();
                            },
                          },
                        ]}
                      >
                        <PeriodRangeInput />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={10}>
                      <Form.Item name="note" label="Ghi chú (in trên biên bản)">
                        <Input.TextArea rows={3} placeholder="Ghi chú trên biên bản" maxLength={500} />
                      </Form.Item>
                    </Col>
                  </Row>
                </Form>
              </FormSection>
            )}

            <FormSection
              title={`Chi tiết phát sinh trong kỳ (${detail.lines.length} chứng từ)`}
              description="Số âm thể hiện đối tác trả trước / trả thừa hoặc chứng từ điều chỉnh giảm"
              icon={<FileText weight="duotone" />}
            >
              <Table<ReconLine>
                rowKey={(r, idx) => `${r.doc_type}-${r.doc_code}-${r.doc_date}-${idx ?? 0}`}
                size="small"
                pagination={false}
                scroll={{ x: 720 }}
                dataSource={detail.lines}
                columns={lineColumns}
                locale={{ emptyText: 'Không có phát sinh trong kỳ đối chiếu' }}
                summary={() => (
                  <Table.Summary fixed>
                    <Table.Summary.Row>
                      <Table.Summary.Cell index={0} colSpan={4}>
                        <b>Cộng phát sinh / Số dư cuối kỳ</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={4} align="right">
                        <b className="tabular-nums">{fmtNumber(detail.increase_amount)}</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={5} align="right">
                        <b className="tabular-nums">{fmtNumber(detail.decrease_amount)}</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={6} align="right">
                        <b className="tabular-nums">{fmtNumber(detail.closing_balance)}</b>
                      </Table.Summary.Cell>
                    </Table.Summary.Row>
                  </Table.Summary>
                )}
              />
            </FormSection>

            {(detail.note && !(detail.status === 'DRAFT' && canUpdate)) || detail.response_note ? (
              <FormSection title="Ghi chú & phản hồi" icon={<NotePencil weight="duotone" />}>
                <div className="miho-recon-notes-stack">
                  {detail.note && !(detail.status === 'DRAFT' && canUpdate) && (
                    <div className="miho-recon-note-box">
                      <span className="miho-recon-note-label">Ghi chú biên bản</span>
                      {detail.note}
                    </div>
                  )}
                  {detail.response_note && (
                    <div className="miho-recon-note-box">
                      <span className="miho-recon-note-label">
                        {detail.status === 'DRAFT' ? 'Lý do mở lại lần trước' : 'Ý kiến đối tác'}
                      </span>
                      {detail.response_note}
                    </div>
                  )}
                </div>
              </FormSection>
            ) : null}

            <AttachmentsPanel entityType="DEBT_RECONCILIATION" entityId={detail.id} />
          </>
        ) : null}
      </CrudPopup>

      {/* Popup Đối tác xác nhận */}
      <CrudPopup
        open={confirmOpen}
        variant="compact"
        width={480}
        title={`Đối tác xác nhận ${detail?.code ?? ''}`}
        okText="Xác nhận khớp"
        confirmLoading={confirmMutation.isPending}
        onClose={() => setConfirmOpen(false)}
        onOk={() => {
          confirmForm
            .validateFields()
            .then((v) => confirmMutation.mutate(v as { note?: string }))
            .catch(() => undefined);
        }}
      >
        <Typography.Paragraph type="secondary" className="miho-mb-3">
          Ghi nhận đối tác đã xác nhận khớp số dư cuối kỳ{' '}
          <b className="tabular-nums">{fmtNumber(detail?.closing_balance)}</b>.
        </Typography.Paragraph>
        <Form form={confirmForm} layout="vertical">
          <Form.Item name="note" label="Ghi chú xác nhận (tuỳ chọn)">
            <Input.TextArea rows={3} placeholder="Ví dụ: Đã nhận bản ký đóng dấu qua Zalo / email" maxLength={500} />
          </Form.Item>
        </Form>
      </CrudPopup>

      {/* Popup Báo chênh lệch */}
      <CrudPopup
        open={disputeOpen}
        variant="compact"
        width={500}
        title={`Báo chênh lệch ${detail?.code ?? ''}`}
        okText="Ghi nhận chênh lệch"
        okDanger
        confirmLoading={disputeMutation.isPending}
        onClose={() => setDisputeOpen(false)}
        onOk={() => {
          disputeForm
            .validateFields()
            .then((v) => disputeMutation.mutate(v as { partner_balance: string; note?: string }))
            .catch(() => undefined);
        }}
      >
        {disputePreview && (
          <div className="miho-recon-dispute-preview">
            <div className="miho-recon-dispute-row">
              <span>Số dư cuối kỳ trên biên bản</span>
              <span className="tabular-nums">{fmtNumber(disputePreview.closing)}</span>
            </div>
            <div className="miho-recon-dispute-row">
              <span>Số dư theo sổ của đối tác</span>
              <span className="tabular-nums">
                {disputePreview.partnerVal !== null ? fmtNumber(disputePreview.partnerVal) : '—'}
              </span>
            </div>
            <div className="miho-recon-dispute-row miho-recon-dispute-row--total">
              <span>Phần chênh lệch (Đối tác − Biên bản)</span>
              <span
                className={
                  disputePreview.diff !== null && disputePreview.diff !== 0
                    ? 'miho-text-danger tabular-nums'
                    : 'tabular-nums'
                }
              >
                {disputePreview.diff !== null ? fmtSignedDiff(disputePreview.diff) : '—'}
              </span>
            </div>
          </div>
        )}

        {disputePreview?.diff === 0 && (
          <Alert
            type="info"
            showIcon
            className="miho-mb-3"
            message="Số dư đối tác bằng số trên biên bản: hãy dùng nút Đối tác xác nhận."
          />
        )}

        <Form form={disputeForm} layout="vertical">
          <Form.Item
            name="partner_balance"
            label="Số dư cuối kỳ theo đối tác"
            extra="Cho phép nhập số âm nếu đối tác ghi nhận khoản trả trước / trả thừa"
            rules={[
              {
                validator: (_, val?: string) => {
                  const s = (val ?? '').trim();
                  if (!s || s === '-' || !Number.isFinite(Number(s))) {
                    return Promise.reject(new Error('Nhập số dư theo đối tác'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <InputNumber<string>
              stringMode
              controls={false}
              className="miho-w-full tabular-nums"
              placeholder="Nhập số dư (có thể âm)"
              formatter={formatSignedInt}
              parser={parseSignedInt}
            />
          </Form.Item>
          <Form.Item name="note" label="Ý kiến đối tác / nguyên nhân chênh lệch">
            <Input.TextArea rows={3} placeholder="Mô tả khoản chênh lệch đối tác phản hồi (tuỳ chọn)" maxLength={500} />
          </Form.Item>
        </Form>
      </CrudPopup>

      {/* Popup Mở lại về Nháp */}
      <CrudPopup
        open={reopenOpen}
        variant="confirm"
        width={460}
        title={`Mở lại biên bản ${detail?.code ?? ''}`}
        okText="Mở lại về Nháp"
        okDanger={detail?.status === 'CONFIRMED'}
        confirmLoading={reopenMutation.isPending}
        onClose={() => setReopenOpen(false)}
        onOk={() => {
          reopenForm
            .validateFields()
            .then((v) => reopenMutation.mutate(v as { reason: string }))
            .catch(() => undefined);
        }}
      >
        <Typography.Paragraph type="secondary" className="miho-mb-3">
          {detail?.status === 'CONFIRMED'
            ? 'Biên bản này đã được đối tác xác nhận. Mở lại sẽ đưa về trạng thái Nháp để lập lại số liệu và gửi lại.'
            : 'Biên bản sẽ trở về trạng thái Nháp để bạn cập nhật số liệu theo sổ công nợ và gửi lại đối tác.'}
        </Typography.Paragraph>
        <Form form={reopenForm} layout="vertical">
          <Form.Item
            name="reason"
            label="Lý do mở lại"
            rules={[{ required: true, whitespace: true, message: 'Nhập lý do mở lại' }]}
          >
            <Input.TextArea rows={3} placeholder="Ví dụ: Điều chỉnh chứng từ lùi ngày trong kỳ" maxLength={500} />
          </Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}
