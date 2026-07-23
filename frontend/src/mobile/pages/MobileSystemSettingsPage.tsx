import {
  DeleteOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SettingOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { Alert, Button, Checkbox, Empty, Modal, Result, Space, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';

import type { CurrentUser, InstalledPlugin } from '../../api/types';
import { ModelProviderManager } from '../../components/ModelProviderManager';
import { PluginConfigurationEditor } from '../../components/PluginConfigurationEditor';
import { ReceiptMaintenanceSettings } from '../../components/ReceiptMaintenanceSettings';
import { usePluginManagement } from '../../app/pluginManagement';
import { useI18n } from '../../i18n';
import { MobilePanelCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';


interface MobileSystemSettingsPageProps {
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

export function MobileSystemSettingsPage({ user }: MobileSystemSettingsPageProps) {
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

  return (
    <MobilePage
      title={t('ui.system.title')}
      leftMode="back"
      backFallback="/mobile/ledgers"
      rightActions={
        <Button
          className="mobile-icon-button"
          shape="circle"
          icon={<UploadOutlined />}
          loading={management.installMutation.isPending}
          aria-label={t('ui.system.install')}
          onClick={() => fileInputRef.current?.click()}
        />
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

      <MobilePanelCard className="mobile-plugin-notice">
        <Alert type="warning" showIcon message={t('ui.system.trusted_warning')} description={t('ui.system.install_hint')} />
      </MobilePanelCard>

      {management.pluginsQuery.isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">{t('ui.system.loading')}</Typography.Text>
        </MobilePanelCard>
      ) : (management.pluginsQuery.data ?? []).length === 0 ? (
        <MobilePanelCard>
          <Empty description={t('ui.system.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <section className="mobile-stack">
          {(management.pluginsQuery.data ?? []).map((plugin) => (
            <MobilePanelCard key={plugin.plugin_id} className="mobile-plugin-card">
              <div className="mobile-plugin-heading">
                <div className="mobile-plugin-name-wrap">
                  <Typography.Text strong className="mobile-plugin-name">{plugin.name}</Typography.Text>
                  <Typography.Text type="secondary" ellipsis>{plugin.plugin_id}</Typography.Text>
                </div>
                <Tag color={statusColor(plugin.runtime_state)}>{t(`ui.system.status.${plugin.runtime_state}`)}</Tag>
              </div>
              {plugin.description ? <Typography.Text type="secondary">{plugin.description}</Typography.Text> : null}
              <div className="mobile-plugin-meta">
                <span>{t('ui.system.version')}: {plugin.version}</span>
                {plugin.author ? <span>{t('ui.system.author', { author: plugin.author })}</span> : null}
              </div>
              {plugin.capabilities.length > 0 ? (
                <Space size={[4, 4]} wrap>
                  {plugin.capabilities.map((capability) => <Tag key={capability}>{capability}</Tag>)}
                </Space>
              ) : null}
              {plugin.last_error ? <Alert type="error" showIcon message={t('ui.system.load_error')} description={plugin.last_error} /> : null}
              <div className="mobile-plugin-actions">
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
              </div>
            </MobilePanelCard>
          ))}
        </section>
      )}

      <ModelProviderManager shared compact />

      <MobilePanelCard>
        <ReceiptMaintenanceSettings />
      </MobilePanelCard>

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
        <div className="mobile-stack compact">
          <Typography.Text>{t('ui.system.uninstall_confirm', { name: uninstallTarget?.name ?? '' })}</Typography.Text>
          <Checkbox checked={purgeData} onChange={(event) => setPurgeData(event.target.checked)}>
            {t('ui.system.purge_data')}
          </Checkbox>
          <Typography.Text type="secondary">{t('ui.system.purge_data_hint')}</Typography.Text>
        </div>
      </Modal>
    </MobilePage>
  );
}
