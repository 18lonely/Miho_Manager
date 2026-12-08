import { useState } from 'react';
import { Button, Card, DatePicker, Select, Space, Table, Tabs } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/api/client';
import { useOptions } from '@/api/hooks';
import { fmtNumber } from '@/components/common';

interface TbRow {
  id: number;
  code: string;
  name: string;
  level: number;
  is_postable: boolean;
  opening_debit: string;
  opening_credit: string;
  debit: string;
  credit: string;
  closing_debit: string;
  closing_credit: string;
}

type TbTotal = Omit<TbRow, 'id' | 'code' | 'name' | 'level' | 'is_postable'>;

interface LedgerLine {
  entry_id: number;
  entry_date: string;
  entry_code: string;
  source_id: number | null;
  source_code: string | null;
  link: string | null;
  description: string;
  account_code: string;
  contra: string | null;
  debit: string;
  credit: string;
  partner_name: string | null;
  balance: string;
}

interface LedgerData {
  account: { id: number; code: string; name: string };
  opening: string;
  debit: string;
  credit: string;
  closing: string;
  items: LedgerLine[];
}

const AMOUNTS = ['opening_debit', 'opening_credit', 'debit', 'credit', 'closing_debit', 'closing_credit'] as const;
const fmtDate = (d: string) => dayjs(d).format('DD/MM/YYYY');
const num = (v: string | number) => (Number(v) ? fmtNumber(v) : '');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Số dư ròng (Nợ − Có) → [dư Nợ, dư Có]. */
const side = (v: string): [string, string] => (Number(v) >= 0 ? [v, '0'] : ['0', String(-Number(v))]);

function printHtml(title: string, from: string, to: string, table: string) {
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:16px}h1{text-align:center;font-size:18px;margin:4px 0}.c{text-align:center}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:3px 5px;vertical-align:top}th{background:#f0f0f0}
    .r{text-align:right}.b td{font-weight:bold}.sign{display:flex;justify-content:space-around;margin-top:30px;text-align:center}</style></head><body>
    <h1>${esc(title)}</h1><div class="c">Từ ngày ${esc(fmtDate(from))} đến ngày ${esc(fmtDate(to))}</div>${table}
    <div class="sign"><div><b>Người ghi sổ</b><br><i>(Ký, họ tên)</i></div><div><b>Kế toán trưởng</b><br><i>(Ký, họ tên)</i></div>
    <div><b>Giám đốc</b><br><i>(Ký, họ tên, đóng dấu)</i></div></div>
    <script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

function printTrialBalance(rows: TbRow[], total: TbTotal, from: string, to: string) {
  const cells = (r: TbTotal) => AMOUNTS.map((k) => `<td class="r">${esc(num(r[k]))}</td>`).join('');
  const body = rows.map((r) => `<tr class="${r.level === 1 ? 'b' : ''}"><td>${esc(r.code)}</td><td>${esc(r.name)}</td>${cells(r)}</tr>`).join('');
  printHtml('BẢNG CÂN ĐỐI PHÁT SINH', from, to, `<table><thead>
    <tr><th rowspan="2">Số hiệu TK</th><th rowspan="2">Tên tài khoản</th><th colspan="2">Số dư đầu kỳ</th><th colspan="2">Số phát sinh trong kỳ</th><th colspan="2">Số dư cuối kỳ</th></tr>
    <tr><th>Nợ</th><th>Có</th><th>Nợ</th><th>Có</th><th>Nợ</th><th>Có</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr class="b"><td colspan="2">Tổng cộng</td>${cells(total)}</tr></tfoot></table>`);
}

function printLedger(d: LedgerData, from: string, to: string) {
  const bal = (v: string) => side(v).map((x) => `<td class="r">${esc(num(x))}</td>`).join('');
  const body = d.items.map((l) => `<tr><td>${esc(fmtDate(l.entry_date))}</td><td>${esc(l.source_code ?? l.entry_code)}</td>
    <td>${esc(l.description)}</td><td>${esc(l.contra)}</td><td class="r">${esc(num(l.debit))}</td><td class="r">${esc(num(l.credit))}</td>${bal(l.balance)}</tr>`).join('');
  printHtml(`SỔ CÁI TÀI KHOẢN ${d.account.code} - ${d.account.name}`.toUpperCase(), from, to, `<table><thead>
    <tr><th rowspan="2">Ngày ghi sổ</th><th rowspan="2">Số hiệu chứng từ</th><th rowspan="2">Diễn giải</th><th rowspan="2">TK đối ứng</th><th colspan="2">Số phát sinh</th><th colspan="2">Số dư</th></tr>
    <tr><th>Nợ</th><th>Có</th><th>Nợ</th><th>Có</th></tr></thead>
    <tbody><tr class="b"><td colspan="6">Số dư đầu kỳ</td>${bal(d.opening)}</tr>${body}</tbody>
    <tfoot><tr class="b"><td colspan="4">Cộng phát sinh</td><td class="r">${esc(num(d.debit))}</td><td class="r">${esc(num(d.credit))}</td><td colspan="2"></td></tr>
    <tr class="b"><td colspan="6">Số dư cuối kỳ</td>${bal(d.closing)}</tr></tfoot></table>`);
}

/** Bảng cân đối phát sinh và Sổ cái theo bút toán đã ghi sổ (số dư đầu kỳ = luỹ kế bút toán trước ngày bắt đầu).
 *  `?account=<id>&from=&to=` mở thẳng Sổ cái của TK (liên kết từ báo cáo Lãi lỗ). */
export default function LedgerPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initAccount = Number(params.get('account')) || undefined;
  const [tab, setTab] = useState(initAccount ? 'ledger' : 'tb');
  const [range, setRange] = useState<[Dayjs, Dayjs]>(
    params.get('from') && params.get('to')
      ? [dayjs(params.get('from')), dayjs(params.get('to'))]
      : [dayjs().startOf('month'), dayjs()],
  );
  const [account, setAccount] = useState<number | undefined>(initAccount);
  const { data: accounts } = useOptions('gl-accounts');
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');

  const tb = useQuery({
    queryKey: ['trial-balance', from, to],
    queryFn: async () => (await api.get<{ items: TbRow[]; total: TbTotal }>('/accounting/trial-balance', { params: { from, to } })).data,
    enabled: tab === 'tb',
  });
  const ledger = useQuery({
    queryKey: ['ledger', account, from, to],
    queryFn: async () => (await api.get<LedgerData>('/accounting/ledger', { params: { account_id: account, from, to } })).data,
    enabled: tab === 'ledger' && !!account,
  });

  const openLedger = (id: number) => {
    setAccount(id);
    setTab('ledger');
  };

  const amountCol = (title: string, key: (typeof AMOUNTS)[number]) => ({
    title, dataIndex: key, width: 125, align: 'right' as const, render: (v: string) => num(v),
  });

  const tbTab = (
    <Table<TbRow>
      rowKey="id" size="small" bordered loading={tb.isFetching} dataSource={tb.data?.items} pagination={false}
      columns={[
        { title: 'Số hiệu TK', dataIndex: 'code', width: 110, render: (v, r) => (
          <a style={{ fontWeight: r.level === 1 ? 600 : undefined, paddingLeft: (r.level - 1) * 12 }} onClick={() => openLedger(r.id)}>{v}</a>
        ) },
        { title: 'Tên tài khoản', dataIndex: 'name', ellipsis: true, render: (v, r) => (r.level === 1 ? <b>{v}</b> : v) },
        { title: 'Số dư đầu kỳ', children: [amountCol('Nợ', 'opening_debit'), amountCol('Có', 'opening_credit')] },
        { title: 'Phát sinh trong kỳ', children: [amountCol('Nợ', 'debit'), amountCol('Có', 'credit')] },
        { title: 'Số dư cuối kỳ', children: [amountCol('Nợ', 'closing_debit'), amountCol('Có', 'closing_credit')] },
      ]}
      summary={() => tb.data && (
        <Table.Summary.Row>
          <Table.Summary.Cell index={0} colSpan={2}><b>Tổng cộng</b></Table.Summary.Cell>
          {AMOUNTS.map((k, i) => (
            <Table.Summary.Cell key={k} index={i + 2} align="right"><b>{num(tb.data.total[k])}</b></Table.Summary.Cell>
          ))}
        </Table.Summary.Row>
      )}
    />
  );

  const d = ledger.data;
  const balCols = [
    { title: 'Dư Nợ', key: 'bd', width: 125, align: 'right' as const, render: (_: unknown, l: LedgerLine) => num(side(l.balance)[0]) },
    { title: 'Dư Có', key: 'bc', width: 125, align: 'right' as const, render: (_: unknown, l: LedgerLine) => num(side(l.balance)[1]) },
  ];
  const ledgerTab = (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Select style={{ width: 360 }} showSearch optionFilterProp="label" placeholder="Chọn tài khoản (gồm TK con)"
          value={account} onChange={setAccount}
          options={(accounts ?? []).map((a) => ({ value: a.id, label: `${a.code} - ${a.name}` }))} />
      </Space>
      <Table<LedgerLine>
        rowKey={(l, i) => `${l.entry_id}-${i}`} size="small" bordered loading={ledger.isFetching} dataSource={d?.items}
        pagination={{ pageSize: 100, showSizeChanger: false, hideOnSinglePage: true }}
        columns={[
          { title: 'Ngày', dataIndex: 'entry_date', width: 95, render: fmtDate },
          { title: 'Số bút toán', dataIndex: 'entry_code', width: 150 },
          { title: 'Chứng từ gốc', dataIndex: 'source_code', width: 140, render: (v, l) => (
            l.link && l.source_id ? <a onClick={() => navigate(`${l.link}?open=${l.source_id}`)}>{v}</a> : v
          ) },
          { title: 'Diễn giải', dataIndex: 'description' },
          { title: 'TK', dataIndex: 'account_code', width: 70 },
          { title: 'TK đối ứng', dataIndex: 'contra', width: 110 },
          { title: 'Nợ', dataIndex: 'debit', width: 125, align: 'right', render: num },
          { title: 'Có', dataIndex: 'credit', width: 125, align: 'right', render: num },
          ...balCols,
          { title: 'Đối tượng', dataIndex: 'partner_name', width: 160, ellipsis: true },
        ]}
        summary={() => d && (
          <>
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={6}><b>Số dư đầu kỳ</b></Table.Summary.Cell>
              <Table.Summary.Cell index={6} colSpan={2} />
              <Table.Summary.Cell index={8} align="right"><b>{num(side(d.opening)[0])}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={9} align="right"><b>{num(side(d.opening)[1])}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={10} />
            </Table.Summary.Row>
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={6}><b>Cộng phát sinh ({d.items.length} dòng)</b></Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right"><b>{num(d.debit)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={7} align="right"><b>{num(d.credit)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={8} colSpan={3} />
            </Table.Summary.Row>
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={8}><b>Số dư cuối kỳ</b></Table.Summary.Cell>
              <Table.Summary.Cell index={8} align="right"><b>{num(side(d.closing)[0])}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={9} align="right"><b>{num(side(d.closing)[1])}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={10} />
            </Table.Summary.Row>
          </>
        )}
      />
    </>
  );

  const print = () => {
    if (tab === 'tb' && tb.data) printTrialBalance(tb.data.items, tb.data.total, from, to);
    if (tab === 'ledger' && d) printLedger(d, from, to);
  };

  return (
    <Card title="Sổ cái & Bảng cân đối phát sinh"
      extra={
        <Space>
          <DatePicker.RangePicker format="DD/MM/YYYY" value={range} allowClear={false}
            onChange={(r) => { if (r?.[0] && r[1]) setRange([r[0], r[1]]); }} />
          <Button icon={<PrinterOutlined />} onClick={print} disabled={tab === 'tb' ? !tb.data?.items.length : !d}>In</Button>
        </Space>
      }>
      <Tabs activeKey={tab} onChange={setTab} items={[
        { key: 'tb', label: 'Bảng cân đối phát sinh', children: tbTab },
        { key: 'ledger', label: 'Sổ cái', children: ledgerTab },
      ]} />
    </Card>
  );
}
