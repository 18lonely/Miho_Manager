import { useState } from 'react';
import { Button, Card, Descriptions, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useCursorPaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, fmtDateTime } from '@/components/common';
import DataTable from '@/components/DataTable';
import JsonViewer from '@/components/ui/JsonViewer';
import ResponsiveRangePicker from '@/components/ui/ResponsiveRangePicker';
import { ReportExportButton } from '@/pages/reports/reportCommon';

interface Row {
  id: number;
  user_id: number | null;
  username: string | null;
  full_name: string | null;
  action: string;
  module: string;
  entity_type: string | null;
  entity_id: number | null;
  entity_code: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  created_at: string;
}

const ACTIONS: Record<string, { label: string; color: string }> = {
  CREATE: { label: 'Thêm', color: 'green' },
  UPDATE: { label: 'Sửa', color: 'blue' },
  DELETE: { label: 'Xoá', color: 'red' },
  LOGIN: { label: 'Đăng nhập', color: 'default' },
  LOGOUT: { label: 'Đăng xuất', color: 'default' },
  LOGIN_FAILED: { label: 'Đăng nhập sai', color: 'orange' },
  CHANGE_PASSWORD: { label: 'Đổi mật khẩu', color: 'purple' },
  RESET_PASSWORD: { label: 'Đặt lại mật khẩu', color: 'purple' },
  LOCK: { label: 'Khoá', color: 'red' },
  UNLOCK: { label: 'Mở khoá', color: 'cyan' },
  UPLOAD: { label: 'Tải file lên', color: 'geekblue' },
  UPLOAD_BLOCKED: { label: 'Chặn file độc', color: 'magenta' },
  SEND: { label: 'Đánh dấu đã gửi', color: 'geekblue' },
  DISPUTE: { label: 'Báo chênh lệch', color: 'orange' },
  ATTACH: { label: 'Đính kèm file', color: 'geekblue' },
  DETACH: { label: 'Gỡ file đính kèm', color: 'orange' },
};

const MODULES = [
  { value: 'auth', label: 'Đăng nhập' },
  { value: 'admin', label: 'Quản trị' },
  { value: 'catalog', label: 'Danh mục' },
  { value: 'product', label: 'Sản phẩm' },
  { value: 'partner', label: 'Đối tác' },
  { value: 'sales', label: 'Bán hàng' },
  { value: 'purchase', label: 'Mua hàng' },
  { value: 'inventory', label: 'Kho' },
  { value: 'cash', label: 'Quỹ' },
  { value: 'debt', label: 'Công nợ' },
  { value: 'expense', label: 'Chi phí' },
  { value: 'accounting', label: 'Kế toán' },
  { value: 'report', label: 'Báo cáo' },
  { value: 'monitor', label: 'Giám sát' },
  { value: 'files', label: 'File' },
  { value: 'attachments', label: 'File đính kèm' },
];

const FIELD_LABELS: Record<string, string> = {
  id: 'Mã ID',
  code: 'Mã',
  name: 'Tên',
  username: 'Tên đăng nhập',
  full_name: 'Họ tên',
  email: 'Email',
  phone: 'Điện thoại',
  address: 'Địa chỉ',
  status: 'Trạng thái',
  is_active: 'Đang sử dụng',
  is_default: 'Mặc định',
  note: 'Ghi chú',
  description: 'Mô tả',
  price_list_id: 'Bảng giá',
  price_list_name: 'Tên bảng giá',
  owner_id: 'Nhân viên phụ trách',
  owner_name: 'Nhân viên phụ trách',
  tax_code: 'Mã số thuế',
  credit_limit: 'Hạn mức công nợ',
  payment_terms: 'Điều khoản thanh toán',
  version: 'Phiên bản',
  sku: 'Mã SKU',
  barcode: 'Mã vạch',
  unit_id: 'Đơn vị tính',
  parent_id: 'Danh mục cha',
  is_postable: 'Cho phép hạch toán',
  avatar_file_id: 'Ảnh đại diện',
  list_price: 'Giá niêm yết',
  unit_price: 'Đơn giá',
  total_amount: 'Tổng tiền',
  discount_amount: 'Chiết khấu',
  tax_amount: 'Thuế VAT',
  warehouse_id: 'Kho',
  customer_id: 'Khách hàng',
  supplier_id: 'Nhà cung cấp',
  partner_id: 'Đối tác',
  category_id: 'Danh mục',
  brand_id: 'Thương hiệu',
  department_id: 'Phòng ban',
  role_ids: 'Vai trò',
  created_at: 'Thời điểm tạo',
  updated_at: 'Thời điểm cập nhật',
  deleted_at: 'Thời điểm xoá',
  posted_at: 'Thời điểm ghi sổ',
  cancelled_at: 'Thời điểm huỷ',
  cancel_reason: 'Lý do huỷ',
  locked_until: 'Khoá đến',
  must_change_password: 'Bắt buộc đổi mật khẩu',
  file: 'Tên file',
};

const ISO_DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function formatDiffVal(v: unknown) {
  if (v === null || v === undefined) return <Typography.Text type="secondary">—</Typography.Text>;
  if (typeof v === 'boolean') return v ? 'Có' : 'Không';
  if (typeof v === 'string' && ISO_DT_RE.test(v)) return fmtDateTime(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** So sánh trước/sau: chỉ hiện các trường thay đổi, bản địa hoá tên trường & bọc cuộn ngang. */
function Diff({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const changed = keys.filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
  if (!changed.length) return <Typography.Text type="secondary">Không có dữ liệu thay đổi</Typography.Text>;
  return (
    <div className="miho-diff-scroll">
      <Table
        size="small"
        pagination={false}
        scroll={{ x: 'max-content' }}
        rowKey="k"
        dataSource={changed.map((k) => ({ k, label: FIELD_LABELS[k] ?? k, b: before?.[k], a: after?.[k] }))}
        columns={[
          { title: 'Trường', dataIndex: 'label', width: 170 },
          { title: 'Trước', dataIndex: 'b', width: 220, render: formatDiffVal },
          { title: 'Sau', dataIndex: 'a', width: 220, render: formatDiffVal },
        ]}
      />
    </div>
  );
}

export default function ActivityPage() {
  const { can } = useAuth();
  const [f, setF] = useState<Record<string, unknown>>({});
  const [pageSize, setPageSize] = useState(50);
  const canExport = can('monitor.activity.view') && can('monitor.activity.export');
  const list = useCursorPaged<Row>('/monitor/activity', { ...f, page_size: pageSize });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  return (
    <Card
      title="Nhật ký hoạt động"
      extra={canExport && (
        <ReportExportButton
          url="/monitor/activity/export"
          params={f}
          fallbackFilename="nhat-ky-hoat-dong.xlsx"
          allowed={canExport}
        />
      )}
    >
      <FilterBar placeholder="Tìm theo mã đối tượng" onSearch={(q) => set('q', q)} onReload={() => list.refetch()}>
        <ResponsiveRangePicker allowClear onChange={(r) => {
          setF((x) => ({ ...x, from: r?.[0]?.format('YYYY-MM-DD'), to: r?.[1]?.format('YYYY-MM-DD') }));
        }} />
        <RefSelect catalog="users" placeholder="Người thao tác" className="miho-w-200" onChange={(v) => set('user_id', v)} />
        <Select allowClear placeholder="Phân hệ" className="miho-w-140" options={MODULES} onChange={(v) => set('module', v)} />
        <Select allowClear placeholder="Hành động" className="miho-w-180"
          options={Object.entries(ACTIONS).map(([value, a]) => ({ value, label: a.label }))} onChange={(v) => set('action', v)} />
      </FilterBar>
      <DataTable<Row> tableKey="activity-logs"
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={false}
        footer={() => (
          <Space className="miho-flex-end-full">
            <Typography.Text type="secondary">Trang {list.pageNo}</Typography.Text>
            <Button icon={<CaretLeft />} disabled={!list.prev || list.isFetching} onClick={list.prev}>Trước</Button>
            <Button disabled={!list.next || list.isFetching} onClick={list.next}>Sau <CaretRight /></Button>
            <Select value={pageSize} onChange={setPageSize} className="miho-w-120"
              options={[20, 50, 100, 200].map((n) => ({ value: n, label: `${n} / trang` }))} />
          </Space>
        )}
        expandable={{
          columnWidth: 48,
          expandedRowRender: (r) => (
            <div className="miho-activity-expand">
              <Tabs
                size="small"
                items={[
                  {
                    key: 'diff',
                    label: 'Thay đổi (Diff)',
                    children: <Diff before={r.before_data} after={r.after_data} />,
                  },
                  {
                    key: 'json',
                    label: 'Dữ liệu gốc (JSON)',
                    children: (
                      <div className="miho-activity-json-grid">
                        <JsonViewer title="Trước (before_data)" data={r.before_data} />
                        <JsonViewer title="Sau (after_data)" data={r.after_data} />
                      </div>
                    ),
                  },
                ]}
              />
              <Descriptions size="small" column={1} className="miho-mt-2">
                <Descriptions.Item label="Thiết bị"><span className="miho-break-all">{r.user_agent}</span></Descriptions.Item>
                <Descriptions.Item label="Mã yêu cầu">{r.request_id}</Descriptions.Item>
              </Descriptions>
            </div>
          ),
        }}
        columns={[
          { title: 'Thời gian', dataIndex: 'created_at', width: 150, render: fmtDateTime },
          { title: 'Người thao tác', key: 'u', width: 200, render: (_, r) => r.full_name ? `${r.full_name} (${r.username})` : <Typography.Text type="secondary">Hệ thống</Typography.Text> },
          { title: 'Hành động', dataIndex: 'action', width: 150,
            render: (a: string) => <Tag color={ACTIONS[a]?.color}>{ACTIONS[a]?.label ?? a}</Tag> },
          { title: 'Phân hệ', dataIndex: 'module', width: 110, render: (m) => MODULES.find((x) => x.value === m)?.label ?? m },
          { title: 'Đối tượng', key: 'e', render: (_, r) => [r.entity_type, r.entity_code ?? (r.entity_id ? `#${r.entity_id}` : null)].filter(Boolean).join(' · ') },
          { title: 'IP', dataIndex: 'ip', width: 130 },
        ]}
      />
    </Card>
  );
}
