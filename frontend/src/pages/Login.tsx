import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Tooltip, Typography } from 'antd';
import { LockOutlined, MoonOutlined, SunOutlined, UserOutlined } from '@ant-design/icons';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import CrudPopup from '@/components/ui/CrudPopup';
import { AnimatedPage } from '@/motion/primitives';
import { useThemeMode } from '@/theme';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { mode, toggle } = useThemeMode();
  const [error, setError] = useState<string | null>(null);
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
    <div
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
        backgroundColor: 'var(--bg-canvas)',
        backgroundImage: 'var(--gradient-surface)',
        position: 'relative',
      }}
    >
      <div style={{ position: 'fixed', top: 16, right: 16 }}>
        <Tooltip title={mode === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}>
          <Button
            type="text"
            shape="circle"
            icon={mode === 'dark' ? <SunOutlined /> : <MoonOutlined />}
            aria-label={mode === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            onClick={toggle}
          />
        </Tooltip>
      </div>

      <AnimatedPage style={{ width: '100%', maxWidth: 400 }}>
        <Card
          style={{
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-md)',
            borderColor: 'var(--border-subtle)',
          }}
          styles={{ body: { padding: '28px 24px 20px' } }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 22 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 'var(--radius-md)',
                background: 'var(--gradient-brand)',
                color: '#ffffff',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
                fontSize: 22,
                marginBottom: 12,
                boxShadow: 'var(--shadow-md)',
              }}
            >
              M
            </div>
            <Typography.Title level={3} style={{ margin: '0 0 4px', color: 'var(--text-primary)' }}>
              Miho Manager
            </Typography.Title>
            <Typography.Text style={{ color: 'var(--text-secondary)' }}>
              Đăng nhập hệ thống quản trị nội bộ
            </Typography.Text>
          </div>

          {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}

          <Form layout="vertical" onFinish={onFinish} autoComplete="on" requiredMark={false}>
            <Form.Item
              name="username"
              label="Tên đăng nhập"
              rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}
            >
              <Input
                size="large"
                prefix={<UserOutlined style={{ color: 'var(--text-muted)' }} />}
                autoFocus
                autoComplete="username"
                placeholder="Nhập tên đăng nhập"
              />
            </Form.Item>
            <Form.Item
              name="password"
              label="Mật khẩu"
              rules={[{ required: true, message: 'Nhập mật khẩu' }]}
            >
              <Input.Password
                size="large"
                prefix={<LockOutlined style={{ color: 'var(--text-muted)' }} />}
                autoComplete="current-password"
                placeholder="Nhập mật khẩu"
              />
            </Form.Item>
            <Button type="primary" htmlType="submit" size="large" block loading={submitting} style={{ marginTop: 4 }}>
              Đăng nhập
            </Button>
            <Button type="link" block style={{ marginTop: 8 }} onClick={openForgot}>
              Quên mật khẩu?
            </Button>
          </Form>
        </Card>
      </AnimatedPage>

      <CrudPopup
        open={forgot}
        title="Quên mật khẩu"
        variant="compact"
        width={460}
        onClose={() => setForgot(false)}
        okText={forgotMsg ? 'Đóng' : 'Gửi yêu cầu'}
        hideCancel={!!forgotMsg}
        confirmLoading={sending}
        onOk={() => (forgotMsg ? setForgot(false) : forgotForm.submit())}
      >
        {forgotMsg ? (
          <Alert type="success" showIcon message={forgotMsg} />
        ) : (
          <>
            <Typography.Paragraph style={{ color: 'var(--text-secondary)' }}>
              Yêu cầu được gửi tới quản trị hệ thống. Quản trị đặt mật khẩu tạm rồi báo lại cho bạn; bạn đổi mật khẩu ở lần đăng nhập tới.
            </Typography.Paragraph>
            {forgotError && <Alert type="error" message={forgotError} showIcon style={{ marginBottom: 16 }} />}
            <Form form={forgotForm} layout="vertical" onFinish={sendForgot}>
              <Form.Item
                name="username"
                label="Tên đăng nhập"
                rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}
              >
                <Input prefix={<UserOutlined />} autoFocus />
              </Form.Item>
              <Form.Item name="note" label="Ghi chú cho quản trị (vd số điện thoại liên hệ)">
                <Input maxLength={255} />
              </Form.Item>
            </Form>
          </>
        )}
      </CrudPopup>
    </div>
  );
}
