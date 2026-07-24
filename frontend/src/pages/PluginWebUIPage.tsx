import { ArrowLeftOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Result, Spin } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';

import { api } from '../api/client';
import type { InstalledPlugin } from '../api/types';
import { useI18n } from '../i18n';


export function PluginWebUIPage() {
  const { pluginId } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const pluginsQuery = useQuery({
    queryKey: ['system-plugins'],
    queryFn: () => api.get<InstalledPlugin[]>('/system/plugins'),
  });
  const plugin = pluginsQuery.data?.find((item) => item.plugin_id === pluginId);

  if (pluginsQuery.isLoading) return <Spin />;
  if (!plugin?.has_webui || plugin.runtime_state !== 'enabled') {
    return <Result status="404" title={t('ui.system.webui_not_found')} />;
  }
  return (
    <Card
      className="page-card plugin-webui-card"
      title={plugin.name}
      extra={<Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/system')}>{t('ui.common.close')}</Button>}
    >
      <iframe
        className="plugin-webui-frame"
        src={`/api/system/plugins/${encodeURIComponent(plugin.plugin_id)}/webui`}
        title={plugin.name}
      />
    </Card>
  );
}
