import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Collapse, Form, Input, InputNumber, Select, Spin, Switch, Typography, message } from 'antd';
import { useEffect, useMemo } from 'react';

import { api } from '../api/client';
import { useI18n } from '../i18n';


interface JSONSchemaProperty {
  type?: string | string[];
  title?: string;
  description?: string;
  enum?: Array<string | number>;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  format?: string;
  writeOnly?: boolean;
  default?: unknown;
  'x-advanced'?: boolean;
}

interface PluginConfiguration {
  plugin_id: string;
  scope: 'system' | 'user';
  schema: {
    properties?: Record<string, JSONSchemaProperty>;
    required?: string[];
  };
  values: Record<string, unknown>;
}

interface PluginConfigurationEditorProps {
  pluginId: string;
  scope: 'system' | 'user';
  onSaved?: () => void;
}

export function PluginConfigurationEditor({ pluginId, scope, onSaved }: PluginConfigurationEditorProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const prefix = scope === 'system' ? `/system/plugins/${pluginId}` : `/plugins/${pluginId}`;
  const queryKey = ['plugin-configuration', scope, pluginId] as const;
  const configurationQuery = useQuery({
    queryKey,
    queryFn: () => api.get<PluginConfiguration>(`${prefix}/config`),
  });
  const saveMutation = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      api.put<PluginConfiguration>(`${prefix}/config`, { values }),
    onSuccess: async (result) => {
      form.setFieldsValue(result.values);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        scope === 'system'
          ? queryClient.invalidateQueries({ queryKey: ['system-capabilities'] })
          : Promise.resolve(),
      ]);
      message.success(t('ui.system.config_saved'));
      onSaved?.();
    },
    onError: (error: Error) => message.error(error.message),
  });

  useEffect(() => {
    if (configurationQuery.data) {
      form.setFieldsValue(configurationQuery.data.values);
    }
  }, [configurationQuery.data, form]);

  const fields = useMemo(
    () => Object.entries(configurationQuery.data?.schema.properties ?? {}),
    [configurationQuery.data?.schema.properties],
  );
  const required = new Set(configurationQuery.data?.schema.required ?? []);
  const basicFields = fields.filter(([, definition]) => !definition['x-advanced']);
  const advancedFields = fields.filter(([, definition]) => definition['x-advanced']);

  if (configurationQuery.isLoading) {
    return <Spin />;
  }
  if (configurationQuery.isError || !configurationQuery.data) {
    return <Alert type="error" message={t('ui.system.config_load_failed')} />;
  }

  const renderFields = (items: typeof fields) => (
    <div className="responsive-form-grid">
      {items.map(([name, definition]) => (
        <Form.Item
          key={name}
          name={name}
          label={definition.title ?? name}
          valuePropName={definition.type === 'boolean' ? 'checked' : 'value'}
          rules={required.has(name) ? [{ required: true }] : undefined}
          extra={definition.description}
        >
          {renderInput(definition)}
        </Form.Item>
      ))}
    </div>
  );

  return (
    <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
      {basicFields.length ? renderFields(basicFields) : <Typography.Text type="secondary">{t('ui.system.config_empty')}</Typography.Text>}
      {advancedFields.length ? (
        <Collapse
          ghost
          items={[{ key: 'advanced', label: t('ui.model.advanced'), children: renderFields(advancedFields) }]}
        />
      ) : null}
      <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
        {t('ui.common.save')}
      </Button>
    </Form>
  );
}

function renderInput(definition: JSONSchemaProperty) {
  if (definition.enum) {
    return <Select options={definition.enum.map((value) => ({ value, label: String(value) }))} />;
  }
  if (definition.type === 'boolean') {
    return <Switch />;
  }
  if (definition.type === 'integer' || definition.type === 'number') {
    return (
      <InputNumber
        min={definition.minimum}
        max={definition.maximum}
        precision={definition.type === 'integer' ? 0 : undefined}
        style={{ width: '100%' }}
      />
    );
  }
  if (definition.format === 'textarea') {
    return <Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={definition.maxLength} />;
  }
  return definition.writeOnly ? (
    <Input.Password minLength={definition.minLength} maxLength={definition.maxLength} />
  ) : (
    <Input minLength={definition.minLength} maxLength={definition.maxLength} />
  );
}
