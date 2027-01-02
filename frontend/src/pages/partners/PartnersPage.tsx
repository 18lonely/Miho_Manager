import { useCallback, useMemo, useState } from 'react';
import { App, Button, Card, Checkbox, Col, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Tag, Tooltip } from 'antd';
import { IdentificationCard, Plus, Storefront, Tag as TagIcon, Trash, Truck, UsersThree } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, RefSelect, applyFormErrors, fmtNumber, useOpenParam } from '@/components/common';
import DataTable from '@/components/DataTable';
import ImportExcel from '@/components/ImportExcel';
import PartnerDetail from './PartnerDetail';
import CrudPopup from '@/components/ui/CrudPopup';
import FormSection from '@/components/ui/FormSection';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';

export type PartnerKind = 'customer' | 'supplier' | 'collector';

interface PartnerRow {
  id: number;
  code: string;
  name: string;
  is_customer: boolean;
  is_supplier: boolean;
  is_carrier: boolean;
  is_marketplace: boolean;
  customer_type_id: number | null;
  supplier_group_id: number | null;
  phone: string | null;
  email: string | null;
  tax_code: string | null;
  address: string | null;
  owner_user_id: number | null;
  owner_name: string | null;
  price_list_name: string | null;
  credit_limit: string | null;
  payment_term_days: number;
  supplier_payment_term_days: number;
  status: 'ACTIVE' | 'INACTIVE';
  tag_ids: number[];
  version: number;
}

const KINDS: Record<PartnerKind, { title: string; noun: string; perm: string; autoCode: boolean }> = {
  customer: { title: 'Khách hàng', noun: 'khách hàng', perm: 'partner.customer', autoCode: true },
  supplier: { title: 'Nhà cung cấp', noun: 'nhà cung cấp', perm: 'partner.supplier', autoCode: true },
  collector: { title: 'ĐVVC & sàn thu hộ', noun: 'đối tác thu hộ', perm: 'partner.collector', autoCode: false },
};

export default function PartnersPage({ kind }: { kind: PartnerKind }) {
  const cfg = KINDS[kind];
  const { can, user } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [sort, setSort] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  useOpenParam(setViewing);
  const [rolesError, setRolesError] = useState<string>();
  const isCustomer = Form.useWatch('is_customer', form);
  const isSupplier = Form.useWatch('is_supplier', form);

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

  const exportParams = useMemo(() => ({ kind, ...filters, conditions: condParam, sort }), [kind, filters, condParam, sort]);
  const canExport = can(`${cfg.perm}.view`) && can(`${cfg.perm}.export`);
  const canCreate = can(`${cfg.perm}.create`);

  const list = usePaged<PartnerRow>('/partners', { kind, ...filters, conditions: condParam, sort, page, page_size: pageSize });
  const reload = () => {
    qc.invalidateQueries({ queryKey: ['paged', '/partners'] });
    qc.invalidateQueries({ queryKey: ['partner', kind] });
  };
  const ownScope = kind === 'customer' && user?.data_scope === 'Own';

  const openEdit = async (id: number | 'new') => {
    form.resetFields();
    setFormDirty(false);
    setRolesError(undefined);
    if (id === 'new') {
      form.setFieldsValue({
        is_customer: kind === 'customer', is_supplier: kind === 'supplier', is_carrier: kind === 'collector',
        is_marketplace: false, status: 'ACTIVE', payment_term_days: 0, supplier_payment_term_days: 0,
        owner_user_id: ownScope ? user?.id : undefined,
      });
    } else {
      const d = (await api.get<PartnerRow>(`/partners/${id}`, { params: { kind } })).data;
      form.setFieldsValue({ ...d, credit_limit: d.credit_limit == null ? null : Number(d.credit_limit) });
    }
    setEditing(id);
  };

  const closeEdit = () => {
    setFormDirty(false);
    setEditing(null);
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => (editing === 'new'
      ? api.post('/partners', v, { params: { kind } })
      : api.put(`/partners/${editing}`, v, { params: { kind } })),
    onSuccess: () => {
      message.success(`Đã lưu ${cfg.noun}`);
      closeEdit();
      reload();
    },
    onError: (e) => {
      setRolesError(problemOf(e).errors?.is_carrier?.[0]);
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/partners/${id}`, { params: { kind } }),
    onSuccess: () => {
      message.success('Đã xoá');
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const setFilter = (k: string, v: unknown) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  return (
    <Card
      title={cfg.title}
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canCreate && kind !== 'collector' && <ImportExcel kind={kind} onDone={reload} />}
          {canExport && (
            <ReportExportButton
              url="/partners/export"
              params={exportParams}
              fallbackFilename="doi-tac.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => openEdit('new')}>Thêm {cfg.noun}</Button>}
        </Space>
      )}
    >
      <FilterBar
        search={filters.q as string | undefined}
        placeholder="Tìm mã, tên, SĐT, MST"
        onSearch={(q) => setFilter('q', q)}
        onReload={() => list.refetch()}
      >
        <Select allowClear placeholder="Trạng thái" className="miho-w-120"
          value={filters.status as string | undefined}
          onChange={(v) => setFilter('status', v)}
          options={[{ value: 'ACTIVE', label: 'Hoạt động' }, { value: 'INACTIVE', label: 'Ngưng' }]} />
        {kind === 'customer' && (
          <>
            <LookupSelect type="CUSTOMER_TYPE" placeholder="Loại khách hàng" className="miho-w-160"
              value={filters.customer_type_id as number | null | undefined}
              onChange={(v) => setFilter('customer_type_id', v)} />
            {!ownScope && (
              <RefSelect catalog="users" placeholder="NV phụ trách" className="miho-w-160"
                value={filters.owner_user_id as number | null | undefined}
                onChange={(v) => setFilter('owner_user_id', v)} />
            )}
          </>
        )}
        {kind === 'supplier' && (
          <LookupSelect type="SUPPLIER_GROUP" placeholder="Nhóm NCC" className="miho-w-160"
            value={filters.supplier_group_id as number | null | undefined}
            onChange={(v) => setFilter('supplier_group_id', v)} />
        )}
        <LookupSelect type="PARTNER_TAG" placeholder="Nhãn" className="miho-w-120"
          value={filters.tag_id as number | null | undefined}
          onChange={(v) => setFilter('tag_id', v)} />
        <ListFilterTools module={`partners-${kind}`} tableKey={`partners-${kind}`} value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<PartnerRow> tableKey={`partners-${kind}`}
        sorting={{ module: `partners-${kind}`, value: sort, onChange: handleSortChange }}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize, total: list.data?.total, showSizeChanger: true, showTotal: (t) => `${t} ${cfg.noun}`,
          onChange: (p, s) => { setPage(p); setPageSize(s); } }}
        onRow={(r) => ({ onDoubleClick: () => can(`${cfg.perm}.update`) && openEdit(r.id) })}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 110,
            render: (c, r) => <a onClick={() => setViewing(r.id)}>{c}</a> },
          { title: 'Tên', dataIndex: 'name' },
          { title: 'Điện thoại', dataIndex: 'phone', width: 120 },
          ...(kind === 'customer' ? [
            { title: 'Loại KH', dataIndex: 'customer_type_id', width: 140,
              render: (id: number | null) => <LookupTag type="CUSTOMER_TYPE" id={id} /> },
            { title: 'NV phụ trách', dataIndex: 'owner_name', width: 160 },
            { title: 'Hạn mức nợ', dataIndex: 'credit_limit', width: 130, align: 'right' as const, render: fmtNumber },
            { title: 'Số ngày nợ', dataIndex: 'payment_term_days', width: 100, align: 'right' as const },
          ] : []),
          ...(kind === 'supplier' ? [
            { title: 'Nhóm NCC', dataIndex: 'supplier_group_id', width: 140,
              render: (id: number | null) => <LookupTag type="SUPPLIER_GROUP" id={id} /> },
            { title: 'Mã số thuế', dataIndex: 'tax_code', width: 140 },
            { title: 'Số ngày nợ', dataIndex: 'supplier_payment_term_days', width: 100, align: 'right' as const },
          ] : []),
          ...(kind === 'collector' ? [
            { title: 'Vai trò', key: 'roles', width: 200,
              render: (_: unknown, r: PartnerRow) => (
                <>{r.is_carrier && <Tag>ĐVVC thu hộ COD</Tag>}{r.is_marketplace && <Tag>Sàn thu hộ</Tag>}</>
              ) },
          ] : []),
          { title: 'Nhãn', dataIndex: 'tag_ids', width: 160,
            render: (ids: number[]) => ids.map((id) => <LookupTag key={id} type="PARTNER_TAG" id={id} />) },
          { title: 'Trạng thái', dataIndex: 'status', width: 110,
            render: (s: string) => s === 'ACTIVE' ? <Tag color="green">Hoạt động</Tag> : <Tag>Ngưng</Tag> },
          {
            key: 'a', width: 50,
            render: (_, r) => can(`${cfg.perm}.delete`) && (
              <Popconfirm title={`Xoá ${r.code}?`} description="Chỉ xoá được đối tác chưa phát sinh chứng từ."
                okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }} onConfirm={() => remove.mutateAsync(r.id)}>
                <Tooltip title={`Xoá ${cfg.noun}`}>
                  <Button type="text" size="small" danger icon={<Trash size={16} />} aria-label={`Xoá ${r.code}`} />
                </Tooltip>
              </Popconfirm>
            ),
          },
        ]}
      />

      <PartnerDetail kind={kind} id={viewing} onClose={() => setViewing(null)}
        onEdit={can(`${cfg.perm}.update`) ? openEdit : undefined} />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={760}
        title={editing === 'new' ? `Thêm ${cfg.noun}` : `Sửa ${cfg.noun}`}
        onClose={closeEdit}
        onOk={() => form.submit()}
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={save.isPending}
        isDirty={formDirty}
      >
        <Form form={form} layout="vertical" onValuesChange={() => setFormDirty(true)} onFinish={(v) => save.mutate(v)}>
          <Form.Item name="version" hidden><Input /></Form.Item>

          <FormSection
            title="Thông tin chung"
            description="Định danh và thông tin liên hệ chính của đối tác"
            icon={<IdentificationCard weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={8}>
                <Form.Item name="code" label="Mã đối tác" rules={cfg.autoCode ? [] : [{ required: true, message: 'Nhập mã' }]}>
                  <Input placeholder={cfg.autoCode ? 'Để trống để tự sinh' : undefined} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={16}>
                <Form.Item name="name" label="Tên đối tác" rules={[{ required: true, message: 'Nhập tên' }]}>
                  <Input placeholder="Nhập họ tên hoặc tên công ty" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="phone" label="Điện thoại" rules={isCustomer ? [{ required: true, message: 'Nhập SĐT' }] : []}
                  tooltip="Mỗi SĐT chỉ thuộc một đối tác">
                  <Input placeholder="09xx xxx xxx" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="email" label="Email">
                  <Input placeholder="email@domain.com" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="tax_code" label="Mã số thuế">
                  <Input placeholder="10 hoặc 13 số" />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item name="address" label="Địa chỉ">
                  <Input placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành" />
                </Form.Item>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Vai trò đối tác"
            description="Một đối tác có thể đảm nhiệm đồng thời nhiều vai trò"
            icon={<UsersThree weight="duotone" />}
          >
            <Form.Item required validateStatus={rolesError ? 'error' : undefined} help={rolesError}>
              <div className="miho-check-pills">
                <Form.Item name="is_customer" valuePropName="checked" noStyle>
                  <Checkbox disabled={kind === 'customer'}>Khách hàng</Checkbox>
                </Form.Item>
                <Form.Item name="is_supplier" valuePropName="checked" noStyle>
                  <Checkbox disabled={kind === 'supplier'}>Nhà cung cấp</Checkbox>
                </Form.Item>
                <Form.Item name="is_carrier" valuePropName="checked" noStyle>
                  <Checkbox>ĐVVC thu hộ COD</Checkbox>
                </Form.Item>
                <Form.Item name="is_marketplace" valuePropName="checked" noStyle>
                  <Checkbox>Sàn thu hộ</Checkbox>
                </Form.Item>
              </div>
            </Form.Item>
          </FormSection>

          {isCustomer && (
            <FormSection
              title="Thông tin bán hàng & công nợ"
              description="Chính sách giá, nhân viên chăm sóc và hạn mức công nợ khách hàng"
              icon={<Storefront weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={12}>
                  <Form.Item name="customer_type_id" label="Loại khách hàng">
                    <LookupSelect type="CUSTOMER_TYPE" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="owner_user_id" label="NV phụ trách">
                    <RefSelect catalog="users" disabled={ownScope} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="price_list_id" label="Bảng giá riêng" tooltip="Để trống: dùng bảng giá theo loại KH">
                    <RefSelect catalog="price-lists" />
                  </Form.Item>
                </Col>
                <Col xs={12} sm={6}>
                  <Form.Item name="credit_limit" label="Hạn mức nợ">
                    <InputNumber<number> min={0} className="miho-full-width tabular-nums" placeholder="Không giới hạn"
                      formatter={(v) => fmtNumber(v as number)}
                      parser={(v) => Number((v ?? '').replace(/\D/g, ''))} />
                  </Form.Item>
                </Col>
                <Col xs={12} sm={6}>
                  <Form.Item name="payment_term_days" label="Số ngày được nợ">
                    <InputNumber min={0} className="miho-full-width tabular-nums" placeholder="0" />
                  </Form.Item>
                </Col>
              </Row>
            </FormSection>
          )}

          {isSupplier && (
            <FormSection
              title="Thông tin mua hàng & ngân hàng"
              description="Nhóm nhà cung cấp, kỳ hạn thanh toán và tài khoản nhận tiền"
              icon={<Truck weight="duotone" />}
            >
              <Row gutter={[16, 0]}>
                <Col xs={24} sm={12}>
                  <Form.Item name="supplier_group_id" label="Nhóm NCC">
                    <LookupSelect type="SUPPLIER_GROUP" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="supplier_payment_term_days" label="Số ngày được nợ NCC">
                    <InputNumber min={0} className="miho-full-width tabular-nums" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="bank_account_no" label="Số tài khoản">
                    <Input className="tabular-nums" placeholder="Nhập số tài khoản ngân hàng" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="bank_name" label="Ngân hàng">
                    <Input placeholder="Tên ngân hàng / chi nhánh" />
                  </Form.Item>
                </Col>
              </Row>
            </FormSection>
          )}

          <FormSection
            title="Phân loại & ghi chú"
            description="Gắn nhãn lọc nhanh, ghi chú nội bộ và trạng thái hoạt động"
            icon={<TagIcon weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col span={24}>
                <Form.Item name="tag_ids" label="Nhãn">
                  <LookupSelect type="PARTNER_TAG" mode="multiple" />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item name="note" label="Ghi chú">
                  <Input.TextArea rows={3} placeholder="Thông tin bổ sung khi giao dịch với đối tác..." />
                </Form.Item>
              </Col>
              <Col span={24}>
                <div className="miho-switch-row">
                  <div>
                    <div className="miho-switch-row-label">Trạng thái hoạt động</div>
                    <div className="miho-switch-row-desc">Tắt nếu tạm ngưng giao dịch với đối tác này</div>
                  </div>
                  <Form.Item name="status" valuePropName="checked"
                    getValueProps={(v) => ({ checked: v === 'ACTIVE' })} normalize={(c: boolean) => (c ? 'ACTIVE' : 'INACTIVE')}>
                    <Switch />
                  </Form.Item>
                </div>
              </Col>
            </Row>
          </FormSection>
        </Form>
      </CrudPopup>
    </Card>
  );
}
