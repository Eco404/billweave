import {
  ApiOutlined,
  DeleteOutlined,
  EditOutlined,
  ExperimentOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  AutoComplete,
  Button,
  Card,
  Checkbox,
  Collapse,
  Empty,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useMemo, useState } from 'react';

import { api } from '../api/client';
import type {
  ModelCatalog,
  ModelPluginGrant,
  ModelProfile,
  ModelProviderBundle,
  PermissionGroup,
  RuntimeCapabilityProvider,
  UserOption,
} from '../api/types';
import {
  type ModelConnectionPayload,
  type ModelGrantPayload,
  type ModelProfilePayload,
  useModelProviderManagement,
} from '../app/modelProviders';
import { formatPermissionGroup } from '../app/format';
import { useRuntimeCapabilities } from '../app/pluginCapabilities';
import { useI18n } from '../i18n';


interface ModelProviderManagerProps {
  shared: boolean;
  compact?: boolean;
}

interface ProfileEditorState {
  connectionId: number;
  profile: ModelProfile | null;
}

const profileDefaults = {
  max_concurrency: 1,
  queue_timeout_seconds: 120,
  connect_timeout_seconds: 20,
  read_timeout_seconds: 120,
  connect_retries: 2,
  http_retries: 2,
  read_timeout_retries: 0,
  is_enabled: true,
  vision: 'unknown',
  tools: 'unknown',
  json_schema: 'unknown',
  default_parameters_json: '{\n  "temperature": 0\n}',
  extra_body_json: '{}',
};

function parseJsonObject(value: string | undefined, fieldName: string) {
  try {
    const parsed = JSON.parse(value || '{}');
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
      throw new Error();
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(`${fieldName} 必须是 JSON 对象`);
  }
}

function flattenPluginOptions(providers: RuntimeCapabilityProvider[]) {
  const unique = new Map(providers.map((provider) => [provider.plugin_id, provider]));
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function ModelProviderManager({ shared, compact = false }: ModelProviderManagerProps) {
  const { t } = useI18n();
  const management = useModelProviderManagement(shared);
  const capabilitiesQuery = useRuntimeCapabilities();
  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
    enabled: shared,
  });
  const [connectionForm] = Form.useForm();
  const [profileForm] = Form.useForm();
  const [grantForm] = Form.useForm();
  const [connectionEditor, setConnectionEditor] = useState<ModelProviderBundle | 'new' | null>(null);
  const [profileEditor, setProfileEditor] = useState<ProfileEditorState | null>(null);
  const [grantProfile, setGrantProfile] = useState<ModelProfile | null>(null);
  const [grantEditor, setGrantEditor] = useState<ModelPluginGrant | 'new' | null>(null);
  const [catalogs, setCatalogs] = useState<Record<number, ModelCatalog>>({});

  const pluginOptions = useMemo(
    () => flattenPluginOptions((capabilitiesQuery.data?.capabilities ?? []).flatMap((item) => item.providers)),
    [capabilitiesQuery.data],
  );
  const grantsQuery = useQuery({
    queryKey: ['model-profile-grants', shared, grantProfile?.id],
    queryFn: () => management.getGrants(grantProfile!.id),
    enabled: grantProfile != null,
  });

  const openConnectionEditor = (bundle: ModelProviderBundle | 'new') => {
    setConnectionEditor(bundle);
    const connection = bundle === 'new' ? null : bundle.connection;
    connectionForm.setFieldsValue(
      connection
        ? {
            ...connection,
            api_key: '',
            custom_headers_json: '{}',
          }
        : {
            name: '',
            base_url: 'https://api.openai.com/v1',
            api_key: '',
            models_path: '/models',
            chat_completions_path: '/chat/completions',
            verify_tls: true,
            allow_private_network: false,
            allow_insecure_http: false,
            is_enabled: true,
            custom_headers_json: '{}',
          },
    );
  };

  const openProfileEditor = (connectionId: number, profile: ModelProfile | null) => {
    setProfileEditor({ connectionId, profile });
    profileForm.setFieldsValue(
      profile
        ? {
            ...profile,
            vision: profile.capability_overrides.vision ?? 'unknown',
            tools: profile.capability_overrides.tools ?? 'unknown',
            json_schema: profile.capability_overrides.json_schema ?? 'unknown',
            default_parameters_json: JSON.stringify(profile.default_parameters, null, 2),
            extra_body_json: JSON.stringify(profile.extra_body, null, 2),
          }
        : profileDefaults,
    );
  };

  const saveConnection = async () => {
    const values = await connectionForm.validateFields();
    let customHeaders: Record<string, string> = {};
    try {
      customHeaders = parseJsonObject(values.custom_headers_json, t('ui.model.custom_headers')) as Record<string, string>;
    } catch (error) {
      connectionForm.setFields([{ name: 'custom_headers_json', errors: [(error as Error).message] }]);
      return;
    }
    const payload: ModelConnectionPayload = {
      name: values.name,
      base_url: values.base_url,
      api_key: values.api_key || null,
      api_key_env_var: shared ? values.api_key_env_var || null : null,
      custom_headers: customHeaders,
      models_path: values.models_path,
      chat_completions_path: values.chat_completions_path,
      allow_private_network: shared && Boolean(values.allow_private_network),
      allow_insecure_http: shared && Boolean(values.allow_insecure_http),
      verify_tls: Boolean(values.verify_tls),
      is_enabled: Boolean(values.is_enabled),
    };
    if (connectionEditor === 'new') {
      await management.createConnectionMutation.mutateAsync(payload);
    } else if (connectionEditor) {
      await management.updateConnectionMutation.mutateAsync({ id: connectionEditor.connection.id, payload });
    }
    setConnectionEditor(null);
  };

  const saveProfile = async () => {
    if (!profileEditor) return;
    const values = await profileForm.validateFields();
    let defaultParameters: Record<string, unknown>;
    let extraBody: Record<string, unknown>;
    try {
      defaultParameters = parseJsonObject(values.default_parameters_json, t('ui.model.default_parameters'));
      extraBody = parseJsonObject(values.extra_body_json, t('ui.model.extra_body'));
    } catch (error) {
      const message = (error as Error).message;
      profileForm.setFields([
        { name: 'default_parameters_json', errors: [message] },
        { name: 'extra_body_json', errors: [message] },
      ]);
      return;
    }
    const payload = {
      name: values.name,
      model_id: values.model_id,
      capability_overrides: {
        vision: values.vision,
        tools: values.tools,
        json_schema: values.json_schema,
      },
      default_parameters: defaultParameters,
      extra_body: extraBody,
      input_price_per_million: values.input_price_per_million ?? null,
      cached_input_price_per_million: values.cached_input_price_per_million ?? null,
      output_price_per_million: values.output_price_per_million ?? null,
      max_concurrency: values.max_concurrency,
      requests_per_minute: values.requests_per_minute ?? null,
      queue_timeout_seconds: values.queue_timeout_seconds,
      connect_timeout_seconds: values.connect_timeout_seconds,
      read_timeout_seconds: values.read_timeout_seconds,
      connect_retries: values.connect_retries,
      http_retries: values.http_retries,
      read_timeout_retries: values.read_timeout_retries,
      daily_operation_limit: values.daily_operation_limit ?? null,
      daily_request_limit: values.daily_request_limit ?? null,
      daily_token_limit: values.daily_token_limit ?? null,
      daily_cost_limit: values.daily_cost_limit ?? null,
      privacy_notice_enabled: values.privacy_notice_enabled ?? null,
      privacy_notice: values.privacy_notice || null,
      is_enabled: profileEditor.profile?.is_enabled ?? true,
    } as ModelProfilePayload;
    if (profileEditor.profile) {
      await management.updateProfileMutation.mutateAsync({ profileId: profileEditor.profile.id, payload });
    } else {
      await management.createProfileMutation.mutateAsync({ connectionId: profileEditor.connectionId, payload });
    }
    setProfileEditor(null);
  };

  const openGrantManager = (profile: ModelProfile) => {
    setGrantProfile(profile);
    setGrantEditor(null);
  };

  const openGrantEditor = (grant?: ModelPluginGrant) => {
    grantForm.resetFields();
    grantForm.setFieldsValue(
      grant ?? {
        plugin_id: pluginOptions.find(
          (plugin) => !(grantsQuery.data ?? []).some((item) => item.plugin_id === plugin.plugin_id),
        )?.plugin_id,
        permission_groups: shared ? ['user'] : [],
        allowed_user_ids: [],
        denied_user_ids: [],
        is_default: false,
      },
    );
    setGrantEditor(grant ?? 'new');
  };

  const saveGrant = async () => {
    if (!grantProfile || !grantEditor) return;
    const values = await grantForm.validateFields();
    const payload: ModelGrantPayload = {
      plugin_id: values.plugin_id,
      permission_groups: shared ? values.permission_groups ?? [] : [],
      allowed_user_ids: shared ? values.allowed_user_ids ?? [] : [],
      denied_user_ids: shared ? values.denied_user_ids ?? [] : [],
      is_default: Boolean(values.is_default),
      daily_operation_limit: values.daily_operation_limit ?? null,
      daily_request_limit: values.daily_request_limit ?? null,
      daily_token_limit: values.daily_token_limit ?? null,
      daily_cost_limit: values.daily_cost_limit ?? null,
      per_user_daily_operation_limit: values.per_user_daily_operation_limit ?? null,
      per_user_daily_request_limit: values.per_user_daily_request_limit ?? null,
      per_user_daily_token_limit: values.per_user_daily_token_limit ?? null,
      per_user_daily_cost_limit: values.per_user_daily_cost_limit ?? null,
    };
    await management.upsertGrantMutation.mutateAsync({ profileId: grantProfile.id, payload });
    await grantsQuery.refetch();
    setGrantEditor(null);
  };

  if (management.providersQuery.isLoading) {
    return <Spin />;
  }

  const bundles = management.providersQuery.data ?? [];
  return (
    <div className={compact ? 'mobile-stack' : 'stack'}>
      <div className="section-heading-row">
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>{shared ? t('ui.model.shared_title') : t('ui.model.personal_title')}</Typography.Title>
          <Typography.Text type="secondary">{shared ? t('ui.model.shared_hint') : t('ui.model.personal_hint')}</Typography.Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openConnectionEditor('new')}>
          {t('ui.model.add_provider')}
        </Button>
      </div>

      {connectionEditor ? (
        <Card size="small" title={connectionEditor === 'new' ? t('ui.model.add_provider') : t('ui.model.edit_provider')}>
          <Form form={connectionForm} layout="vertical">
            <div className="responsive-form-grid">
              <Form.Item name="name" label={t('ui.model.provider_name')} rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="base_url" label="Base URL" rules={[{ required: true }]}><Input inputMode="url" /></Form.Item>
              <Form.Item name="api_key" label="API Key"><Input.Password placeholder={connectionEditor === 'new' ? '' : t('ui.model.secret_unchanged')} /></Form.Item>
              {shared ? <Form.Item name="api_key_env_var" label={t('ui.model.environment_key')}><Input placeholder="BILLWEAVE_MODEL_KEY_MAIN" /></Form.Item> : null}
            </div>
            <Collapse ghost items={[{
              key: 'advanced',
              label: t('ui.model.advanced'),
              children: (
                <>
                  <div className="responsive-form-grid">
                    <Form.Item name="models_path" label={t('ui.model.models_path')}><Input /></Form.Item>
                    <Form.Item name="chat_completions_path" label={t('ui.model.chat_path')}><Input /></Form.Item>
                  </div>
                  <Form.Item name="custom_headers_json" label={t('ui.model.custom_headers')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>
                  <Space size="large" wrap>
                    <Form.Item name="verify_tls" valuePropName="checked"><Checkbox>{t('ui.model.verify_tls')}</Checkbox></Form.Item>
                    {shared ? <Form.Item name="allow_private_network" valuePropName="checked"><Checkbox>{t('ui.model.allow_private')}</Checkbox></Form.Item> : null}
                    {shared ? <Form.Item name="allow_insecure_http" valuePropName="checked"><Checkbox>{t('ui.model.allow_http')}</Checkbox></Form.Item> : null}
                    <Form.Item name="is_enabled" valuePropName="checked"><Checkbox>{t('ui.common.status_active')}</Checkbox></Form.Item>
                  </Space>
                </>
              ),
            }]} />
            <Space className="model-editor-actions">
              <Button type="primary" loading={management.createConnectionMutation.isPending || management.updateConnectionMutation.isPending} onClick={saveConnection}>{t('ui.common.save')}</Button>
              <Button onClick={() => setConnectionEditor(null)}>{t('ui.common.cancel')}</Button>
            </Space>
          </Form>
        </Card>
      ) : null}

      {bundles.length === 0 ? <Empty description={t('ui.model.empty')} /> : bundles.map((bundle) => (
        <Card
          key={bundle.connection.id}
          className="model-provider-card"
          title={<Space wrap><ApiOutlined /><span>{bundle.connection.name}</span>{bundle.connection.is_enabled ? <Tag color="green">{t('ui.common.status_active')}</Tag> : <Tag>{t('ui.common.status_inactive')}</Tag>}</Space>}
          extra={<Space wrap>
            <Button icon={<ReloadOutlined />} loading={management.fetchModelsMutation.isPending && management.fetchModelsMutation.variables === bundle.connection.id} onClick={() => {
              management.fetchModelsMutation.mutate(bundle.connection.id, {
                onSuccess: (catalog) => setCatalogs((current) => ({ ...current, [bundle.connection.id]: catalog })),
              });
            }}>{t('ui.model.fetch_models')}</Button>
            <Button icon={<EditOutlined />} onClick={() => openConnectionEditor(bundle)}>{t('ui.common.edit')}</Button>
            <Popconfirm title={t('ui.model.delete_provider_confirm')} onConfirm={() => management.deleteConnectionMutation.mutate(bundle.connection.id)}>
              <Button danger icon={<DeleteOutlined />}>{t('ui.common.delete')}</Button>
            </Popconfirm>
          </Space>}
        >
          <div className="model-provider-meta">
            <Typography.Text type="secondary" ellipsis>{bundle.connection.base_url}</Typography.Text>
            <Typography.Text type="secondary">{bundle.connection.has_api_key ? t('ui.model.secret_configured') : t('ui.model.secret_missing')}</Typography.Text>
          </div>
          <div className="section-heading-row compact">
            <Typography.Text strong>{t('ui.model.models')}</Typography.Text>
            <Button size="small" icon={<PlusOutlined />} onClick={() => openProfileEditor(bundle.connection.id, null)}>{t('ui.model.add_model')}</Button>
          </div>
          {bundle.profiles.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('ui.model.no_models')} /> : (
            <div className="model-profile-list">
              {bundle.profiles.map((profile) => (
                <div key={profile.id} className="model-profile-row">
                  <div className="model-profile-main">
                    <Space wrap>
                      <Typography.Text strong>{profile.name}</Typography.Text>
                      <Typography.Text code>{profile.model_id}</Typography.Text>
                    </Space>
                    <Space size={[4, 4]} wrap>
                      {Object.entries(profile.effective_capabilities).map(([name, state]) => <Tag key={name} color={state === 'supported' ? 'green' : state === 'unsupported' ? 'red' : 'default'}>{name}: {t(`ui.model.capability.${state}`)}</Tag>)}
                    </Space>
                  </div>
                  <Space className="model-profile-actions" wrap>
                    <Button icon={<SafetyCertificateOutlined />} onClick={() => openGrantManager(profile)}>{t('ui.model.authorization')}</Button>
                    <Button icon={<ExperimentOutlined />} loading={management.testProfileMutation.isPending && management.testProfileMutation.variables?.profileId === profile.id} onClick={() => management.testProfileMutation.mutate({ profileId: profile.id, kind: 'connection' })}>{t('ui.model.test_connection')}</Button>
                    <Button icon={<EditOutlined />} onClick={() => openProfileEditor(bundle.connection.id, profile)} />
                    <Popconfirm title={t('ui.model.delete_model_confirm')} onConfirm={() => management.deleteProfileMutation.mutate(profile.id)}><Button danger icon={<DeleteOutlined />} /></Popconfirm>
                    <Tooltip title={profile.is_enabled ? t('ui.common.status_active') : t('ui.common.status_inactive')}>
                      <Switch
                        checked={profile.is_enabled}
                        loading={management.setProfileEnabledMutation.isPending && management.setProfileEnabledMutation.variables?.profileId === profile.id}
                        onChange={(checked) => management.setProfileEnabledMutation.mutate({ profileId: profile.id, isEnabled: checked })}
                      />
                    </Tooltip>
                  </Space>
                </div>
              ))}
            </div>
          )}
        </Card>
      ))}

      {profileEditor ? (
        <Card size="small" title={profileEditor.profile ? t('ui.model.edit_model') : t('ui.model.add_model')}>
          <Form form={profileForm} layout="vertical">
            <div className="responsive-form-grid">
              <Form.Item name="name" label={t('ui.model.profile_name')} rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="model_id" label={t('ui.model.model_id')} rules={[{ required: true }]}>
                <AutoComplete
                  options={(catalogs[profileEditor.connectionId]?.model_ids ?? []).map((value) => ({ value }))}
                  onSelect={(value) => {
                    const capabilities = catalogs[profileEditor.connectionId]?.raw_capabilities[value];
                    if (capabilities) {
                      profileForm.setFieldsValue({
                        vision: capabilities.vision ?? 'unknown',
                        tools: capabilities.tools ?? 'unknown',
                        json_schema: capabilities.json_schema ?? 'unknown',
                      });
                    }
                  }}
                />
              </Form.Item>
            </div>
            <Typography.Text strong>{t('ui.model.capabilities')}</Typography.Text>
            <div className="responsive-form-grid three">
              {(['vision', 'tools', 'json_schema'] as const).map((name) => (
                <Form.Item key={name} name={name} label={name}>
                  <Select options={(['unknown', 'supported', 'unsupported'] as const).map((value) => ({ value, label: t(`ui.model.capability.${value}`) }))} />
                </Form.Item>
              ))}
            </div>
            <Collapse items={[{
              key: 'advanced',
              label: t('ui.model.advanced'),
              children: (
                <>
                  <div className="responsive-form-grid three">
                    <Form.Item name="max_concurrency" label={t('ui.model.max_concurrency')}><InputNumber min={1} max={32} /></Form.Item>
                    <Form.Item name="requests_per_minute" label={t('ui.model.requests_per_minute')}><InputNumber min={1} /></Form.Item>
                    <Form.Item name="daily_request_limit" label={t('ui.model.daily_request_limit')}><InputNumber min={1} /></Form.Item>
                    <Form.Item name="daily_operation_limit" label={t('ui.model.daily_operation_limit')}><InputNumber min={1} /></Form.Item>
                    <Form.Item name="daily_token_limit" label={t('ui.model.daily_token_limit')}><InputNumber min={1} /></Form.Item>
                    <Form.Item name="daily_cost_limit" label={t('ui.model.daily_cost_limit')}><InputNumber min={0} /></Form.Item>
                    <Form.Item name="connect_timeout_seconds" label={t('ui.model.connect_timeout')}><InputNumber min={1} max={600} /></Form.Item>
                    <Form.Item name="read_timeout_seconds" label={t('ui.model.read_timeout')}><InputNumber min={1} max={3600} /></Form.Item>
                    <Form.Item name="queue_timeout_seconds" label={t('ui.model.queue_timeout')}><InputNumber min={1} max={3600} /></Form.Item>
                    <Form.Item name="connect_retries" label={t('ui.model.connect_retries')}><InputNumber min={0} max={5} /></Form.Item>
                    <Form.Item name="http_retries" label={t('ui.model.http_retries')}><InputNumber min={0} max={5} /></Form.Item>
                    <Form.Item name="read_timeout_retries" label={t('ui.model.read_retries')}><InputNumber min={0} max={5} /></Form.Item>
                  </div>
                  <div className="responsive-form-grid three">
                    <Form.Item name="input_price_per_million" label={t('ui.model.input_price')}><InputNumber min={0} /></Form.Item>
                    <Form.Item name="cached_input_price_per_million" label={t('ui.model.cached_price')}><InputNumber min={0} /></Form.Item>
                    <Form.Item name="output_price_per_million" label={t('ui.model.output_price')}><InputNumber min={0} /></Form.Item>
                  </div>
                  <Form.Item name="default_parameters_json" label={t('ui.model.default_parameters')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} /></Form.Item>
                  <Form.Item name="extra_body_json" label={t('ui.model.extra_body')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} /></Form.Item>
                  {shared ? <Form.Item name="privacy_notice_enabled" label={t('ui.model.privacy_prompt')}><Select allowClear options={[{ value: true, label: t('ui.common.yes') }, { value: false, label: t('ui.common.no') }]} /></Form.Item> : null}
                  {shared ? <Form.Item name="privacy_notice" label={t('ui.model.privacy_notice')}><Input.TextArea autoSize /></Form.Item> : null}
                </>
              ),
            }]} />
            <Space className="model-editor-actions"><Button type="primary" onClick={saveProfile}>{t('ui.common.save')}</Button><Button onClick={() => setProfileEditor(null)}>{t('ui.common.cancel')}</Button></Space>
          </Form>
        </Card>
      ) : null}

      {grantProfile ? (
        <Card
          size="small"
          title={`${t('ui.model.authorization')} · ${grantProfile.name}`}
          extra={(
            <Space>
              <Button
                size="small"
                icon={<PlusOutlined />}
                disabled={grantsQuery.isLoading || pluginOptions.every(
                  (plugin) => (grantsQuery.data ?? []).some((grant) => grant.plugin_id === plugin.plugin_id),
                )}
                onClick={() => openGrantEditor()}
              >
                {t('ui.model.add_authorization')}
              </Button>
              <Button size="small" onClick={() => setGrantProfile(null)}>{t('ui.common.close')}</Button>
            </Space>
          )}
        >
          {grantsQuery.data?.length ? <div className="model-grant-list">{grantsQuery.data.map((grant) => (
            <div key={grant.id} className="model-grant-row">
              <div className="model-grant-main">
                <Space wrap>
                  <Typography.Text strong>{grant.plugin_id}</Typography.Text>
                  {grant.is_default ? <Tag color="blue">{t('ui.model.default')}</Tag> : null}
                </Space>
                {shared && grant.permission_groups.length > 0 ? (
                  <Space size={[4, 4]} wrap>
                    {grant.permission_groups.map((group) => <Tag key={group}>{formatPermissionGroup(group)}</Tag>)}
                  </Space>
                ) : null}
              </div>
              <Space><Button size="small" icon={<EditOutlined />} onClick={() => openGrantEditor(grant)} /><Popconfirm title={t('ui.model.delete_grant_confirm')} onConfirm={async () => { await management.deleteGrantMutation.mutateAsync({ profileId: grantProfile.id, pluginId: grant.plugin_id }); await grantsQuery.refetch(); }}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm></Space>
            </div>
          ))}</div> : <Alert type="info" message={t('ui.model.no_authorizations')} />}
          {grantEditor ? (
            <Form form={grantForm} layout="vertical" className="model-grant-form">
              <Typography.Title level={5}>{grantEditor === 'new' ? t('ui.model.add_authorization') : t('ui.model.edit_authorization')}</Typography.Title>
              <Form.Item name="plugin_id" label={t('ui.model.plugin')} rules={[{ required: true }]}>
                <Select
                  disabled={grantEditor !== 'new'}
                  options={pluginOptions
                    .filter((plugin) => grantEditor !== 'new' || !(grantsQuery.data ?? []).some((grant) => grant.plugin_id === plugin.plugin_id))
                    .map((plugin) => ({ value: plugin.plugin_id, label: `${plugin.name} (${plugin.plugin_id})` }))}
                />
              </Form.Item>
              {shared ? <Form.Item name="permission_groups" label={t('ui.model.permission_groups')}><Checkbox.Group options={(['superadmin', 'admin', 'user'] as PermissionGroup[]).map((value) => ({ value, label: formatPermissionGroup(value) }))} /></Form.Item> : null}
              {shared ? <div className="responsive-form-grid"><Form.Item name="allowed_user_ids" label={t('ui.model.allowed_users')}><Select mode="multiple" options={(usersQuery.data ?? []).map((user) => ({ value: user.id, label: user.username }))} /></Form.Item><Form.Item name="denied_user_ids" label={t('ui.model.denied_users')}><Select mode="multiple" options={(usersQuery.data ?? []).map((user) => ({ value: user.id, label: user.username }))} /></Form.Item></div> : null}
              <Form.Item name="is_default" valuePropName="checked"><Checkbox>{t('ui.model.default')}</Checkbox></Form.Item>
              <Collapse ghost items={[{ key: 'limits', label: t('ui.model.advanced_limits'), children: <div className="responsive-form-grid three">{[
                ['daily_operation_limit', t('ui.model.daily_operation_limit')], ['daily_request_limit', t('ui.model.daily_request_limit')], ['daily_token_limit', t('ui.model.daily_token_limit')], ['daily_cost_limit', t('ui.model.daily_cost_limit')], ['per_user_daily_operation_limit', t('ui.model.user_operation_limit')], ['per_user_daily_request_limit', t('ui.model.user_request_limit')], ['per_user_daily_token_limit', t('ui.model.user_token_limit')], ['per_user_daily_cost_limit', t('ui.model.user_cost_limit')],
              ].map(([name, label]) => <Form.Item key={name} name={name} label={label}><InputNumber min={name.includes('cost') ? 0 : 1} /></Form.Item>)}</div> }]} />
              <Space>
                <Button type="primary" loading={management.upsertGrantMutation.isPending} onClick={saveGrant}>{t('ui.common.save')}</Button>
                <Button onClick={() => setGrantEditor(null)}>{t('ui.common.cancel')}</Button>
              </Space>
            </Form>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
