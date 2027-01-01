import { useMemo, useState } from 'react';
import { App, Button, Card, Descriptions, Select, Space, Typography } from 'antd';
import { CaretLeft, CaretRight, Printer } from '@phosphor-icons/react';
import dayjs, { type Dayjs } from 'dayjs';
import { problemOf } from '@/api/client';
import { fetchAllCursor, useCursorPaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import FilterBar from '@/components/ui/FilterBar';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportExportButton } from '@/pages/reports/reportCommon';
import { useCashAccounts, type CashAccount } from './CashAccountsPage';

interface BookRow {
  id: number;
  code: string;
  voucher_type: string;
  posting_date: string;
  reason: string;
  object_name: string | null;
  receipt: string;
  payment: string;
  balance: string;
}

/** Phần đầu sổ quỹ đi kèm trang dòng (`items`, `next_cursor`). */
interface BookHead {
  account: CashAccount;
  from: string;
  to: string;
  opening: string;
  total_in: string;
  total_out: string;
  closing: string;
}

type Book = BookHead & { items: BookRow[] };

const fmtDate = (d: string) => dayjs(d).format('DD/MM/YYYY');

/** In sổ quỹ (mẫu S07-DN / S08-DN rút gọn) qua hộp thoại in của trình duyệt. */
function printBook(b: Book) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const n = (v: string | number) => esc(fmtNumber(v));
  const rows = b.items.map((r) => `<tr><td>${esc(fmtDate(r.posting_date))}</td><td>${r.voucher_type !== 'PAYMENT' && Number(r.receipt) ? esc(r.code) : ''}</td>
    <td>${Number(r.payment) ? esc(r.code) : ''}</td><td>${esc(r.reason)}${r.object_name ? ` — ${esc(r.object_name)}` : ''}</td>
    <td class="r">${Number(r.receipt) ? n(r.receipt) : ''}</td><td class="r">${Number(r.payment) ? n(r.payment) : ''}</td><td class="r">${n(r.balance)}</td></tr>`).join('');
  const title = b.account.account_type === 'CASH' ? 'SỔ QUỸ TIỀN MẶT' : 'SỔ TIỀN GỬI';
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${title}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:16px}h1{text-align:center;font-size:18px;margin:4px 0}.c{text-align:center}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:3px 5px}th{background:#f0f0f0}.r{text-align:right}
    .sign{display:flex;justify-content:space-around;margin-top:30px;text-align:center}</style></head><body>
    <h1>${title}</h1><div class="c">Quỹ: <b>${esc(b.account.code)} - ${esc(b.account.name)}</b> (TK ${esc(b.account.gl_account_code)})</div>
    <div class="c">Từ ngày ${esc(fmtDate(b.from))} đến ngày ${esc(fmtDate(b.to))}</div>
    <table><thead><tr><th>Ngày</th><th>Số phiếu thu</th><th>Số phiếu chi</th><th>Diễn giải</th><th>Thu</th><th>Chi</th><th>Tồn</th></tr></thead>
    <tbody><tr><td colspan="6"><b>Số dư đầu kỳ</b></td><td class="r"><b>${n(b.opening)}</b></td></tr>${rows}</tbody>
    <tfoot><tr><td colspan="4"><b>Cộng phát sinh</b></td><td class="r"><b>${n(b.total_in)}</b></td><td class="r"><b>${n(b.total_out)}</b></td><td></td></tr>
    <tr><td colspan="6"><b>Số dư cuối kỳ</b></td><td class="r"><b>${n(b.closing)}</b></td></tr></tfoot></table>
    <div class="sign"><div><b>Thủ quỹ</b><br><i>(Ký, họ tên)</i></div><div><b>Kế toán trưởng</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Giám đốc</b><br><i>(Ký, họ tên, đóng dấu)</i></div></div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export default function CashBookPage() {
  const { can } = useAuth();
  const { data: accounts } = useCashAccounts();
  const [account, setAccount] = useState<number>();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [q, setQ] = useState('');
  const accountId = account ?? accounts?.find((a) => a.is_default)?.id ?? accounts?.[0]?.id;
  const { message } = App.useApp();
  const [printing, setPrinting] = useState(false);
  const canExport = can('cash.book.view') && can('cash.book.export');
  const url = `/cash-accounts/${accountId}/book`;
  const params = { from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD') };
  const book = useCursorPaged<BookRow, BookHead>(url, { ...params, page_size: 100 },
    { cursorParam: 'after', enabled: !!accountId });
  const b = book.data;
  const filteredItems = useMemo(() => {
    const items = b?.items ?? [];
    const term = q.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (r) =>
        r.code.toLowerCase().includes(term) ||
        r.reason.toLowerCase().includes(term) ||
        (r.object_name ?? '').toLowerCase().includes(term),
    );
  }, [b?.items, q]);
  // In cả kỳ: tải hết các trang (500 dòng / lần).
  const print = async () => {
    setPrinting(true);
    try {
      printBook(await fetchAllCursor<BookRow, BookHead>(url, params));
    } catch (e) {
      message.error(problemOf(e).title);
    } finally {
      setPrinting(false);
    }
  };
  return (
    <Card
      title="Sổ quỹ"
      extra={(canExport || b) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url={accountId ? `/cash-accounts/${accountId}/book/export` : ''}
              params={params}
              fallbackFilename="so-quy.xlsx"
              allowed={canExport}
              disabled={!accountId}
            />
          )}
          {b && <Button icon={<Printer />} loading={printing} onClick={print}>In sổ quỹ</Button>}
        </Space>
      )}
    >
      <FilterBar
        search={q}
        onSearch={setQ}
        placeholder="Tìm số phiếu, diễn giải, đối tượng…"
        onReload={() => book.refetch()}
        onReset={() => {
          setQ('');
          setAccount(undefined);
          setRange([dayjs().startOf('month'), dayjs()]);
        }}
      >
        <Select
          className="miho-w-280"
          value={accountId}
          onChange={setAccount}
          placeholder="Chọn quỹ"
          options={(accounts ?? []).map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
        />
        <ResponsiveRangePicker value={range} onChange={setRange} />
      </FilterBar>
      {b && (
        <Descriptions size="small" bordered column={4} className="miho-mb-3">
          <Descriptions.Item label="Số dư đầu kỳ">{fmtNumber(b.opening)}</Descriptions.Item>
          <Descriptions.Item label="Tổng thu">{fmtNumber(b.total_in)}</Descriptions.Item>
          <Descriptions.Item label="Tổng chi">{fmtNumber(b.total_out)}</Descriptions.Item>
          <Descriptions.Item label="Số dư cuối kỳ"><b>{fmtNumber(b.closing)}</b></Descriptions.Item>
        </Descriptions>
      )}
      <DataTable<BookRow>
        tableKey="cash-book"
        rowKey="id" size="small" loading={book.isFetching} dataSource={filteredItems} pagination={false}
        footer={() => (
          <Space className="miho-flex-end-full">
            <Typography.Text type="secondary">Trang {book.pageNo} (100 dòng / trang)</Typography.Text>
            <Button icon={<CaretLeft />} disabled={!book.prev || book.isFetching} onClick={book.prev}>Trước</Button>
            <Button disabled={!book.next || book.isFetching} onClick={book.next}>Sau <CaretRight /></Button>
          </Space>
        )}
        columns={[
          { title: 'Ngày', dataIndex: 'posting_date', width: 100, render: fmtDate },
          { title: 'Số phiếu', dataIndex: 'code', width: 120 },
          { title: 'Diễn giải', dataIndex: 'reason' },
          { title: 'Đối tượng', dataIndex: 'object_name', width: 220 },
          { title: 'Thu', dataIndex: 'receipt', width: 130, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
          { title: 'Chi', dataIndex: 'payment', width: 130, align: 'right', render: (v) => (Number(v) ? fmtNumber(v) : '') },
          { title: 'Tồn', dataIndex: 'balance', width: 140, align: 'right', render: fmtNumber },
        ]}
      />
    </Card>
  );
}
