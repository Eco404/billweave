import {
  DeleteOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SettingOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Empty, Modal, Result, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useRef, useState } from 'react';

import type { CurrentUser, InstalledPlugin } from '../api/types';
import { ModelProviderManager } from '../components/ModelProviderManager';
import { PluginConfigurationEditor } from '../components/PluginConfigurationEditor';
import { ReceiptMaintenanceSettings } from '../components/ReceiptMaintenanceSettings';
import { usePluginManagement } from '../app/pluginManagement';
import { useI18n } from '../i18n';


interface SystemSettingsPageProps {
  user: CurrentUser;
}

function statusColor(state: InstalledPlugin['runtime_state']) {
  if (state === 'enabled') {
    return 'green';
  }
  if (state === 'error') {
    return 'red';
  }
  return 'default';
}

export function SystemSettingsPage({ user }: SystemSettingsPageProps) {
  const { t } = useI18n();
  const canManagePlugins = user.permission_group === 'superadmin';
  const management = usePluginManagement(canManagePlugins);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uninstallTarget, setUninstallTarget] = useState<InstalledPlugin | null>(null);
  const [purgeData, setPurgeData] = useState(false);
  const [configTarget, setConfigTarget] = useState<InstalledPlugin | null>(null);

  if (!canManagePlugins) {
    return <Result status="403" title={t('ui.system.forbidden')} />;
  }

  const columns: ColumnsType<InstalledPlugin> = [
    {
      title: t('ui.system.plugin'),
      key: 'plugin',
      render: (_, plugin) => (
        <div className="plugin-name-cell">
          <Space size={8} wrap>
            <Typography.Text strong>{plugin.name}</Typography.Text>
            <Typography.Text type="secondary">{plugin.plugin_id}</Typography.Text>
          </Space>
          {plugin.description ? <Typography.Text type="secondary">{plugin.description}</Typography.Text> : null}
          {plugin.author ? (
            <Typography.Text type="secondary">{t('ui.system.author', { author: plugin.author })}</Typography.Text>
          ) : null}
        </div>
      ),
    },
    {
      title: t('ui.system.version'),
      dataIndex: 'version',
      width: 120,
    },
    {
      title: t('ui.system.capabilities'),
      dataIndex: 'capabilities',
      render: (capabilities: string[]) =>
        capabilities.length > 0 ? capabilities.map((capability) => <Tag key={capability}>{capability}</Tag>) : t('ui.common.none'),
    },
    {
      title: t('ui.common.status'),
      dataIndex: 'runtime_state',
      width: 130,
      render: (state: InstalledPlugin['runtime_state'], plugin) => (
        <Space direction="vertical" size={4}>
          <Tag color={statusColor(state)}>{t(`ui.system.status.${state}`)}</Tag>
          {plugin.last_error ? (
            <Tooltip title={plugin.last_error}>
              <Typography.Text className="plugin-error-text" type="danger">
                {t('ui.system.view_error')}
              </Typography.Text>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    {
      title: t('ui.common.actions'),
      key: 'actions',
      width: 260,
      render: (_, plugin) => (
        <Space wrap>
          {!plugin.is_loaded ? (
            <Button
              icon={plugin.runtime_state === 'error' ? <ReloadOutlined /> : <PlayCircleOutlined />}
              loading={management.enableMutation.isPending && management.enableMutation.variables === plugin.plugin_id}
              onClick={() => management.enableMutation.mutate(plugin.plugin_id)}
            >
              {plugin.runtime_state === 'error' ? t('ui.system.retry_enable') : t('ui.system.enable')}
            </Button>
          ) : null}
          {plugin.is_enabled ? (
            <Button
              icon={<PauseCircleOutlined />}
              loading={management.disableMutation.isPending && management.disableMutation.variables === plugin.plugin_id}
              onClick={() => management.disableMutation.mutate(plugin.plugin_id)}
            >
              {t('ui.system.disable')}
            </Button>
          ) : null}
          {plugin.has_system_config ? (
            <Button icon={<SettingOutlined />} onClick={() => setConfigTarget(plugin)}>
              {t('ui.system.configure')}
            </Button>
          ) : null}
          <Button danger icon={<DeleteOutlined />} onClick={() => setUninstallTarget(plugin)}>
            {t('ui.system.uninstall')}
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="stack">
      <Card
        className="page-card"
        title={t('ui.system.title')}
        extra={
          <Button
            type="primary"
            icon={<UploadOutlined />}
            loading={management.installMutation.isPending}
            onClick={() => fileInputRef.current?.click()}
          >
            {t('ui.system.install')}
          </Button>
        }
      >
        <input
          ref={fileInputRef}
          className="visually-hidden-file-input"
          type="file"
          accept=".zip,application/zip"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) {
              management.installMutation.mutate(file);
            }
          }}
        />
        <Typography.Title level={4} style={{ margin: 0 }}>
          {t('ui.system.plugins')}
        </Typography.Title>
        <Alert type="warning" showIcon message={t('ui.system.trusted_warning')} description={t('ui.system.install_hint')} />
        <Table<InstalledPlugin>
          rowKey="plugin_id"
          columns={columns}
          dataSource={management.pluginsQuery.data ?? []}
          loading={management.pluginsQuery.isLoading}
          pagination={false}
          locale={{ emptyText: <Empty description={t('ui.system.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
          scroll={{ x: 900 }}
        />
      </Card>

      <Card className="page-card">
        <ModelProviderManager shared />
      </Card>

      <Card className="page-card">
        <ReceiptMaintenanceSettings />
      </Card>

      <Modal
        open={Boolean(configTarget)}
        title={`${t('ui.system.configure')} · ${configTarget?.name ?? ''}`}
        footer={null}
        destroyOnClose
        onCancel={() => setConfigTarget(null)}
      >
        {configTarget ? <PluginConfigurationEditor pluginId={configTarget.plugin_id} scope="system" /> : null}
      </Modal>

      <Modal
        open={Boolean(uninstallTarget)}
        title={t('ui.system.uninstall_title')}
        okText={t('ui.system.uninstall')}
        cancelText={t('ui.common.cancel')}
        okButtonProps={{ danger: true, loading: management.uninstallMutation.isPending }}
        onCancel={() => {
          setUninstallTarget(null);
          setPurgeData(false);
        }}
        onOk={async () => {
          if (!uninstallTarget) {
            return;
          }
          try {
            await management.uninstallMutation.mutateAsync({ pluginId: uninstallTarget.plugin_id, purgeData });
            setUninstallTarget(null);
            setPurgeData(false);
          } catch {
            // The shared mutation displays the API error.
          }
        }}
      >
        <div className="stack-tight">
          <Typography.Text>{t('ui.system.uninstall_confirm', { name: uninstallTarget?.name ?? '' })}</Typography.Text>
          <Checkbox checked={purgeData} onChange={(event) => setPurgeData(event.target.checked)}>
            {t('ui.system.purge_data')}
          </Checkbox>
          <Typography.Text type="secondary">{t('ui.system.purge_data_hint')}</Typography.Text>
        </div>
      </Modal>
    </div>
  );
}
