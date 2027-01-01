import { useState } from 'react';
import { App, Button, Card, Popconfirm, Select, Space, Tag } from 'antd';
import { ArrowsClockwise, Printer } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { useOptions } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import FilterBar, { type ActiveFilterChip } from '@/components/ui/FilterBar';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportExportButton } from '@/pages/reports/reportCommon';

interface JLine {
  account_code: string;
  account_name: string;
  debit: string;
  credit: string;
  partner_name: string | null;
}

interface Entry {
  id: number;
  code: string;
  entry_date: string;
  source_type: string | null;
  source_id: number | null;
  source_code: string | null;
  event_code: string | null;
  description: string;
  is_manual: boolean;
  status: string;
  reversal_of_code: string | null;
  link: string | null;
  lines: JLine[];
}

interface JournalData {
  items: Entry[];
  total: number;
  page: number;
  page_size: number;
  total_debit: string;
  total_credit: string;
}

/** Một dòng hiển thị = một dòng bút toán; các cột của bút toán gộp ô theo số dòng. */
type Row = JLine & { key: string; entry: Entry; first: boolean; span: number };

const fmtDate = (d: string) => dayjs(d).format('DD/MM/YYYY');

function rowsOf(entries: Entry[]): Row[] {
  return entries.flatMap((e) => e.lines.map((l, i) => ({ ...l, key: `${e.id}-${i}`, entry: e, first: i === 0, span: e.lines.length })));
}

/** In sổ nhật ký chung (mẫu S03a-DN rút gọn) qua hộp thoại in của trình duyệt. */
function printJournal(entries: Entry[], from: string, to: string, totalDebit: string, totalCredit: string) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const n = (v: string) => (Number(v) ? esc(fmtNumber(v)) : '');
  const body = rowsOf(entries).map((r) => `<tr>${r.first ? `<td rowspan="${r.span}">${esc(fmtDate(r.entry.entry_date))}</td>
    <td rowspan="${r.span}">${esc(r.entry.source_code ?? r.entry.code)}</td><td rowspan="${r.span}">${esc(r.entry.description)}</td>` : ''}
    <td>${esc(r.account_code)}</td><td class="r">${n(r.debit)}</td><td class="r">${n(r.credit)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>SỔ NHẬT KÝ CHUNG</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:16px}h1{text-align:center;font-size:18px;margin:4px 0}.c{text-align:center}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:3px 5px;vertical-align:top}th{background:#f0f0f0}
    .r{text-align:right}.sign{display:flex;justify-content:space-around;margin-top:30px;text-align:center}</style></head><body>
    <h1>SỔ NHẬT KÝ CHUNG</h1><div class="c">Từ ngày ${esc(fmtDate(from))} đến ngày ${esc(fmtDate(to))}</div>
    <table><thead><tr><th>Ngày ghi sổ</th><th>Số hiệu chứng từ</th><th>Diễn giải</th><th>Số hiệu TK</th><th>Nợ</th><th>Có</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr><td colspan="4"><b>Cộng phát sinh</b></td><td class="r"><b>${n(totalDebit)}</b></td>
    <td class="r"><b>${n(totalCredit)}</b></td></tr></tfoot></table>
    <div class="sign"><div><b>Người ghi sổ</b><br><i>(Ký, họ tên)</i></div><div><b>Kế toán trưởng</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Giám đốc</b><br><i>(Ký, họ tên, đóng dấu)</i></div></div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export default function JournalPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [account, setAccount] = useState<number>();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data: accounts } = useOptions('gl-accounts');
  const canExport = can('accounting.journal.view') && can('accounting.journal.export');
  const params = { from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD'), account_id: account, q: q || undefined };
  const journal = useQuery({
    queryKey: ['journal', params, page],
    queryFn: async () => (await api.get<JournalData>('/accounting/journal', { params: { ...params, page, page_size: 50 } })).data,
    placeholderData: (prev) => prev,
  });
  const d = journal.data;

  const rebuild = useMutation({
    mutationFn: async () => (await api.post<{ deleted: number; created: number }>('/accounting/journal/rebuild')).data,
    onSuccess: (r) => {
      message.success(`Đã dựng lại sổ các kỳ đang mở: xoá ${r.deleted}, sinh ${r.created} bút toán`);
      qc.invalidateQueries({ queryKey: ['journal'] });
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  /** In toàn bộ bút toán theo bộ lọc (tải hết các trang). */
  const print = async () => {
    const all: Entry[] = [];
    for (let p = 1; ; p += 1) {
      const r = (await api.get<JournalData>('/accounting/journal', { params: { ...params, page: p, page_size: 200 } })).data;
      all.push(...r.items);
      if (all.length >= r.total || r.items.length === 0) {
        printJournal(all, params.from, params.to, r.total_debit, r.total_credit);
        return;
      }
    }
  };

  const span = (r: Row) => ({ rowSpan: r.first ? r.span : 0 });
  const selectedAccount = accounts?.find((a) => a.id === account);
  const activeFilters: ActiveFilterChip[] = [
    ...(selectedAccount
      ? [{
        key: 'account',
        label: 'Tài khoản',
        value: `${selectedAccount.code} - ${selectedAccount.name}`,
        onRemove: () => { setAccount(undefined); setPage(1); },
      }]
      : []),
  ];

  return (
    <Card title="Sổ nhật ký chung"
      extra={
        <Space wrap>
          {can('accounting.journal.regenerate') && (
            <Popconfirm title="Dựng lại sổ"
              description="Xoá bút toán tự động của các kỳ đang mở và sinh lại theo ánh xạ tài khoản hiện tại?"
              okText="Dựng lại" cancelText="Không" onConfirm={() => rebuild.mutateAsync()}>
              <Button icon={<ArrowsClockwise />} loading={rebuild.isPending}>Dựng lại sổ</Button>
            </Popconfirm>
          )}
          {canExport && (
            <ReportExportButton
              url="/accounting/journal/export"
              params={params}
              fallbackFilename="so-nhat-ky-chung.xlsx"
              allowed={canExport}
            />
          )}
          <Button icon={<Printer />} onClick={print} disabled={!d?.total}>In sổ</Button>
        </Space>
      }>
      <FilterBar
        search={q}
        onSearch={(v) => { setQ(v); setPage(1); }}
        placeholder="Số bút toán, chứng từ, diễn giải"
        activeFilters={activeFilters}
        onReload={() => journal.refetch()}
        onReset={() => {
          setAccount(undefined);
          setRange([dayjs().startOf('month'), dayjs()]);
          setPage(1);
        }}
      >
        <ResponsiveRangePicker
          value={range}
          onChange={(r) => { setRange(r); setPage(1); }}
        />
        <Select
          className="miho-w-280"
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Lọc theo TK (gồm TK con)"
          value={account}
          onChange={(v) => { setAccount(v); setPage(1); }}
          options={(accounts ?? []).map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
        />
      </FilterBar>
      <DataTable<Row> tableKey="journal"
        rowKey="key" size="small" bordered loading={journal.isFetching} dataSource={rowsOf(d?.items ?? [])}
        pagination={false}
        columns={[
          { title: 'Ngày', key: 'date', width: 95, onCell: span, render: (_, r) => fmtDate(r.entry.entry_date) },
          { title: 'Số bút toán', key: 'code', width: 150, onCell: span, render: (_, r) => (
            <>
              <div>{r.entry.code}</div>
              {r.entry.status === 'REVERSED' && <Tag color="orange">Đã đảo</Tag>}
              {r.entry.reversal_of_code && <Tag color="red">Đảo {r.entry.reversal_of_code}</Tag>}
            </>
          ) },
          { title: 'Chứng từ gốc', key: 'src', width: 140, onCell: span, render: (_, r) => (
            r.entry.link && r.entry.source_id
              ? <a onClick={() => navigate(`${r.entry.link}?open=${r.entry.source_id}`)}>{r.entry.source_code}</a>
              : r.entry.source_code
          ) },
          { title: 'Diễn giải', key: 'desc', onCell: span, render: (_, r) => r.entry.description },
          { title: 'TK', dataIndex: 'account_code', width: 80 },
          { title: 'Tên TK', dataIndex: 'account_name', width: 220, ellipsis: true },
          { title: 'Nợ', dataIndex: 'debit', width: 130, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
          { title: 'Có', dataIndex: 'credit', width: 130, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
          { title: 'Đối tượng', dataIndex: 'partner_name', width: 180, ellipsis: true },
        ]}
        totals={d && [{
          label: `Cộng phát sinh theo bộ lọc (${d.total} bút toán)`,
          values: { debit: fmtNumber(d.total_debit), credit: fmtNumber(d.total_credit) },
        }]}
      />
      {d && d.total > d.page_size && (
        <Space className="miho-mt-3 miho-flex-end-full">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang trước</Button>
          <span>Trang {page} / {Math.ceil(d.total / d.page_size)}</span>
          <Button disabled={page * d.page_size >= d.total} onClick={() => setPage(page + 1)}>Trang sau</Button>
        </Space>
      )}
    </Card>
  );
}
