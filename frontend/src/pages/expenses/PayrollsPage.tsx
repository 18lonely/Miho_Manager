import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ArrowClockwise,
  Bank,
  CalendarBlank,
  CurrencyCircleDollar,
  Plus,
  Receipt,
  Trash,
  Users,
  Wallet,
} from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useOptions, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import {
  DATE_SUFFIX_ICON,
  FilterBar,
  RefSelect,
  SELECT_SUFFIX_ICON,
  applyFormErrors,
  fmtDateTime,
  fmtNumber,
  useOpenParam,
} from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import { ReportExportButton } from '@/pages/reports/reportCommon';

type PayrollStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
type PaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID';

interface PayrollRow {
  id: number;
  code: string;
  month: string;
  posting_date: string;
  employees: number;
  total_net: string;
  paid_amount: string;
  status: PayrollStatus;
  payment_status: PaymentStatus;
  note: string | null;
}

interface PayrollLineRow {
  id: number;
  employee_id: number;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  category_id: number;
  category_name: string;
  base_salary: string;
  allowance: string;
  bonus: string;
  deduction: string;
  net_amount: string;
  note: string | null;
  cash_voucher_id: number | null;
  voucher_code: string | null;
  paid_date: string | null;
}

interface PayrollDetail {
  id: number;
  code: string;
  month: string;
  posting_date: string;
  total_net: string;
  status: PayrollStatus;
  payment_status: PaymentStatus;
  note: string | null;
  posted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_by_name: string | null;
  created_at: string;
  version: number;
  lines: PayrollLineRow[];
  paid_amount: string;
  journal_codes: string[];
}

interface SuggestRow {
  employee_id: number;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  category_id: number | null;
  base_salary: string;
  allowance: string;
}

interface FormLineValue {
  employee_id?: number;
  category_id?: number;
  base_salary?: number;
  allowance?: number;
  bonus?: number;
  deduction?: number;
  note?: string;
}

interface PayBatch {
  cash_voucher_id: number;
  voucher_code: string;
  paid_date: string | null;
  employees: number;
  amount: number;
}

const STATUS_TAG: Record<PayrollStatus, JSX.Element> = {
  DRAFT: <Tag>Nháp</Tag>,
  POSTED: <Tag color="green">Đã ghi sổ</Tag>,
  CANCELLED: <Tag color="red">Đã huỷ</Tag>,
};

const PAYMENT_TAG: Record<PaymentStatus, JSX.Element> = {
  UNPAID: <Tag color="orange">Chưa chi</Tag>,
  PARTIAL: <Tag color="gold">Chi một phần</Tag>,
  PAID: <Tag color="green">Đã chi đủ</Tag>,
};

const STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Nháp' },
  { value: 'POSTED', label: 'Đã ghi sổ' },
  { value: 'CANCELLED', label: 'Đã huỷ' },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: 'UNPAID', label: 'Chưa chi' },
  { value: 'PARTIAL', label: 'Chi một phần' },
  { value: 'PAID', label: 'Đã chi đủ' },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: 'TRANSFER', label: 'Chuyển khoản' },
  { value: 'CASH', label: 'Tiền mặt' },
];

const MONEY_INPUT = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

const fmtDate = (d: string | null | undefined) => (d ? dayjs(d).format('DD/MM/YYYY') : '—');
const fmtMonth = (m: string) => {
  const [y, mm] = m.split('-');
  return y && mm ? `${mm}/${y}` : m;
};

function calcLineNet(l?: FormLineValue): number {
  if (!l) return 0;
  return (
    (Number(l.base_salary) || 0) +
    (Number(l.allowance) || 0) +
    (Number(l.bonus) || 0) -
    (Number(l.deduction) || 0)
  );
}

/** Bảng lương tháng: lập từ dòng gợi ý → ghi sổ (Nợ 6411/6421, Có 334) → chi nhiều đợt → huỷ đợt chi / huỷ bảng. */
export default function PayrollsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();

  const canView = can('expense.payroll.view');
  const canExport = canView && can('expense.payroll.export');
  const canCreate = can('expense.payroll.create');
  const canUpdate = can('expense.payroll.update');
  const canDelete = can('expense.payroll.delete');
  const canPost = can('expense.payroll.post');
  const canCancel = can('expense.payroll.cancel');
  const canPay = canPost && can('cash.voucher.create') && can('cash.voucher.post');
  const canCancelPayment = canCancel && can('cash.voucher.cancel');

  const [form] = Form.useForm();
  const [payForm] = Form.useForm();
  const suggestAbortRef = useRef<AbortController | null>(null);
  const suggestSeqRef = useRef(0);

  const [year, setYear] = useState<Dayjs | null>(null);
  const [statusFilter, setStatusFilter] = useState<PayrollStatus | undefined>();
  const [paymentFilter, setPaymentFilter] = useState<PaymentStatus | undefined>();
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detail, setDetail] = useState<PayrollDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingSuggest, setLoadingSuggest] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [deptByEmp, setDeptByEmp] = useState<Record<number, string>>({});

  const [selectedLineIds, setSelectedLineIds] = useState<number[]>([]);
  const [paying, setPaying] = useState(false);
  const [cancellingBatch, setCancellingBatch] = useState<PayBatch | null>(null);
  const [cancellingPayroll, setCancellingPayroll] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const exportParams = useMemo(
    () => ({
      year: year ? year.year() : undefined,
      status: statusFilter,
      payment_status: paymentFilter,
    }),
    [year, statusFilter, paymentFilter],
  );

  const list = usePaged<PayrollRow>(
    '/payrolls',
    {
      year: year ? year.year() : undefined,
      status: statusFilter,
      payment_status: paymentFilter,
      page,
      page_size: 20,
    },
    canView,
  );

  const { data: userOptions } = useOptions(editing !== null ? 'users' : undefined);
  const { data: cashAccountOptions } = useOptions(
    paying || (detail?.status === 'POSTED' && canPay) ? 'cash-accounts' : undefined,
  );
  const { data: expenseCategoryOptions } = useOptions(editing !== null ? 'expense-categories' : undefined);

  const categoryOptions = useMemo(
    () =>
      (expenseCategoryOptions ?? [])
        .filter((c) => Boolean(c.is_payroll))
        .map((c) => ({ value: c.id, label: c.name ? `${c.code} - ${c.name}` : c.code })),
    [expenseCategoryOptions],
  );

  const employeeOptions = useMemo(
    () => (userOptions ?? []).map((u) => ({ value: u.id, label: u.name ? `${u.name} (${u.code})` : u.code })),
    [userOptions],
  );

  const reload = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['paged', '/payrolls'] });
  }, [qc]);

  const editable = editing === 'new' ? canCreate : detail?.status === 'DRAFT' && canUpdate;

  const watchedLines = (Form.useWatch('lines', form) as FormLineValue[] | undefined) ?? [];

  const liveSummary = useMemo(() => {
    let totalNet = 0;
    let nonPositive = 0;
    for (const l of watchedLines) {
      const net = calcLineNet(l);
      totalNet += net;
      if (net <= 0) nonPositive += 1;
    }
    return { count: watchedLines.length, totalNet, nonPositive };
  }, [watchedLines]);

  const fillDetail = useCallback(
    (d: PayrollDetail) => {
      setDetail(d);
      setSelectedLineIds([]);
      setFormError(null);
      setSuggestError(null);
      setIsDirty(false);
      const deptMap: Record<number, string> = {};
      d.lines.forEach((l) => {
        if (l.department_name) deptMap[l.employee_id] = l.department_name;
      });
      setDeptByEmp(deptMap);
      form.setFieldsValue({
        month: dayjs(`${d.month}-01`),
        note: d.note ?? '',
        lines: d.lines.map((l) => ({
          employee_id: l.employee_id,
          category_id: l.category_id,
          base_salary: Number(l.base_salary),
          allowance: Number(l.allowance),
          bonus: Number(l.bonus),
          deduction: Number(l.deduction),
          note: l.note ?? '',
        })),
      });
    },
    [form],
  );

  const abortSuggest = useCallback(() => {
    suggestAbortRef.current?.abort();
    suggestAbortRef.current = null;
    suggestSeqRef.current += 1;
    setLoadingSuggest(false);
  }, []);

  useEffect(() => abortSuggest, [abortSuggest]);

  useEffect(() => {
    if (!paying || !cashAccountOptions?.length) return;
    if (payForm.getFieldValue('cash_account_id') != null) return;
    const defaultCash = cashAccountOptions.find((a) => Boolean(a.is_default))?.id;
    if (defaultCash != null) {
      payForm.setFieldValue('cash_account_id', defaultCash);
    }
  }, [paying, cashAccountOptions, payForm]);

  const loadSuggest = useCallback(
    async (monthVal: Dayjs) => {
      suggestAbortRef.current?.abort();
      const controller = new AbortController();
      suggestAbortRef.current = controller;
      const seq = ++suggestSeqRef.current;

      setLoadingSuggest(true);
      setSuggestError(null);
      try {
        const res = await api.get<{ items: SuggestRow[] }>('/payrolls/suggest', {
          params: { month: monthVal.format('YYYY-MM') },
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== suggestSeqRef.current) return;
        const deptMap: Record<number, string> = {};
        const lines: FormLineValue[] = res.data.items.map((r) => {
          if (r.department_name) deptMap[r.employee_id] = r.department_name;
          return {
            employee_id: r.employee_id,
            category_id: r.category_id ?? undefined,
            base_salary: Number(r.base_salary),
            allowance: Number(r.allowance),
            bonus: 0,
            deduction: 0,
            note: '',
          };
        });
        setDeptByEmp(deptMap);
        form.setFieldValue('lines', lines);
      } catch (e) {
        if (controller.signal.aborted || seq !== suggestSeqRef.current) return;
        setSuggestError(problemOf(e).title);
      } finally {
        if (seq === suggestSeqRef.current) {
          suggestAbortRef.current = null;
          setLoadingSuggest(false);
        }
      }
    },
    [form],
  );

  const open = useCallback(
    async (id: number | 'new') => {
      abortSuggest();
      form.resetFields();
      setFormError(null);
      setSuggestError(null);
      setSelectedLineIds([]);
      setIsDirty(false);
      if (id === 'new') {
        const initMonth = dayjs();
        setDetail(null);
        setEditing('new');
        form.setFieldsValue({ month: initMonth, note: '', lines: [] });
        await loadSuggest(initMonth);
      } else {
        setEditing(id);
        setDetail(null);
        setLoadingDetail(true);
        try {
          const d = (await api.get<PayrollDetail>(`/payrolls/${id}`)).data;
          fillDetail(d);
        } catch (e) {
          message.error(problemOf(e).title);
          setEditing(null);
        } finally {
          setLoadingDetail(false);
        }
      }
    },
    [abortSuggest, fillDetail, form, loadSuggest, message],
  );

  useOpenParam(open);

  const close = () => {
    abortSuggest();
    setEditing(null);
    setDetail(null);
    setSelectedLineIds([]);
    setIsDirty(false);
    setFormError(null);
    setSuggestError(null);
  };

  const buildPayload = (values: { month?: Dayjs; note?: string; lines?: FormLineValue[] }) => ({
    ...(editing === 'new' ? { month: values.month?.format('YYYY-MM') } : { version: detail?.version }),
    note: values.note?.trim() || null,
    lines: (values.lines ?? []).map((l) => ({
      employee_id: l.employee_id,
      category_id: l.category_id,
      base_salary: String(l.base_salary ?? 0),
      allowance: String(l.allowance ?? 0),
      bonus: String(l.bonus ?? 0),
      deduction: String(l.deduction ?? 0),
      note: l.note?.trim() || null,
    })),
  });

  const saveMutation = useMutation({
    mutationFn: async ({ values, post }: { values: Record<string, unknown>; post: boolean }) => {
      const body = buildPayload(values as { month?: Dayjs; note?: string; lines?: FormLineValue[] });
      const saved = (
        editing === 'new'
          ? await api.post<PayrollDetail>('/payrolls', body)
          : await api.put<PayrollDetail>(`/payrolls/${editing}`, body)
      ).data;
      if (!post) return { detail: saved, postError: null as unknown };
      try {
        const posted = (await api.post<PayrollDetail>(`/payrolls/${saved.id}/post`)).data;
        return { detail: posted, postError: null as unknown };
      } catch (postError) {
        return { detail: saved, postError };
      }
    },
    onSuccess: ({ detail: d, postError }, { post }) => {
      setEditing(d.id);
      fillDetail(d);
      reload();
      if (postError) {
        const p = problemOf(postError);
        setFormError(p.title);
        message.error(`Đã lưu nháp ${d.code}, nhưng chưa ghi sổ được: ${p.title}`);
      } else {
        message.success(post ? `Đã ghi sổ bảng lương ${d.code}` : `Đã lưu bảng lương ${d.code}`);
      }
    },
    onError: (e) => {
      const p = problemOf(e);
      const general = applyFormErrors(form, e);
      const linesErr = p.errors?.lines?.[0];
      if (linesErr) {
        setFormError(linesErr);
        message.error(linesErr);
      } else if (general) {
        setFormError(general);
        message.error(general);
      } else {
        setFormError('Có dòng dữ liệu chưa hợp lệ, vui lòng kiểm tra các ô báo đỏ trong bảng.');
        message.error('Vui lòng kiểm tra các dòng báo lỗi trong bảng lương');
      }
      reload();
    },
  });

  const postOnlyMutation = useMutation({
    mutationFn: async () => (await api.post<PayrollDetail>(`/payrolls/${detail!.id}/post`)).data,
    onSuccess: (d) => {
      message.success(`Đã ghi sổ bảng lương ${d.code}`);
      fillDetail(d);
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/payrolls/${detail!.id}`),
    onSuccess: () => {
      message.success('Đã xoá bảng lương nháp');
      reload();
      close();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const payMutation = useMutation({
    mutationFn: async (v: {
      cash_account_id: number;
      doc_date?: Dayjs | null;
      payment_method?: string;
      bank_reference?: string;
    }) => {
      const body: Record<string, unknown> = {
        cash_account_id: v.cash_account_id,
        doc_date: v.doc_date ? v.doc_date.format('YYYY-MM-DD') : undefined,
        payment_method: v.payment_method || undefined,
        bank_reference: v.bank_reference?.trim() || undefined,
      };
      if (selectedLineIds.length > 0) {
        body.line_ids = selectedLineIds;
      }
      return (await api.post<PayrollDetail>(`/payrolls/${detail!.id}/pay`, body)).data;
    },
    onSuccess: (d) => {
      message.success(`Đã lập và ghi sổ phiếu chi lương cho ${d.code}`);
      setPaying(false);
      fillDetail(d);
      reload();
    },
    onError: (e) => {
      const general = applyFormErrors(payForm, e);
      message.error(general ?? problemOf(e).title);
    },
  });

  const cancelPaymentMutation = useMutation({
    mutationFn: async () =>
      (await api.post<PayrollDetail>(`/payrolls/${detail!.id}/cancel-payment`, {
        cash_voucher_id: cancellingBatch!.cash_voucher_id,
        reason: cancelReason.trim(),
      })).data,
    onSuccess: (d) => {
      message.success(`Đã huỷ đợt chi ${cancellingBatch?.voucher_code ?? ''}`);
      setCancellingBatch(null);
      setCancelReason('');
      fillDetail(d);
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const cancelPayrollMutation = useMutation({
    mutationFn: async () =>
      (await api.post<PayrollDetail>(`/payrolls/${detail!.id}/cancel`, {
        reason: cancelReason.trim(),
      })).data,
    onSuccess: (d) => {
      message.success(`Đã huỷ bảng lương ${d.code}`);
      setCancellingPayroll(false);
      setCancelReason('');
      fillDetail(d);
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const submitForm = (post: boolean) => {
    setFormError(null);
    form
      .validateFields()
      .then((values) => saveMutation.mutate({ values, post }))
      .catch(() => {
        message.error('Vui lòng kiểm tra các trường bắt buộc trên bảng lương');
      });
  };

  const unpaidLines = useMemo(
    () => (detail?.lines ?? []).filter((l) => l.cash_voucher_id == null),
    [detail?.lines],
  );

  const payBatches = useMemo<PayBatch[]>(() => {
    const map = new Map<number, PayBatch>();
    for (const l of detail?.lines ?? []) {
      if (l.cash_voucher_id == null) continue;
      const cur = map.get(l.cash_voucher_id);
      if (cur) {
        cur.employees += 1;
        cur.amount += Number(l.net_amount) || 0;
      } else {
        map.set(l.cash_voucher_id, {
          cash_voucher_id: l.cash_voucher_id,
          voucher_code: l.voucher_code ?? `#${l.cash_voucher_id}`,
          paid_date: l.paid_date,
          employees: 1,
          amount: Number(l.net_amount) || 0,
        });
      }
    }
    return [...map.values()];
  }, [detail?.lines]);

  const targetPayLines = useMemo(() => {
    if (selectedLineIds.length === 0) return unpaidLines;
    const set = new Set(selectedLineIds);
    return unpaidLines.filter((l) => set.has(l.id));
  }, [selectedLineIds, unpaidLines]);

  const targetPayTotal = useMemo(
    () => targetPayLines.reduce((sum, l) => sum + (Number(l.net_amount) || 0), 0),
    [targetPayLines],
  );

  const openPayPopup = () => {
    payForm.resetFields();
    const defaultCash = (cashAccountOptions ?? []).find((a) => Boolean(a.is_default))?.id;
    payForm.setFieldsValue({
      cash_account_id: defaultCash ?? undefined,
      doc_date: dayjs(),
      payment_method: 'TRANSFER',
      bank_reference: '',
    });
    setPaying(true);
  };

  const detailLineSums = useMemo(() => {
    const lines = detail?.lines ?? [];
    return lines.reduce(
      (acc, l) => {
        acc.base += Number(l.base_salary) || 0;
        acc.allowance += Number(l.allowance) || 0;
        acc.bonus += Number(l.bonus) || 0;
        acc.deduction += Number(l.deduction) || 0;
        acc.net += Number(l.net_amount) || 0;
        return acc;
      },
      { base: 0, allowance: 0, bonus: 0, deduction: 0, net: 0 },
    );
  }, [detail?.lines]);

  const listColumns = useMemo<ColumnsType<PayrollRow>>(
    () => [
      {
        title: 'Số bảng lương',
        dataIndex: 'code',
        key: 'code',
        width: 140,
        fixed: 'left',
        render: (c: string, r: PayrollRow) => <a onClick={() => open(r.id)}>{c}</a>,
      },
      {
        title: 'Tháng lương',
        dataIndex: 'month',
        key: 'month',
        width: 115,
        render: (m: string) => <span className="tabular-nums">{fmtMonth(m)}</span>,
      },
      {
        title: 'Ngày hạch toán',
        dataIndex: 'posting_date',
        key: 'posting_date',
        width: 130,
        render: (d: string) => <span className="tabular-nums">{fmtDate(d)}</span>,
      },
      {
        title: 'Số NV',
        dataIndex: 'employees',
        key: 'employees',
        width: 88,
        align: 'right',
        render: (v: number) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Tổng thực lĩnh',
        dataIndex: 'total_net',
        key: 'total_net',
        width: 150,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Đã chi',
        dataIndex: 'paid_amount',
        key: 'paid_amount',
        width: 140,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Chi lương',
        dataIndex: 'payment_status',
        key: 'payment_status',
        width: 130,
        render: (p: PaymentStatus, r: PayrollRow) => (r.status === 'POSTED' ? PAYMENT_TAG[p] : '—'),
      },
      {
        title: 'Trạng thái',
        dataIndex: 'status',
        key: 'status',
        width: 115,
        render: (s: PayrollStatus) => STATUS_TAG[s],
      },
      {
        title: 'Ghi chú',
        dataIndex: 'note',
        key: 'note',
        render: (v: string | null) => v || '—',
      },
    ],
    [open],
  );

  const detailLineColumns = useMemo<ColumnsType<PayrollLineRow>>(
    () => [
      {
        title: 'Nhân viên',
        dataIndex: 'employee_name',
        key: 'employee_name',
        width: 180,
        fixed: 'left',
        render: (name: string, r: PayrollLineRow) => (
          <div>
            <div>{name}</div>
            {r.department_name && <span className="miho-payroll-emp-sub">{r.department_name}</span>}
          </div>
        ),
      },
      {
        title: 'Danh mục lương',
        dataIndex: 'category_name',
        key: 'category_name',
        width: 170,
      },
      {
        title: 'Lương CB',
        dataIndex: 'base_salary',
        key: 'base_salary',
        width: 120,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Phụ cấp',
        dataIndex: 'allowance',
        key: 'allowance',
        width: 110,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Thưởng',
        dataIndex: 'bonus',
        key: 'bonus',
        width: 110,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Khấu trừ',
        dataIndex: 'deduction',
        key: 'deduction',
        width: 110,
        align: 'right',
        render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
      },
      {
        title: 'Thực lĩnh',
        dataIndex: 'net_amount',
        key: 'net_amount',
        width: 130,
        align: 'right',
        render: (v: string) => <Typography.Text strong className="tabular-nums">{fmtNumber(v)}</Typography.Text>,
      },
      {
        title: 'Chi lương',
        key: 'payment',
        width: 165,
        render: (_, r: PayrollLineRow) =>
          r.cash_voucher_id ? (
            <Space size={4} wrap>
              <Link to={`/cash/vouchers?open=${r.cash_voucher_id}`}>{r.voucher_code}</Link>
              {r.paid_date && <span className="miho-text-muted tabular-nums">({fmtDate(r.paid_date)})</span>}
            </Space>
          ) : (
            <Tag color="orange">Chưa chi</Tag>
          ),
      },
      {
        title: 'Ghi chú',
        dataIndex: 'note',
        key: 'note',
        width: 150,
        render: (v: string | null) => v || '—',
      },
    ],
    [],
  );

  if (!canView) {
    return (
      <Card title="Bảng lương tháng">
        <EmptyState description="Bạn chưa được cấp quyền xem bảng lương. Liên hệ quản trị viên để được cấp quyền." />
      </Card>
    );
  }

  const status = detail?.status;
  const isDraftMode = editing === 'new' || status === 'DRAFT';

  const popupExtra = (
    <Space wrap size={8}>
      {status === 'DRAFT' && canDelete && (
        <Popconfirm
          title={`Xoá bảng lương nháp ${detail!.code}?`}
          okText="Xoá"
          cancelText="Không"
          okButtonProps={{ danger: true }}
          onConfirm={() => deleteMutation.mutateAsync()}
        >
          <Button danger icon={<Trash />} loading={deleteMutation.isPending}>
            Xoá nháp
          </Button>
        </Popconfirm>
      )}
      {editable && (
        <Button loading={saveMutation.isPending} onClick={() => submitForm(false)}>
          Lưu nháp
        </Button>
      )}
      {editable && canPost && (
        <Popconfirm
          title="Ghi sổ bảng lương?"
          description="Hệ thống sẽ hạch toán Nợ TK chi phí (6411/6421) / Có TK 334 theo thực lĩnh tại ngày cuối tháng lương."
          okText="Ghi sổ"
          cancelText="Không"
          onConfirm={() => submitForm(true)}
        >
          <Button type="primary" loading={saveMutation.isPending}>
            {editing === 'new' ? 'Lưu & ghi sổ' : 'Ghi sổ'}
          </Button>
        </Popconfirm>
      )}
      {!editable && status === 'DRAFT' && canPost && (
        <Popconfirm
          title={`Ghi sổ bảng lương ${detail!.code}?`}
          description="Hệ thống sẽ hạch toán Nợ TK chi phí (6411/6421) / Có TK 334 theo thực lĩnh tại ngày cuối tháng lương."
          okText="Ghi sổ"
          cancelText="Không"
          onConfirm={() => postOnlyMutation.mutateAsync()}
        >
          <Button type="primary" loading={postOnlyMutation.isPending}>
            Ghi sổ
          </Button>
        </Popconfirm>
      )}
      {status === 'POSTED' && canPay && unpaidLines.length > 0 && (
        <Button type="primary" icon={<Wallet />} onClick={openPayPopup}>
          {selectedLineIds.length > 0
            ? `Chi lương (${selectedLineIds.length} NV)`
            : `Chi lương (${unpaidLines.length} NV còn lại)`}
        </Button>
      )}
      {status === 'POSTED' && canCancel && (
        <Tooltip title={payBatches.length > 0 ? 'Huỷ toàn bộ các đợt chi lương trước khi huỷ bảng lương' : undefined}>
          <Button
            danger
            disabled={payBatches.length > 0}
            onClick={() => {
              setCancelReason('');
              setCancellingPayroll(true);
            }}
          >
            Huỷ bảng lương
          </Button>
        </Tooltip>
      )}
    </Space>
  );

  const removeNonPositiveLines = () => {
    const next = watchedLines.filter((l) => calcLineNet(l) > 0);
    form.setFieldValue('lines', next);
    setIsDirty(true);
  };

  return (
    <Card
      title="Bảng lương tháng"
      extra={
        (canExport || canCreate) && (
          <Space wrap>
            {canExport && (
              <ReportExportButton
                url="/payrolls/export"
                params={exportParams}
                fallbackFilename="bang-luong.xlsx"
                allowed={canExport}
              />
            )}
            {canCreate && (
              <Button type="primary" icon={<Plus />} onClick={() => open('new')}>
                Lập bảng lương
              </Button>
            )}
          </Space>
        )
      }
    >
      <FilterBar
        hideSearch
        onReload={reload}
        onReset={() => {
          setYear(null);
          setStatusFilter(undefined);
          setPaymentFilter(undefined);
          setPage(1);
        }}
      >
        <DatePicker
          picker="year"
          allowClear
          placeholder="Tất cả năm"
          className="miho-w-140"
          suffixIcon={DATE_SUFFIX_ICON}
          value={year}
          onChange={(v) => {
            setYear(v);
            setPage(1);
          }}
        />
        <Select<PayrollStatus>
          allowClear
          placeholder="Trạng thái"
          className="miho-w-140"
          value={statusFilter}
          options={STATUS_OPTIONS}
          onChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
        />
        <Select<PaymentStatus>
          allowClear
          placeholder="Chi lương"
          className="miho-w-160"
          value={paymentFilter}
          options={PAYMENT_STATUS_OPTIONS}
          onChange={(v) => {
            setPaymentFilter(v);
            setPage(1);
          }}
        />
      </FilterBar>

      {list.isError && (
        <Alert
          type="error"
          showIcon
          className="miho-report-error"
          message={problemOf(list.error).title}
          action={
            <Button size="small" onClick={() => list.refetch()}>
              Thử lại
            </Button>
          }
        />
      )}

      <DataTable<PayrollRow>
        tableKey="payrolls"
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        columns={listColumns}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        pagination={{
          current: page,
          pageSize: 20,
          total: list.data?.total ?? 0,
          onChange: setPage,
          showSizeChanger: false,
        }}
        locale={{
          emptyText: (
            <EmptyState
              description="Chưa có bảng lương nào phù hợp bộ lọc"
              actionLabel={canCreate ? 'Lập bảng lương' : undefined}
              onAction={canCreate ? () => open('new') : undefined}
            />
          ),
        }}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={1180}
        onClose={close}
        isDirty={editable && isDirty}
        loading={loadingDetail}
        title={
          editing === 'new'
            ? 'Lập bảng lương tháng'
            : detail
              ? `Bảng lương ${detail.code} — Tháng ${fmtMonth(detail.month)}`
              : 'Chi tiết bảng lương'
        }
        extra={popupExtra}
      >
        {status === 'CANCELLED' && detail && (
          <Alert
            type="error"
            showIcon
            className="miho-mb-3"
            message={`Đã huỷ lúc ${fmtDateTime(detail.cancelled_at)}: ${detail.cancel_reason ?? ''}`}
          />
        )}

        {isDraftMode ? (
          <Form
            form={form}
            layout="vertical"
            disabled={!editable}
            onValuesChange={() => setIsDirty(true)}
          >
            <FormSection
              title="Thông tin kỳ lương"
              description="Mỗi tháng chỉ lập một bảng lương còn hiệu lực; ngày hạch toán là ngày cuối tháng lương"
              icon={<CalendarBlank weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={8}>
                  <Form.Item
                    name="month"
                    label="Tháng lương"
                    rules={[{ required: true, message: 'Chọn tháng lương' }]}
                  >
                    <DatePicker
                      picker="month"
                      format="MM/YYYY"
                      allowClear={false}
                      disabled={editing !== 'new'}
                      suffixIcon={DATE_SUFFIX_ICON}
                      className="miho-w-full"
                      onChange={(m) => {
                        if (m && editing === 'new') {
                          void loadSuggest(m);
                        }
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={16}>
                  <Form.Item name="note" label="Ghi chú">
                    <Input maxLength={512} placeholder="Ghi chú chung của bảng lương tháng…" />
                  </Form.Item>
                </Col>
              </Row>
              {editing === 'new' && (
                <div className="miho-payroll-month-row">
                  <Button
                    size="small"
                    icon={<ArrowClockwise />}
                    loading={loadingSuggest}
                    onClick={() => {
                      const m = form.getFieldValue('month') as Dayjs | undefined;
                      if (m) void loadSuggest(m);
                    }}
                  >
                    Nạp lại dòng gợi ý theo tháng đã chọn
                  </Button>
                  <Typography.Text type="secondary" className="miho-text-xs">
                    Gợi ý lấy lương cơ bản và phụ cấp từ bảng lương đã ghi sổ gần nhất.
                  </Typography.Text>
                </div>
              )}
            </FormSection>

            {suggestError && (
              <Alert type="error" showIcon className="miho-mb-3" message={`Không tải được gợi ý: ${suggestError}`} />
            )}

            {formError && (
              <Alert type="error" showIcon className="miho-mb-3" message={formError} />
            )}

            <div className="miho-payroll-summary-bar">
              <div className="miho-payroll-summary-metrics">
                <div className="miho-payroll-metric">
                  <span className="miho-payroll-metric-label">Số nhân viên</span>
                  <span className="miho-payroll-metric-value tabular-nums">{fmtNumber(liveSummary.count)}</span>
                </div>
                <div className="miho-payroll-metric">
                  <span className="miho-payroll-metric-label">Tổng thực lĩnh (tạm tính)</span>
                  <span className="miho-payroll-metric-value miho-payroll-metric-value--primary tabular-nums">
                    {fmtNumber(liveSummary.totalNet)}
                  </span>
                </div>
              </div>
              {editable && liveSummary.nonPositive > 0 && (
                <Button size="small" danger onClick={removeNonPositiveLines}>
                  Bỏ {liveSummary.nonPositive} dòng thực lĩnh ≤ 0
                </Button>
              )}
            </div>

            <FormSection
              title="Danh sách lương nhân viên"
              description="Thực lĩnh = Lương cơ bản + Phụ cấp + Thưởng − Khấu trừ (phải lớn hơn 0; bộ phận tự lấy theo nhân viên)"
              icon={<Users weight="duotone" />}
            >
              <Spin spinning={loadingSuggest}>
                <Form.List name="lines">
                  {(fields, { add, remove }) => (
                    <>
                      <Table
                        size="small"
                        tableLayout="fixed"
                        className="miho-payroll-lines-table"
                        dataSource={fields}
                        rowKey="key"
                        pagination={false}
                        scroll={{ x: editable ? 1420 : 1372 }}
                        locale={{ emptyText: 'Chưa có nhân viên nào trong bảng lương' }}
                        columns={[
                          {
                            title: '#',
                            key: 'idx',
                            width: 44,
                            align: 'center',
                            render: (_, __, idx) => <span className="tabular-nums">{idx + 1}</span>,
                          },
                          {
                            title: 'Nhân viên',
                            key: 'employee_id',
                            width: 220,
                            render: (_, field) => {
                              const empId = watchedLines[field.name]?.employee_id;
                              const dept = empId ? deptByEmp[empId] : undefined;
                              return (
                                <div>
                                  <Form.Item
                                    name={[field.name, 'employee_id']}
                                    rules={[{ required: true, message: 'Chọn NV' }]}
                                  >
                                    <Select
                                      showSearch
                                      optionFilterProp="label"
                                      suffixIcon={SELECT_SUFFIX_ICON}
                                      placeholder="Chọn nhân viên"
                                      options={employeeOptions}
                                    />
                                  </Form.Item>
                                  {dept && <span className="miho-payroll-emp-sub">{dept}</span>}
                                </div>
                              );
                            },
                          },
                          {
                            title: 'Danh mục lương',
                            key: 'category_id',
                            width: 200,
                            render: (_, field) => (
                              <Form.Item
                                name={[field.name, 'category_id']}
                                rules={[{ required: true, message: 'Chọn danh mục' }]}
                              >
                                <Select
                                  showSearch
                                  optionFilterProp="label"
                                  suffixIcon={SELECT_SUFFIX_ICON}
                                  placeholder="Chọn DM lương"
                                  options={categoryOptions}
                                />
                              </Form.Item>
                            ),
                          },
                          {
                            title: 'Lương CB',
                            key: 'base_salary',
                            width: 156,
                            render: (_, field) => (
                              <Form.Item name={[field.name, 'base_salary']}>
                                <InputNumber<number>
                                  min={0}
                                  controls={false}
                                  className="miho-w-full tabular-nums"
                                  {...MONEY_INPUT}
                                />
                              </Form.Item>
                            ),
                          },
                          {
                            title: 'Phụ cấp',
                            key: 'allowance',
                            width: 148,
                            render: (_, field) => (
                              <Form.Item name={[field.name, 'allowance']}>
                                <InputNumber<number>
                                  min={0}
                                  controls={false}
                                  className="miho-w-full tabular-nums"
                                  {...MONEY_INPUT}
                                />
                              </Form.Item>
                            ),
                          },
                          {
                            title: 'Thưởng',
                            key: 'bonus',
                            width: 148,
                            render: (_, field) => (
                              <Form.Item name={[field.name, 'bonus']}>
                                <InputNumber<number>
                                  min={0}
                                  controls={false}
                                  className="miho-w-full tabular-nums"
                                  {...MONEY_INPUT}
                                />
                              </Form.Item>
                            ),
                          },
                          {
                            title: 'Khấu trừ',
                            key: 'deduction',
                            width: 148,
                            render: (_, field) => (
                              <Form.Item name={[field.name, 'deduction']}>
                                <InputNumber<number>
                                  min={0}
                                  controls={false}
                                  className="miho-w-full tabular-nums"
                                  {...MONEY_INPUT}
                                />
                              </Form.Item>
                            ),
                          },
                          {
                            title: 'Thực lĩnh',
                            key: 'net',
                            width: 140,
                            align: 'right',
                            render: (_, field) => {
                              const net = calcLineNet(watchedLines[field.name]);
                              return (
                                <span
                                  className={
                                    net <= 0
                                      ? 'miho-text-danger miho-font-medium tabular-nums'
                                      : 'miho-font-medium tabular-nums'
                                  }
                                >
                                  {fmtNumber(net)}
                                </span>
                              );
                            },
                          },
                          {
                            title: 'Ghi chú',
                            key: 'note',
                            width: 160,
                            render: (_, field) => (
                              <Form.Item name={[field.name, 'note']}>
                                <Input maxLength={512} placeholder="Ghi chú…" />
                              </Form.Item>
                            ),
                          },
                          ...(editable
                            ? [
                                {
                                  title: '',
                                  key: 'remove',
                                  width: 48,
                                  align: 'center' as const,
                                  render: (_: unknown, field: { name: number }) => (
                                    <Tooltip title="Xoá dòng">
                                      <Button
                                        size="small"
                                        type="text"
                                        danger
                                        icon={<Trash />}
                                        aria-label="Xoá dòng"
                                        onClick={() => {
                                          remove(field.name);
                                          setIsDirty(true);
                                        }}
                                      />
                                    </Tooltip>
                                  ),
                                },
                              ]
                            : []),
                        ]}
                      />
                      {editable && (
                        <Button
                          type="dashed"
                          icon={<Plus />}
                          className="miho-mt-3"
                          onClick={() => {
                            add({
                              category_id: categoryOptions[0]?.value,
                              base_salary: 0,
                              allowance: 0,
                              bonus: 0,
                              deduction: 0,
                              note: '',
                            });
                            setIsDirty(true);
                          }}
                        >
                          Thêm nhân viên
                        </Button>
                      )}
                    </>
                  )}
                </Form.List>
              </Spin>
            </FormSection>
          </Form>
        ) : detail ? (
          <>
            <FormSection
              title="Thông tin chung"
              icon={<Receipt weight="duotone" />}
              variant="subtle"
            >
              <Descriptions size="small" bordered column={{ xs: 1, sm: 2, md: 3 }}>
                <Descriptions.Item label="Số bảng lương">{detail.code}</Descriptions.Item>
                <Descriptions.Item label="Tháng lương">{fmtMonth(detail.month)}</Descriptions.Item>
                <Descriptions.Item label="Ngày hạch toán">{fmtDate(detail.posting_date)}</Descriptions.Item>
                <Descriptions.Item label="Trạng thái">{STATUS_TAG[detail.status]}</Descriptions.Item>
                <Descriptions.Item label="Chi lương">
                  {detail.status === 'POSTED' ? PAYMENT_TAG[detail.payment_status] : '—'}
                </Descriptions.Item>
                <Descriptions.Item label="Số nhân viên">
                  <span className="tabular-nums">{fmtNumber(detail.lines.length)}</span>
                </Descriptions.Item>
                <Descriptions.Item label="Tổng thực lĩnh">
                  <Typography.Text strong className="tabular-nums">{fmtNumber(detail.total_net)}</Typography.Text>
                </Descriptions.Item>
                <Descriptions.Item label="Đã chi">
                  <span className="tabular-nums">{fmtNumber(detail.paid_amount)}</span>
                </Descriptions.Item>
                <Descriptions.Item label="Còn phải chi">
                  <span className="tabular-nums">
                    {fmtNumber(Math.max(0, Number(detail.total_net) - Number(detail.paid_amount)))}
                  </span>
                </Descriptions.Item>
                <Descriptions.Item label="Người lập">{detail.created_by_name ?? '—'}</Descriptions.Item>
                <Descriptions.Item label="Ghi sổ lúc">{fmtDateTime(detail.posted_at) || '—'}</Descriptions.Item>
                <Descriptions.Item label="Bút toán">
                  {detail.journal_codes.length ? detail.journal_codes.join(', ') : '—'}
                </Descriptions.Item>
                {detail.note && (
                  <Descriptions.Item label="Ghi chú" span={3}>
                    {detail.note}
                  </Descriptions.Item>
                )}
              </Descriptions>
            </FormSection>

            <FormSection
              title="Chi tiết lương từng nhân viên"
              description={
                detail.status === 'POSTED' && canPay && unpaidLines.length > 0
                  ? 'Tick chọn các dòng chưa chi để chi một phần, hoặc bấm Chi lương trực tiếp để chi toàn bộ dòng còn lại'
                  : undefined
              }
              icon={<CurrencyCircleDollar weight="duotone" />}
            >
              <Table<PayrollLineRow>
                size="small"
                rowKey="id"
                dataSource={detail.lines}
                columns={detailLineColumns}
                pagination={false}
                scroll={{ x: 1120 }}
                rowSelection={
                  detail.status === 'POSTED' && canPay && unpaidLines.length > 0
                    ? {
                        selectedRowKeys: selectedLineIds,
                        onChange: (keys) => setSelectedLineIds(keys as number[]),
                        getCheckboxProps: (r) => ({ disabled: r.cash_voucher_id != null }),
                      }
                    : undefined
                }
                summary={() => {
                  const hasSel = detail.status === 'POSTED' && canPay && unpaidLines.length > 0;
                  return (
                    <Table.Summary fixed>
                      <Table.Summary.Row>
                        {hasSel && <Table.Summary.Cell index={0} />}
                        <Table.Summary.Cell index={hasSel ? 1 : 0} colSpan={2}>
                          Tổng cộng ({detail.lines.length} NV)
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 3 : 2} align="right">
                          <span className="tabular-nums">{fmtNumber(detailLineSums.base)}</span>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 4 : 3} align="right">
                          <span className="tabular-nums">{fmtNumber(detailLineSums.allowance)}</span>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 5 : 4} align="right">
                          <span className="tabular-nums">{fmtNumber(detailLineSums.bonus)}</span>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 6 : 5} align="right">
                          <span className="tabular-nums">{fmtNumber(detailLineSums.deduction)}</span>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 7 : 6} align="right">
                          <span className="tabular-nums">{fmtNumber(detailLineSums.net)}</span>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={hasSel ? 8 : 7} colSpan={2} />
                      </Table.Summary.Row>
                    </Table.Summary>
                  );
                }}
              />
            </FormSection>

            {payBatches.length > 0 && (
              <FormSection
                title="Các đợt chi lương"
                description="Mỗi đợt chi gắn với một phiếu chi đã ghi sổ; huỷ đợt chi sẽ huỷ phiếu chi và trả các dòng về Chưa chi"
                icon={<Bank weight="duotone" />}
                variant="subtle"
              >
                <div className="miho-payroll-batches">
                  {payBatches.map((b) => (
                    <div key={b.cash_voucher_id} className="miho-payroll-batch-row">
                      <div className="miho-payroll-batch-info">
                        <Link to={`/cash/vouchers?open=${b.cash_voucher_id}`}>{b.voucher_code}</Link>
                        <span className="miho-text-secondary tabular-nums">Ngày chi: {fmtDate(b.paid_date)}</span>
                        <span className="miho-text-secondary tabular-nums">{b.employees} NV</span>
                        <Typography.Text strong className="tabular-nums">{fmtNumber(b.amount)}</Typography.Text>
                      </div>
                      {detail.status === 'POSTED' && canCancelPayment && (
                        <Button
                          size="small"
                          danger
                          onClick={() => {
                            setCancelReason('');
                            setCancellingBatch(b);
                          }}
                        >
                          Huỷ đợt chi
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </FormSection>
            )}
          </>
        ) : null}
      </CrudPopup>

      <CrudPopup
        open={paying}
        variant="compact"
        width={520}
        title={`Chi lương — ${detail?.code ?? ''}`}
        okText="Xác nhận chi lương"
        cancelText="Đóng"
        confirmLoading={payMutation.isPending}
        onClose={() => setPaying(false)}
        onOk={() => payForm.validateFields().then((v) => payMutation.mutate(v)).catch(() => undefined)}
      >
        <Alert
          type="info"
          showIcon
          className="miho-mb-3"
          message={
            selectedLineIds.length > 0
              ? `Chi lương cho ${targetPayLines.length} nhân viên đã chọn — tổng ${fmtNumber(targetPayTotal)}`
              : `Chi lương cho toàn bộ ${targetPayLines.length} nhân viên còn lại — tổng ${fmtNumber(targetPayTotal)}`
          }
          description="Hệ thống sẽ tự động lập và ghi sổ một phiếu chi (Nợ TK 334 / Có quỹ đã chọn)."
        />
        <Form form={payForm} layout="vertical">
          <Form.Item
            name="cash_account_id"
            label="Quỹ chi"
            rules={[{ required: true, message: 'Chọn tài khoản quỹ chi' }]}
          >
            <RefSelect catalog="cash-accounts" placeholder="Chọn tài khoản quỹ" allowClear={false} />
          </Form.Item>
          <Row gutter={[16, 0]}>
            <Col xs={24} sm={12}>
              <Form.Item name="doc_date" label="Ngày chi">
                <DatePicker format="DD/MM/YYYY" suffixIcon={DATE_SUFFIX_ICON} className="miho-w-full" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="payment_method" label="Hình thức thanh toán">
                <Select suffixIcon={SELECT_SUFFIX_ICON} options={PAYMENT_METHOD_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="bank_reference" label="Mã giao dịch ngân hàng (tuỳ chọn)">
            <Input maxLength={128} placeholder="Số tham chiếu chuyển khoản…" />
          </Form.Item>
        </Form>
      </CrudPopup>

      <CrudPopup
        open={cancellingBatch !== null}
        variant="confirm"
        title={`Huỷ đợt chi ${cancellingBatch?.voucher_code ?? ''}`}
        okText="Huỷ đợt chi"
        cancelText="Đóng"
        okDanger
        okDisabled={!cancelReason.trim()}
        confirmLoading={cancelPaymentMutation.isPending}
        onClose={() => setCancellingBatch(null)}
        onOk={() => cancelPaymentMutation.mutateAsync()}
      >
        <Typography.Paragraph type="secondary">
          Phiếu chi <strong>{cancellingBatch?.voucher_code}</strong> ({cancellingBatch?.employees ?? 0} NV ·{' '}
          <span className="tabular-nums">{fmtNumber(cancellingBatch?.amount ?? 0)}</span>) sẽ bị huỷ và các dòng
          lương thuộc đợt này sẽ trở lại trạng thái Chưa chi.
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          maxLength={400}
          placeholder="Nhập lý do huỷ đợt chi…"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </CrudPopup>

      <CrudPopup
        open={cancellingPayroll}
        variant="confirm"
        title={`Huỷ bảng lương ${detail?.code ?? ''}`}
        okText="Huỷ bảng lương"
        cancelText="Đóng"
        okDanger
        okDisabled={!cancelReason.trim()}
        confirmLoading={cancelPayrollMutation.isPending}
        onClose={() => setCancellingPayroll(false)}
        onOk={() => cancelPayrollMutation.mutateAsync()}
      >
        <Typography.Paragraph type="secondary">
          Bút toán đảo sẽ được ghi vào tháng lương nếu kỳ kế toán còn mở, ngược lại sẽ ghi vào ngày huỷ. Chỉ huỷ được
          khi bảng lương chưa có đợt chi nào.
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          maxLength={400}
          placeholder="Nhập lý do huỷ bảng lương…"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </CrudPopup>
    </Card>
  );
}
