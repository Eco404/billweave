import { useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import type { RuntimeCapabilities, RuntimeCapabilityProvider } from '../api/types';


export const RUNTIME_CAPABILITIES_QUERY_KEY = ['system-capabilities'] as const;
export const RECEIPT_RECOGNIZER_CAPABILITY = 'receipt.recognizer';

export function useRuntimeCapabilities(enabled = true) {
  return useQuery({
    queryKey: RUNTIME_CAPABILITIES_QUERY_KEY,
    queryFn: () => api.get<RuntimeCapabilities>('/system/capabilities'),
    enabled,
  });
}

export function getCapabilityProviders(
  data: RuntimeCapabilities | undefined,
  capability: string,
): RuntimeCapabilityProvider[] {
  return data?.capabilities.find((item) => item.capability === capability)?.providers ?? [];
}
