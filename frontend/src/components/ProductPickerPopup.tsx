import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Popover, Select, Tag, Tooltip, Typography, type InputRef } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Check, MagnifyingGlass, Minus, Package, Plus, ShoppingCartSimple, Trash, X } from '@phosphor-icons/react';
import { usePaged } from '@/api/hooks';
import { LookupSelect, RefSelect, SELECT_SUFFIX_ICON, fmtNumber } from '@/components/common';
import DataTable from '@/components/DataTable';
import type { VariantOption } from '@/components/VariantSelect';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';
import LazyImage from '@/components/ui/LazyImage';

export interface VariantPickerItem extends VariantOption {
  list_price: string;
  category_name: string | null;
  image_thumb_url: string | null;
  available_qty: string | null;
  defective_qty?: string | null;
}

export interface PickedProduct {
  variant: VariantPickerItem;
  unit_id: number;
  qty: number;
}

export type DefaultUnitMode = 'sale' | 'purchase' | 'base';

export function defaultUnitIdFor(v: VariantOption, mode: DefaultUnitMode = 'sale'): number {
  const units = v.units ?? [];
  if (mode === 'purchase') {
    return (units.find((x) => x.is_default_purchase) ?? units.find((x) => x.is_base) ?? units[0])?.unit_id ?? 0;
  }
  if (mode === 'base') {
    return (units.find((x) => x.is_base) ?? units[0])?.unit_id ?? 0;
  }
  return (units.find((x) => x.is_default_sale) ?? units.find((x) => x.is_base) ?? units[0])?.unit_id ?? 0;
}

/** Ô hiển thị sản phẩm đồng bộ (ảnh 36×36 + tên + nhãn phụ + mã SKU + thông tin phụ) cho bảng tạo/sửa và bảng xem chi tiết. */
export function ProductLineCell({
  sku,
  name,
  imageUrl,
  badge,
  extra,
}: {
  sku?: string | null;
  name: string;
  imageUrl?: string | null;
  badge?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="miho-order-line-product">
      <div className="miho-order-line-thumb">
        {imageUrl ? (
          <LazyImage src={imageUrl} alt={name} width={36} height={36} radius="var(--radius-sm)" />
        ) : (
          <Package size={16} weight="duotone" className="miho-text-muted" aria-hidden="true" />
        )}
      </div>
      <div className="miho-order-line-meta">
        <div className="miho-order-line-name-row">
          <div className="miho-order-line-name" title={name}>{name}</div>
          {badge}
        </div>
        <div className="miho-order-line-sub">
          {sku && <span className="miho-picker-code tabular-nums">{sku}</span>}
          {extra}
        </div>
      </div>
    </div>
  );
}

/** Ô chọn 1 sản phẩm dạng nút tương tác mở ProductPickerPopup (dùng cho form chọn đơn lẻ như thêm dòng kiểm kê). */
export function ProductPickerTrigger({
  product,
  disabled,
  placeholder = 'Nhấn để chọn sản phẩm…',
  onOpen,
  onClear,
}: {
  product: { id: number; code: string; name: string; image_thumb_url?: string | null } | null;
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
      className={`miho-picker-trigger${product ? ' miho-picker-trigger--filled' : ''}${disabled ? ' miho-picker-trigger--disabled' : ''}`}
      onClick={() => { if (!disabled) onOpen(); }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="miho-picker-trigger-icon" aria-hidden="true">
        {product?.image_thumb_url ? (
          <LazyImage src={product.image_thumb_url} alt={product.name} width={28} height={28} radius="var(--radius-sm)" />
        ) : (
          <Package size={16} weight={product ? 'fill' : 'regular'} />
        )}
      </span>
      <div className="miho-picker-trigger-body">
        {product ? (
          <>
            <span className="miho-picker-trigger-name">{product.name}</span>
            <span className="miho-picker-trigger-meta tabular-nums">{product.code}</span>
          </>
        ) : (
          <span className="miho-picker-trigger-placeholder">{placeholder}</span>
        )}
      </div>
      {!disabled && (
        <span className="miho-picker-trigger-actions">
          {product && onClear && (
            <button
              type="button"
              className="miho-picker-clear-btn"
              aria-label="Xoá sản phẩm đang chọn"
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

/** Popup chọn sản phẩm có bộ lọc, phân trang và chọn số lượng trực tiếp. */
export default function ProductPickerPopup({
  open,
  warehouseId,
  existingQuantities,
  selectedId,
  selectionMode = 'multiple',
  defaultUnitMode = 'sale',
  title = 'Chọn sản phẩm vào đơn hàng',
  confirmText,
  noWarehouseMessage = 'Chưa chọn Kho xuất ở phần Thông tin đơn hàng — chọn kho để xem số tồn khả dụng chính xác theo từng sản phẩm.',
  showStock = true,
  showDefectiveStock = false,
  showQuantity = true,
  showUnit = true,
  showPrice = true,
  onClose,
  onConfirm,
}: {
  open: boolean;
  warehouseId?: number | null;
  existingQuantities?: Record<number, number>;
  selectedId?: number | null;
  selectionMode?: 'multiple' | 'single';
  defaultUnitMode?: DefaultUnitMode;
  title?: string;
  confirmText?: (count: number) => string;
  noWarehouseMessage?: string;
  showStock?: boolean;
  showDefectiveStock?: boolean;
  showQuantity?: boolean;
  showUnit?: boolean;
  showPrice?: boolean;
  onClose: () => void;
  onConfirm: (items: PickedProduct[]) => void;
}) {
  const searchRef = useRef<InputRef>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [brandId, setBrandId] = useState<number | null>(null);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [picked, setPicked] = useState<Record<number, PickedProduct>>({});

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!open) return;
    setPicked({});
    const t = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  const list = usePaged<VariantPickerItem>(
    '/options/variants/picker',
    {
      q: debouncedQ || undefined,
      category_id: categoryId ?? undefined,
      brand_id: brandId ?? undefined,
      warehouse_id: warehouseId ?? undefined,
      in_stock_only: warehouseId && inStockOnly ? true : undefined,
      include_defective: showDefectiveStock || undefined,
      page,
      page_size: pageSize,
    },
    open,
  );

  const pickedList = useMemo(() => Object.values(picked), [picked]);
  const totalQty = useMemo(() => pickedList.reduce((sum, item) => sum + item.qty, 0), [pickedList]);

  const setQty = (v: VariantPickerItem, nextQty: number) => {
    const cleanQty = Number.isFinite(nextQty) ? Math.max(0, nextQty) : 0;
    setPicked((prev) => {
      if (cleanQty <= 0) {
        if (!prev[v.id]) return prev;
        const copy = { ...prev };
        delete copy[v.id];
        return copy;
      }
      const current = prev[v.id];
      return {
        ...prev,
        [v.id]: {
          variant: v,
          unit_id: current?.unit_id ?? defaultUnitIdFor(v, defaultUnitMode),
          qty: cleanQty,
        },
      };
    });
  };

  const setUnit = (v: VariantPickerItem, unitId: number) => {
    setPicked((prev) => {
      const current = prev[v.id];
      return {
        ...prev,
        [v.id]: {
          variant: v,
          unit_id: unitId,
          qty: current?.qty ?? 1,
        },
      };
    });
  };

  const toggleItem = (v: VariantPickerItem, checked: boolean) => {
    setQty(v, checked ? (picked[v.id]?.qty || 1) : 0);
  };

  const isSingle = selectionMode === 'single';

  const selectSingle = (v: VariantPickerItem) => {
    onConfirm([{
      variant: v,
      unit_id: defaultUnitIdFor(v, defaultUnitMode),
      qty: 1,
    }]);
    onClose();
  };

  const handleConfirm = () => {
    if (pickedList.length === 0) return;
    onConfirm(pickedList);
    onClose();
  };

  const columns: ColumnsType<VariantPickerItem> = [
    ...(!isSingle ? [{
      title: '',
      key: 'select',
      width: 48,
      align: 'center' as const,
      ellipsis: false,
      render: (_: unknown, r: VariantPickerItem) => (
        <Checkbox
          checked={Boolean(picked[r.id])}
          aria-label={`Chọn ${r.name}`}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => toggleItem(r, e.target.checked)}
        />
      ),
    }] : []),
    {
      title: 'Sản phẩm',
      dataIndex: 'name',
      width: 260,
      render: (_, r) => {
        const existing = existingQuantities?.[r.id] ?? 0;
        return (
          <div className="miho-picker-product-cell">
            <div className="miho-picker-thumb">
              {r.image_thumb_url ? (
                <LazyImage src={r.image_thumb_url} alt={r.name} width={40} height={40} radius="var(--radius-sm)" />
              ) : (
                <Package size={18} weight="duotone" className="miho-text-muted" aria-hidden="true" />
              )}
            </div>
            <div className="miho-picker-entity-cell">
              <div className="miho-picker-entity-title">
                <span className="miho-picker-entity-name" title={r.name}>{r.name}</span>
                {existing > 0 && (
                  <Tag color="blue" className="miho-picker-selected-tag tabular-nums">
                    {showQuantity ? `Đã có: ${fmtNumber(existing)}` : 'Đã có'}
                  </Tag>
                )}
              </div>
              <div className="miho-picker-entity-sub">
                <span className="miho-picker-code tabular-nums">{r.code}</span>
                {r.category_name && <span className="miho-picker-entity-name" title={r.category_name}>· {r.category_name}</span>}
                {r.tracking_type !== 'NONE' && (
                  <Tag>{r.tracking_type === 'LOT' ? 'Theo lô' : 'Serial'}</Tag>
                )}
              </div>
            </div>
          </div>
        );
      },
    },
    ...(showUnit ? [{
      title: 'ĐVT',
      key: 'unit',
      width: 112,
      render: (_: unknown, r: VariantPickerItem) => {
        const units = r.units ?? [];
        const activeUnit = picked[r.id]?.unit_id ?? defaultUnitIdFor(r, defaultUnitMode);
        if (isSingle || units.length <= 1) {
          const u = units.find((x) => x.unit_id === activeUnit) ?? units[0];
          return <span>{u?.name ?? '—'}</span>;
        }
        return (
          <Select
            size="small"
            value={activeUnit}
            suffixIcon={SELECT_SUFFIX_ICON}
            className="miho-w-full"
            onClick={(e) => e.stopPropagation()}
            onChange={(u) => setUnit(r, u)}
            options={units.map((u) => ({ value: u.unit_id, label: u.name }))}
          />
        );
      },
    }] : []),
    ...(showPrice ? [{
      title: 'Giá niêm yết',
      dataIndex: 'list_price',
      width: 120,
      align: 'right' as const,
      render: (v: string) => <span className="tabular-nums">{fmtNumber(v)}</span>,
    }] : []),
    ...(showStock ? [{
      title: 'Tồn khả dụng',
      dataIndex: 'available_qty',
      width: showDefectiveStock ? 172 : 116,
      align: 'right' as const,
      render: (v: string | null, r: VariantPickerItem) => {
        if (!warehouseId || v == null) {
          return <Typography.Text type="secondary">—</Typography.Text>;
        }
        const qty = Number(v);
        const defectiveQty = showDefectiveStock ? Number(r.defective_qty ?? 0) : 0;
        return (
          <span className="miho-picker-stock-cell">
            <span className={`miho-status-pill tabular-nums ${qty <= 0 ? 'miho-status-pill-danger' : 'miho-status-pill-active'}`}>
              <span className="miho-status-dot" aria-hidden="true" />
              {fmtNumber(qty)}
            </span>
            {defectiveQty > 0 && (
              <span className="miho-status-pill miho-status-pill-warning tabular-nums">
                Lỗi: {fmtNumber(defectiveQty)}
              </span>
            )}
          </span>
        );
      },
    }] : []),
    ...(!isSingle && showQuantity ? [{
      title: 'Số lượng',
      key: 'qty',
      width: 148,
      align: 'center' as const,
      render: (_: unknown, r: VariantPickerItem) => {
        const currentQty = picked[r.id]?.qty ?? 0;
        return (
          <div className="miho-qty-stepper" onClick={(e) => e.stopPropagation()}>
            <Button
              size="small"
              icon={<Minus size={12} weight="bold" />}
              aria-label={`Giảm số lượng ${r.name}`}
              disabled={currentQty <= 0}
              onClick={() => setQty(r, Math.max(0, currentQty - 1))}
            />
            <InputNumber<number>
              size="small"
              min={0}
              value={currentQty}
              controls={false}
              className="miho-qty-stepper-input tabular-nums"
              onChange={(val) => setQty(r, Number(val ?? 0))}
            />
            <Button
              size="small"
              icon={<Plus size={12} weight="bold" />}
              aria-label={`Tăng số lượng ${r.name}`}
              onClick={() => setQty(r, currentQty + 1)}
            />
          </div>
        );
      },
    }] : []),
    ...(isSingle ? [{
      title: '',
      key: 'pick',
      width: 96,
      align: 'right' as const,
      render: (_: unknown, r: VariantPickerItem) => {
        const isCurrent = selectedId != null && selectedId === r.id;
        return (
          <Button
            size="small"
            type={isCurrent ? 'default' : 'primary'}
            icon={isCurrent ? <Check size={14} weight="bold" /> : undefined}
            onClick={(e) => { e.stopPropagation(); selectSingle(r); }}
          >
            {isCurrent ? 'Đang chọn' : 'Chọn'}
          </Button>
        );
      },
    }] : []),
  ];

  const pickedPreviewContent = (
    <div className="miho-picked-popover">
      {pickedList.map((item) => {
        const unitName = item.variant.units?.find((u) => u.unit_id === item.unit_id)?.name ?? '';
        return (
          <div key={item.variant.id} className="miho-picked-popover-item">
            <div className="miho-picked-popover-info">
              <div className="miho-picked-popover-name">{item.variant.name}</div>
              <div className="miho-picked-popover-sub tabular-nums">
                {showQuantity
                  ? `${item.variant.code} · ${fmtNumber(item.qty)} ${unitName}`
                  : `${item.variant.code}${unitName ? ` · ${unitName}` : ''}`}
              </div>
            </div>
            <Button
              size="small"
              type="text"
              danger
              icon={<Trash size={14} />}
              aria-label={`Bỏ chọn ${item.variant.name}`}
              onClick={() => setQty(item.variant, 0)}
            />
          </div>
        );
      })}
    </div>
  );

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="wide"
      width={1140}
      title={title}
      footer={isSingle ? (
        <div className="miho-picker-footer">
          <div className="miho-picker-footer-summary">
            <Typography.Text type="secondary">Nhấn vào dòng hoặc bấm Chọn để chọn sản phẩm</Typography.Text>
          </div>
          <div className="miho-picker-footer-actions">
            <Button onClick={onClose}>Đóng</Button>
          </div>
        </div>
      ) : (
        <div className="miho-picker-footer">
          <div className="miho-picker-footer-summary">
            {pickedList.length > 0 ? (
              <>
                <Popover
                  trigger="click"
                  placement="topLeft"
                  title={`Danh sách đang chọn (${pickedList.length})`}
                  content={pickedPreviewContent}
                >
                  <Button size="small" icon={<ShoppingCartSimple size={15} weight="duotone" />}>
                    Đã chọn <b className="tabular-nums">&nbsp;{pickedList.length}&nbsp;</b> SP
                    {showQuantity && (
                      <> · Tổng SL: <b className="tabular-nums">&nbsp;{fmtNumber(totalQty)}</b></>
                    )}
                  </Button>
                </Popover>
                <Button size="small" type="link" danger onClick={() => setPicked({})}>
                  Bỏ chọn tất cả
                </Button>
              </>
            ) : (
              <Typography.Text type="secondary">
                {showQuantity
                  ? 'Tích chọn sản phẩm hoặc nhập số lượng trực tiếp để thêm nhiều mặt hàng cùng lúc'
                  : 'Tích chọn sản phẩm để thêm nhiều mặt hàng cùng lúc'}
              </Typography.Text>
            )}
          </div>
          <div className="miho-picker-footer-actions">
            <Button onClick={onClose}>Huỷ</Button>
            <Button
              type="primary"
              disabled={pickedList.length === 0}
              icon={<Plus size={16} />}
              onClick={handleConfirm}
            >
              {confirmText
                ? confirmText(pickedList.length)
                : (pickedList.length > 0 ? `Thêm ${pickedList.length} sản phẩm vào đơn` : 'Thêm vào đơn')}
            </Button>
          </div>
        </div>
      )}
    >
      <div className="miho-picker-body miho-picker-body--locked">
        {showStock && !warehouseId && (
          <Alert
            type="info"
            showIcon
            message={noWarehouseMessage}
          />
        )}

        <div className="miho-picker-toolbar">
          <Input
            ref={searchRef}
            allowClear
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            prefix={<MagnifyingGlass size={16} className="miho-text-muted" aria-hidden="true" />}
            placeholder="Tìm tên sản phẩm, mã SKU, barcode…"
            className="miho-picker-search"
          />
          <RefSelect
            catalog="product-categories"
            value={categoryId}
            onChange={(v) => { setCategoryId((v as number | null) ?? null); setPage(1); }}
            placeholder="Danh mục"
            className="miho-w-160"
          />
          <LookupSelect
            type="BRAND"
            value={brandId}
            onChange={(v) => { setBrandId((v as number | null) ?? null); setPage(1); }}
            placeholder="Thương hiệu"
            className="miho-w-140"
          />
          {showStock && (
            <Tooltip title={warehouseId ? 'Chỉ hiển thị các SKU còn tồn khả dụng tại kho xuất' : 'Chọn kho xuất trước để lọc tồn kho'}>
              <Checkbox
                checked={Boolean(warehouseId) && inStockOnly}
                disabled={!warehouseId}
                onChange={(e) => { setInStockOnly(e.target.checked); setPage(1); }}
                className="miho-picker-stock-check"
              >
                Chỉ hiện còn tồn
              </Checkbox>
            </Tooltip>
          )}
        </div>

        <div className="miho-picker-dt-slot">
          <DataTable<VariantPickerItem>
            tableKey="product-picker"
            rowKey="id"
            size="middle"
            fillViewport
            loading={list.isFetching}
            dataSource={list.data?.items}
            columns={columns}
            rowClassName={(r) => ((isSingle ? selectedId === r.id : Boolean(picked[r.id])) ? 'miho-picker-row miho-picker-row--selected' : 'miho-picker-row')}
            onRow={(r) => ({
              onClick: () => (isSingle ? selectSingle(r) : toggleItem(r, !picked[r.id])),
            })}
            locale={{
              emptyText: (
                <EmptyState
                  description="Không có sản phẩm phù hợp. Thử thay đổi từ khoá tìm kiếm hoặc bộ lọc."
                />
              ),
            }}
            pagination={{
              current: page,
              pageSize,
              total: list.data?.total ?? 0,
              showSizeChanger: true,
              onChange: (p, ps) => { setPage(p); setPageSize(ps); },
              showTotal: (total) => `${fmtNumber(total)} sản phẩm`,
            }}
          />
        </div>
      </div>
    </CrudPopup>
  );
}
