import { useCallback, useMemo, useState } from 'react';
import { Button, Card, Select, Space, Switch, Tag, Typography } from 'antd';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import dayjs, { type Dayjs } from 'dayjs';
import { useCursorPaged, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, fmtDateTime, fmtNumber } from '@/components/common';
import { ProductLineCell } from '@/components/ProductPickerPopup';
import { DocTypeLabel } from './StockDocumentsPage';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

interface BalanceRow {
  id: number;
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  unit_name: string;
  warehouse_id: number;
  warehouse_name: string;
  location_code: string | null;
  lot_no: string | null;
  exp_date: string | null;
  stock_status: string;
  qty_on_hand: string;
  qty_reserved: string;
  qty_available: string;
  min_qty: string | null;
  unit_cost: string | null;
  value: string | null;
  alerts: ('LOW' | 'EXPIRING' | 'EXPIRED')[];
}

interface CardLine {
  id: number;
  move_date: string;
  document_id: number;
  code: string;
  doc_type: string;
  source_type: string | null;
  reversal_of_code: string | null;
  warehouse_name: string;
  lot_no: string | null;
  stock_status: string;
  qty_in: string;
  qty_out: string;
  balance_qty: string;
  unit_cost: string | null;
  value_in: string | null;
  value_out: string | null;
  balance_value: string | null;
  note: string | null;
}

/** Phần đầu thẻ kho đi kèm trang dòng (`items`, `next_cursor`). */
interface StockCardHead {
  variant: { id: number; sku: string; name: string; unit_name: string; image_thumb_url?: string | null };
  opening_qty: string;
  opening_value: string | null;
  closing_qty: string;
  closing_value: string | null;
}

const ALERTS = {
  LOW: <Tag color="orange">Dưới tồn tối thiểu</Tag>,
  EXPIRING: <Tag color="gold">Cận date</Tag>,
  EXPIRED: <Tag color="red">Hết hạn</Tag>,
};

export const STOCK_STATUS: Record<string, string> = { GOOD: 'Tốt', DEFECTIVE: 'Lỗi', IN_TRANSIT: 'Đang chuyển' };

const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');

/** Thẻ kho: nhập – xuất – tồn theo từng chứng từ của một SKU. */
function StockCardDrawer({ target, onClose }: {
  target: { variantId: number; warehouseId?: number } | null;
  onClose: () => void;
}) {
  const { can } = useAuth();
  const showValue = can('inventory.stock.view_value');
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [warehouseId, setWarehouseId] = useState<number | undefined>();
  // undefined = theo dòng đang xem; 0 = tất cả kho.
  const wh = warehouseId === undefined ? target?.warehouseId : warehouseId || undefined;
  const card = useCursorPaged<CardLine, StockCardHead>('/inventory/stock-card', {
    variant_id: target?.variantId,
    warehouse_id: wh,
    from: range[0].format('YYYY-MM-DD'),
    to: range[1].format('YYYY-MM-DD'),
    page_size: 100,
  }, { cursorParam: 'after', enabled: !!target });
  const d = card.data;
  return (
    <CrudPopup
      open={!!target}
      variant="wide"
      width={1150}
      onClose={() => { setWarehouseId(undefined); onClose(); }}
      title={d ? (
        <ProductLineCell
          sku={d.variant.sku}
          name={`Thẻ kho: ${d.variant.name}`}
          imageUrl={d.variant.image_thumb_url}
          extra={<span>· ĐVT: {d.variant.unit_name}</span>}
        />
      ) : 'Thẻ kho'}
    >
      <Space className="miho-mb-3" wrap>
        <ResponsiveRangePicker value={range} onChange={setRange} />
        <RefSelect catalog="warehouses" placeholder="Tất cả kho" className="miho-w-220" value={wh}
          onChange={(v) => setWarehouseId((v as number | null) ?? 0)} />
      </Space>
      {d && (
        <Typography.Paragraph>
          Tồn đầu kỳ: <b>{fmtNumber(d.opening_qty)}</b>
          {showValue && <> — giá trị {fmtNumber(d.opening_value)}</>}
          {' · '}Tồn cuối kỳ: <b>{fmtNumber(d.closing_qty)}</b>
          {showValue && <> — giá trị {fmtNumber(d.closing_value)}</>}
          {showValue && wh != null && (
            <>
              <br />
              <Typography.Text type="secondary" className="miho-text-xs">
                Giá vốn tính chung toàn công ty (chuyển kho không dời giá trị); chọn &ldquo;Tất cả kho&rdquo; để xem đúng giá trị tồn luỹ kế.
              </Typography.Text>
            </>
          )}
        </Typography.Paragraph>
      )}
      <DataTable<CardLine> tableKey="stock-card"
        rowKey="id"
        size="small"
        loading={card.isFetching}
        dataSource={d?.items}
        pagination={false}
        scroll={{ y: 'calc(100vh - 310px)' }}
        footer={() => (
          <Space className="miho-flex-end-full">
            <Typography.Text type="secondary">Trang {card.pageNo} (100 dòng / trang)</Typography.Text>
            <Button icon={<CaretLeft />} disabled={!card.prev || card.isFetching} onClick={card.prev}>Trước</Button>
            <Button disabled={!card.next || card.isFetching} onClick={card.next}>Sau <CaretRight /></Button>
          </Space>
        )}
        columns={[
          { title: 'Thời gian', dataIndex: 'move_date', width: 130, render: fmtDateTime },
          { title: 'Chứng từ', dataIndex: 'code', width: 120 },
          { title: 'Loại', key: 'type', width: 150, render: (_, r) => <DocTypeLabel {...r} /> },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 120 },
          { title: 'Lô', dataIndex: 'lot_no', width: 100 },
          { title: 'Tình trạng', dataIndex: 'stock_status', width: 90, render: (s) => STOCK_STATUS[s] ?? s },
          { title: 'Nhập', dataIndex: 'qty_in', width: 80, align: 'right', render: (v) => Number(v) ? fmtNumber(v) : '' },
          { title: 'Xuất', dataIndex: 'qty_out', width: 80, align: 'right', render: (v) => Number(v) ? fmtNumber(v) : '' },
          { title: 'Tồn', dataIndex: 'balance_qty', width: 80, align: 'right', render: fmtNumber },
          ...(showValue ? [
            { title: 'Đơn giá vốn', dataIndex: 'unit_cost', width: 110, align: 'right' as const, render: fmtNumber },
            { title: 'Giá trị nhập', dataIndex: 'value_in', width: 120, align: 'right' as const, render: (v: string) => Number(v) ? fmtNumber(v) : '' },
            { title: 'Giá trị xuất', dataIndex: 'value_out', width: 120, align: 'right' as const, render: (v: string) => Number(v) ? fmtNumber(v) : '' },
            { title: 'Giá trị tồn', dataIndex: 'balance_value', width: 120, align: 'right' as const, render: fmtNumber },
          ] : []),
        ]}
      />
    </CrudPopup>
  );
}

export default function StockPage() {
  const { can } = useAuth();
  const showValue = can('inventory.stock.view_value');
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [card, setCard] = useState<{ variantId: number; warehouseId?: number } | null>(null);
  const condParam = conditionsQuery(conditions);
  const filterValue = useMemo<FilterValue>(() => ({ basic: filters, conditions, sort }), [filters, conditions, sort]);
  const handleApplyFilter = useCallback((v: FilterValue) => {
    setFilters(v.basic);
    setConditions(v.conditions);
    setSort(v.sort);
    setPage(1);
  }, []);
  const handleSortChange = useCallback((nextSort: string | undefined) => {
    setSort(nextSort);
    setPage(1);
  }, []);
  const exportParams = useMemo(() => ({ ...filters, conditions: condParam, sort }), [filters, condParam, sort]);
  const canExport = can('inventory.stock.view') && can('inventory.stock.export');
  const list = usePaged<BalanceRow>('/inventory/balances', { ...filters, conditions: condParam, sort, page, page_size: 50 });
  const setFilter = (k: string, v: unknown) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };

  return (
    <Card
      title="Tồn kho & vị trí"
      extra={canExport && (
        <ReportExportButton
          url="/inventory/balances/export"
          params={exportParams}
          fallbackFilename="ton-kho.xlsx"
          allowed={canExport}
        />
      )}
    >
      <FilterBar
        search={filters.q as string | undefined}
        placeholder="Tìm SKU, tên, barcode, số lô"
        onSearch={(q) => setFilter('q', q)}
        onReload={() => list.refetch()}
      >
        <RefSelect catalog="warehouses" placeholder="Kho" className="miho-w-200"
          value={filters.warehouse_id as number | null | undefined}
          onChange={(v) => setFilter('warehouse_id', v)} />
        <Select allowClear placeholder="Tình trạng" className="miho-w-140"
          value={filters.stock_status as string | undefined}
          onChange={(v) => setFilter('stock_status', v)}
          options={[{ value: 'GOOD', label: 'Tốt' }, { value: 'DEFECTIVE', label: 'Lỗi' }]} />
        <Select allowClear placeholder="Cảnh báo" className="miho-w-180"
          value={filters.alert as string | undefined}
          onChange={(v) => setFilter('alert', v)}
          options={[
            { value: 'low', label: 'Dưới tồn tối thiểu' },
            { value: 'expiring', label: 'Cận date' },
            { value: 'expired', label: 'Hết hạn' },
          ]} />
        <Space>
          <Switch size="small" checked={Boolean(filters.include_zero)} onChange={(v) => setFilter('include_zero', v || undefined)} />
          <span>Hiện dòng tồn 0</span>
        </Space>
        <ListFilterTools module="stock-balances" tableKey="stock-balances" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<BalanceRow> tableKey="stock-balances"
        sorting={{ module: 'stock-balances', value: sort, onChange: handleSortChange }}
        defaultHidden={['location_code', 'lot_no', 'exp_date', 'min_qty', 'qty_reserved']}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 50, total: list.data?.total, onChange: setPage, showSizeChanger: false }}
        onRow={(r) => ({ onDoubleClick: () => setCard({ variantId: r.variant_id, warehouseId: r.warehouse_id }) })}
        columns={[
          {
            title: 'Sản phẩm / SKU',
            key: 'product',
            width: 280,
            render: (_, r) => (
              <a className="miho-product-line-link" onClick={() => setCard({ variantId: r.variant_id, warehouseId: r.warehouse_id })}>
                <ProductLineCell sku={r.sku} name={r.variant_name} imageUrl={r.image_thumb_url} />
              </a>
            ),
          },
          { title: 'ĐVT', dataIndex: 'unit_name', width: 70 },
          { title: 'Kho', dataIndex: 'warehouse_name', width: 130 },
          { title: 'Vị trí', dataIndex: 'location_code', width: 90 },
          { title: 'Lô', dataIndex: 'lot_no', width: 100 },
          { title: 'HSD', dataIndex: 'exp_date', width: 100, render: fmtDate },
          { title: 'Tình trạng', dataIndex: 'stock_status', width: 108,
            render: (s) => <Tag color={s === 'GOOD' ? 'green' : 'red'}>{STOCK_STATUS[s] ?? s}</Tag> },
          { title: 'Tồn thực', dataIndex: 'qty_on_hand', width: 90, align: 'right', render: fmtNumber },
          { title: 'Đang giữ', dataIndex: 'qty_reserved', width: 90, align: 'right', render: fmtNumber },
          { title: 'Khả dụng', dataIndex: 'qty_available', width: 90, align: 'right', render: (v) => <b>{fmtNumber(v)}</b> },
          { title: 'Tối thiểu', dataIndex: 'min_qty', width: 90, align: 'right', render: fmtNumber },
          ...(showValue ? [
            { title: 'Đơn giá vốn', dataIndex: 'unit_cost', width: 110, align: 'right' as const, render: fmtNumber },
            { title: 'Giá trị tồn', dataIndex: 'value', width: 120, align: 'right' as const, render: fmtNumber },
          ] : []),
          { title: 'Cảnh báo', dataIndex: 'alerts', width: 150, render: (a: BalanceRow['alerts']) => a.map((x) => <span key={x}>{ALERTS[x]}</span>) },
        ]}
      />
      <StockCardDrawer target={card} onClose={() => setCard(null)} />
    </Card>
  );
}
