import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Typography, theme } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const { token } = theme.useToken();
  const [submitting, setSubmitting] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [forgotMsg, setForgotMsg] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [forgotForm] = Form.useForm();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  if (user) return <Navigate to={from} replace />;

  const onFinish = async (v: { username: string; password: string }) => {
    setSubmitting(true);
    setError(null);
    try {
      await login(v.username, v.password);
      navigate(from, { replace: true });
    } catch (e) {
      setError(problemOf(e).title);
    } finally {
      setSubmitting(false);
    }
  };

  const openForgot = () => {
    forgotForm.resetFields();
    setForgotMsg(null);
    setForgotError(null);
    setForgot(true);
  };

  const sendForgot = async (v: { username: string; note?: string }) => {
    setSending(true);
    setForgotError(null);
    try {
      setForgotMsg((await api.post<{ message: string }>('/auth/forgot-password', v)).data.message);
    } catch (e) {
      setForgotError(problemOf(e).title);
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: token.colorBgLayout }}>
      <Card style={{ width: 380 }}>
        <Typography.Title level={3} style={{ textAlign: 'center', marginBottom: 4 }}>
          Miho Manager
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ textAlign: 'center' }}>
          Đăng nhập để tiếp tục
        </Typography.Paragraph>
        {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}
        <Form layout="vertical" onFinish={onFinish} autoComplete="on">
          <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}>
            <Input prefix={<UserOutlined />} autoFocus autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: 'Nhập mật khẩu' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            Đăng nhập
          </Button>
          <Button type="link" block style={{ marginTop: 8 }} onClick={openForgot}>
            Quên mật khẩu?
          </Button>
        </Form>
      </Card>
      <Modal open={forgot} title="Quên mật khẩu" onCancel={() => setForgot(false)} destroyOnClose
        okText={forgotMsg ? 'Đóng' : 'Gửi yêu cầu'} cancelButtonProps={{ hidden: !!forgotMsg }} confirmLoading={sending}
        onOk={() => (forgotMsg ? setForgot(false) : forgotForm.submit())}>
        {forgotMsg ? <Alert type="success" showIcon message={forgotMsg} /> : (
          <>
            <Typography.Paragraph type="secondary">
              Yêu cầu được gửi tới quản trị hệ thống. Quản trị đặt mật khẩu tạm rồi báo lại cho bạn; bạn đổi mật khẩu ở lần đăng nhập tới.
            </Typography.Paragraph>
            {forgotError && <Alert type="error" message={forgotError} showIcon style={{ marginBottom: 16 }} />}
            <Form form={forgotForm} layout="vertical" onFinish={sendForgot}>
              <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}>
                <Input prefix={<UserOutlined />} autoFocus />
              </Form.Item>
              <Form.Item name="note" label="Ghi chú cho quản trị (vd số điện thoại liên hệ)">
                <Input maxLength={255} />
              </Form.Item>
            </Form>
          </>
        )}
      </Modal>
    </div>
  );
}
