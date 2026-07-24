import { useQuery } from '@tanstack/react-query';
import { Empty, Spin } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { InstalledPlugin } from '../../api/types';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';


export function MobilePluginWebUIPage() {
  const { pluginId } = useParams();
  const { t } = useI18n();
  const pluginsQuery = useQuery({
    queryKey: ['system-plugins'],
    queryFn: () => api.get<InstalledPlugin[]>('/system/plugins'),
  });
  const plugin = pluginsQuery.data?.find((item) => item.plugin_id === pluginId);
  return (
    <MobilePage title={plugin?.name ?? t('ui.system.plugin_page')} leftMode="back" backFallback="/mobile/system">
      {pluginsQuery.isLoading ? <Spin /> : !plugin?.has_webui || plugin.runtime_state !== 'enabled' ? (
        <Empty description={t('ui.system.webui_not_found')} />
      ) : (
        <iframe
          className="plugin-webui-frame mobile"
          src={`/api/system/plugins/${encodeURIComponent(plugin.plugin_id)}/webui`}
          title={plugin.name}
        />
      )}
    </MobilePage>
  );
}
