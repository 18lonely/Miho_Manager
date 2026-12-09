import { useState } from 'react';
import { Button, Card, DatePicker, Descriptions, Select, Space, Table, Tag, Typography } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { useCursorPaged } from '@/api/hooks';
import { FilterBar, RefSelect, fmtDateTime } from '@/components/common';
import DataTable from '@/components/DataTable';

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
};

const MODULES = [
  { value: 'auth', label: 'Đăng nhập' },
  { value: 'admin', label: 'Quản trị' },
  { value: 'catalog', label: 'Danh mục' },
  { value: 'files', label: 'File' },
];

/** So sánh trước/sau: chỉ hiện các trường thay đổi. */
function Diff({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const show = (v: unknown) => (v === null || v === undefined ? <Typography.Text type="secondary">—</Typography.Text> : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const changed = keys.filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
  if (!changed.length) return <Typography.Text type="secondary">Không có dữ liệu thay đổi</Typography.Text>;
  return (
    <Table
      size="small"
      pagination={false}
      rowKey="k"
      dataSource={changed.map((k) => ({ k, b: before?.[k], a: after?.[k] }))}
      columns={[
        { title: 'Trường', dataIndex: 'k', width: 200 },
        { title: 'Trước', dataIndex: 'b', render: show },
        { title: 'Sau', dataIndex: 'a', render: show },
      ]}
    />
  );
}

export default function ActivityPage() {
  const [f, setF] = useState<Record<string, unknown>>({});
  const [pageSize, setPageSize] = useState(50);
  const list = useCursorPaged<Row>('/monitor/activity', { ...f, page_size: pageSize });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  return (
    <Card title="Nhật ký hoạt động">
      <FilterBar placeholder="Tìm theo mã đối tượng" onSearch={(q) => set('q', q)} onReload={() => list.refetch()}>
        <DatePicker.RangePicker format="DD/MM/YYYY" onChange={(r: [Dayjs | null, Dayjs | null] | null) => {
          setF((x) => ({ ...x, from: r?.[0]?.format('YYYY-MM-DD'), to: r?.[1]?.format('YYYY-MM-DD') }));
        }} />
        <RefSelect catalog="users" placeholder="Người thao tác" style={{ width: 200 }} onChange={(v) => set('user_id', v)} />
        <Select allowClear placeholder="Phân hệ" style={{ width: 140 }} options={MODULES} onChange={(v) => set('module', v)} />
        <Select allowClear placeholder="Hành động" style={{ width: 170 }}
          options={Object.entries(ACTIONS).map(([value, a]) => ({ value, label: a.label }))} onChange={(v) => set('action', v)} />
      </FilterBar>
      <DataTable<Row> tableKey="activity-logs"
        rowKey="id"
        size="middle"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={false}
        footer={() => (
          <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
            <Typography.Text type="secondary">Trang {list.pageNo}</Typography.Text>
            <Button icon={<LeftOutlined />} disabled={!list.prev || list.isFetching} onClick={list.prev}>Trước</Button>
            <Button disabled={!list.next || list.isFetching} onClick={list.next}>Sau <RightOutlined /></Button>
            <Select value={pageSize} onChange={setPageSize} style={{ width: 120 }}
              options={[20, 50, 100, 200].map((n) => ({ value: n, label: `${n} / trang` }))} />
          </Space>
        )}
        expandable={{
          expandedRowRender: (r) => (
            <>
              <Diff before={r.before_data} after={r.after_data} />
              <Descriptions size="small" column={1} style={{ marginTop: 8 }}>
                <Descriptions.Item label="Thiết bị">{r.user_agent}</Descriptions.Item>
                <Descriptions.Item label="Mã yêu cầu">{r.request_id}</Descriptions.Item>
              </Descriptions>
            </>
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
