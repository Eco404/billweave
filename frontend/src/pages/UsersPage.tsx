import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Result,
  Select,
  Table,
  Tag,
  message,
} from 'antd';

import { api } from '../api/client';
import { formatPermissionGroup } from '../app/format';
import { UserEditModal } from '../components/UserEditModal';
import type { CurrentUser, PermissionGroup, User } from '../api/types';

interface UsersPageProps {
  user: CurrentUser;
}

interface CreateUserValues {
  username: string;
  email?: string;
  password: string;
  permission_group?: PermissionGroup;
}

function permissionGroupColor(permissionGroup: PermissionGroup) {
  if (permissionGroup === 'superadmin') {
    return 'gold';
  }
  if (permissionGroup === 'admin') {
    return 'blue';
  }
  return 'default';
}

export function UsersPage({ user }: UsersPageProps) {
  const queryClient = useQueryClient();
  const [createForm] = Form.useForm<CreateUserValues>();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);

  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';
  const canAssignAdmin = user.permission_group === 'superadmin';

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<User[]>('/users'),
    enabled: canManageUsers,
  });

  useEffect(() => {
    if (!createOpen) {
      createForm.resetFields();
    }
  }, [createForm, createOpen]);

  const createMutation = useMutation({
    mutationFn: (values: CreateUserValues) =>
      api.post<User>('/users', {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        password: values.password,
        permission_group: canAssignAdmin ? values.permission_group ?? 'user' : 'user',
      }),
    onSuccess: async () => {
      message.success('用户已创建');
      setCreateOpen(false);
      createForm.resetFields();
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '创建用户失败');
    },
  });

  if (!canManageUsers) {
    return <Result status="403" title="仅 superadmin 或 admin 可以访问用户管理" />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建用户
          </Button>
        </div>
      </Card>

      <Card className="page-card" title="用户列表">
        <Table<User>
          rowKey="id"
          loading={usersQuery.isLoading}
          dataSource={usersQuery.data ?? []}
          pagination={false}
          columns={[
            {
              title: '用户名',
              dataIndex: 'username',
            },
            {
              title: '邮箱',
              render: (_, record) => record.email || '-',
            },
            {
              title: '权限组',
              render: (_, record) => (
                <Tag color={permissionGroupColor(record.permission_group)}>
                  {formatPermissionGroup(record.permission_group)}
                </Tag>
              ),
            },
            {
              title: '状态',
              render: (_, record) => (record.is_active ? '已启用' : '已停用'),
            },
            {
              title: '操作',
              render: (_, record) => <Button onClick={() => setEditingUser(record)}>编辑</Button>,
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
        <Form
          form={createForm}
          layout="vertical"
          initialValues={{ permission_group: 'user' as PermissionGroup }}
          onFinish={(values) => createMutation.mutate(values)}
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
          <div className="modal-actions">
            <Button type="primary" htmlType="submit" loading={createMutation.isPending}>
              创建
            </Button>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingUser)}
        title="编辑用户"
        footer={null}
        onCancel={() => setEditingUser(null)}
        wrapClassName="billweave-modal"
        destroyOnHidden
        width={820}
      >
        <UserEditModal user={editingUser} canAssignAdmin={canAssignAdmin} onClose={() => setEditingUser(null)} />
      </Modal>
    </div>
  );
}
