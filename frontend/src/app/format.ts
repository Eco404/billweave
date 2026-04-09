import dayjs from 'dayjs';

import type { PermissionGroup } from '../api/types';

export function normalizeApiDateTime(value: string): string {
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
}

export function parseApiDateTime(value: string | null | undefined) {
  return value ? dayjs(normalizeApiDateTime(value)) : null;
}

export function formatCents(value: number): string {
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function parseAmountToCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') {
    return 0;
  }
  return Math.round(Number(value) * 100);
}

export function centsToAmountNumber(value: number): number {
  return value / 100;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '-';
  }
  return dayjs(normalizeApiDateTime(value)).format('YYYY-MM-DD HH:mm');
}

export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return '-';
  }
  return dayjs(normalizeApiDateTime(value)).format('YYYY-MM-DD');
}

export function formatUserLabel(username: string, email: string | null): string {
  return email ? `${username} (${email})` : username;
}

export function formatPermissionGroup(value: PermissionGroup): string {
  if (value === 'superadmin') {
    return 'superadmin';
  }
  if (value === 'admin') {
    return 'admin';
  }
  return 'user';
}

export function formatDraftRemainingTime(
  updatedAt: string | null | undefined,
  enabled: boolean,
  expiryHours: number,
): string {
  if (!enabled) {
    return '已关闭';
  }
  const updated = parseApiDateTime(updatedAt);
  if (!updated) {
    return '-';
  }
  const diffMs = updated.add(expiryHours, 'hour').diff(dayjs());
  if (diffMs <= 0) {
    return '即将清理';
  }
  const totalMinutes = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}天${hours}小时` : `${days}天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  }
  return `${Math.max(minutes, 1)}分`;
}
