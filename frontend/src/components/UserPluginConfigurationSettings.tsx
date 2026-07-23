import { Collapse, Empty, Spin } from 'antd';
import { useMemo } from 'react';

import { useRuntimeCapabilities } from '../app/pluginCapabilities';
import { useI18n } from '../i18n';
import { PluginConfigurationEditor } from './PluginConfigurationEditor';


export function UserPluginConfigurationSettings() {
  const { t } = useI18n();
  const capabilitiesQuery = useRuntimeCapabilities(true);
  const plugins = useMemo(() => {
    const byId = new Map<string, { plugin_id: string; name: string }>();
    for (const capability of capabilitiesQuery.data?.capabilities ?? []) {
      for (const provider of capability.providers) {
        if (provider.has_user_config) {
          byId.set(provider.plugin_id, { plugin_id: provider.plugin_id, name: provider.name });
        }
      }
    }
    return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [capabilitiesQuery.data]);

  if (capabilitiesQuery.isLoading) {
    return <Spin />;
  }
  if (plugins.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('ui.settings.no_plugin_preferences')} />;
  }
  return (
    <Collapse
      items={plugins.map((plugin) => ({
        key: plugin.plugin_id,
        label: plugin.name,
        children: <PluginConfigurationEditor pluginId={plugin.plugin_id} scope="user" />,
      }))}
    />
  );
}
