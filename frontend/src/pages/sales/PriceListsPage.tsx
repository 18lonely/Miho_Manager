import { useMemo, useState } from 'react';
import { App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { Package, Plus, Tag as TagIcon, Trash } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, problemOf } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, LookupSelect, LookupTag, SELECT_SUFFIX_ICON, applyFormErrors, fmtNumber } from '@/components/common';
import { fetchVariants, type VariantOption } from '@/components/VariantSelect';
import ProductPickerPopup, { ProductLineCell, type PickedProduct } from '@/components/ProductPickerPopup';
import CrudPopup from '@/components/ui/CrudPopup';
import DataTable from '@/components/DataTable';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import ImportExcel from '@/components/ImportExcel';
import { ReportExportButton } from '@/pages/reports/reportCommon';
import { useIsMobile } from '@/theme';

interface PriceListRow {
  id: number;
  code: string;
  name: string;
  customer_type_id: number | null;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  item_count: number;
}

interface PriceListItemDetail {
  variant_id: number;
  sku: string;
  variant_name: string;
  image_thumb_url?: string | null;
  unit_id: number;
  unit_name: string;
  price: string;
}

interface PriceListDetail extends PriceListRow {
  items: PriceListItemDetail[];
}

interface PriceListItemForm {
  variant_id?: number;
  unit_id?: number;
  price?: number;
  sku?: string;
  variant_name?: string;
  image_thumb_url?: string | null;
  unit_name?: string;
}

const DATE = 'YYYY-MM-DD';
const money = {
  formatter: (x?: number) => fmtNumber(x as number),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

export default function PriceListsPage() {
  const { can } = useAuth();
  const isMobile = useIsMobile();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [detailCode, setDetailCode] = useState<string | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  // Thông tin SKU đã chọn (tên, mã, ĐVT) và metadata (ảnh, giá niêm yết).
  const [variants, setVariants] = useState<Record<number, VariantOption>>({});
  const [variantMeta, setVariantMeta] = useState<Record<number, { image_thumb_url?: string | null; list_price?: string | null }>>({});

  const items = Form.useWatch('items', form) as PriceListItemForm[] | undefined;

  const list = usePaged<PriceListRow>('/price-lists', { ...filters, page, page_size: 20 });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/price-lists'] });
  const canExport = can('sales.price_list.view') && can('sales.price_list.export');
  const canCreate = can('sales.price_list.create');
  const editable = editing === 'new' ? can('sales.price_list.create') : can('sales.price_list.update');

  const rememberVariants = (vs: VariantOption[]) =>
    setVariants((m) => ({ ...m, ...Object.fromEntries(vs.map((v) => [v.id, v])) }));

  const existingQuantities = useMemo(() => {
    const map: Record<number, number> = {};
    for (const it of items ?? []) {
      const vid = Number(it?.variant_id);
      if (vid) map[vid] = (map[vid] ?? 0) + 1;
    }
    return map;
  }, [items]);

  const closePopup = () => {
    setEditing(null);
    setDetailCode(null);
    setProductPickerOpen(false);
    setFormDirty(false);
  };

  const openEdit = async (id: number | 'new') => {
    form.resetFields();
    if (id === 'new') {
      setDetailCode(null);
      form.setFieldsValue({ is_active: true, items: [] });
    } else {
      const d = (await api.get<PriceListDetail>(`/price-lists/${id}`)).data;
      setDetailCode(d.code);
      const ids = [...new Set(d.items.map((i) => i.variant_id))];
      if (ids.length > 0) {
        rememberVariants(await fetchVariants(ids));
      }
      form.setFieldsValue({
        ...d,
        valid_from: d.valid_from ? dayjs(d.valid_from) : null,
        valid_to: d.valid_to ? dayjs(d.valid_to) : null,
        items: d.items.map((i) => ({
          variant_id: i.variant_id,
          unit_id: i.unit_id,
          price: Number(i.price),
          sku: i.sku,
          variant_name: i.variant_name,
          image_thumb_url: i.image_thumb_url,
          unit_name: i.unit_name,
        })),
      });
    }
    setFormDirty(false);
    setEditing(id);
  };

  const handleAddProducts = (pickedItems: PickedProduct[]) => {
    if (pickedItems.length === 0) return;
    rememberVariants(pickedItems.map((p) => p.variant));
    setVariantMeta((m) => ({
      ...m,
      ...Object.fromEntries(pickedItems.map((p) => [p.variant.id, {
        image_thumb_url: p.variant.image_thumb_url,
        list_price: p.variant.list_price,
      }])),
    }));

    const current = [...((form.getFieldValue('items') as PriceListItemForm[] | undefined) ?? [])];
    let added = 0;
    let skipped = 0;

    for (const item of pickedItems) {
      const dup = current.some(
        (row) => Number(row?.variant_id) === item.variant.id && Number(row?.unit_id) === item.unit_id,
      );
      if (dup) {
        skipped += 1;
        continue;
      }
      const unitName = item.variant.units?.find((u) => u.unit_id === item.unit_id)?.name;
      current.push({
        variant_id: item.variant.id,
        unit_id: item.unit_id,
        price: Number(item.variant.list_price),
        sku: item.variant.code,
        variant_name: item.variant.name,
        unit_name: unitName,
      });
      added += 1;
    }

    if (added > 0) {
      form.setFieldValue('items', current);
      setFormDirty(true);
    }
    if (skipped > 0) {
      message.info(
        added > 0
          ? `Đã thêm ${added} dòng giá, bỏ qua ${skipped} dòng đã có sẵn`
          : 'Các sản phẩm và ĐVT vừa chọn đã có trong bảng giá',
      );
    }
  };

  const unitOptionsFor = (item: PriceListItemForm | undefined, v: VariantOption | undefined) => {
    const opts = (v?.units ?? []).map((u) => ({ value: u.unit_id, label: u.name }));
    if (item?.unit_id && !opts.some((o) => o.value === item.unit_id)) {
      opts.push({ value: item.unit_id, label: item.unit_name ?? `ĐVT #${item.unit_id}` });
    }
    return opts;
  };

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const body = {
        ...v,
        valid_from: (v.valid_from as Dayjs | null)?.format(DATE) ?? null,
        valid_to: (v.valid_to as Dayjs | null)?.format(DATE) ?? null,
        items: ((v.items as PriceListItemForm[]) ?? []).map((i) => ({
          variant_id: i.variant_id,
          unit_id: i.unit_id,
          price: String(i.price ?? 0),
        })),
      };
      return editing === 'new' ? api.post('/price-lists', body) : api.put(`/price-lists/${editing}`, body);
    },
    onSuccess: () => {
      message.success('Đã lưu bảng giá');
      closePopup();
      reload();
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      message.error(msg ?? 'Dữ liệu chưa hợp lệ, kiểm tra các ô báo đỏ');
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/price-lists/${id}`),
    onSuccess: () => {
      message.success('Đã xoá bảng giá');
      reload();
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const fmtDate = (d: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '…');
  const lineCount = (items ?? []).length;

  return (
    <Card
      title="Bảng giá"
      extra={(canExport || canCreate) && (
        <Space wrap>
          {canExport && (
            <ReportExportButton
              url="/price-lists/export"
              params={filters}
              fallbackFilename="bang-gia.xlsx"
              allowed={canExport}
            />
          )}
          {canCreate && (
            <Button type="primary" icon={<Plus />} onClick={() => openEdit('new')}>Thêm bảng giá</Button>
          )}
        </Space>
      )}
    >
      <FilterBar
        placeholder="Tìm mã, tên bảng giá"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <LookupSelect type="CUSTOMER_TYPE" placeholder="Loại khách hàng" className="miho-w-180"
          onChange={(v) => { setFilters((f) => ({ ...f, customer_type_id: v })); setPage(1); }} />
      </FilterBar>
      <Typography.Paragraph type="secondary">
        Giá bán áp dụng theo thứ tự: bảng giá gán riêng cho khách hàng → bảng giá theo loại khách hàng → giá niêm yết của SKU.
        Giá trong bảng giá là giá chưa VAT.
      </Typography.Paragraph>
      <DataTable<PriceListRow> tableKey="price-lists"
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage }}
        onRow={(r) => ({ onDoubleClick: () => openEdit(r.id) })}
        rowContextMenu={(r) => [
          {
            key: 'open',
            label: 'Mở / Chỉnh sửa bảng giá',
            onClick: () => openEdit(r.id),
          },
          {
            key: 'copy-code',
            label: `Sao chép mã (${r.code})`,
            onClick: () => {
              navigator.clipboard?.writeText(r.code).then(
                () => message.success(`Đã sao chép mã ${r.code}`),
                () => message.error('Không thể sao chép'),
              );
            },
          },
        ]}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 130, render: (c, r) => <a onClick={() => openEdit(r.id)}>{c}</a> },
          { title: 'Tên', dataIndex: 'name' },
          { title: 'Loại khách hàng', dataIndex: 'customer_type_id', width: 170,
            render: (id) => id ? <LookupTag type="CUSTOMER_TYPE" id={id} /> : <Typography.Text type="secondary">Gán riêng cho KH</Typography.Text> },
          { title: 'Hiệu lực', key: 'valid', width: 200,
            render: (_, r) => (r.valid_from || r.valid_to ? `${fmtDate(r.valid_from)} – ${fmtDate(r.valid_to)}` : 'Không thời hạn') },
          { title: 'Số dòng giá', dataIndex: 'item_count', width: 110, align: 'right', className: 'tabular-nums' },
          { title: 'Trạng thái', dataIndex: 'is_active', width: 110,
            render: (a: boolean) => a ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng dùng</Tag> },
          {
            key: 'a', width: 50,
            render: (_, r) => can('sales.price_list.delete') && (
              <Popconfirm title={`Xoá bảng giá ${r.code}?`} okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }}
                onConfirm={() => remove.mutateAsync(r.id)}>
                <Button type="text" size="small" danger icon={<Trash />} />
              </Popconfirm>
            ),
          },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={960}
        title={editing === 'new' ? 'Thêm bảng giá' : (detailCode ? `Bảng giá ${detailCode}` : 'Chi tiết bảng giá')}
        onClose={closePopup}
        isDirty={formDirty}
        extra={editable && (
          <Space>
            {typeof editing === 'number' && (
              <ImportExcel kind="price_list" priceListId={editing} label="Import dòng giá"
                onDone={() => { openEdit(editing); reload(); }} />
            )}
            <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu</Button>
          </Space>
        )}
      >
        <Form
          form={form}
          layout="vertical"
          disabled={!editable}
          onValuesChange={() => setFormDirty(true)}
          onFinish={(v) => save.mutate(v)}
        >
          <FormSection
            title="Thông tin bảng giá"
            description="Mã, tên bảng giá, đối tượng khách hàng và thời gian hiệu lực áp dụng"
            icon={<TagIcon weight="duotone" />}
          >
            <Row gutter={[16, 16]}>
              <Col xs={24} sm={8} md={6}>
                <Form.Item name="code" label="Mã" rules={[{ required: true, message: 'Nhập mã' }]}>
                  <Input placeholder="VD: BG-SI-01" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={16} md={12}>
                <Form.Item name="name" label="Tên" rules={[{ required: true, message: 'Nhập tên' }]}>
                  <Input placeholder="VD: Bảng giá đại lý tháng 12" />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="is_active" label="Đang dùng" valuePropName="checked">
                  <Switch />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="customer_type_id" label="Áp dụng cho loại khách hàng" extra="Để trống nếu chỉ gán riêng cho từng KH">
                  <LookupSelect type="CUSTOMER_TYPE" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={8}>
                <Form.Item name="valid_from" label="Hiệu lực từ">
                  <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={8}>
                <Form.Item name="valid_to" label="Đến">
                  <DatePicker format="DD/MM/YYYY" className="miho-w-full" />
                </Form.Item>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Dòng giá sản phẩm"
            description="Chọn sản phẩm theo SKU × ĐVT và thiết lập giá bán chưa VAT"
            icon={<Package weight="duotone" />}
            extra={editable && (
              <Button type="primary" icon={<Plus size={15} />} onClick={() => setProductPickerOpen(true)}>
                Chọn sản phẩm
              </Button>
            )}
          >
            <Form.List name="items">
              {(fields, { remove: del }) => (
                <>
                  {fields.length === 0 ? (
                    <div className="miho-order-lines-frame">
                      <div className="miho-order-lines-empty">
                        <EmptyState
                          description="Chưa có dòng giá nào. Bấm Chọn sản phẩm để tìm kiếm, lọc theo danh mục và thêm nhiều mặt hàng cùng lúc."
                          actionLabel={editable ? 'Chọn sản phẩm' : undefined}
                          onAction={editable ? () => setProductPickerOpen(true) : undefined}
                        />
                      </div>
                    </div>
                  ) : !isMobile ? (
                    <div className="miho-order-lines-frame">
                      <table className="miho-order-lines-table miho-order-lines-table--compact">
                        <thead>
                          <tr>
                            <th className="miho-order-lines-col-idx">#</th>
                            <th className="miho-order-lines-col-product">Sản phẩm / SKU</th>
                            <th className="miho-order-lines-col-unit">ĐVT</th>
                            <th className="miho-order-lines-col-price-wide">Giá bán (chưa VAT)</th>
                            {editable && <th className="miho-order-lines-col-act" aria-label="Thao tác" />}
                          </tr>
                        </thead>
                        <tbody>
                          {fields.map((f, i) => {
                            const rowVal = items?.[f.name];
                            const vid = Number(rowVal?.variant_id);
                            const v = variants[vid];
                            const meta = variantMeta[vid];
                            const displayName = v?.name ?? rowVal?.variant_name ?? `SKU #${vid}`;
                            const displaySku = v?.code ?? rowVal?.sku ?? '';

                            return (
                              <tr key={f.key}>
                                <td className="miho-order-lines-col-idx tabular-nums">{i + 1}</td>
                                <td className="miho-order-lines-col-product">
                                  <Form.Item name={[f.name, 'variant_id']} hidden rules={[{ required: true, message: 'Thiếu SKU' }]}>
                                    <Input />
                                  </Form.Item>
                                  <ProductLineCell
                                    sku={displaySku}
                                    name={displayName}
                                    imageUrl={meta?.image_thumb_url ?? v?.image_thumb_url ?? rowVal?.image_thumb_url}
                                    extra={meta?.list_price != null ? (
                                      <span className="tabular-nums">· Niêm yết: {fmtNumber(meta.list_price)}</span>
                                    ) : undefined}
                                  />
                                </td>
                                <td className="miho-order-lines-col-unit">
                                  <Form.Item name={[f.name, 'unit_id']} rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                                    <Select
                                      placeholder="ĐVT"
                                      suffixIcon={SELECT_SUFFIX_ICON}
                                      className="miho-w-full"
                                      options={unitOptionsFor(rowVal, v)}
                                    />
                                  </Form.Item>
                                </td>
                                <td className="miho-order-lines-col-price-wide">
                                  <Form.Item name={[f.name, 'price']} rules={[{ required: true, message: 'Nhập giá' }]}>
                                    <InputNumber<number>
                                      min={0}
                                      placeholder="Giá chưa VAT"
                                      className="miho-w-full miho-num-right tabular-nums"
                                      {...money}
                                    />
                                  </Form.Item>
                                </td>
                                {editable && (
                                  <td className="miho-order-lines-col-act">
                                    <Tooltip title="Xoá dòng giá">
                                      <Button
                                        type="text"
                                        size="small"
                                        danger
                                        icon={<Trash size={15} />}
                                        aria-label={`Xoá ${displayName}`}
                                        onClick={() => { del(f.name); setFormDirty(true); }}
                                      />
                                    </Tooltip>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="miho-order-lines-mobile">
                      {fields.map((f, i) => {
                        const rowVal = items?.[f.name];
                        const vid = Number(rowVal?.variant_id);
                        const v = variants[vid];
                        const meta = variantMeta[vid];
                        const displayName = v?.name ?? rowVal?.variant_name ?? `SKU #${vid}`;
                        const displaySku = v?.code ?? rowVal?.sku ?? '';

                        return (
                          <div key={f.key} className="miho-order-line-card">
                            <Form.Item name={[f.name, 'variant_id']} hidden rules={[{ required: true, message: 'Thiếu SKU' }]}>
                              <Input />
                            </Form.Item>
                            <div className="miho-order-line-card-head">
                              <ProductLineCell
                                sku={displaySku}
                                name={`${i + 1}. ${displayName}`}
                                imageUrl={meta?.image_thumb_url ?? v?.image_thumb_url ?? rowVal?.image_thumb_url}
                                extra={meta?.list_price != null ? (
                                  <span className="tabular-nums">· Niêm yết: {fmtNumber(meta.list_price)}</span>
                                ) : undefined}
                              />
                              {editable && (
                                <Button
                                  type="text"
                                  size="small"
                                  danger
                                  icon={<Trash size={16} />}
                                  aria-label={`Xoá ${displayName}`}
                                  onClick={() => { del(f.name); setFormDirty(true); }}
                                />
                              )}
                            </div>
                            <div className="miho-order-line-card-grid">
                              <Form.Item name={[f.name, 'unit_id']} label="ĐVT" rules={[{ required: true, message: 'Chọn ĐVT' }]}>
                                <Select
                                  placeholder="ĐVT"
                                  suffixIcon={SELECT_SUFFIX_ICON}
                                  options={unitOptionsFor(rowVal, v)}
                                />
                              </Form.Item>
                              <Form.Item name={[f.name, 'price']} label="Giá bán (chưa VAT)" rules={[{ required: true, message: 'Nhập giá' }]}>
                                <InputNumber<number>
                                  min={0}
                                  placeholder="Giá chưa VAT"
                                  className="miho-w-full miho-num-right tabular-nums"
                                  {...money}
                                />
                              </Form.Item>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {lineCount > 0 && (
                    <div className="miho-order-lines-footer">
                      <div className="tabular-nums">
                        Tổng cộng: <b>{fmtNumber(lineCount)}</b> dòng giá
                      </div>
                      {editable && (
                        <Button size="small" icon={<Plus size={14} />} onClick={() => setProductPickerOpen(true)}>
                          Thêm sản phẩm khác
                        </Button>
                      )}
                    </div>
                  )}
                </>
              )}
            </Form.List>
          </FormSection>
        </Form>
      </CrudPopup>

      <ProductPickerPopup
        open={productPickerOpen}
        title="Chọn sản phẩm vào bảng giá"
        confirmText={(count) => (count > 0 ? `Thêm ${count} sản phẩm vào bảng giá` : 'Thêm vào bảng giá')}
        showStock={false}
        showQuantity={false}
        existingQuantities={existingQuantities}
        onClose={() => setProductPickerOpen(false)}
        onConfirm={handleAddProducts}
      />
    </Card>
  );
}
