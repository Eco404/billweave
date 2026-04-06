import { Button, Card, Form, Input, Space, Typography, message } from 'antd';

import { api } from '../api/client';
import type { CurrentUser } from '../api/types';

interface SetupPageProps {
  onDone: () => Promise<void>;
}

interface SetupFormValues {
  username: string;
  email?: string;
  password: string;
}

export function SetupPage({ onDone }: SetupPageProps) {
  const [form] = Form.useForm<SetupFormValues>();

  return (
    <div className="center-screen">
      <Card className="page-card" style={{ width: 440 }}>
        <Typography.Title level={2}>初始化 BillWeave</Typography.Title>
        <Typography.Paragraph type="secondary">
          首次启动需要先创建一个超级管理员账号。
        </Typography.Paragraph>
        <Form
          layout="vertical"
          form={form}
          onFinish={async (values) => {
            await api.post<CurrentUser>('/setup/initialize', {
              username: values.username.trim(),
              email: values.email?.trim() || null,
              password: values.password,
            });
            message.success('超级管理员已创建');
            await onDone();
          }}
        >
          <Form.Item label="用户名" name="username" rules={[{ required: true, message: '请输入用户名' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            label="邮箱"
            name="email"
            rules={[
              {
                validator: async (_, value) => {
                  if (!value) {
                    return;
                  }
                  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
                  if (!valid) {
                    throw new Error('邮箱格式不正确');
                  }
                },
              },
            ]}
          >
            <Input placeholder="可留空" />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[
              { required: true, message: '请输入密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Space style={{ width: '100%', marginTop: 8 }}>
            <Button type="primary" htmlType="submit" block>
              创建管理员
            </Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
