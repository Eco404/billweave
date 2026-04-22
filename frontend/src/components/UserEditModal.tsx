import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Select, Space, Switch, Table, Tag, message } from 'antd';

import { api } from '../api/client';
import { formatAccessRole, formatPermissionGroup } from '../app/format';
import type { PermissionGroup, User, UserManagedLedger } from '../api/types';
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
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
  }, [form, user]);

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
      message.success(t('ui.users.update_success'));
      onClose();
      form.resetFields();
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.users.update_failed'));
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
          label={t('ui.users.new_password')}
          name="password"
          rules={[{ min: 8, message: t('ui.validation.password_too_short', { min: 8 }) }]}
        >
          <Input.Password placeholder={t('ui.users.new_password_placeholder')} />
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
        <Form.Item label={t('ui.users.enabled')} name="is_active" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Space className="modal-actions">
          <Button type="primary" htmlType="submit" loading={editMutation.isPending}>
            {t('ui.common.save')}
          </Button>
          <Button onClick={onClose}>{t('ui.common.cancel')}</Button>
        </Space>
      </Form>

      <Card size="small" title={t('ui.users.managed_ledgers')}>
        <Table<UserManagedLedger>
          rowKey="ledger_id"
          size="small"
          loading={userLedgersQuery.isLoading}
          pagination={false}
          dataSource={userLedgersQuery.data ?? []}
          locale={{ emptyText: t('ui.users.no_managed_ledgers') }}
          columns={[
            {
              title: t('ui.users.ledger_name'),
              dataIndex: 'ledger_name',
            },
            {
              title: t('ui.common.currency'),
              dataIndex: 'currency',
            },
            {
              title: t('ui.users.ledger_access'),
              render: (_, record) => <Tag color="blue">{formatAccessRole(record.access_role)}</Tag>,
            },
            {
              title: t('ui.users.status'),
              render: (_, record) => <Tag color="gold">{record.is_owner ? t('ui.users.owner') : t('ui.users.shared')}</Tag>,
            },
          ]}
        />
      </Card>
    </div>
  );
}
