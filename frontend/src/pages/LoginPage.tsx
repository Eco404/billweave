import { useState } from 'react';
import { Button, Card, Checkbox, Form, Input, Typography, message } from 'antd';

import { api } from '../api/client';
import { PublicLocaleSwitch } from '../components/PublicLocaleSwitch';
import type { CurrentUser } from '../api/types';
import { useI18n } from '../i18n';

interface LoginPageProps {
  onDone: () => Promise<void>;
}

interface LoginValues {
  username: string;
  password: string;
  remember_me: boolean;
}

export function LoginPage({ onDone }: LoginPageProps) {
  const [form] = Form.useForm<LoginValues>();
  const [submitting, setSubmitting] = useState(false);
  const { t } = useI18n();

  return (
    <div className="center-screen">
      <Card className="page-card" style={{ width: 420 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 24,
          }}
        >
          <Typography.Title level={2} style={{ margin: 0 }}>
            {t('ui.auth.login_title')}
          </Typography.Title>
          <PublicLocaleSwitch />
        </div>
        <Form<LoginValues>
          form={form}
          layout="vertical"
          initialValues={{ remember_me: true }}
          onFinish={async (values) => {
            if (submitting) {
              return;
            }
            setSubmitting(true);
            try {
              await api.post<CurrentUser>('/auth/login', values);
              message.success({ content: t('ui.auth.success'), key: 'login-success' });
              await onDone();
            } catch (error) {
              message.error(error instanceof Error ? error.message : t('error.auth.invalid_credentials'));
            } finally {
              setSubmitting(false);
            }
          }}
        >
          <Form.Item
            label={t('ui.auth.username')}
            name="username"
            rules={[{ required: true, message: t('ui.validation.username_required') }]}
          >
            <Input onPressEnter={() => form.submit()} />
          </Form.Item>
          <Form.Item
            label={t('ui.auth.password')}
            name="password"
            rules={[{ required: true, message: t('ui.validation.password_required') }]}
          >
            <Input.Password onPressEnter={() => form.submit()} />
          </Form.Item>
          <Form.Item name="remember_me" valuePropName="checked" style={{ marginTop: -4 }}>
            <Checkbox>{t('ui.auth.remember_me')}</Checkbox>
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            {t('ui.auth.submit')}
          </Button>
        </Form>
      </Card>
    </div>
  );
}
