import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App, Button, Card, Checkbox, Col, Form, Image, Input, InputNumber, Popconfirm, Radio, Row, Select,
  Space, Switch, Table, Tag, Tooltip, Typography,
} from 'antd';
import { Barcode, Images, MinusCircle, Package, Plus, Scales, SlidersHorizontal, Stack, Trash, Warehouse } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useOptions, usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import FileUpload from '@/components/FileUpload';
import ImportExcel from '@/components/ImportExcel';
import { FilterBar, LookupSelect, LookupTag, RefSelect, applyFormErrors, fmtNumber, useOpenParam } from '@/components/common';
import DataTable from '@/components/DataTable';
import LazyImage from '@/components/ui/LazyImage';
import CrudPopup from '@/components/ui/CrudPopup';
import FormSection from '@/components/ui/FormSection';
import ListFilterTools, { conditionsQuery, type Condition, type FilterValue } from '@/components/filters/ListFilterTools';
import { ReportExportButton } from '@/pages/reports/reportCommon';
import { useIsMobile } from '@/theme';

interface ProductListItem {
  id: number;
  code: string;
  name: string;
  category_name: string | null;
  brand_id: number | null;
  base_unit_name: string;
  tracking_type: Tracking;
  is_active: boolean;
  variant_count: number;
  min_price: string | null;
  max_price: string | null;
  image_url: string | null;
  image_thumb_url: string | null;
}

type Tracking = 'NONE' | 'LOT' | 'SERIAL';

interface VariantForm {
  id?: number;
  values: string[];
  sku?: string | null;
  barcode?: string | null;
  list_price: number;
  is_active: boolean;
  /** Ảnh riêng của SKU, chọn trong bộ ảnh của SP. */
  image_file_id?: number | null;
}

interface ImageItem {
  file_id: number;
  url: string;
  thumb_url: string;
  is_primary: boolean;
}

const TRACKING: { value: Tracking; label: string }[] = [
  { value: 'NONE', label: 'Không theo dõi' },
  { value: 'LOT', label: 'Lô + hạn dùng' },
  { value: 'SERIAL', label: 'Serial / IMEI' },
];

const keyOf = (values: string[]) => values.map((v) => v.trim().toLowerCase()).join('\u001f');

/** Mọi tổ hợp giá trị thuộc tính (máy chủ cũng sinh đúng như vậy khi lưu). */
function combinations(attrs: { name?: string; values?: string[] }[]): string[][] {
  return attrs.reduce<string[][]>(
    (acc, a) => acc.flatMap((prefix) => (a.values ?? []).map((v) => [...prefix, v])),
    [[]],
  );
}

const money = {
  formatter: (v?: number | string) => fmtNumber(v as number),
  parser: (v?: string) => Number((v ?? '').replace(/\D/g, '')),
};

export default function ProductsPage() {
  const { can } = useAuth();
  const isMobile = useIsMobile();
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
  const formReadyRef = useRef(false);
  const [stockFor, setStockFor] = useState<{ id: number; sku: string } | null>(null);
  const tracking = Form.useWatch('tracking_type', form);
  const attributes = Form.useWatch('attributes', form) as { name?: string; values?: string[] }[] | undefined;
  const images = (Form.useWatch('images', form) as ImageItem[] | undefined) ?? [];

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
  const canExport = can('product.product.view') && can('product.product.export');
  const canCreate = can('product.product.create');

  const list = usePaged<ProductListItem>('/products', { ...filters, conditions: condParam, sort, page, page_size: pageSize });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/products'] });
  const editable = editing === 'new' ? can('product.product.create') : can('product.product.update');

  // Danh sách biến thể luôn là đủ tổ hợp thuộc tính; giữ dữ liệu đã nhập của tổ hợp cũ.
  useEffect(() => {
    if (editing === null || !attributes) return;
    const current: VariantForm[] = form.getFieldValue('variants') ?? [];
    const byKey = new Map(current.map((v) => [keyOf(v.values ?? []), v]));
    const fallback = { list_price: current[0]?.list_price ?? 0, is_active: true };
    const next = combinations(attributes.filter((a) => a?.name?.trim() && a.values?.length))
      .map((values) => ({ ...(byKey.get(keyOf(values)) ?? fallback), values }));
    if (next.length !== current.length || next.some((v, i) => keyOf(v.values) !== keyOf(current[i].values ?? []))) {
      form.setFieldValue('variants', next);
    }
  }, [attributes, editing, form]);

  useEffect(() => {
    if (editing === null) {
      formReadyRef.current = false;
      setFormDirty(false);
      return;
    }
    formReadyRef.current = false;
    setFormDirty(false);
    const id = window.setTimeout(() => {
      formReadyRef.current = true;
    }, 80);
    return () => window.clearTimeout(id);
  }, [editing]);

  const openEdit = async (id: number | 'new') => {
    formReadyRef.current = false;
    form.resetFields();
    if (id === 'new') {
      form.setFieldsValue({
        tracking_type: 'NONE', is_active: true, units: [], attributes: [], images: [],
        variants: [{ values: [], list_price: 0, is_active: true }],
      });
    } else {
      const d = (await api.get(`/products/${id}`)).data;
      form.setFieldsValue({
        ...d,
        units: d.units.filter((u: { is_base: boolean }) => !u.is_base).map((u: Record<string, unknown>) => ({
          ...u, factor: Number(u.factor), list_price: u.list_price == null ? null : Number(u.list_price),
        })),
        variants: d.variants.map((v: Record<string, unknown>) => ({ ...v, list_price: Number(v.list_price) })),
      });
    }
    setFormDirty(false);
    setEditing(id);
  };
  useOpenParam(openEdit);

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => (editing === 'new' ? api.post('/products', v) : api.put(`/products/${editing}`, v)),
    onSuccess: (r) => {
      message.success('Đã lưu sản phẩm');
      setFormDirty(false);
      reload();
      if (editing === 'new') {
        setEditing(null);
      } else {
        // Nhận lại id biến thể mới, thứ tự thuộc tính và version từ máy chủ để lưu tiếp được.
        form.setFieldsValue({
          version: r.data.version,
          attributes: r.data.attributes,
          variants: r.data.variants.map((v: Record<string, unknown>) => ({ ...v, list_price: Number(v.list_price) })),
        });
      }
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      message.error(msg ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ');
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/products/${id}`),
    onSuccess: () => {
      message.success('Đã xoá sản phẩm');
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const setFilter = (k: string, v: unknown) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  const priceRange = (r: ProductListItem) => {
    if (r.min_price == null) return '';
    return r.min_price === r.max_price ? fmtNumber(r.min_price) : `${fmtNumber(r.min_price)} – ${fmtNumber(r.max_price)}`;
  };

  return (
    <Card
      title="Sản phẩm"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canCreate && <ImportExcel kind="product" onDone={reload} />}
          {canExport && (
            <ReportExportButton
              url="/products/export"
              params={exportParams}
              fallbackFilename="san-pham.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && <Button type="primary" icon={<Plus />} onClick={() => openEdit('new')}>Thêm sản phẩm</Button>}
        </Space>
      )}
    >
      <FilterBar
        search={filters.q as string | undefined}
        placeholder="Tìm mã, tên, SKU, barcode"
        onSearch={(q) => setFilter('q', q)}
        onReload={() => list.refetch()}
      >
        <RefSelect catalog="product-categories" placeholder="Danh mục" className="miho-w-140"
          value={filters.category_id as number | null | undefined}
          onChange={(v) => setFilter('category_id', v)} />
        <LookupSelect type="BRAND" placeholder="Thương hiệu" className="miho-w-140"
          value={filters.brand_id as number | null | undefined}
          onChange={(v) => setFilter('brand_id', v)} />
        <Select allowClear placeholder="Kiểu theo dõi" className="miho-w-140" options={TRACKING}
          value={filters.tracking_type as Tracking | undefined}
          onChange={(v) => setFilter('tracking_type', v)} />
        <Select allowClear placeholder="Trạng thái" className="miho-w-120"
          value={filters.is_active as boolean | undefined}
          onChange={(v) => setFilter('is_active', v)}
          options={[{ value: true, label: 'Đang bán' }, { value: false, label: 'Ngưng bán' }]} />
        <Select allowClear placeholder="Ảnh" className="miho-w-120"
          value={filters.has_image as boolean | undefined}
          onChange={(v) => setFilter('has_image', v)}
          options={[{ value: true, label: 'Có ảnh' }, { value: false, label: 'Chưa có ảnh' }]} />
        <ListFilterTools module="products" tableKey="products" value={filterValue} onApply={handleApplyFilter} />
      </FilterBar>
      <DataTable<ProductListItem> tableKey="products"
        sorting={{ module: 'products', value: sort, onChange: handleSortChange }}
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize, total: list.data?.total, showSizeChanger: true, showTotal: (t) => `${t} sản phẩm`,
          onChange: (p, s) => { setPage(p); setPageSize(s); } }}
        onRow={(r) => ({ onDoubleClick: () => openEdit(r.id) })}
        columns={[
          { key: 'img', width: 56, render: (_, r) => <LazyImage src={r.image_thumb_url ?? r.image_url} alt={r.name} size={200} width={40} height={40} /> },
          { title: 'Mã', dataIndex: 'code', width: 110, render: (c, r) => <a onClick={() => openEdit(r.id)}>{c}</a> },
          { title: 'Tên sản phẩm', dataIndex: 'name' },
          { title: 'Danh mục', dataIndex: 'category_name', width: 150 },
          { title: 'Thương hiệu', dataIndex: 'brand_id', width: 130, render: (id) => <LookupTag type="BRAND" id={id} /> },
          { title: 'ĐVT', dataIndex: 'base_unit_name', width: 80 },
          { title: 'Theo dõi', dataIndex: 'tracking_type', width: 120,
            render: (t: Tracking) => t === 'NONE' ? '' : <Tag>{TRACKING.find((x) => x.value === t)?.label}</Tag> },
          { title: 'SKU', dataIndex: 'variant_count', width: 60, align: 'right' },
          { title: 'Giá niêm yết', key: 'price', width: 170, align: 'right', render: (_, r) => priceRange(r) },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110,
            render: (a: boolean) => a ? <Tag color="green">Đang bán</Tag> : <Tag>Ngưng bán</Tag> },
          {
            key: 'a', width: 50,
            render: (_, r) => can('product.product.delete') && (
              <Popconfirm title={`Xoá ${r.code}?`} description="Chỉ xoá được SP chưa phát sinh chứng từ / bảng giá."
                okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }} onConfirm={() => remove.mutateAsync(r.id)}>
                <Button type="text" size="small" danger icon={<Trash />} />
              </Popconfirm>
            ),
          },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={1000}
        title={editing === 'new' ? 'Thêm sản phẩm' : 'Sản phẩm'}
        onClose={() => { setEditing(null); setFormDirty(false); }}
        isDirty={formDirty}
        extra={editable && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu</Button>}
      >
        <Form form={form} layout="vertical" disabled={!editable} onValuesChange={() => { if (formReadyRef.current) setFormDirty(true); }} onFinish={(v) => {
          // Ảnh đã xoá khỏi bộ ảnh SP thì bỏ khỏi SKU đang dùng nó.
          const ids = new Set(((v.images ?? []) as ImageItem[]).map((i) => i.file_id));
          save.mutate({
            ...v,
            variants: ((v.variants ?? []) as VariantForm[]).map((x) => ({
              ...x, image_file_id: x.image_file_id != null && ids.has(x.image_file_id) ? x.image_file_id : null,
            })),
          });
        }}>
          <Form.Item name="version" hidden><Input /></Form.Item>

          <FormSection
            title="Thông tin cơ bản"
            description="Định danh sản phẩm, phân loại danh mục và đơn vị tính cơ sở"
            icon={<Package weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={8}>
                <Form.Item name="code" label="Mã sản phẩm">
                  <Input placeholder="Để trống để tự sinh" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={16}>
                <Form.Item name="name" label="Tên sản phẩm" rules={[{ required: true, message: 'Nhập tên sản phẩm' }]}>
                  <Input placeholder="Nhập tên sản phẩm" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="category_id" label="Danh mục">
                  <RefSelect catalog="product-categories" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="brand_id" label="Thương hiệu">
                  <LookupSelect type="BRAND" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="base_unit_id" label="ĐVT cơ sở (lưu tồn)" rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                  <RefSelect catalog="units" />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item name="description" label="Mô tả">
                  <Input.TextArea rows={2} placeholder="Mô tả ngắn gọn đặc tính, quy cách sản phẩm..." />
                </Form.Item>
              </Col>
              <Col span={24}>
                <div className="miho-switch-row">
                  <div>
                    <div className="miho-switch-row-label">Trạng thái đang bán</div>
                    <div className="miho-switch-row-desc">Tắt nếu ngưng kinh doanh sản phẩm này</div>
                  </div>
                  <Form.Item name="is_active" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                </div>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Theo dõi tồn kho & thuế suất"
            description="Cấu hình quản lý lô/hạn dùng, serial và mức thuế mặc định khi mua bán"
            icon={<Scales weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={8}>
                <Form.Item name="tracking_type" label="Kiểu theo dõi">
                  <Select options={TRACKING} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="sale_tax_rate_id" label="Thuế suất bán">
                  <RefSelect catalog="tax-rates" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item name="purchase_tax_rate_id" label="Thuế suất mua">
                  <RefSelect catalog="tax-rates" />
                </Form.Item>
              </Col>
              {tracking === 'LOT' && (
                <Col xs={24} sm={8}>
                  <Form.Item name="expiry_warning_days" label="Cảnh báo trước hạn dùng (ngày)">
                    <InputNumber min={0} className="miho-full-width tabular-nums" />
                  </Form.Item>
                </Col>
              )}
            </Row>
          </FormSection>

          <FormSection
            title="Đơn vị quy đổi"
            description="Vd: Thùng = 24 Lon thì chọn Thùng, hệ số 24. Không nhập giá riêng thì giá = giá SKU × hệ số."
            icon={<Stack weight="duotone" />}
          >
            <Form.List name="units">
              {(fields, { add, remove: del }) => (
                <>
                  {fields.map((f) => (
                    <div key={f.key} className="miho-form-list-row">
                      <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                        <RefSelect catalog="units" placeholder="ĐVT" className="miho-w-140" />
                      </Form.Item>
                      <Form.Item name={[f.name, 'factor']} rules={[{ required: true, message: 'Nhập hệ số' }]}>
                        <InputNumber min={0} placeholder="= ? ĐVT cơ sở" className="tabular-nums miho-w-140" />
                      </Form.Item>
                      <Form.Item name={[f.name, 'barcode']}><Input placeholder="Barcode" className="miho-w-160" /></Form.Item>
                      <Form.Item name={[f.name, 'list_price']}>
                        <InputNumber min={0} placeholder="Giá bán riêng" className="tabular-nums miho-w-140" {...money} />
                      </Form.Item>
                      <Form.Item name={[f.name, 'is_default_sale']} valuePropName="checked"><Checkbox>Mặc định bán</Checkbox></Form.Item>
                      <Form.Item name={[f.name, 'is_default_purchase']} valuePropName="checked"><Checkbox>Mặc định mua</Checkbox></Form.Item>
                      <Button type="text" danger size="small" icon={<MinusCircle />} aria-label="Xoá dòng" onClick={() => del(f.name)} />
                    </div>
                  ))}
                  <Button type="dashed" icon={<Plus />} onClick={() => add({ factor: 1 })}>Thêm ĐVT quy đổi</Button>
                </>
              )}
            </Form.List>
          </FormSection>

          <FormSection
            title="Thuộc tính biến thể"
            description="Khai báo các thuộc tính như Màu sắc, Kích cỡ để tự động sinh tổ hợp SKU"
            icon={<SlidersHorizontal weight="duotone" />}
          >
            <Form.List name="attributes">
              {(fields, { add, remove: del }) => (
                <>
                  {fields.map((f) => (
                    <div key={f.key} className="miho-form-list-row">
                      <Form.Item name={[f.name, 'name']} rules={[{ required: true, message: 'Nhập tên thuộc tính' }]}>
                        <Input placeholder="Vd: Màu" className="miho-w-160" />
                      </Form.Item>
                      <Form.Item name={[f.name, 'values']} rules={[{ required: true, message: 'Nhập giá trị' }]} className="miho-flex-1-min">
                        <Select mode="tags" placeholder="Gõ giá trị rồi Enter, vd: Đỏ, Xanh" className="miho-full-width" open={false}
                          tokenSeparators={[',']} />
                      </Form.Item>
                      <Button type="text" danger size="small" icon={<MinusCircle />} aria-label="Xoá thuộc tính" onClick={() => del(f.name)} />
                    </div>
                  ))}
                  <Button type="dashed" icon={<Plus />} onClick={() => add({ values: [] })}>Thêm thuộc tính</Button>
                </>
              )}
            </Form.List>
          </FormSection>

          <FormSection
            title="Biến thể (SKU)"
            description="Mỗi tổ hợp thuộc tính là một SKU. Tổ hợp không bán thì tắt Đang bán; ảnh riêng lấy từ mục Hình ảnh bên dưới."
            icon={<Barcode weight="duotone" />}
          >
            <Form.List name="variants">
              {(fields) => (
                isMobile ? (
                  <div className="miho-dt-mobile-list">
                    {fields.map((f) => {
                      const v: VariantForm = form.getFieldValue(['variants', f.name]);
                      const vals: string[] = v?.values ?? [];
                      return (
                        <div key={f.key} className="miho-mobile-card">
                          <div className="miho-mobile-card-head">
                            <span className="miho-mobile-card-title">
                              {vals.length ? vals.join(' / ') : '(không có thuộc tính)'}
                            </span>
                            <Space size={8}>
                              <Form.Item name={[f.name, 'is_active']} valuePropName="checked" noStyle>
                                <Switch size="small" />
                              </Form.Item>
                              {v?.id && (
                                <Button size="small" icon={<Warehouse />} disabled={false}
                                  aria-label="Vị trí & tồn tối thiểu theo kho"
                                  onClick={() => setStockFor({ id: v.id!, sku: v.sku ?? '' })} />
                              )}
                            </Space>
                          </div>
                          <Row gutter={[8, 0]}>
                            <Col span={12}>
                              <Form.Item name={[f.name, 'sku']} label="SKU">
                                <Input placeholder="Tự sinh" />
                              </Form.Item>
                            </Col>
                            <Col span={12}>
                              <Form.Item name={[f.name, 'barcode']} label="Barcode">
                                <Input />
                              </Form.Item>
                            </Col>
                            <Col span={14}>
                              <Form.Item name={[f.name, 'list_price']} label="Giá niêm yết (chưa VAT)">
                                <InputNumber min={0} className="miho-full-width tabular-nums" {...money} />
                              </Form.Item>
                            </Col>
                            <Col span={10}>
                              <Form.Item name={[f.name, 'image_file_id']} label="Ảnh">
                                <Select allowClear placeholder="Chung" className="miho-full-width" disabled={!editable || images.length === 0}
                                  options={images.map((img) => ({
                                    value: img.file_id,
                                    label: <img src={img.thumb_url} alt="" loading="lazy" decoding="async" width={28} height={28} className="miho-thumb-sm" />,
                                  }))} />
                              </Form.Item>
                            </Col>
                          </Row>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                <Table
                  size="small"
                  rowKey="key"
                  pagination={false}
                  scroll={{ x: 'max-content' }}
                  dataSource={fields}
                  columns={[
                    { title: 'Biến thể', key: 'v', render: (_, f) => {
                      const vals: string[] = form.getFieldValue(['variants', f.name, 'values']) ?? [];
                      return vals.length ? vals.join(' / ') : <Typography.Text type="secondary">(không có thuộc tính)</Typography.Text>;
                    } },
                    { title: 'Ảnh', key: 'img', width: 90, render: (_, f) => (
                      <Form.Item name={[f.name, 'image_file_id']} noStyle>
                        <Select allowClear placeholder="Chung" className="miho-full-width" disabled={!editable || images.length === 0}
                          options={images.map((img) => ({
                            value: img.file_id,
                            label: <img src={img.thumb_url} alt="" loading="lazy" decoding="async" width={28} height={28} className="miho-thumb-sm" />,
                          }))} />
                      </Form.Item>
                    ) },
                    { title: 'SKU', key: 'sku', width: 190, render: (_, f) => (
                      <Form.Item name={[f.name, 'sku']} noStyle><Input placeholder="Tự sinh" /></Form.Item>
                    ) },
                    { title: 'Barcode', key: 'bc', width: 160, render: (_, f) => (
                      <Form.Item name={[f.name, 'barcode']} noStyle><Input /></Form.Item>
                    ) },
                    { title: 'Giá niêm yết (chưa VAT)', key: 'p', width: 170, render: (_, f) => (
                      <Form.Item name={[f.name, 'list_price']} noStyle><InputNumber min={0} className="miho-full-width tabular-nums" {...money} /></Form.Item>
                    ) },
                    { title: 'Đang bán', key: 'a', width: 80, render: (_, f) => (
                      <Form.Item name={[f.name, 'is_active']} valuePropName="checked" noStyle><Switch size="small" /></Form.Item>
                    ) },
                    { key: 'stock', width: 50, render: (_, f) => {
                      const v: VariantForm = form.getFieldValue(['variants', f.name]);
                      return v?.id ? (
                        <Tooltip title="Vị trí & tồn tối thiểu theo kho">
                          <Button size="small" icon={<Warehouse />} disabled={false}
                            onClick={() => setStockFor({ id: v.id!, sku: v.sku ?? '' })} />
                        </Tooltip>
                      ) : null;
                    } },
                  ]}
                />
                )
              )}
            </Form.List>
          </FormSection>

          <FormSection
            title="Hình ảnh sản phẩm"
            description="Tải ảnh sản phẩm và chọn ảnh đại diện chính hiển thị trên danh sách"
            icon={<Images weight="duotone" />}
          >
            <Form.Item name="images" noStyle><ImagesField disabled={!editable} /></Form.Item>
          </FormSection>
        </Form>
      </CrudPopup>

      {stockFor && <StockSettingsModal variant={stockFor} readOnly={!editable} onClose={() => setStockFor(null)} />}
    </Card>
  );
}

/** Danh sách ảnh: tải lên (máy chủ quét virus), chọn ảnh chính, xoá. */
function ImagesField({ value = [], onChange, disabled }: { value?: ImageItem[]; onChange?: (v: ImageItem[]) => void; disabled?: boolean }) {
  const primary = value.findIndex((i) => i.is_primary);
  return (
    <div>
      <Radio.Group
        value={primary < 0 ? 0 : primary}
        disabled={disabled}
        onChange={(e) => onChange?.(value.map((img, i) => ({ ...img, is_primary: i === e.target.value })))}
      >
        <Space wrap align="start">
          {value.map((img, i) => (
            <div key={img.file_id} className="miho-text-center">
              <Image src={img.thumb_url} preview={{ src: img.url }} loading="lazy" width={96} height={96} className="miho-thumb-md" />
              <div>
                <Radio value={i}>Ảnh chính</Radio>
                {!disabled && (
                  <Button type="text" size="small" danger icon={<Trash />}
                    onClick={() => onChange?.(value.filter((_, j) => j !== i))} />
                )}
              </div>
            </div>
          ))}
        </Space>
      </Radio.Group>
      {!disabled && (
        <div className="miho-mt-2">
          <FileUpload accept=".jpg,.jpeg,.png,.webp" label="Thêm ảnh" purpose="product"
            onUploaded={(f) => onChange?.([...value, { file_id: f.id, url: f.url, thumb_url: f.thumb_url ?? f.url, is_primary: value.length === 0 }])} />
        </div>
      )}
    </div>
  );
}

interface StockSetting {
  warehouse_id: number;
  location_id: number | null;
  min_qty: string | number | null;
}

/** Vị trí lưu (1 vị trí / kho) và tồn tối thiểu theo từng kho của một SKU. */
function StockSettingsModal({ variant, readOnly, onClose }: { variant: { id: number; sku: string }; readOnly: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const warehouses = useOptions('warehouses');
  const current = useQuery({
    queryKey: ['stock-settings', variant.id],
    queryFn: async () => (await api.get<{ items: StockSetting[] }>(`/products/variants/${variant.id}/stock-settings`)).data.items,
  });
  const [rows, setRows] = useState<Record<number, StockSetting>>({});
  useEffect(() => {
    if (current.data) setRows(Object.fromEntries(current.data.map((s) => [s.warehouse_id, s])));
  }, [current.data]);

  const save = useMutation({
    mutationFn: () => api.put(`/products/variants/${variant.id}/stock-settings`, {
      items: Object.values(rows)
        .filter((r) => r.location_id != null || (r.min_qty != null && r.min_qty !== ''))
        .map((r) => ({ ...r, min_qty: r.min_qty == null || r.min_qty === '' ? null : String(r.min_qty) })),
    }),
    onSuccess: () => {
      message.success('Đã lưu');
      onClose();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const patch = (wh: number, p: Partial<StockSetting>) =>
    setRows((r) => ({ ...r, [wh]: { ...(r[wh] ?? { warehouse_id: wh, location_id: null, min_qty: null }), ...p } }));

  return (
    <CrudPopup open variant="compact" title={`Kho của SKU ${variant.sku}`} onClose={onClose} onOk={() => save.mutate()} okText="Lưu" cancelText="Đóng"
      okDisabled={readOnly} confirmLoading={save.isPending} width={640}>
      <Table
        size="small"
        rowKey="id"
        pagination={false}
        loading={warehouses.isLoading || current.isLoading}
        dataSource={warehouses.data}
        columns={[
          { title: 'Kho', key: 'w', render: (_, w) => `${w.code} - ${w.name}` },
          { title: 'Vị trí', key: 'l', width: 200, render: (_, w) => (
            <RefSelect catalog="warehouse-locations" params={{ warehouse_id: w.id }} disabled={readOnly} className="miho-w-full"
              value={rows[w.id]?.location_id} onChange={(v) => patch(w.id, { location_id: v as number | null })} />
          ) },
          { title: 'Tồn tối thiểu', key: 'm', width: 140, render: (_, w) => (
            <InputNumber min={0} disabled={readOnly} className="miho-w-full"
              value={rows[w.id]?.min_qty == null ? null : Number(rows[w.id]?.min_qty)}
              onChange={(v) => patch(w.id, { min_qty: v })} />
          ) },
        ]}
      />
      <Typography.Paragraph type="secondary" className="miho-mt-2">
        Tồn tối thiểu tính theo ĐVT cơ sở.
      </Typography.Paragraph>
    </CrudPopup>
  );
}
