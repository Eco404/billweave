import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Switch, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { CurrentUser, User } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileUserFormPageProps {
  user: CurrentUser;
}

interface UserFormValues {
  username: string;
  email?: string;
  password?: string;
  is_active?: boolean;
}

export function MobileUserFormPage({ user }: MobileUserFormPageProps) {
  const { userId } = useParams();
  const isEditing = Boolean(userId);
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<UserFormValues>();

  const userQuery = useQuery({
    queryKey: ['user', userId],
    queryFn: () => api.get<User[]>('/users').then((users) => users.find((item) => String(item.id) === userId) ?? null),
    enabled: user.is_superadmin && Boolean(userId),
  });

  useEffect(() => {
    if (!userQuery.data) {
      return;
    }
    form.setFieldsValue({
      username: userQuery.data.username,
      email: userQuery.data.email ?? undefined,
      password: undefined,
      is_active: userQuery.data.is_active,
    });
  }, [form, userQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (values: UserFormValues) => {
      if (isEditing && userId) {
        return api.patch<User>(`/users/${userId}`, {
          username: values.username.trim(),
          email: values.email?.trim() || null,
          is_active: values.is_active,
          ...(values.password?.trim() ? { password: values.password } : {}),
        });
      }

      return api.post<User>('/users', {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        password: values.password,
      });
    },
    onSuccess: async (updatedUser) => {
      message.success(isEditing ? '用户已更新' : '用户已创建');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      if (updatedUser.id === user.id) {
        queryClient.setQueryData(['session'], updatedUser);
        await queryClient.invalidateQueries({ queryKey: ['session'] });
      }
      navigate('/mobile/users', { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : isEditing ? '更新用户失败' : '创建用户失败');
    },
  });

  return (
    <MobilePage
      title={isEditing ? '编辑用户' : '创建用户'}
      leftMode="back"
      backFallback="/mobile/users"
      stickyFooter={
        user.is_superadmin ? (
          <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
            {isEditing ? '保存用户' : '创建用户'}
          </Button>
        ) : null
      }
    >
      {!user.is_superadmin ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅超级管理员可创建或编辑用户。" />
        </section>
      ) : userQuery.isLoading ? (
        <section className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载用户信息...</Typography.Text>
        </section>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">用户信息</div>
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
            <Form.Item
              label={isEditing ? '新密码' : '密码'}
              name="password"
              rules={
                isEditing
                  ? [{ min: 8, message: '密码至少 8 位' }]
                  : [
                      { required: true, message: '请输入密码' },
                      { min: 8, message: '密码至少 8 位' },
                    ]
              }
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" placeholder={isEditing ? '留空则不修改密码' : undefined} />
            </Form.Item>
            {isEditing ? (
              <Form.Item label="启用" name="is_active" valuePropName="checked" style={{ marginBottom: 0 }}>
                <Switch disabled={userQuery.data?.id === user.id} />
              </Form.Item>
            ) : null}
            {isEditing ? (
              <Typography.Text type="secondary">这里修改密码会直接生效，不需要验证原密码。</Typography.Text>
            ) : (
              <Typography.Text type="secondary">新建用户后可在账本中赋予可见权限或加入用户组。</Typography.Text>
            )}
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
