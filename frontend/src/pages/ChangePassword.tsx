import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Typography, type FormInstance } from 'antd';
import { useNavigate } from 'react-router-dom';
import { problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import CrudPopup from '@/components/ui/CrudPopup';

const STRENGTH_LABELS = ['', 'Yếu', 'Trung bình', 'Khá', 'Mạnh'] as const;
const STRENGTH_BARS = [1, 2, 3, 4] as const;

/** Đánh giá độ mạnh mật khẩu 0..4 (tính dẫn xuất trực tiếp lúc render, không dùng useEffect). */
function evaluatePasswordStrength(pw: string): 0 | 1 | 2 | 3 | 4 {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  return Math.max(1, Math.min(4, score)) as 1 | 2 | 3 | 4;
}

function ChangePasswordForm({
  onSuccess,
  hideSubmit = false,
  form,
  onSubmittingChange,
}: {
  onSuccess: () => void;
  hideSubmit?: boolean;
  form: FormInstance<{ current: string; next: string; confirm?: string }>;
  onSubmittingChange?: (v: boolean) => void;
}) {
  const { user, changePassword } = useAuth();
  const { message } = App.useApp();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const nextPw = Form.useWatch('next', form) ?? '';
  const strength = evaluatePasswordStrength(nextPw);

  const onFinish = async (v: { current: string; next: string }) => {
    setSubmitting(true);
    onSubmittingChange?.(true);
    setError(null);
    try {
      await changePassword(v.current, v.next);
      message.success('Đã đổi mật khẩu');
      form.resetFields();
      onSuccess();
    } catch (e) {
      const p = problemOf(e);
      if (p.errors) {
        form.setFields(
          Object.entries(p.errors).map(([k, msgs]) => ({
            name: k === 'current_password' ? 'current' : 'next',
            errors: msgs,
          })),
        );
      } else setError(p.title);
    } finally {
      setSubmitting(false);
      onSubmittingChange?.(false);
    }
  };

  return (
    <>
      {user?.must_change_password && (
        <Alert
          type="warning"
          showIcon
          className="miho-pw-alert"
          message="Bạn cần đổi mật khẩu trước khi sử dụng hệ thống."
        />
      )}
      {error && <Alert type="error" showIcon className="miho-pw-alert" message={error} />}
      <Form form={form} layout="vertical" onFinish={onFinish}>
        <Form.Item
          name="current"
          label="Mật khẩu hiện tại"
          rules={[{ required: true, message: 'Nhập mật khẩu hiện tại' }]}
        >
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item
          name="next"
          label="Mật khẩu mới"
          rules={[{ required: true, message: 'Nhập mật khẩu mới' }]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        {strength > 0 && (
          <div className="miho-pw-strength" data-level={strength} aria-live="polite">
            <div className="miho-pw-bars" aria-hidden="true">
              {STRENGTH_BARS.map((step) => (
                <span
                  key={step}
                  className="miho-pw-bar"
                  data-bar={step}
                  data-active={step <= strength ? 'true' : 'false'}
                />
              ))}
            </div>
            <span className="miho-pw-strength-label">Độ mạnh: {STRENGTH_LABELS[strength]}</span>
          </div>
        )}
        <Form.Item
          name="confirm"
          label="Nhập lại mật khẩu mới"
          dependencies={['next']}
          rules={[
            { required: true, message: 'Nhập lại mật khẩu mới' },
            ({ getFieldValue }) => ({
              validator: (_, v) =>
                !v || v === getFieldValue('next')
                  ? Promise.resolve()
                  : Promise.reject(new Error('Mật khẩu nhập lại không khớp')),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        {!hideSubmit && (
          <div className="miho-pw-actions">
            <Button type="primary" htmlType="submit" block loading={submitting}>
              Đổi mật khẩu
            </Button>
          </div>
        )}
      </Form>
    </>
  );
}

/** Popup Đổi mật khẩu mở trực tiếp từ menu Avatar trên thanh Topbar. */
export function ChangePasswordPopup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form] = Form.useForm<{ current: string; next: string; confirm?: string }>();
  const [submitting, setSubmitting] = useState(false);

  return (
    <CrudPopup
      open={open}
      onClose={() => {
        form.resetFields();
        onClose();
      }}
      title="Đổi mật khẩu"
      variant="compact"
      width={440}
      okText="Đổi mật khẩu"
      confirmLoading={submitting}
      onOk={() => form.submit()}
    >
      <ChangePasswordForm form={form} hideSubmit onSubmittingChange={setSubmitting} onSuccess={onClose} />
    </CrudPopup>
  );
}

/** Trang đổi mật khẩu riêng — chỉ bắt buộc khi `must_change_password === true` ở lần đăng nhập đầu. */
export default function ChangePassword() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form] = Form.useForm<{ current: string; next: string; confirm?: string }>();

  return (
    <div className="miho-pw-page">
      <Card className="miho-pw-card">
        <Typography.Title level={4} className="miho-pw-title">
          Đổi mật khẩu
        </Typography.Title>
        <ChangePasswordForm form={form} onSuccess={() => navigate('/', { replace: true })} />
        {!user?.must_change_password && (
          <Button block className="miho-mt-2" onClick={() => navigate(-1)}>
            Quay lại
          </Button>
        )}
      </Card>
    </div>
  );
}
