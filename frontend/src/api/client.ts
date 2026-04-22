import type { MessageDescriptor } from './types';
import { translateMessage } from '../i18n';

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

const API_BASE = '/api';

function isMessageDescriptor(value: unknown): value is MessageDescriptor {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'code' in value &&
      typeof (value as { code: unknown }).code === 'string',
  );
}

export function describeApiMessage(
  value: MessageDescriptor | string | null | undefined,
  fallbackMessage?: string,
): string {
  const translated = translateMessage(value);
  if (translated) {
    return translated;
  }
  return fallbackMessage ?? '';
}

async function parseResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return response.json();
  }
  return response.text();
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
  });
  const payload = await parseResponse(response);
  if (!response.ok) {
    const detail =
      typeof payload === 'object' && payload && 'detail' in payload
        ? (payload as { detail: unknown }).detail
        : null;

    if (isMessageDescriptor(detail)) {
      throw new ApiError(translateMessage(detail), response.status, payload);
    }

    if (typeof detail === 'string') {
      throw new ApiError(describeApiMessage(detail, detail), response.status, payload);
    }

    throw new ApiError(response.statusText || 'Request failed', response.status, payload);
  }
  return payload as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path, { method: 'GET' }),
  post: <T,>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'POST',
      headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    }),
  patch: <T,>(path: string, body: unknown) =>
    request<T>(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  put: <T,>(path: string, body: unknown) =>
    request<T>(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  delete: <T,>(path: string) =>
    request<T>(path, {
      method: 'DELETE',
    }),
};
