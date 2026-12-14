import { useState } from 'react';
import { App, Avatar, Button, Card, Col, Dropdown, Form, Input, Row, Select, Space, Table, Tag, Typography } from 'antd';
import { AddressBook, DotsThreeVertical, Key, Lock, LockOpen, Monitor, Plus, ShieldCheck, Trash, User, UserCircle } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePaged } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { FilterBar, RefSelect, applyFormErrors, fmtDateTime, useOpenParam } from '@/components/common';
import FileUpload from '@/components/FileUpload';
import DataTable from '@/components/DataTable';
import CrudPopup from '@/components/ui/CrudPopup';
import FormSection from '@/components/ui/FormSection';

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  department_id: number | null;
  department_name: string | null;
  status: 'ACTIVE' | 'LOCKED';
  must_change_password: boolean;
  locked_until: string | null;
  last_login_at: string | null;
  version: number;
  role_names: string | null;
  avatar_file_id: number | null;
  avatar_url: string | null;
}

interface SessionRow {
  id: number;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  expires_at: string;
}

interface RoleRow {
  id: number;
  code: string;
  name: string;
  data_scope: string;
}

// Độ dài / loại ký tự do API kiểm theo chính sách mật khẩu trong Cấu hình hệ thống.
const PASSWORD_RULES = [{ required: true, message: 'Nhập mật khẩu' }];

export default function UsersPage() {
  const { can, user: me } = useAuth();
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [pwForm] = Form.useForm();
  const [filters, setFilters] = useState<{ q?: string; status?: string; role_id?: number }>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [resetFor, setResetFor] = useState<UserRow | null>(null);
  const [sessionsFor, setSessionsFor] = useState<UserRow | null>(null);
  // Liên kết từ thông báo "Yêu cầu đặt lại mật khẩu" (`?open=<id>`): mở sẵn hộp đặt lại mật khẩu.
  useOpenParam(async (id) => {
    if (can('admin.user.reset_password')) setResetFor((await api.get<UserRow>(`/admin/users/${id}`)).data);
  });
  const avatarUrl = Form.useWatch('avatar_url', form);

  const list = usePaged<UserRow>('/admin/users', { ...filters, page, page_size: pageSize });
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api.get<RoleRow[]>('/admin/roles')).data });
  const reload = () => qc.invalidateQueries({ queryKey: ['paged', '/admin/users'] });
  const sessions = useQuery({
    queryKey: ['user-sessions', sessionsFor?.id],
    enabled: !!sessionsFor,
    queryFn: async () => (await api.get<SessionRow[]>(`/admin/users/${sessionsFor!.id}/sessions`)).data,
  });

  const openEdit = async (id: number | 'new') => {
    form.resetFields();
    if (id !== 'new') {
      const d = (await api.get(`/admin/users/${id}`)).data;
      form.setFieldsValue(d);
    }
    setEditing(id);
  };

  const save = useMutation({
    mutationFn: ({ avatar_url: _, ...v }: Record<string, unknown>) =>
      editing === 'new' ? api.post('/admin/users', v) : api.put(`/admin/users/${editing}`, v),
    onSuccess: () => {
      message.success('Đã lưu người dùng');
      setEditing(null);
      reload();
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e);
      if (msg) message.error(msg);
    },
  });

  const action = useMutation({
    mutationFn: ({ id, act, body }: { id: number; act: string; body?: unknown }) => api.post(`/admin/users/${id}/${act}`, body),
    onSuccess: (_, v) => {
      message.success(v.act === 'lock' ? 'Đã khoá tài khoản' : v.act === 'unlock' ? 'Đã mở khoá'
        : v.act === 'logout-all' ? 'Đã đăng xuất mọi phiên' : 'Đã đặt lại mật khẩu');
      setResetFor(null);
      reload();
      qc.invalidateQueries({ queryKey: ['user-sessions'] });
    },
    onError: (e) => {
      const msg = applyFormErrors(pwForm, e);
      if (msg) message.error(msg);
    },
  });

  const status = (r: UserRow) => {
    if (r.status === 'LOCKED') return <Tag color="red">Đã khoá</Tag>;
    if (r.locked_until && new Date(r.locked_until) > new Date()) return <Tag color="orange">Tạm khoá (sai mật khẩu)</Tag>;
    if (r.must_change_password) return <Tag color="gold">Chờ đổi mật khẩu</Tag>;
    return <Tag color="green">Hoạt động</Tag>;
  };

  return (
    <Card
      title="Người dùng"
      extra={can('admin.user.create') && <Button type="primary" icon={<Plus />} onClick={() => openEdit('new')}>Thêm người dùng</Button>}
    >
      <FilterBar
        placeholder="Tìm tài khoản, họ tên, email, SĐT"
        onSearch={(q) => { setFilters((f) => ({ ...f, q })); setPage(1); }}
        onReload={() => list.refetch()}
      >
        <Select allowClear placeholder="Trạng thái" className="miho-w-160"
          onChange={(status) => { setFilters((f) => ({ ...f, status })); setPage(1); }}
          options={[{ value: 'ACTIVE', label: 'Hoạt động' }, { value: 'LOCKED', label: 'Đã khoá' }]} />
        <Select allowClear placeholder="Vai trò" className="miho-w-200"
          onChange={(role_id) => { setFilters((f) => ({ ...f, role_id })); setPage(1); }}
          options={roles.data?.map((r) => ({ value: r.id, label: r.name }))} />
      </FilterBar>
      <DataTable<UserRow> tableKey="users"
        rowKey="id"
        loading={list.isFetching}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize, total: list.data?.total, showSizeChanger: true, showTotal: (t) => `${t} người dùng`,
          onChange: (p, s) => { setPage(p); setPageSize(s); } }}
        onRow={(r) => ({ onDoubleClick: () => can('admin.user.update') && openEdit(r.id) })}
        columns={[
          { key: 'av', width: 48, render: (_, r) => <Avatar size="small" src={r.avatar_url ?? undefined} icon={<User />} /> },
          { title: 'Tên đăng nhập', dataIndex: 'username', width: 160,
            render: (u, r) => can('admin.user.update') ? <a onClick={() => openEdit(r.id)}>{u}</a> : u },
          { title: 'Họ tên', dataIndex: 'full_name' },
          { title: 'Vai trò', dataIndex: 'role_names' },
          { title: 'Phòng ban', dataIndex: 'department_name' },
          { title: 'Điện thoại', dataIndex: 'phone', width: 120 },
          { title: 'Trạng thái', key: 'st', width: 170, render: (_, r) => status(r) },
          { title: 'Đăng nhập gần nhất', dataIndex: 'last_login_at', width: 160, render: fmtDateTime },
          {
            key: 'a', width: 56, align: 'center', ellipsis: false, className: 'miho-dt-action-col',
            render: (_, r) => {
              const isTempLocked = Boolean(r.locked_until && new Date(r.locked_until) > new Date());
              const items = [
                can('admin.user.view') && { key: 'sessions', icon: <Monitor />, label: 'Phiên đăng nhập', onClick: () => setSessionsFor(r) },
                can('admin.user.reset_password') && { key: 'reset', icon: <Key />, label: 'Đặt lại mật khẩu', onClick: () => { pwForm.resetFields(); setResetFor(r); } },
                can('admin.user.lock') && r.status === 'ACTIVE' && r.id !== me?.id && {
                  key: 'lock', icon: <Lock />, danger: true, label: 'Khoá tài khoản',
                  onClick: () => modal.confirm({
                    title: `Khoá tài khoản ${r.username}?`, content: 'Người dùng sẽ bị đăng xuất khỏi mọi thiết bị.',
                    okText: 'Khoá', okButtonProps: { danger: true }, cancelText: 'Huỷ',
                    onOk: () => action.mutateAsync({ id: r.id, act: 'lock' }),
                  }),
                },
                can('admin.user.lock') && (r.status === 'LOCKED' || isTempLocked) && {
                  key: 'unlock', icon: <LockOpen />, label: 'Mở khoá', onClick: () => action.mutate({ id: r.id, act: 'unlock' }),
                },
              ].filter(Boolean) as { key: string }[];
              return items.length ? (
                <Dropdown menu={{ items }} trigger={['click']}><Button type="text" size="small" icon={<DotsThreeVertical />} /></Dropdown>
              ) : null;
            },
          },
        ]}
      />

      <CrudPopup
        open={editing !== null}
        variant="wide"
        width={620}
        title={editing === 'new' ? 'Thêm người dùng' : 'Sửa người dùng'}
        onClose={() => setEditing(null)}
        extra={<Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu</Button>}
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item name="version" hidden><Input /></Form.Item>
          <Form.Item name="avatar_file_id" hidden><Input /></Form.Item>
          <Form.Item name="avatar_url" hidden><Input /></Form.Item>

          <FormSection
            title="Thông tin tài khoản"
            description={editing === 'new' ? 'Định danh đăng nhập, ảnh đại diện và mật khẩu khởi tạo' : 'Định danh đăng nhập và ảnh đại diện'}
            icon={<UserCircle weight="duotone" />}
          >
            <Form.Item label="Ảnh đại diện">
              <div className="miho-avatar-upload-row">
                <Avatar size={56} src={avatarUrl || undefined} icon={<User />} />
                <FileUpload accept=".jpg,.jpeg,.png,.webp" label="Tải ảnh"
                  onUploaded={(f) => form.setFieldsValue({ avatar_file_id: f.id, avatar_url: f.url })} />
                {avatarUrl && (
                  <Button icon={<Trash />} onClick={() => form.setFieldsValue({ avatar_file_id: null, avatar_url: null })}>Bỏ ảnh</Button>
                )}
              </div>
            </Form.Item>
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={12}>
                <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}
                  extra={editing === 'new' ? 'Chữ không dấu, số, ".", "_", "-" — không đổi được sau khi tạo' : undefined}>
                  <Input disabled={editing !== 'new'} autoComplete="off" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="full_name" label="Họ tên" rules={[{ required: true, message: 'Nhập họ tên' }]}>
                  <Input />
                </Form.Item>
              </Col>
              {editing === 'new' && (
                <Col span={24}>
                  <Form.Item name="password" label="Mật khẩu ban đầu" rules={PASSWORD_RULES}
                    extra="Người dùng phải đổi mật khẩu ở lần đăng nhập đầu tiên">
                    <Input.Password autoComplete="new-password" />
                  </Form.Item>
                </Col>
              )}
            </Row>
          </FormSection>

          <FormSection
            title="Liên hệ & phòng ban"
            description="Thông tin liên lạc và đơn vị công tác nội bộ"
            icon={<AddressBook weight="duotone" />}
          >
            <Row gutter={[16, 0]}>
              <Col xs={24} sm={12}>
                <Form.Item name="email" label="Email"><Input placeholder="email@domain.com" /></Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="phone" label="Điện thoại"><Input placeholder="09xx xxx xxx" /></Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item name="department_id" label="Phòng ban"><RefSelect catalog="departments" /></Form.Item>
              </Col>
            </Row>
          </FormSection>

          <FormSection
            title="Phân quyền & phạm vi kho"
            description="Gán vai trò truy cập và danh sách kho được phép thao tác"
            icon={<ShieldCheck weight="duotone" />}
          >
            <Form.Item name="role_ids" label="Vai trò" rules={[{ required: true, message: 'Chọn ít nhất một vai trò' }]}>
              <Select mode="multiple" options={roles.data?.map((r) => ({ value: r.id, label: r.name }))} optionFilterProp="label" />
            </Form.Item>
            <Form.Item name="warehouse_ids" label="Kho được phép thao tác"
              extra={<Typography.Text type="secondary">Áp dụng cho vai trò có phạm vi dữ liệu "Theo kho được gán"</Typography.Text>}>
              <RefSelect catalog="warehouses" mode="multiple" />
            </Form.Item>
          </FormSection>
        </Form>
      </CrudPopup>

      <CrudPopup
        open={!!sessionsFor}
        variant="compact"
        width={760}
        title={`Phiên đăng nhập: ${sessionsFor?.username}`}
        onClose={() => setSessionsFor(null)}
        footer={
          <Space className="miho-flex-end-full">
            {can('admin.user.logout') && (
              <Button key="out" danger loading={action.isPending} disabled={!sessions.data?.length}
                onClick={() => modal.confirm({
                  title: `Đăng xuất ${sessionsFor?.username} khỏi mọi thiết bị?`,
                  content: 'Mọi phiên đang mở bị đăng xuất ngay; người dùng phải đăng nhập lại.',
                  okText: 'Đăng xuất', okButtonProps: { danger: true }, cancelText: 'Huỷ',
                  onOk: () => action.mutateAsync({ id: sessionsFor!.id, act: 'logout-all' }),
                })}>
                Buộc đăng xuất mọi phiên
              </Button>
            )}
            <Button key="close" onClick={() => setSessionsFor(null)}>Đóng</Button>
          </Space>
        }
      >
        <Table<SessionRow>
          rowKey="id"
          size="small"
          pagination={false}
          loading={sessions.isFetching}
          dataSource={sessions.data}
          locale={{ emptyText: 'Không có phiên nào đang hoạt động' }}
          columns={[
            { title: 'Làm mới gần nhất', dataIndex: 'created_at', width: 150, render: fmtDateTime },
            { title: 'IP', dataIndex: 'ip', width: 130 },
            { title: 'Trình duyệt / thiết bị', dataIndex: 'user_agent', ellipsis: true },
            { title: 'Hết hạn', dataIndex: 'expires_at', width: 150, render: fmtDateTime },
          ]}
        />
      </CrudPopup>

      <CrudPopup
        open={!!resetFor}
        variant="compact"
        title={`Đặt lại mật khẩu: ${resetFor?.username}`}
        okText="Đặt lại"
        cancelText="Huỷ"
        confirmLoading={action.isPending}
        onOk={() => pwForm.submit()}
        onClose={() => setResetFor(null)}
      >
        <Typography.Paragraph type="secondary">
          Người dùng sẽ bị đăng xuất khỏi mọi thiết bị và phải đổi mật khẩu ở lần đăng nhập tới.
        </Typography.Paragraph>
        <Form form={pwForm} layout="vertical" onFinish={(v) => action.mutate({ id: resetFor!.id, act: 'reset-password', body: v })}>
          <Form.Item name="new_password" label="Mật khẩu mới" rules={PASSWORD_RULES}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </CrudPopup>
    </Card>
  );
}

