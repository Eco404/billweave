import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Modal, Result, Space, Switch, Table, message } from 'antd';

import { api } from '../api/client';
import type { CurrentUser, User } from '../api/types';

interface UsersPageProps {
  user: CurrentUser;
}

interface CreateUserValues {
  username: string;
  email?: string;
  password: string;
}

interface EditUserValues {
  username: string;
  email?: string;
  password?: string;
  is_active?: boolean;
}

export function UsersPage({ user }: UsersPageProps) {
  const queryClient = useQueryClient();
  const [createForm] = Form.useForm<CreateUserValues>();
  const [editForm] = Form.useForm<EditUserValues>();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<User[]>('/users'),
    enabled: user.is_superadmin,
  });

  const createMutation = useMutation({
    mutationFn: (payload: CreateUserValues) =>
      api.post<User>('/users', {
        username: payload.username.trim(),
        email: payload.email?.trim() || null,
        password: payload.password,
      }),
    onSuccess: async () => {
      message.success('用户已创建');
      createForm.resetFields();
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '创建用户失败');
    },
  });

  const editMutation = useMutation({
    mutationFn: ({ userId, values }: { userId: number; values: EditUserValues }) =>
      api.patch<User>(`/users/${userId}`, {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        is_active: values.is_active,
        ...(values.password?.trim() ? { password: values.password } : {}),
      }),
    onSuccess: async (updatedUser) => {
      message.success('用户信息已更新');
      editForm.resetFields();
      setEditingUser(null);
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      if (updatedUser.id === user.id) {
        queryClient.setQueryData(['session'], updatedUser);
        await queryClient.invalidateQueries({ queryKey: ['session'] });
      }
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '更新用户失败');
    },
  });

  if (!user.is_superadmin) {
    return <Result status="403" title="仅超级管理员可访问用户管理" />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <Space wrap>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建用户
          </Button>
        </Space>
      </Card>

      <Card className="page-card" title="用户列表">
        <Table<User>
          rowKey="id"
          loading={usersQuery.isLoading}
          dataSource={usersQuery.data ?? []}
          pagination={false}
          columns={[
            { title: '用户名', dataIndex: 'username' },
            {
              title: '邮箱',
              render: (_, record) => record.email || '-',
            },
            {
              title: '角色',
              render: (_, record) => (record.is_superadmin ? 'superadmin' : 'normal'),
            },
            {
              title: '启用',
              render: (_, record) => (record.is_active ? '已启用' : '已停用'),
            },
            {
              title: '操作',
              render: (_, record) => (
                <Button
                  onClick={() => {
                    editForm.setFieldsValue({
                      username: record.username,
                      email: record.email ?? undefined,
                      password: undefined,
                      is_active: record.is_active,
                    });
                    setEditingUser(record);
                  }}
                >
                  编辑
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建用户"
        footer={null}
        onCancel={() => setCreateOpen(false)}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical" onFinish={(values) => createMutation.mutate(values)}>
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
          <Space className="modal-actions">
            <Button type="primary" htmlType="submit" loading={createMutation.isPending}>
              创建
            </Button>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
          </Space>
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingUser)}
        title="编辑用户"
        footer={null}
        onCancel={() => setEditingUser(null)}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={(values) => {
            if (!editingUser) {
              return;
            }
            editMutation.mutate({ userId: editingUser.id, values });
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
          <Form.Item label="新密码" name="password" rules={[{ min: 8, message: '密码至少 8 位' }]}>
            <Input.Password placeholder="留空则不修改密码" />
          </Form.Item>
          <Form.Item label="启用" name="is_active" valuePropName="checked">
            <Switch disabled={editingUser?.id === user.id} />
          </Form.Item>
          <Space className="modal-actions">
            <Button type="primary" htmlType="submit" loading={editMutation.isPending}>
              保存
            </Button>
            <Button onClick={() => setEditingUser(null)}>取消</Button>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
