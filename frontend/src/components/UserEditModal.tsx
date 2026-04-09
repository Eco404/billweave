import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Select, Space, Switch, Table, Tag, message } from 'antd';

import { api } from '../api/client';
import type { PermissionGroup, User, UserManagedLedger } from '../api/types';

interface EditUserValues {
  username: string;
  email?: string;
  password?: string;
  is_active?: boolean;
  permission_group?: PermissionGroup;
}

interface UserEditFormProps {
  user: User | null;
  canAssignAdmin: boolean;
  onClose: () => void;
}

export function UserEditModal({ user, canAssignAdmin, onClose }: UserEditFormProps) {
  const queryClient = useQueryClient();
  const [form] = Form.useForm<EditUserValues>();
  const userLedgersQuery = useQuery({
    queryKey: ['user-ledgers', user?.id],
    queryFn: () => api.get<UserManagedLedger[]>(`/users/${user?.id}/ledgers`),
    enabled: Boolean(user?.id),
  });

  useEffect(() => {
    if (!user) {
      form.resetFields();
      return;
    }
    form.setFieldsValue({
      username: user.username,
      email: user.email ?? undefined,
      password: undefined,
      is_active: user.is_active,
      permission_group: user.permission_group,
    });
  }, [form, open, user]);

  const editMutation = useMutation({
    mutationFn: (values: EditUserValues) =>
      api.patch<User>(`/users/${user?.id}`, {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        is_active: values.is_active,
        permission_group: canAssignAdmin ? values.permission_group ?? 'user' : 'user',
        ...(values.password?.trim() ? { password: values.password } : {}),
      }),
    onSuccess: async () => {
      message.success('用户信息已更新');
      onClose();
      form.resetFields();
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '更新用户失败');
    },
  });

  return (
    <div className="stack">
      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => {
          if (!user) {
            return;
          }
          editMutation.mutate(values);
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
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
                  throw new Error('邮箱格式不正确');
                }
              },
            },
          ]}
        >
          <Input placeholder="可留空" />
        </Form.Item>
        <Form.Item label="新密码" name="password" rules={[{ min: 8, message: '密码至少 8 位' }]}>
          <Input.Password placeholder="留空则不修改密码" />
        </Form.Item>
        {canAssignAdmin ? (
          <Form.Item label="权限组" name="permission_group" rules={[{ required: true, message: '请选择权限组' }]}>
            <Select
              options={[
                { value: 'admin', label: 'admin' },
                { value: 'user', label: 'user' },
              ]}
            />
          </Form.Item>
        ) : null}
        <Form.Item label="启用" name="is_active" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Space className="modal-actions">
          <Button type="primary" htmlType="submit" loading={editMutation.isPending}>
            保存
          </Button>
          <Button onClick={onClose}>取消</Button>
        </Space>
      </Form>

      <Card size="small" title="创建的账本">
        <Table<UserManagedLedger>
          rowKey="ledger_id"
          size="small"
          loading={userLedgersQuery.isLoading}
          pagination={false}
          dataSource={userLedgersQuery.data ?? []}
          locale={{ emptyText: '当前没有创建的账本' }}
          columns={[
            {
              title: '账本',
              dataIndex: 'ledger_name',
            },
            {
              title: '币种',
              dataIndex: 'currency',
            },
            {
              title: '账本权限',
              render: () => <Tag color="blue">manager</Tag>,
            },
            {
              title: '状态',
              render: () => <Tag color="gold">拥有者</Tag>,
            },
          ]}
        />
      </Card>
    </div>
  );
}
