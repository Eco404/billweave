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
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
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
      message.success(t('ui.users.create_success'));
      setCreateOpen(false);
      createForm.resetFields();
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.users.create_failed'));
    },
  });

  if (!canManageUsers) {
    return <Result status="403" title={t('ui.users.forbidden')} />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            {t('ui.users.create')}
          </Button>
        </div>
      </Card>

      <Card className="page-card" title={t('ui.users.list_title')}>
        <Table<User>
          rowKey="id"
          loading={usersQuery.isLoading}
          dataSource={usersQuery.data ?? []}
          pagination={false}
          columns={[
            {
              title: t('ui.users.username'),
              dataIndex: 'username',
            },
            {
              title: t('ui.users.email'),
              render: (_, record) => record.email || t('ui.common.none'),
            },
            {
              title: t('ui.users.permission_group'),
              render: (_, record) => (
                <Tag color={permissionGroupColor(record.permission_group)}>
                  {formatPermissionGroup(record.permission_group)}
                </Tag>
              ),
            },
            {
              title: t('ui.users.status'),
              render: (_, record) => (record.is_active ? t('ui.common.status_active') : t('ui.common.status_inactive')),
            },
            {
              title: t('ui.users.actions'),
              render: (_, record) => <Button onClick={() => setEditingUser(record)}>{t('ui.common.edit')}</Button>,
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title={t('ui.users.create_title')}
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
          <Form.Item
            label={t('ui.users.username')}
            name="username"
            rules={[{ required: true, message: t('ui.validation.username_required') }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            label={t('ui.users.email')}
            name="email"
            rules={[
              {
                validator: async (_, value) => {
                  if (!value) {
                    return;
                  }
                  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
                    throw new Error(t('ui.validation.email_invalid'));
                  }
                },
              },
            ]}
          >
            <Input placeholder={t('ui.settings.email_optional')} />
          </Form.Item>
          <Form.Item
            label={t('ui.auth.password')}
            name="password"
            rules={[
              { required: true, message: t('ui.validation.password_required') },
              { min: 8, message: t('ui.validation.password_too_short', { min: 8 }) },
            ]}
          >
            <Input.Password />
          </Form.Item>
          {canAssignAdmin ? (
            <Form.Item
              label={t('ui.users.permission_group')}
              name="permission_group"
              rules={[{ required: true, message: t('ui.users.permission_group_required') }]}
            >
              <Select
                options={[
                  { value: 'admin', label: formatPermissionGroup('admin') },
                  { value: 'user', label: formatPermissionGroup('user') },
                ]}
              />
            </Form.Item>
          ) : null}
          <div className="modal-actions">
            <Button type="primary" htmlType="submit" loading={createMutation.isPending}>
              {t('ui.common.create')}
            </Button>
            <Button onClick={() => setCreateOpen(false)}>{t('ui.common.cancel')}</Button>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingUser)}
        title={t('ui.users.edit_title')}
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
