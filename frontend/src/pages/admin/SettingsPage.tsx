import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { App, Button, Card, Col, Form, Image, Input, InputNumber, Radio, Row, Space, Spin, Switch, Typography } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { applyFormErrors } from '@/components/common';
import FileUpload from '@/components/FileUpload';

export interface Company {
  name: string;
  tax_code: string;
  address: string;
  phone: string;
  email: string;
  logo_file_id: number | null;
  logo_url: string | null;
}

interface RateLimit {
  ip_per_min: number;
  user_per_min: number;
  login_per_15min: number;
  upload_per_min: number;
  export_per_min: number;
  lockout_after_failures: number;
  lockout_minutes: number;
}

interface PasswordPolicy {
  min_length: number;
  require_letter: boolean;
  require_upper: boolean;
  require_digit: boolean;
  require_special: boolean;
}

interface Settings {
  company: Company;
  costing: { method: string };
  sales_approval: { max_discount_percent: number | null; order_amount_threshold: number | null; check_credit_limit: boolean; check_below_cost: boolean };
  purchase: { over_receipt_percent: number | null };
  aging_buckets: number[];
  rate_limit: RateLimit;
  password_policy: PasswordPolicy;
}

const money = {
  formatter: (x?: number | string) => (x == null || x === '' ? '' : Number(x).toLocaleString('vi-VN')),
  parser: (x?: string) => Number((x ?? '').replace(/\D/g, '')),
};

/** Một nhóm cấu hình: form riêng, nút Lưu gửi PUT /settings/{key}. */
function SettingCard<T extends object>({ title, settingKey, initial, toBody, rename, canEdit, children }: {
  title: string;
  settingKey: string;
  initial: T;
  toBody?: (v: T) => unknown;
  /** Tên trường lỗi API → tên trường trên form. */
  rename?: Record<string, string>;
  canEdit: boolean;
  children: ReactNode;
}) {
  const [form] = Form.useForm<T>();
  const { message } = App.useApp();
  const qc = useQueryClient();
  useEffect(() => form.setFieldsValue(initial as never), [form, initial]);
  const save = useMutation({
    mutationFn: async (v: T) => (await api.put(`/settings/${settingKey}`, toBody ? toBody(v) : v)).data,
    onSuccess: () => {
      message.success('Đã lưu cấu hình');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['company'] });
    },
    onError: (e) => {
      const msg = applyFormErrors(form, e, rename);
      if (msg) message.error(msg);
    },
  });
  return (
    <Card title={title} style={{ height: '100%' }}>
      <Form form={form} layout="vertical" disabled={!canEdit} onFinish={(v) => save.mutate(v)}>
        {children}
        {canEdit && <Button type="primary" htmlType="submit" loading={save.isPending}>Lưu</Button>}
      </Form>
    </Card>
  );
}

function CompanyFields({ canEdit }: { canEdit: boolean }) {
  const form = Form.useFormInstance<Company>();
  const logoId = Form.useWatch('logo_file_id', form);
  const logoUrl = Form.useWatch('logo_url', form);
  return (
    <>
      <Form.Item name="name" label="Tên công ty / đơn vị" rules={[{ required: true, message: 'Nhập tên công ty' }]}>
        <Input maxLength={200} />
      </Form.Item>
      <Row gutter={12}>
        <Col span={12}><Form.Item name="tax_code" label="Mã số thuế"><Input maxLength={20} /></Form.Item></Col>
        <Col span={12}><Form.Item name="phone" label="Điện thoại"><Input maxLength={30} /></Form.Item></Col>
      </Row>
      <Form.Item name="address" label="Địa chỉ"><Input maxLength={300} /></Form.Item>
      <Form.Item name="email" label="Email"><Input maxLength={120} /></Form.Item>
      <Form.Item name="logo_file_id" hidden><Input /></Form.Item>
      <Form.Item name="logo_url" hidden><Input /></Form.Item>
      <Form.Item label="Logo">
        <Space align="center">
          {logoId && logoUrl ? <Image src={logoUrl} height={56} /> : <Typography.Text type="secondary">Chưa có logo</Typography.Text>}
          {canEdit && (
            <FileUpload accept=".jpg,.jpeg,.png,.webp" label="Tải logo"
              onUploaded={(f) => form.setFieldsValue({ logo_file_id: f.id, logo_url: f.url })} />
          )}
          {canEdit && logoId && (
            <Button icon={<DeleteOutlined />} onClick={() => form.setFieldsValue({ logo_file_id: null, logo_url: null })}>Bỏ logo</Button>
          )}
        </Space>
      </Form.Item>
      <Typography.Paragraph type="secondary">Tên, địa chỉ, MST in trên phiếu thu / chi, phiếu nhập / xuất kho.</Typography.Paragraph>
    </>
  );
}

export default function SettingsPage() {
  const { can } = useAuth();
  const canEdit = can('admin.setting.update');
  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await api.get<Settings>('/settings')).data,
  });
  if (isLoading || !data) return <Spin />;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Title level={4} style={{ margin: 0 }}>Cấu hình hệ thống</Typography.Title>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <SettingCard title="Thông tin công ty" settingKey="company" initial={data.company} canEdit={canEdit}
            toBody={(v: Company) => ({ ...v, logo_file_id: v.logo_file_id ? Number(v.logo_file_id) : null, logo_url: undefined })}>
            <CompanyFields canEdit={canEdit} />
          </SettingCard>
        </Col>
        <Col xs={24} lg={12}>
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <SettingCard title="Phương pháp giá vốn" settingKey="costing" initial={data.costing} canEdit={canEdit}>
              <Form.Item name="method">
                <Radio.Group options={[{ value: 'FIFO', label: 'Nhập trước xuất trước (FIFO)' }, { value: 'AVG_MOVING', label: 'Bình quân di động' }]} />
              </Form.Item>
              <Typography.Paragraph type="secondary">
                Chỉ áp dụng cho kỳ kế toán (tháng) tạo sau khi lưu; kỳ đã có giữ phương pháp đã chụp khi tạo kỳ.
                Bình quân cuối kỳ chưa chọn được vì chưa có tính lại giá vốn khi đóng kỳ.
              </Typography.Paragraph>
            </SettingCard>
            <SettingCard title="Nhập kho theo đơn mua" settingKey="purchase" initial={data.purchase} canEdit={canEdit}>
              <Form.Item name="over_receipt_percent" label="% cho phép nhận vượt số lượng đặt" extra="Bỏ trống = không giới hạn">
                <InputNumber min={0} max={1000} addonAfter="%" style={{ width: 200 }} />
              </Form.Item>
            </SettingCard>
          </Space>
        </Col>
        <Col xs={24} lg={12}>
          <SettingCard title="Ngưỡng duyệt đơn bán" settingKey="sales_approval" initial={data.sales_approval} canEdit={canEdit}>
            <Typography.Paragraph type="secondary">Đơn vi phạm một quy tắc phải được người có quyền duyệt đơn bán duyệt. Bỏ trống ô số = không áp quy tắc đó.</Typography.Paragraph>
            <Form.Item name="max_discount_percent" label="Chiết khấu vượt">
              <InputNumber min={0} max={100} addonAfter="%" style={{ width: 200 }} />
            </Form.Item>
            <Form.Item name="order_amount_threshold" label="Tổng đơn trên">
              <InputNumber min={0} {...money} addonAfter="đ" style={{ width: 260 }} />
            </Form.Item>
            <Form.Item name="check_credit_limit" label="Dư nợ + đơn vượt hạn mức công nợ của khách" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="check_below_cost" label="Giá bán dưới giá vốn" valuePropName="checked"><Switch /></Form.Item>
          </SettingCard>
        </Col>
        <Col xs={24} lg={12}>
          <SettingCard title="Nhóm tuổi nợ" settingKey="aging_buckets" initial={{ buckets: data.aging_buckets.join(', ') }} canEdit={canEdit}
            rename={{ aging_buckets: 'buckets' }}
            toBody={(v: { buckets: string }) => v.buckets.split(/[,\s]+/).filter(Boolean).map(Number)}>
            <Form.Item name="buckets" label="Mốc số ngày quá hạn" extra="Cách nhau bằng dấu phẩy, bắt đầu từ 0, tăng dần. Ví dụ 0, 30, 60, 90 → Chưa đến hạn, 1–30, 31–60, 61–90, trên 90 ngày"
              rules={[{ required: true, message: 'Nhập các mốc' }]}>
              <Input style={{ width: 260 }} />
            </Form.Item>
          </SettingCard>
        </Col>
        <Col xs={24} lg={12}>
          <SettingCard title="Chính sách mật khẩu" settingKey="password_policy" initial={data.password_policy} canEdit={canEdit}>
            <Form.Item name="min_length" label="Độ dài tối thiểu" rules={[{ required: true, message: 'Nhập số ký tự' }]}>
              <InputNumber min={8} max={64} precision={0} addonAfter="ký tự" style={{ width: 200 }} />
            </Form.Item>
            <Row gutter={12}>
              {([
                ['require_letter', 'Có chữ cái'],
                ['require_upper', 'Có chữ hoa'],
                ['require_digit', 'Có chữ số'],
                ['require_special', 'Có ký tự đặc biệt'],
              ] as const).map(([name, label]) => (
                <Col key={name} span={12}>
                  <Form.Item name={name} label={label} valuePropName="checked"><Switch /></Form.Item>
                </Col>
              ))}
            </Row>
            <Typography.Paragraph type="secondary">
              Áp dụng khi tạo người dùng, đặt lại và đổi mật khẩu; mật khẩu đang dùng không bị bắt đổi.
            </Typography.Paragraph>
          </SettingCard>
        </Col>
        <Col xs={24}>
          <SettingCard title="Giới hạn tần suất (rate limit)" settingKey="rate_limit" initial={data.rate_limit} canEdit={canEdit}>
            <Row gutter={12}>
              {([
                ['ip_per_min', 'Request / phút / IP', 60],
                ['user_per_min', 'Request / phút / người dùng', 60],
                ['login_per_15min', 'Lần đăng nhập / 15 phút / IP', 3],
                ['upload_per_min', 'Lần tải file / phút', 1],
                ['export_per_min', 'Lần xuất file / phút', 1],
                ['lockout_after_failures', 'Khoá tài khoản sau số lần sai mật khẩu', 3],
                ['lockout_minutes', 'Thời gian khoá (phút)', 1],
              ] as const).map(([name, label, min]) => (
                <Col key={name} xs={24} sm={12} lg={6}>
                  <Form.Item name={name} label={label} rules={[{ required: true, message: 'Nhập số' }]}>
                    <InputNumber min={min} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              ))}
            </Row>
          </SettingCard>
        </Col>
      </Row>
    </Space>
  );
}
