import dayjs, { type Dayjs } from 'dayjs';

import type { ExpenseDraft, ExpenseDraftPayload } from '../api/types';
import type { DraftCommonShare, DraftDirectShare } from './allocations';

export interface DraftPayerInput {
  member_id?: number;
  amount?: number | null;
}

export interface ExpenseDraftFormValuesLike {
  payer_mode?: 'single' | 'multi';
  payer_member_id?: number;
  payers?: DraftPayerInput[];
  expense_date?: Dayjs | null;
  note?: string;
  attachment_id?: number;
  receipt_parse_job_id?: number;
  direct_shares?: DraftDirectShare[];
  common_shares?: DraftCommonShare[];
}

function normalizeDirectShares(directShares: DraftDirectShare[] | undefined): DraftDirectShare[] {
  return (directShares ?? []).map((item) => ({
    member_id: item.member_id,
    amount: item.amount ?? undefined,
    source_items: item.source_items ?? [],
  }));
}

function normalizeCommonShares(commonShares: DraftCommonShare[] | undefined): DraftCommonShare[] {
  return (commonShares ?? []).map((item) => ({
    amount: item.amount ?? undefined,
    participant_ids: item.participant_ids ?? [],
    participant_weights: item.participant_weights ?? [],
    source_items: item.source_items ?? [],
  }));
}

export function serializeExpenseDraftPayload(values: ExpenseDraftFormValuesLike): ExpenseDraftPayload {
  return {
    payer_mode: values.payer_mode ?? 'single',
    payer_member_id: values.payer_member_id,
    payers: (values.payers ?? []).map((payer) => ({
      member_id: payer.member_id,
      amount: payer.amount ?? undefined,
    })),
    expense_date: values.expense_date ? values.expense_date.toISOString() : null,
    note: values.note?.trim() || null,
    attachment_id: values.attachment_id ?? null,
    receipt_parse_job_id: values.receipt_parse_job_id ?? null,
    direct_shares: normalizeDirectShares(values.direct_shares),
    common_shares: normalizeCommonShares(values.common_shares),
  };
}

export function hydrateExpenseDraftPayload(draft: ExpenseDraft | null): ExpenseDraftFormValuesLike | null {
  if (!draft) {
    return null;
  }

  const payload = draft.payload_json ?? {};
  return {
    payer_mode: payload.payer_mode ?? 'single',
    payer_member_id: payload.payer_member_id,
    payers: (payload.payers ?? []).map((payer) => ({
      member_id: payer.member_id,
      amount: payer.amount ?? undefined,
    })),
    expense_date: payload.expense_date ? dayjs(payload.expense_date) : undefined,
    note: payload.note ?? undefined,
    attachment_id: payload.attachment_id ?? draft.attachment_id ?? undefined,
    receipt_parse_job_id: payload.receipt_parse_job_id ?? draft.receipt_parse_job_id ?? undefined,
    direct_shares: normalizeDirectShares(payload.direct_shares),
    common_shares: normalizeCommonShares(payload.common_shares),
  };
}
