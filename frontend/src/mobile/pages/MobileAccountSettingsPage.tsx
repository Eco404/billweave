import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Select, Tag, Typography, message } from 'antd';

import { api, describeApiMessage } from '../../api/client';
import type { ApiMessageResponse, CurrentUser } from '../../api/types';
import { formatPermissionGroup } from '../../app/format';
import { getSupportedLocales, setLocale, useI18n } from '../../i18n';
import { UserPluginConfigurationSettings } from '../../components/UserPluginConfigurationSettings';
import { MobilePage } from '../components/MobilePage';

interface MobileAccountSettingsPageProps {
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

export function MobileAccountSettingsPage({ user }: MobileAccountSettingsPageProps) {
  const queryClient = useQueryClient();
  const [profileForm] = Form.useForm<AccountSettingsValues>();
  const [passwordForm] = Form.useForm<AccountSettingsValues>();
  const { t } = useI18n();
  const [refreshingStaticResources, setRefreshingStaticResources] = useState(false);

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

  const refreshStaticResources = async () => {
    setRefreshingStaticResources(true);

    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        await registration?.update();
      }

      if ('caches' in window) {
        const cacheNames = await window.caches.keys();
        await Promise.all(
          cacheNames
            .filter((cacheName) => cacheName.startsWith('billweave-pwa-'))
            .map((cacheName) => window.caches.delete(cacheName)),
        );
      }

      const refreshUrl = new URL(window.location.href);
      refreshUrl.searchParams.set('_bw_refresh', String(Date.now()));
      window.location.replace(refreshUrl.toString());
    } catch (error) {
      setRefreshingStaticResources(false);
      message.error(
        error instanceof Error ? error.message : t('ui.settings.refresh_static_resources_failed'),
      );
    }
  };

  return (
    <MobilePage title={t('ui.settings.title')} leftMode="back" backFallback="/mobile/ledgers">
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">{t('ui.settings.current_account')}</div>
          <Typography.Text>{user.username}</Typography.Text>
          {user.email ? <Typography.Text type="secondary">{user.email}</Typography.Text> : null}
          <div>
            <Tag color={user.permission_group === 'superadmin' ? 'gold' : user.permission_group === 'admin' ? 'blue' : 'default'}>
              {formatPermissionGroup(user.permission_group)}
            </Tag>
          </div>
        </section>

        <Form
          form={profileForm}
          layout="vertical"
          initialValues={{ username: user.username, email: user.email ?? undefined, locale: user.locale }}
          onFinish={(values) => profileMutation.mutate(values)}
          className="mobile-stack"
        >
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.settings.basic_info')}</div>
            <Form.Item
              label={t('ui.auth.username')}
              name="username"
              rules={[{ required: true, message: t('ui.validation.username_required') }]}
              style={{ marginBottom: 0 }}
            >
              <Input size="large" />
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
              style={{ marginBottom: 0 }}
            >
              <Input size="large" placeholder={t('ui.settings.email_optional')} />
            </Form.Item>
            <Form.Item label={t('ui.locale.label')} name="locale" style={{ marginBottom: 0 }}>
              <Select size="large" options={localeOptions} />
            </Form.Item>
            <Button type="primary" block loading={profileMutation.isPending} onClick={() => profileForm.submit()}>
              {t('ui.settings.save_profile')}
            </Button>
          </section>
        </Form>

        <Form form={passwordForm} layout="vertical" onFinish={(values) => passwordMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.settings.change_password')}</div>
            <Form.Item
              label={t('ui.settings.current_password')}
              name="current_password"
              rules={[{ required: true, message: t('ui.validation.current_password_required') }]}
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
            </Form.Item>
            <Form.Item
              label={t('ui.settings.new_password')}
              name="new_password"
              rules={[
                { required: true, message: t('ui.validation.new_password_required') },
                { min: 8, message: t('ui.validation.password_too_short', { min: 8 }) },
              ]}
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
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
              style={{ marginBottom: 0 }}
            >
              <Input.Password size="large" />
            </Form.Item>
            <Button type="primary" block loading={passwordMutation.isPending} onClick={() => passwordForm.submit()}>
              {t('ui.settings.save_password')}
            </Button>
          </section>
        </Form>

        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">{t('ui.settings.sessions')}</div>
          <Button block loading={logoutOtherSessionsMutation.isPending} onClick={() => logoutOtherSessionsMutation.mutate()}>
            {t('ui.settings.logout_other_sessions')}
          </Button>
        </section>

        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">{t('ui.settings.plugin_preferences')}</div>
          <UserPluginConfigurationSettings />
        </section>

        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">{t('ui.settings.static_resources')}</div>
          <Typography.Text type="secondary">
            {t('ui.settings.refresh_static_resources_description')}
          </Typography.Text>
          <Button
            block
            loading={refreshingStaticResources}
            onClick={() => void refreshStaticResources()}
          >
            {t('ui.settings.refresh_static_resources')}
          </Button>
        </section>
      </div>
    </MobilePage>
  );
}
