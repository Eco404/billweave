import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { message } from 'antd';

import { api } from '../api/client';
import type {
  ApiMessageResponse,
  ModelCatalog,
  ModelPluginGrant,
  ModelProfile,
  ModelProviderBundle,
  ModelTestResult,
} from '../api/types';
import { useI18n } from '../i18n';


export interface ModelConnectionPayload {
  name: string;
  base_url: string;
  api_key?: string | null;
  api_key_env_var?: string | null;
  custom_headers?: Record<string, string>;
  models_path?: string;
  chat_completions_path?: string;
  allow_private_network?: boolean;
  allow_insecure_http?: boolean;
  verify_tls?: boolean;
  is_enabled?: boolean;
  clear_api_key?: boolean;
  clear_custom_headers?: boolean;
}

export type ModelProfilePayload = Omit<
  ModelProfile,
  'id' | 'connection_id' | 'fetched_capabilities' | 'effective_capabilities' | 'revision' | 'created_at' | 'updated_at'
>;

export type ModelGrantPayload = Omit<ModelPluginGrant, 'id' | 'model_profile_id' | 'created_at' | 'updated_at'>;

export function useModelProviderManagement(shared: boolean) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const prefix = shared ? '/system/model-providers' : '/model-providers';
  const queryKey = ['model-providers', shared ? 'shared' : 'personal'] as const;

  const providersQuery = useQuery({
    queryKey,
    queryFn: () => api.get<ModelProviderBundle[]>(prefix),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const mutationOptions = {
    onSuccess: async () => {
      message.success(t('ui.model.saved'));
      await refresh();
    },
    onError: (error: Error) => message.error(error.message),
  };

  const createConnectionMutation = useMutation({
    mutationFn: (payload: ModelConnectionPayload) => api.post<ModelProviderBundle>(prefix, payload),
    ...mutationOptions,
  });
  const updateConnectionMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: ModelConnectionPayload }) =>
      api.put<ModelProviderBundle>(`${prefix}/${id}`, payload),
    ...mutationOptions,
  });
  const deleteConnectionMutation = useMutation({
    mutationFn: (id: number) => api.delete<ApiMessageResponse>(`${prefix}/${id}`),
    ...mutationOptions,
  });
  const fetchModelsMutation = useMutation({
    mutationFn: (id: number) => api.post<ModelCatalog>(`${prefix}/${id}/models`),
    onSuccess: (catalog) => message.success(t('ui.model.models_fetched', { count: catalog.model_ids.length })),
    onError: (error: Error) => message.error(t('ui.model.fetch_models_failed', { message: error.message })),
  });
  const createProfileMutation = useMutation({
    mutationFn: ({ connectionId, payload }: { connectionId: number; payload: ModelProfilePayload }) =>
      api.post<ModelProfile>(`${prefix}/${connectionId}/profiles`, payload),
    ...mutationOptions,
  });
  const updateProfileMutation = useMutation({
    mutationFn: ({ profileId, payload }: { profileId: number; payload: ModelProfilePayload }) =>
      api.put<ModelProfile>(`${prefix}/profiles/${profileId}`, payload),
    ...mutationOptions,
  });
  const setProfileEnabledMutation = useMutation({
    mutationFn: ({ profileId, isEnabled }: { profileId: number; isEnabled: boolean }) =>
      api.patch<ModelProfile>(`${prefix}/profiles/${profileId}/enabled`, { is_enabled: isEnabled }),
    ...mutationOptions,
  });
  const deleteProfileMutation = useMutation({
    mutationFn: (profileId: number) => api.delete<ApiMessageResponse>(`${prefix}/profiles/${profileId}`),
    ...mutationOptions,
  });
  const testProfileMutation = useMutation({
    mutationFn: ({ profileId, kind }: { profileId: number; kind: ModelTestResult['kind'] }) =>
      api.post<ModelTestResult>(`${prefix}/profiles/${profileId}/test`, { kind }),
    onSuccess: async (result) => {
      const summary = result.status === 'passed'
        ? t(result.kind === 'capability' ? 'ui.model.capability_test_passed' : 'ui.model.test_passed')
        : t(result.kind === 'capability' ? 'ui.model.capability_test_failed' : 'ui.model.test_failed');
      message[result.status === 'passed' ? 'success' : 'error'](
        result.latency_ms == null
          ? summary
          : t('ui.model.test_result_with_latency', { result: summary, latency: result.latency_ms }),
      );
      await refresh();
    },
    onError: (error: Error) => message.error(error.message),
  });
  const getGrants = (profileId: number) => api.get<ModelPluginGrant[]>(`${prefix}/profiles/${profileId}/grants`);
  const upsertGrantMutation = useMutation({
    mutationFn: ({ profileId, payload }: { profileId: number; payload: ModelGrantPayload }) =>
      api.put<ModelPluginGrant>(`${prefix}/profiles/${profileId}/grants`, payload),
    ...mutationOptions,
  });
  const deleteGrantMutation = useMutation({
    mutationFn: ({ profileId, pluginId }: { profileId: number; pluginId: string }) =>
      api.delete<ApiMessageResponse>(`${prefix}/profiles/${profileId}/grants/${pluginId}`),
    ...mutationOptions,
  });

  return {
    providersQuery,
    createConnectionMutation,
    updateConnectionMutation,
    deleteConnectionMutation,
    fetchModelsMutation,
    createProfileMutation,
    updateProfileMutation,
    setProfileEnabledMutation,
    deleteProfileMutation,
    testProfileMutation,
    getGrants,
    upsertGrantMutation,
    deleteGrantMutation,
  };
}
