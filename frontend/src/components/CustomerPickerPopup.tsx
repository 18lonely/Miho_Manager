import { useEffect, useRef, useState } from 'react';
import { App, Button, Col, Form, Input, Row, Table, Tag, Typography, type InputRef } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ArrowLeft, Check, MagnifyingGlass, Phone, Plus, User, UserPlus, X } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { LookupSelect, LookupTag, applyFormErrors, fmtNumber } from '@/components/common';
import CrudPopup from '@/components/ui/CrudPopup';
import EmptyState from '@/components/ui/EmptyState';

export interface CustomerPickerItem {
  id: number;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  customer_type_id: number | null;
  owner_user_id: number | null;
  owner_name: string | null;
  price_list_name: string | null;
}

export interface CustomerSummary {
  id: number;
  code?: string | null;
  name: string;
  phone?: string | null;
}

/** Ô chọn khách hàng dạng nút tương tác mở popup (thay dropdown truyền thống). */
export function CustomerPickerTrigger({
  customer,
  disabled,
  placeholder = 'Nhấn để chọn hoặc tạo khách hàng…',
  onOpen,
  onClear,
}: {
  customer: CustomerSummary | null;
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
      className={`miho-picker-trigger${customer ? ' miho-picker-trigger--filled' : ''}${disabled ? ' miho-picker-trigger--disabled' : ''}`}
      onClick={() => { if (!disabled) onOpen(); }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="miho-picker-trigger-icon" aria-hidden="true">
        <User size={16} weight={customer ? 'fill' : 'regular'} />
      </span>
      <div className="miho-picker-trigger-body">
        {customer ? (
          <>
            <span className="miho-picker-trigger-name">{customer.name}</span>
            <span className="miho-picker-trigger-meta">
              {customer.code && <span>{customer.code}</span>}
              {customer.code && customer.phone && <span aria-hidden="true">·</span>}
              {customer.phone && <span className="tabular-nums">{customer.phone}</span>}
            </span>
          </>
        ) : (
          <span className="miho-picker-trigger-placeholder">{placeholder}</span>
        )}
      </div>
      {!disabled && (
        <span className="miho-picker-trigger-actions">
          {customer && onClear && (
            <button
              type="button"
              className="miho-picker-clear-btn"
              aria-label="Xoá khách hàng đang chọn"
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

/** Popup chọn khách hàng phân trang + tạo nhanh khách hàng ngay trong cùng popup. */
export default function CustomerPickerPopup({
  open,
  selectedId,
  onClose,
  onSelect,
}: {
  open: boolean;
  selectedId?: number | null;
  onClose: () => void;
  onSelect: (customer: CustomerPickerItem) => void;
}) {
  const { can, user } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [quickForm] = Form.useForm();
  const searchRef = useRef<InputRef>(null);

  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [customerTypeId, setCustomerTypeId] = useState<number | null>(null);
  const [page, setPage] = useState(1);

  const canCreate = can('partner.customer.create');
  const ownScope = user?.data_scope === 'Own';

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!open) return;
    setMode('list');
    const t = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  const list = usePaged<CustomerPickerItem>(
    '/options/customers',
    { q: debouncedQ || undefined, customer_type_id: customerTypeId ?? undefined, page, page_size: 10 },
    open && mode === 'list',
  );

  const openQuickCreate = () => {
    quickForm.resetFields();
    const q = searchInput.trim();
    const looksLikePhone = /^[0-9+\s.-]{7,15}$/.test(q);
    quickForm.setFieldsValue({
      name: !looksLikePhone ? q : undefined,
      phone: looksLikePhone ? q : undefined,
      customer_type_id: customerTypeId ?? undefined,
    });
    setMode('create');
  };

  const createCustomer = useMutation({
    mutationFn: async (v: Record<string, unknown>) => {
      const payload = {
        ...v,
        is_customer: true,
        is_supplier: false,
        is_carrier: false,
        is_marketplace: false,
        status: 'ACTIVE',
        payment_term_days: 0,
        supplier_payment_term_days: 0,
        owner_user_id: ownScope ? user?.id : undefined,
      };
      return (await api.post<CustomerPickerItem>('/partners', payload, { params: { kind: 'customer' } })).data;
    },
    onSuccess: (created) => {
      message.success(`Đã tạo khách hàng ${created.name}`);
      qc.invalidateQueries({ queryKey: ['paged', '/options/customers'] });
      qc.invalidateQueries({ queryKey: ['paged', '/partners'] });
      qc.invalidateQueries({ queryKey: ['options', 'partners'] });
      onSelect(created);
      onClose();
    },
    onError: (e) => {
      const msg = applyFormErrors(quickForm, e) ?? problemOf(e).title;
      message.error(msg);
    },
  });

  const handleQuickSubmit = () => {
    quickForm.validateFields().then((v) => createCustomer.mutate(v)).catch(() => undefined);
  };

  const columns: ColumnsType<CustomerPickerItem> = [
    {
      title: 'Khách hàng',
      dataIndex: 'name',
      render: (_, r) => (
        <div className="miho-picker-entity-cell">
          <div className="miho-picker-entity-title">
            <span>{r.name}</span>
            {r.id === selectedId && (
              <Tag color="magenta" className="miho-picker-selected-tag">
                <Check size={12} weight="bold" /> Đang chọn
              </Tag>
            )}
          </div>
          <div className="miho-picker-entity-sub">
            <span className="miho-picker-code tabular-nums">{r.code}</span>
            {r.customer_type_id && <LookupTag type="CUSTOMER_TYPE" id={r.customer_type_id} />}
            {r.price_list_name && <span>Bảng giá: {r.price_list_name}</span>}
          </div>
        </div>
      ),
    },
    {
      title: 'Điện thoại',
      dataIndex: 'phone',
      width: 140,
      render: (v: string | null) => (v ? (
        <span className="miho-picker-phone tabular-nums">
          <Phone size={14} weight="regular" className="miho-picker-phone-icon" aria-hidden="true" />
          {v}
        </span>
      ) : <Typography.Text type="secondary">—</Typography.Text>),
    },
    {
      title: 'Địa chỉ',
      dataIndex: 'address',
      ellipsis: true,
      render: (v: string | null) => v || <Typography.Text type="secondary">—</Typography.Text>,
    },
    {
      title: 'NV phụ trách',
      dataIndex: 'owner_name',
      width: 140,
      ellipsis: true,
      render: (v: string | null) => v || <Typography.Text type="secondary">—</Typography.Text>,
    },
    {
      title: '',
      key: 'pick',
      width: 88,
      align: 'right',
      render: (_, r) => (
        <Button
          size="small"
          type={r.id === selectedId ? 'primary' : 'default'}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(r);
            onClose();
          }}
        >
          {r.id === selectedId ? 'Đang chọn' : 'Chọn'}
        </Button>
      ),
    },
  ];

  return (
    <CrudPopup
      open={open}
      onClose={onClose}
      variant="wide"
      width={880}
      title={mode === 'list' ? 'Chọn khách hàng' : 'Tạo nhanh khách hàng'}
      footer={mode === 'create' ? (
        <div className="miho-crud-footer">
          <Button onClick={() => setMode('list')} disabled={createCustomer.isPending}>
            Quay lại danh sách
          </Button>
          <Button type="primary" icon={<UserPlus size={16} />} loading={createCustomer.isPending} onClick={handleQuickSubmit}>
            Lưu & chọn khách này
          </Button>
        </div>
      ) : (
        <div className="miho-picker-footer">
          <Typography.Text type="secondary" className="tabular-nums">
            {list.data ? `Tổng ${fmtNumber(list.data.total)} khách hàng` : 'Đang tải danh sách…'}
          </Typography.Text>
          <Button onClick={onClose}>Đóng</Button>
        </div>
      )}
    >
      {mode === 'list' ? (
        <div className="miho-picker-body">
          <div className="miho-picker-toolbar">
            <Input
              ref={searchRef}
              allowClear
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              prefix={<MagnifyingGlass size={16} className="miho-text-muted" aria-hidden="true" />}
              placeholder="Tìm theo tên, mã KH, SĐT, MST…"
              className="miho-picker-search"
            />
            <LookupSelect
              type="CUSTOMER_TYPE"
              value={customerTypeId}
              onChange={(v) => { setCustomerTypeId((v as number | null) ?? null); setPage(1); }}
              placeholder="Loại khách hàng"
              className="miho-w-160"
            />
            {canCreate && (
              <Button type="primary" icon={<Plus size={16} />} onClick={openQuickCreate}>
                Tạo nhanh KH
              </Button>
            )}
          </div>

          <div className="miho-picker-table-wrap">
            <Table<CustomerPickerItem>
              rowKey="id"
              size="middle"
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
                    description={debouncedQ
                      ? `Không tìm thấy khách hàng "${debouncedQ}"`
                      : 'Chưa có khách hàng nào'}
                    actionLabel={canCreate ? (debouncedQ ? `Tạo nhanh "${debouncedQ}"` : 'Tạo nhanh khách hàng') : undefined}
                    onAction={canCreate ? openQuickCreate : undefined}
                  />
                ),
              }}
              pagination={{
                current: page,
                pageSize: 10,
                total: list.data?.total ?? 0,
                showSizeChanger: false,
                onChange: setPage,
                showTotal: (total, [from, to]) => `Hiển thị ${from}–${to} trên ${fmtNumber(total)}`,
              }}
            />
          </div>
        </div>
      ) : (
        <div className="miho-picker-quick-create">
          <div className="miho-picker-back-bar">
            <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => setMode('list')}>
              Quay lại danh sách khách hàng
            </Button>
          </div>
          <Form form={quickForm} layout="vertical" onFinish={(v) => createCustomer.mutate(v)}>
            <Row gutter={[16, 0]}>
              <Col xs={24} md={14}>
                <Form.Item
                  name="name"
                  label="Tên khách hàng"
                  rules={[{ required: true, whitespace: true, message: 'Nhập tên khách hàng' }]}
                >
                  <Input placeholder="VD: Nguyễn Văn An / Công ty TNHH Minh Hoà" autoFocus />
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Form.Item name="phone" label="Số điện thoại">
                  <Input placeholder="VD: 0912345678" />
                </Form.Item>
              </Col>
              <Col xs={24} md={14}>
                <Form.Item name="address" label="Địa chỉ giao hàng">
                  <Input placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành" />
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Form.Item name="customer_type_id" label="Loại khách hàng">
                  <LookupSelect type="CUSTOMER_TYPE" placeholder="Chọn loại khách hàng" />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="note" label="Ghi chú">
                  <Input.TextArea rows={2} maxLength={512} placeholder="Ghi chú giao hàng hoặc thông tin bổ sung (không bắt buộc)" />
                </Form.Item>
              </Col>
            </Row>
            <Typography.Text type="secondary">
              Mã khách hàng sẽ được hệ thống tự động sinh khi lưu.
            </Typography.Text>
          </Form>
        </div>
      )}
    </CrudPopup>
  );
}
