import { useState } from 'react';
import { Button, Card, Checkbox, Form, Input, Typography, message } from 'antd';

import { api } from '../api/client';
import type { CurrentUser } from '../api/types';

interface LoginPageProps {
  onDone: () => Promise<void>;
}

interface LoginValues {
  username: string;
  password: string;
  remember_me: boolean;
}

export function LoginPage({ onDone }: LoginPageProps) {
  const [form] = Form.useForm<LoginValues>();
  const [submitting, setSubmitting] = useState(false);

  return (
    <div className="center-screen">
      <Card className="page-card" style={{ width: 420 }}>
        <Typography.Title level={2}>登录 BillWeave</Typography.Title>
        <Form<LoginValues>
          form={form}
          layout="vertical"
          initialValues={{ remember_me: true }}
          onFinish={async (values) => {
            if (submitting) {
              return;
            }
            setSubmitting(true);
            try {
              await api.post<CurrentUser>('/auth/login', values);
              message.success({ content: '登录成功', key: 'login-success' });
              await onDone();
            } finally {
              setSubmitting(false);
            }
          }}
        >
          <Form.Item label="用户名" name="username" rules={[{ required: true, message: '请输入用户名' }]}>
            <Input onPressEnter={() => form.submit()} />
          </Form.Item>
          <Form.Item label="密码" name="password" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password onPressEnter={() => form.submit()} />
          </Form.Item>
          <Form.Item name="remember_me" valuePropName="checked" style={{ marginTop: -4 }}>
            <Checkbox>保持登录</Checkbox>
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
