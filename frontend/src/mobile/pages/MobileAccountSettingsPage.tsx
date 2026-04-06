import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Tag, Typography, message } from 'antd';

import { api } from '../../api/client';
import type { CurrentUser } from '../../api/types';
import { MobilePage } from '../components/MobilePage';

interface MobileAccountSettingsPageProps {
  user: CurrentUser;
}

interface AccountSettingsValues {
  username: string;
  email?: string;
  current_password?: string;
  new_password?: string;
  confirm_new_password?: string;
}

export function MobileAccountSettingsPage({ user }: MobileAccountSettingsPageProps) {
  const queryClient = useQueryClient();
  const [profileForm] = Form.useForm<AccountSettingsValues>();
  const [passwordForm] = Form.useForm<AccountSettingsValues>();

  const profileMutation = useMutation({
    mutationFn: (values: AccountSettingsValues) =>
      api.patch<CurrentUser>('/auth/me', {
        username: values.username.trim(),
        email: values.email?.trim() || null,
      }),
    onSuccess: async (updatedUser) => {
      message.success('账号信息已更新');
      queryClient.setQueryData(['session'], updatedUser);
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '更新账号信息失败');
    },
  });

  const passwordMutation = useMutation({
    mutationFn: (values: AccountSettingsValues) =>
      api.patch<CurrentUser>('/auth/me', {
        current_password: values.current_password,
        new_password: values.new_password,
      }),
    onSuccess: async (updatedUser) => {
      message.success('密码已更新');
      passwordForm.resetFields();
      queryClient.setQueryData(['session'], updatedUser);
      await queryClient.invalidateQueries({ queryKey: ['session'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '修改密码失败');
    },
  });

  const logoutOtherSessionsMutation = useMutation({
    mutationFn: () => api.post<{ message: string }>('/auth/logout-other-sessions'),
    onSuccess: (result) => {
      message.success(result.message || '已登出其他设备');
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '登出其他设备失败');
    },
  });

  return (
    <MobilePage title="账号设置" leftMode="back" backFallback="/mobile/ledgers">
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">当前账号</div>
          <Typography.Text>{user.username}</Typography.Text>
          {user.email ? <Typography.Text type="secondary">{user.email}</Typography.Text> : null}
          <div>
            <Tag color={user.is_superadmin ? 'gold' : 'default'}>
              {user.is_superadmin ? 'superadmin' : 'normal'}
            </Tag>
          </div>
        </section>

        <Form
          form={profileForm}
          layout="vertical"
          initialValues={{ username: user.username, email: user.email ?? undefined }}
          onFinish={(values) => profileMutation.mutate(values)}
          className="mobile-stack"
        >
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">基本信息</div>
            <Form.Item label="用户名" name="username" rules={[{ required: true, message: '请输入用户名' }]} style={{ marginBottom: 0 }}>
              <Input size="large" />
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
              style={{ marginBottom: 0 }}
            >
              <Input size="large" placeholder="可留空" />
            </Form.Item>
            <Button type="primary" block loading={profileMutation.isPending} onClick={() => profileForm.submit()}>
              保存账号信息
            </Button>
          </section>
        </Form>

        <Form form={passwordForm} layout="vertical" onFinish={(values) => passwordMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">修改密码</div>
            <Alert type="info" showIcon message="修改密码需要先输入当前密码。" />
            <Form.Item
              label="当前密码"
              name="current_password"
              rules={[{ required: true, message: '请输入当前密码' }]}
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
            </Form.Item>
            <Form.Item
              label="新密码"
              name="new_password"
              rules={[
                { required: true, message: '请输入新密码' },
                { min: 8, message: '密码至少 8 位' },
              ]}
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
            </Form.Item>
            <Form.Item
              label="再次输入新密码"
              name="confirm_new_password"
              dependencies={['new_password']}
              rules={[
                { required: true, message: '请再次输入新密码' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('new_password') === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error('两次输入的新密码不一致'));
                  },
                }),
              ]}
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
            </Form.Item>
            <Button type="primary" block loading={passwordMutation.isPending} onClick={() => passwordForm.submit()}>
              更新密码
            </Button>
          </section>
        </Form>

        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">设备会话</div>
          <Typography.Text type="secondary">保留当前设备登录状态，同时清除其他设备上的登录会话。</Typography.Text>
          <Button block loading={logoutOtherSessionsMutation.isPending} onClick={() => logoutOtherSessionsMutation.mutate()}>
            登出其他设备
          </Button>
        </section>
      </div>
    </MobilePage>
  );
}
