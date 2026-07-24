import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { message } from 'antd';

import { api } from '../api/client';
import type { ApiMessageResponse, InstalledPlugin } from '../api/types';
import { useI18n } from '../i18n';
import { RUNTIME_CAPABILITIES_QUERY_KEY } from './pluginCapabilities';


export const PLUGINS_QUERY_KEY = ['system-plugins'] as const;

export function usePluginManagement(enabled: boolean) {
  const queryClient = useQueryClient();
  const { t } = useI18n();

  const pluginsQuery = useQuery({
    queryKey: PLUGINS_QUERY_KEY,
    queryFn: () => api.get<InstalledPlugin[]>('/system/plugins'),
    enabled,
  });

  const refreshPlugins = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: PLUGINS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: RUNTIME_CAPABILITIES_QUERY_KEY }),
    ]);
  };

  const installMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return api.post<InstalledPlugin>('/system/plugins/install', formData);
    },
    onSuccess: async (plugin) => {
      message.success(t(plugin.install_action === 'upgraded' ? 'ui.system.upgrade_success' : 'ui.system.install_success'));
      await refreshPlugins();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.system.install_failed'));
    },
  });

  const enableMutation = useMutation({
    mutationFn: (pluginId: string) => api.post<InstalledPlugin>(`/system/plugins/${pluginId}/enable`),
    onSuccess: async () => {
      message.success(t('ui.system.enable_success'));
      await refreshPlugins();
    },
    onError: async (error) => {
      message.error(error instanceof Error ? error.message : t('ui.system.enable_failed'));
      await refreshPlugins();
    },
  });

  const disableMutation = useMutation({
    mutationFn: (pluginId: string) => api.post<InstalledPlugin>(`/system/plugins/${pluginId}/disable`),
    onSuccess: async () => {
      message.success(t('ui.system.disable_success'));
      await refreshPlugins();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.system.disable_failed'));
    },
  });

  const uninstallMutation = useMutation({
    mutationFn: ({ pluginId, purgeData }: { pluginId: string; purgeData: boolean }) =>
      api.delete<ApiMessageResponse>(`/system/plugins/${pluginId}?purge_data=${purgeData}`),
    onSuccess: async () => {
      message.success(t('ui.system.uninstall_success'));
      await refreshPlugins();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.system.uninstall_failed'));
    },
  });

  return {
    pluginsQuery,
    installMutation,
    enableMutation,
    disableMutation,
    uninstallMutation,
  };
}
