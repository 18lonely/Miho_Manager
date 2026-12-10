import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Typography, type FormInstance } from 'antd';
import { useNavigate } from 'react-router-dom';
import { problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import CrudPopup from '@/components/ui/CrudPopup';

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
          style={{ marginBottom: 16 }}
          message="Bạn cần đổi mật khẩu trước khi sử dụng hệ thống."
        />
      )}
      {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={error} />}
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
          <Button type="primary" htmlType="submit" block loading={submitting}>
            Đổi mật khẩu
          </Button>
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
  const [form] = Form.useForm<{ current: string; next: string; confirm?: string }>();

  return (
    <div style={{ display: 'grid', placeItems: 'center', paddingTop: 36 }}>
      <Card style={{ width: '100%', maxWidth: 440 }}>
        <Typography.Title level={4} style={{ marginTop: 0 }}>
          Đổi mật khẩu
        </Typography.Title>
        <ChangePasswordForm form={form} onSuccess={() => navigate('/', { replace: true })} />
      </Card>
    </div>
  );
}
