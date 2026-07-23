import { useMemo } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Select, Space, Tag, Typography, message } from 'antd';

import { api, describeApiMessage } from '../api/client';
import type { ApiMessageResponse, CurrentUser } from '../api/types';
import { formatPermissionGroup } from '../app/format';
import { getSupportedLocales, setLocale, useI18n } from '../i18n';
import { UserPluginConfigurationSettings } from '../components/UserPluginConfigurationSettings';

interface AccountSettingsPageProps {
  user: CurrentUser;
}

interface AccountSettingsValues {
  username: string;
  email?: string;
  locale: CurrentUser['locale'];
  current_password?: string;
  new_password?: string;
  confirm_new_password?: string;
}

export function AccountSettingsPage({ user }: AccountSettingsPageProps) {
  const queryClient = useQueryClient();
  const [profileForm] = Form.useForm<AccountSettingsValues>();
  const [passwordForm] = Form.useForm<AccountSettingsValues>();
  const { t } = useI18n();

  const localeOptions = useMemo(
    () =>
      getSupportedLocales().map((locale) => ({
        value: locale,
        label: locale === 'zh-CN' ? t('ui.locale.zh_cn') : t('ui.locale.en_us'),
      })),
    [t],
  );

  const profileMutation = useMutation({
    mutationFn: (values: AccountSettingsValues) =>
      api.patch<CurrentUser>('/auth/me', {
        username: values.username.trim(),
        email: values.email?.trim() || null,
        locale: values.locale,
      }),
    onSuccess: async (updatedUser) => {
      setLocale(updatedUser.locale);
      message.success(t('ui.settings.profile_updated'));
      queryClient.setQueryData(['session'], updatedUser);
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      await queryClient.invalidateQueries({ queryKey: ['user-options'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.settings.profile_update_failed'));
    },
  });

  const passwordMutation = useMutation({
    mutationFn: (values: AccountSettingsValues) =>
      api.patch<CurrentUser>('/auth/me', {
        current_password: values.current_password,
        new_password: values.new_password,
      }),
    onSuccess: async (updatedUser) => {
      message.success(t('ui.settings.password_updated'));
      passwordForm.resetFields();
      queryClient.setQueryData(['session'], updatedUser);
      await queryClient.invalidateQueries({ queryKey: ['session'] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.settings.password_update_failed'));
    },
  });

  const logoutOtherSessionsMutation = useMutation({
    mutationFn: () => api.post<ApiMessageResponse>('/auth/logout-other-sessions'),
    onSuccess: (result) => {
      message.success(describeApiMessage(result.message));
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.settings.logout_other_sessions_failed'));
    },
  });

  return (
    <div className="stack">
      <Card className="page-card" title={t('ui.settings.title')}>
        <Space direction="vertical" size={8}>
          <Typography.Text>{t('ui.settings.current_account')}</Typography.Text>
          <Typography.Text strong>{user.username}</Typography.Text>
          {user.email ? <Typography.Text type="secondary">{user.email}</Typography.Text> : null}
          <div>
            <Tag color={user.permission_group === 'superadmin' ? 'gold' : user.permission_group === 'admin' ? 'blue' : 'default'}>
              {formatPermissionGroup(user.permission_group)}
            </Tag>
          </div>
        </Space>
      </Card>

      <Card className="page-card" title={t('ui.settings.basic_info')}>
        <Form
          form={profileForm}
          layout="vertical"
          initialValues={{ username: user.username, email: user.email ?? undefined, locale: user.locale }}
          onFinish={(values) => profileMutation.mutate(values)}
        >
          <Form.Item
            label={t('ui.auth.username')}
            name="username"
            rules={[{ required: true, message: t('ui.validation.username_required') }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            label={t('ui.settings.email')}
            name="email"
            rules={[
              {
                validator: async (_, value) => {
                  if (!value) {
                    return;
                  }
                  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
                  if (!valid) {
                    throw new Error(t('ui.validation.email_invalid'));
                  }
                },
              },
            ]}
          >
            <Input placeholder={t('ui.settings.email_optional')} />
          </Form.Item>
          <Form.Item label={t('ui.locale.label')} name="locale">
            <Select options={localeOptions} />
          </Form.Item>
          <Space className="modal-actions">
            <Button type="primary" htmlType="submit" loading={profileMutation.isPending}>
              {t('ui.settings.save_profile')}
            </Button>
          </Space>
        </Form>
      </Card>

      <Card className="page-card" title={t('ui.settings.change_password')}>
        <Form form={passwordForm} layout="vertical" onFinish={(values) => passwordMutation.mutate(values)}>
          <Form.Item
            label={t('ui.settings.current_password')}
            name="current_password"
            rules={[{ required: true, message: t('ui.validation.current_password_required') }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            label={t('ui.settings.new_password')}
            name="new_password"
            rules={[
              { required: true, message: t('ui.validation.new_password_required') },
              { min: 8, message: t('ui.validation.password_too_short', { min: 8 }) },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            label={t('ui.settings.confirm_new_password')}
            name="confirm_new_password"
            dependencies={['new_password']}
            rules={[
              { required: true, message: t('ui.validation.confirm_password_required') },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('new_password') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error(t('ui.validation.password_mismatch')));
                },
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Space className="modal-actions">
            <Button type="primary" htmlType="submit" loading={passwordMutation.isPending}>
              {t('ui.settings.save_password')}
            </Button>
          </Space>
        </Form>
      </Card>

      <Card className="page-card" title={t('ui.settings.sessions')}>
        <Space className="modal-actions">
          <Button loading={logoutOtherSessionsMutation.isPending} onClick={() => logoutOtherSessionsMutation.mutate()}>
            {t('ui.settings.logout_other_sessions')}
          </Button>
        </Space>
      </Card>

      <Card className="page-card" title={t('ui.settings.plugin_preferences')}>
        <UserPluginConfigurationSettings />
      </Card>
    </div>
  );
}
