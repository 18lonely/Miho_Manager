import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Select, Tag, Typography, type InputRef } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Check, MagnifyingGlass, Receipt, X } from '@phosphor-icons/react';
import type { Dayjs } from 'dayjs';
import { usePaged } from '@/api/hooks';
import { LookupTag, RefSelect, SELECT_SUFFIX_ICON, fmtDateTime, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';

export interface SalesOrderPickerItem {
  id: number;
  code: string;
  order_date: string;
  customer_name: string;
  shipping_phone: string;
  channel_name: string;
  warehouse_name: string;
  status: string;
  total_amount: string;
  tracking_no: string | null;
}

export interface SalesOrderSummary {
  id: number;
  code: string;
  customer_name?: string | null;
}

const ORDER_STATUS_OPTIONS = [
  { value: 'DELIVERED', label: 'Đã giao' },
  { value: 'COMPLETED', label: 'Hoàn tất' },
];

/** Ô chọn đơn bán gốc dạng nút tương tác mở popup lọc & phân trang. */
export function SalesOrderPickerTrigger({
  order,
  disabled,
  placeholder = 'Nhấn để chọn đơn bán gốc…',
  onOpen,
  onClear,
}: {
  order: SalesOrderSummary | null;
  disabled?: boolean;
  placeholder?: string;
  onOpen: () => void;
  onClear?: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      className={`miho-picker-trigger${order ? ' miho-picker-trigger--filled' : ''}${disabled ? ' miho-picker-trigger--disabled' : ''}`}
      onClick={() => { if (!disabled) onOpen(); }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="miho-picker-trigger-icon" aria-hidden="true">
        <Receipt size={16} weight={order ? 'fill' : 'regular'} />
      </span>
      <div className="miho-picker-trigger-body">
        {order ? (
          <>
            <span className="miho-picker-trigger-name tabular-nums">{order.code}</span>
            {order.customer_name && (
              <span className="miho-picker-trigger-meta">
                <span>{order.customer_name}</span>
              </span>
            )}
          </>
        ) : (
          <span className="miho-picker-trigger-placeholder">{placeholder}</span>
        )}
      </div>
      {!disabled && (
        <span className="miho-picker-trigger-actions">
          {order && onClear && (
            <button
              type="button"
              className="miho-picker-clear-btn"
              aria-label="Xoá đơn hàng đang chọn"
              onClick={(e) => { e.stopPropagation(); onClear(); }}
            >
              <X size={13} weight="bold" />
            </button>
          )}
          <span className="miho-picker-open-hint" aria-hidden="true">
            <MagnifyingGlass size={15} weight="regular" />
          </span>
        </span>
      )}
    </div>
  );
}

/** Popup chọn đơn bán gốc (Đã giao / Hoàn tất) có tìm kiếm, bộ lọc và phân trang phía máy chủ. */
export default function SalesOrderPickerPopup({
  open,
  selectedId,
  onClose,
  onSelect,
}: {
  open: boolean;
  selectedId?: number | null;
  onClose: () => void;
  onSelect: (order: SalesOrderPickerItem) => void;
}) {
  const searchRef = useRef<InputRef>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  const list = usePaged<SalesOrderPickerItem>(
    '/sales-orders',
    {
      q: debouncedQ || undefined,
      warehouse_id: warehouseId ?? undefined,
      status: statusFilter ?? 'DELIVERED,COMPLETED',
      from: dateRange?.[0]?.format('YYYY-MM-DD'),
      to: dateRange?.[1]?.format('YYYY-MM-DD'),
      page,
      page_size: pageSize,
    },
    open,
  );

  const columns = useMemo<ColumnsType<SalesOrderPickerItem>>(() => [
    {
      title: 'Mã đơn',
      dataIndex: 'code',
      width: 190,
      render: (_, r) => (
        <div className="miho-picker-entity-cell">
          <div className="miho-picker-entity-title">
            <span className="miho-picker-entity-name tabular-nums" title={r.code}>{r.code}</span>
            {r.id === selectedId && (
              <Tag color="magenta" className="miho-picker-selected-tag">
                <Check size={12} weight="bold" /> Đang chọn
              </Tag>
            )}
          </div>
          {r.tracking_no && (
            <div className="miho-picker-entity-sub">
              <span className="miho-picker-code tabular-nums">VĐ: {r.tracking_no}</span>
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Ngày đặt',
      dataIndex: 'order_date',
      width: 140,
      render: (d: string) => <span className="tabular-nums">{fmtDateTime(d)}</span>,
    },
    {
      title: 'Khách hàng',
      dataIndex: 'customer_name',
      width: 220,
      render: (_, r) => (
        <div className="miho-picker-entity-cell">
          <span className="miho-picker-entity-name" title={r.customer_name}>{r.customer_name}</span>
          {r.shipping_phone && (
            <div className="miho-picker-entity-sub">
              <span className="tabular-nums">{r.shipping_phone}</span>
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Kho',
      dataIndex: 'warehouse_name',
      width: 140,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 120,
      render: (s: string) => <LookupTag type="ORDER_STATUS" code={s} />,
    },
    {
      title: 'Tổng tiền',
      dataIndex: 'total_amount',
      width: 130,
      align: 'right',
      render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
    },
  ], [selectedId]);

  const hasFilters = Boolean(debouncedQ || warehouseId || statusFilter || dateRange);
  const resetFilters = () => {
    setSearchInput('');
    setDebouncedQ('');
    setWarehouseId(null);
    setStatusFilter(null);
    setDateRange(null);
    setPage(1);
  };

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="wide"
      width={1020}
      title="Chọn đơn bán gốc"
      footer={(
        <div className="miho-picker-footer">
          <Typography.Text type="secondary" className="tabular-nums">
            {list.data ? `Tổng ${fmtNumber(list.data.total)} đơn đã giao / hoàn tất` : 'Đang tải danh sách đơn hàng…'}
          </Typography.Text>
          <Button onClick={onClose}>Đóng</Button>
        </div>
      )}
    >
      <div className="miho-picker-body miho-picker-body--locked">
        <div className="miho-picker-toolbar">
          <Input
            ref={searchRef}
            allowClear
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            prefix={<MagnifyingGlass size={16} className="miho-text-muted" aria-hidden="true" />}
            placeholder="Tìm mã đơn, tên KH, SĐT, mã vận đơn…"
            className="miho-picker-search"
          />
          <RefSelect
            catalog="warehouses"
            value={warehouseId}
            onChange={(v) => { setWarehouseId((v as number | null) ?? null); setPage(1); }}
            placeholder="Kho"
            className="miho-w-160"
          />
          <Select
            allowClear
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v ?? null); setPage(1); }}
            placeholder="Trạng thái"
            suffixIcon={SELECT_SUFFIX_ICON}
            options={ORDER_STATUS_OPTIONS}
            className="miho-w-140"
          />
          <ResponsiveRangePicker
            allowClear
            value={dateRange}
            onChange={(r) => { setDateRange(r); setPage(1); }}
            placeholder={['Từ ngày', 'Đến ngày']}
          />
          {hasFilters && (
            <Button onClick={resetFilters}>Xoá lọc</Button>
          )}
        </div>

        <div className="miho-picker-dt-slot">
          <DataTable<SalesOrderPickerItem>
            tableKey="sales-order-picker"
            rowKey="id"
            size="middle"
            fillViewport
            loading={list.isFetching}
            dataSource={list.data?.items}
            columns={columns}
            rowClassName={(r) => (r.id === selectedId ? 'miho-picker-row miho-picker-row--selected' : 'miho-picker-row')}
            onRow={(r) => ({
              onClick: () => {
                onSelect(r);
                onClose();
              },
            })}
            locale={{
              emptyText: (
                <EmptyState
                  description={hasFilters
                    ? 'Không tìm thấy đơn hàng phù hợp với bộ lọc.'
                    : 'Chưa có đơn bán nào ở trạng thái Đã giao hoặc Hoàn tất.'}
                />
              ),
            }}
            pagination={{
              current: page,
              pageSize,
              total: list.data?.total ?? 0,
              showSizeChanger: true,
              onChange: (p, ps) => { setPage(p); setPageSize(ps); },
              showTotal: (total) => `${fmtNumber(total)} đơn hàng`,
            }}
          />
        </div>
      </div>
    </CrudPopup>
  );
}
