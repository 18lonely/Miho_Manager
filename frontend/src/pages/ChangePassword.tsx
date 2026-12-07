import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';

export default function ChangePassword() {
  const { user, changePassword } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onFinish = async (v: { current: string; next: string }) => {
    setSubmitting(true);
    setError(null);
    try {
      await changePassword(v.current, v.next);
      message.success('Đã đổi mật khẩu');
      navigate('/', { replace: true });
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
    }
  };

  return (
    <div style={{ display: 'grid', placeItems: 'center', paddingTop: 48 }}>
      <Card style={{ width: 420 }}>
        <Typography.Title level={4}>Đổi mật khẩu</Typography.Title>
        {user?.must_change_password && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Bạn cần đổi mật khẩu trước khi sử dụng hệ thống." />
        )}
        {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={error} />}
        <Form form={form} layout="vertical" onFinish={onFinish}>
          <Form.Item name="current" label="Mật khẩu hiện tại" rules={[{ required: true, message: 'Nhập mật khẩu hiện tại' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item
            name="next"
            label="Mật khẩu mới"
            rules={[
              { required: true, message: 'Nhập mật khẩu mới' },
              { min: 8, message: 'Ít nhất 8 ký tự' },
              { pattern: /(?=.*\p{L})(?=.*\d)/u, message: 'Phải có cả chữ và số' },
            ]}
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
                  !v || v === getFieldValue('next') ? Promise.resolve() : Promise.reject(new Error('Mật khẩu nhập lại không khớp')),
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            Đổi mật khẩu
          </Button>
        </Form>
      </Card>
    </div>
  );
}
