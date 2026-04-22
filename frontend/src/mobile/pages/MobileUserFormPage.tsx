import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Input, Select, Switch, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import { formatPermissionGroup } from '../../app/format';
import type { CurrentUser, PermissionGroup, User, UserManagedLedger } from '../../api/types';
import { useI18n } from '../../i18n';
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
  const { t } = useI18n();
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
      message.success(isEditing ? t('ui.users.update_success') : t('ui.users.create_success'));
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
      await queryClient.invalidateQueries({ queryKey: ['permission-groups'] });
      goBackAfterSave();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : isEditing ? t('ui.users.update_failed') : t('ui.users.create_failed'));
    },
  });

  return (
    <MobilePage
      title={isEditing ? t('ui.users.edit_title') : t('ui.users.create_title')}
      leftMode="back"
      backFallback="/mobile/users"
      stickyFooter={
        canManageUsers ? (
          <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
            {isEditing ? t('ui.mobile_user_form.save_action') : t('ui.users.create')}
          </Button>
        ) : null
      }
    >
      {!canManageUsers ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message={t('ui.mobile_user_form.forbidden')} />
        </section>
      ) : userQuery.isLoading ? (
        <section className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_user_form.loading')}</Typography.Text>
        </section>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.mobile_user_form.info_title')}</div>
            <Form.Item
              label={t('ui.users.username')}
              name="username"
              rules={[{ required: true, message: t('ui.validation.username_required') }]}
              style={{ marginBottom: 0 }}
            >
              <Input size="large" />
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
              style={{ marginBottom: 0 }}
            >
              <Input size="large" placeholder={t('ui.settings.email_optional')} />
            </Form.Item>
            <Form.Item
              label={isEditing ? t('ui.users.new_password') : t('ui.auth.password')}
              name="password"
              rules={
                isEditing
                  ? [{ min: 8, message: t('ui.validation.password_too_short', { min: 8 }) }]
                  : [
                      { required: true, message: t('ui.validation.password_required') },
                      { min: 8, message: t('ui.validation.password_too_short', { min: 8 }) },
                    ]
              }
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" placeholder={isEditing ? t('ui.users.new_password_placeholder') : undefined} />
            </Form.Item>
            {canAssignAdmin ? (
              <Form.Item
                label={t('ui.users.permission_group')}
                name="permission_group"
                rules={[{ required: true, message: t('ui.users.permission_group_required') }]}
                style={{ marginBottom: 0 }}
              >
                <Select
                  options={[
                    { value: 'admin', label: formatPermissionGroup('admin') },
                    { value: 'user', label: formatPermissionGroup('user') },
                  ]}
                />
              </Form.Item>
            ) : null}
            {isEditing ? (
              <Form.Item label={t('ui.users.enabled')} name="is_active" valuePropName="checked" style={{ marginBottom: 0 }}>
                <Switch />
              </Form.Item>
            ) : null}
          </section>

          {isEditing ? (
            <section className="mobile-surface-card mobile-panel mobile-stack compact">
              <div className="mobile-card-title">{t('ui.users.managed_ledgers')}</div>
              {userLedgersQuery.isLoading ? (
                <Typography.Text type="secondary">{t('ui.mobile_user_form.ledger_loading')}</Typography.Text>
              ) : (userLedgersQuery.data ?? []).length === 0 ? (
                <Empty description={t('ui.users.no_managed_ledgers')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <div className="mobile-stack compact">
                  {(userLedgersQuery.data ?? []).map((ledger) => (
                    <div key={ledger.ledger_id} className="mobile-surface-card mobile-subcard">
                      <div className="mobile-simple-row">
                        <div className="mobile-simple-row-main">
                          <div className="mobile-simple-row-title">{ledger.ledger_name}</div>
                          <div className="mobile-simple-row-caption">{ledger.currency}</div>
                        </div>
                        <Tag color="gold">{t('ui.users.owner')}</Tag>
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
