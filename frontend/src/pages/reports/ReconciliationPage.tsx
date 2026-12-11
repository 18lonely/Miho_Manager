import { Alert, Button, Card, Space, Tag, Tooltip, Typography } from 'antd';
import { ArrowClockwise } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import { api } from '@/api/client';
import { fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';

interface ReconLine {
  key: string;
  label: string;
  account_id: number | null;
  book: string;
  gl: string;
  unposted: string;
  diff: string;
  unexplained: string;
  matched: boolean;
}

interface DebtRecon {
  total: ReconLine;
  partners: ReconLine[];
}

interface ReconData {
  as_of: string;
  stock: ReconLine[];
  receivable: DebtRecon;
  payable: DebtRecon;
  cash: ReconLine[];
  has_opening: boolean;
}

const num = (v: string) => (Number(v) ? fmtNumber(v) : '0');

/** Đối chiếu sổ chi tiết (kho, công nợ, quỹ) với số dư TK trên sổ cái tại thời điểm hiện tại. */
export default function ReconciliationPage() {
  const navigate = useNavigate();
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['report-reconciliation'],
    queryFn: async () => (await api.get<ReconData>('/reports/reconciliation')).data,
  });

  const openLedger = (id: number) =>
    navigate(`/reports/ledger?account=${id}&from=${dayjs().startOf('month').format('YYYY-MM-DD')}&to=${dayjs().format('YYYY-MM-DD')}`);

  const table = (tableKey: string, rows: ReconLine[] | undefined, bookTitle: string, labelTitle = 'Tài khoản', empty = 'Không có dòng nào') => (
    <DataTable<ReconLine>
      tableKey={tableKey}
      fillViewport={false}
      rowKey="key" size="small" loading={isFetching} dataSource={rows} pagination={false}
      locale={{ emptyText: empty }}
      columns={[
        { title: labelTitle, dataIndex: 'label', ellipsis: true },
        { title: bookTitle, dataIndex: 'book', width: 150, align: 'right', render: num },
        { title: 'Sổ cái', dataIndex: 'gl', width: 150, align: 'right', render: (v, r) => (
          r.account_id ? <a onClick={() => openLedger(r.account_id!)}>{num(v)}</a> : num(v)
        ) },
        { title: 'Chênh lệch', dataIndex: 'diff', width: 140, align: 'right', render: num },
        { title: <Tooltip title="Trong đó: số dư ban đầu chưa có bút toán">Số dư đầu chưa ghi sổ</Tooltip>, dataIndex: 'unposted', width: 175, align: 'right', render: num },
        { title: 'Chênh lệch cần kiểm tra', dataIndex: 'unexplained', width: 165, align: 'right', render: (v, r) => (
          r.matched ? (Math.abs(Number(v)) <= 0.01 ? '0' : num(v)) : <Typography.Text type="danger" strong>{num(v)}</Typography.Text>
        ) },
        { title: 'Kết quả', dataIndex: 'matched', width: 90, align: 'center', render: (v: boolean) => (
          v ? <Tag color="green">Khớp</Tag> : <Tag color="red">Lệch</Tag>
        ) },
      ]}
    />
  );

  const debt = (keyPrefix: string, title: string, d: DebtRecon | undefined) => (
    <Card size="small" title={title}>
      {table(`${keyPrefix}-total`, d ? [d.total] : undefined, 'Sổ công nợ')}
      <Typography.Paragraph type="secondary" style={{ margin: '12px 0 6px' }}>
        Đối tượng có chênh lệch giữa sổ công nợ và sổ cái:
      </Typography.Paragraph>
      {table(`${keyPrefix}-partners`, d?.partners, 'Sổ công nợ', 'Đối tượng', 'Mọi đối tượng đều khớp')}
    </Card>
  );

  const allMatched = data
    && [...data.stock, data.receivable.total, data.payable.total, ...data.cash].every((l) => l.matched)
    && [...data.receivable.partners, ...data.payable.partners].every((l) => l.matched);

  return (
    <Card title="Đối chiếu sổ chi tiết với sổ cái"
      extra={<Button icon={<ArrowClockwise />} loading={isFetching} onClick={() => refetch()}>Tải lại</Button>}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {data && (
          <Alert showIcon type={allMatched ? 'success' : 'warning'}
            message={allMatched
              ? `Sổ kho, công nợ và sổ quỹ khớp sổ cái (số liệu ngày ${dayjs(data.as_of).format('DD/MM/YYYY')}).`
              : `Có chênh lệch cần kiểm tra (số liệu ngày ${dayjs(data.as_of).format('DD/MM/YYYY')}).`}
            description={data.has_opening
              ? 'Số liệu tại thời điểm hiện tại, sổ cái tính mọi bút toán đã ghi sổ, gồm số dư đầu kỳ tài khoản. Công nợ đầu kỳ và số dư đầu của quỹ phải khớp số dư đầu kỳ đã nhập. Bấm số dư sổ cái để mở Sổ cái của TK.'
              : 'Số liệu tại thời điểm hiện tại, sổ cái tính mọi bút toán đã ghi sổ. Công nợ đầu kỳ và số dư đầu của quỹ chưa có bút toán (chưa nhập số dư đầu kỳ tài khoản) nên được tách riêng; chỉ phần chênh lệch còn lại mới cần kiểm tra. Bấm số dư sổ cái để mở Sổ cái của TK.'} />
        )}
        <Card size="small" title="Sổ kho ↔ TK 156 (giá trị hàng còn tồn, gồm hàng lỗi và hàng đang chuyển kho)">
          {table('recon-stock', data?.stock, 'Sổ kho')}
        </Card>
        {debt('recon-ar', 'Công nợ phải thu ↔ TK 131', data?.receivable)}
        {debt('recon-ap', 'Công nợ phải trả ↔ TK 331', data?.payable)}
        <Card size="small" title="Sổ quỹ ↔ TK 111 / 112 (theo TK gắn với từng tài khoản quỹ)">
          {table('recon-cash', data?.cash, 'Sổ quỹ', 'Tài khoản (quỹ)', 'Chưa có tài khoản quỹ')}
        </Card>
      </Space>
    </Card>
  );
}
