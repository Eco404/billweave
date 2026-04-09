import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Input, Select, Switch, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { CurrentUser, PermissionGroup, User, UserManagedLedger } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { useMobileBack } from '../navigation';

interface MobileUserFormPageProps {
  user: CurrentUser;
}

interface UserFormValues {
  username: string;
  email?: string;
  password?: string;
  is_active?: boolean;
  permission_group?: PermissionGroup;
}

export function MobileUserFormPage({ user }: MobileUserFormPageProps) {
  const { userId } = useParams();
  const isEditing = Boolean(userId);
  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';
  const canAssignAdmin = user.permission_group === 'superadmin';
  const goBackAfterSave = useMobileBack('/mobile/users');
  const queryClient = useQueryClient();
  const [form] = Form.useForm<UserFormValues>();

  const userQuery = useQuery({
    queryKey: ['user', userId],
    queryFn: () => api.get<User>(`/users/${userId}`),
    enabled: canManageUsers && Boolean(userId),
  });

  const userLedgersQuery = useQuery({
    queryKey: ['user-ledgers', userId],
    queryFn: () => api.get<UserManagedLedger[]>(`/users/${userId}/ledgers`),
    enabled: canManageUsers && Boolean(userId),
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
      permission_group: userQuery.data.permission_group,
    });
  }, [form, userQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (values: UserFormValues) => {
      if (isEditing && userId) {
        return api.patch<User>(`/users/${userId}`, {
          username: values.username.trim(),
          email: values.email?.trim() || null,
          is_active: values.is_active,
          permission_group: canAssignAdmin ? values.permission_group ?? 'user' : 'user',
          ...(values.password?.trim() ? { password: values.password } : {}),
        });
      }

      return api.post<User>('/users', {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        password: values.password,
        permission_group: canAssignAdmin ? values.permission_group ?? 'user' : 'user',
      });
    },
    onSuccess: async () => {
      message.success(isEditing ? '用户已更新' : '用户已创建');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
      goBackAfterSave();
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
        canManageUsers ? (
          <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
            {isEditing ? '保存用户' : '创建用户'}
          </Button>
        ) : null
      }
    >
      {!canManageUsers ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅 superadmin 或 admin 可以创建或编辑用户。" />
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
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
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
            {canAssignAdmin ? (
              <Form.Item label="权限组" name="permission_group" rules={[{ required: true, message: '请选择权限组' }]} style={{ marginBottom: 0 }}>
                <Select
                  options={[
                    { value: 'admin', label: 'admin' },
                    { value: 'user', label: 'user' },
                  ]}
                />
              </Form.Item>
            ) : null}
            {isEditing ? (
              <Form.Item label="启用" name="is_active" valuePropName="checked" style={{ marginBottom: 0 }}>
                <Switch />
              </Form.Item>
            ) : null}
          </section>

          {isEditing ? (
            <section className="mobile-surface-card mobile-panel mobile-stack compact">
              <div className="mobile-card-title">创建的账本</div>
              {userLedgersQuery.isLoading ? (
                <Typography.Text type="secondary">正在加载账本列表...</Typography.Text>
              ) : (userLedgersQuery.data ?? []).length === 0 ? (
                <Empty description="当前没有创建的账本" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <div className="mobile-stack compact">
                  {(userLedgersQuery.data ?? []).map((ledger) => (
                    <div key={ledger.ledger_id} className="mobile-surface-card mobile-subcard">
                      <div className="mobile-simple-row">
                        <div className="mobile-simple-row-main">
                          <div className="mobile-simple-row-title">{ledger.ledger_name}</div>
                          <div className="mobile-simple-row-caption">{ledger.currency}</div>
                        </div>
                        <Tag color="gold">拥有者</Tag>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        </Form>
      )}
    </MobilePage>
  );
}
