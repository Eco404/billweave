import { Button, Card, Form, Input, Space, Typography, message } from 'antd';

import { api } from '../api/client';
import { PublicLocaleSwitch } from '../components/PublicLocaleSwitch';
import type { CurrentUser } from '../api/types';
import { useI18n } from '../i18n';

interface SetupPageProps {
  onDone: () => Promise<void>;
}

interface SetupFormValues {
  username: string;
  email?: string;
  password: string;
}

export function SetupPage({ onDone }: SetupPageProps) {
  const [form] = Form.useForm<SetupFormValues>();
  const { t } = useI18n();

  return (
    <div className="center-screen">
      <Card className="page-card" style={{ width: 440 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 12,
          }}
        >
          <Typography.Title level={2} style={{ margin: 0 }}>
            {t('ui.setup.title')}
          </Typography.Title>
          <PublicLocaleSwitch />
        </div>
        <Typography.Paragraph type="secondary">{t('ui.setup.description')}</Typography.Paragraph>
        <Form
          layout="vertical"
          form={form}
          onFinish={async (values) => {
            try {
              await api.post<CurrentUser>('/setup/initialize', {
                username: values.username.trim(),
                email: values.email?.trim() || null,
                password: values.password,
              });
              message.success(t('ui.setup.success'));
              await onDone();
            } catch (error) {
              message.error(error instanceof Error ? error.message : t('error.setup.already_initialized'));
            }
          }}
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
          <Space style={{ width: '100%', marginTop: 8 }}>
            <Button type="primary" htmlType="submit" block>
              {t('ui.setup.submit')}
            </Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
