import dayjs from 'dayjs';

import type {
  AccessRole,
  ExpensePayerMode,
  PermissionGroup,
  SettlementBatchStatus,
  SettlementMode,
} from '../api/types';
import { translate } from '../i18n';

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
    return translate('ui.common.none');
  }
  return dayjs(normalizeApiDateTime(value)).format('YYYY-MM-DD HH:mm');
}

export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return translate('ui.common.none');
  }
  return dayjs(normalizeApiDateTime(value)).format('YYYY-MM-DD');
}

export function formatUserLabel(username: string, email: string | null): string {
  return email ? `${username} (${email})` : username;
}

export function formatPermissionGroup(value: PermissionGroup): string {
  return translate(`permission_group.${value}.label`);
}

export function formatAccessRole(value: AccessRole): string {
  return translate(`ui.ledgers.access_role.${value}`);
}

export function formatSettlementMode(value: SettlementMode): string {
  return translate(`ui.settlement.mode.${value}`);
}

export function formatSettlementBatchStatus(value: SettlementBatchStatus): string {
  return translate(`ui.settlement.status.${value}`);
}

export function formatPayerMode(value: ExpensePayerMode): string {
  return translate(`ui.expense_detail.payer_mode.${value}`);
}

export function formatMemberFallback(memberId: number): string {
  return translate('ui.common.member_fallback', { id: memberId });
}

export function formatDraftRemainingTime(
  updatedAt: string | null | undefined,
  enabled: boolean,
  expiryHours: number,
): string {
  if (!enabled) {
    return translate('ui.drafts.cleanup_disabled');
  }
  const updated = parseApiDateTime(updatedAt);
  if (!updated) {
    return translate('ui.common.none');
  }
  const diffMs = updated.add(expiryHours, 'hour').diff(dayjs());
  if (diffMs <= 0) {
    return translate('ui.drafts.cleanup_soon');
  }
  const totalMinutes = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0
      ? translate('ui.drafts.remaining_days_hours', { days, hours })
      : translate('ui.drafts.remaining_days', { days });
  }
  if (hours > 0) {
    return minutes > 0
      ? translate('ui.drafts.remaining_hours_minutes', { hours, minutes })
      : translate('ui.drafts.remaining_hours', { hours });
  }
  return translate('ui.drafts.remaining_minutes', { minutes: Math.max(minutes, 1) });
}
