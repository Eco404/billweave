import type { AllocationInputSnapshot, AllocationSourceItem } from '../api/types';
import { translate } from '../i18n';
import { parseAmountToCents } from './format';

export interface DraftDirectShare {
  member_id?: number;
  amount?: number | string | null;
  source_items?: AllocationSourceItem[];
}

export interface DraftCommonShare {
  amount?: number | string | null;
  participant_ids?: number[];
  participant_weights?: Array<{
    member_id: number;
    weight?: number | null;
  }>;
  source_items?: AllocationSourceItem[];
}

export interface FinalShareRow {
  member_id: number;
  amount_cents: number;
}

function distributeByLargestRemainder(
  totalCents: number,
  participants: Array<{ member_id: number; weight: number }>,
): FinalShareRow[] {
  const sign = totalCents < 0 ? -1 : 1;
  const absoluteTotal = Math.abs(totalCents);
  const weightTotal = participants.reduce((sum, item) => sum + item.weight, 0);
  if (weightTotal <= 0) {
    throw new Error(translate('ui.expense_editor.common_weight_positive'));
  }

  const provisional = participants.map((item) => {
    const exact = (absoluteTotal * item.weight) / weightTotal;
    const base = Math.floor(exact);
    return {
      member_id: item.member_id,
      base,
      remainder: exact - base,
    };
  });

  const remaining = absoluteTotal - provisional.reduce((sum, item) => sum + item.base, 0);
  provisional.sort((left, right) => {
    if (right.remainder !== left.remainder) {
      return right.remainder - left.remainder;
    }
    return left.member_id - right.member_id;
  });

  return provisional.map((item, index) => ({
    member_id: item.member_id,
    amount_cents: sign * (item.base + (index < remaining ? 1 : 0)),
  }));
}

export function buildFinalShares(
  directShares: DraftDirectShare[],
  commonShares: DraftCommonShare[],
): { shares: FinalShareRow[]; totalAmountCents: number; snapshot: AllocationInputSnapshot } {
  const totals = new Map<number, number>();
  const normalizedDirectShares: AllocationInputSnapshot['direct_shares'] = [];
  const normalizedCommonShares: AllocationInputSnapshot['common_shares'] = [];

  directShares.forEach((item) => {
    if (!item.member_id) {
      return;
    }
    const amountCents = parseAmountToCents(item.amount);
    if (amountCents === 0) {
      return;
    }
    totals.set(item.member_id, (totals.get(item.member_id) ?? 0) + amountCents);
    normalizedDirectShares.push({
      member_id: item.member_id,
      amount_cents: amountCents,
      source_items: item.source_items ?? [],
    });
  });

  commonShares.forEach((item) => {
    const amountCents = parseAmountToCents(item.amount);
    const ids = item.participant_ids ?? [];
    const weights = (item.participant_weights ?? []).filter((weight) => ids.includes(weight.member_id));
    if (amountCents === 0 || ids.length === 0 || weights.length === 0) {
      return;
    }
    const normalizedParticipants = ids.map((memberId) => ({
      member_id: memberId,
      weight: Math.max(
        1,
        Number(weights.find((weight) => weight.member_id === memberId)?.weight ?? 1),
      ),
    }));
    const distributed = distributeByLargestRemainder(amountCents, normalizedParticipants);
    distributed.forEach((entry) => {
      totals.set(entry.member_id, (totals.get(entry.member_id) ?? 0) + entry.amount_cents);
    });
    normalizedCommonShares.push({
      amount_cents: amountCents,
      participants: normalizedParticipants,
      source_items: item.source_items ?? [],
    });
  });

  const shares = Array.from(totals.entries())
    .filter(([, amountCents]) => amountCents !== 0)
    .sort((left, right) => left[0] - right[0])
    .map(([member_id, amount_cents]) => ({ member_id, amount_cents }));

  return {
    shares,
    totalAmountCents: shares.reduce((sum, item) => sum + item.amount_cents, 0),
    snapshot: {
      direct_shares: normalizedDirectShares,
      common_shares: normalizedCommonShares,
    },
  };
}

export function syncParticipantWeights(
  participantIds: number[],
  currentWeights: DraftCommonShare['participant_weights'],
): NonNullable<DraftCommonShare['participant_weights']> {
  return participantIds.map((memberId) => ({
    member_id: memberId,
    weight: currentWeights?.find((weight) => weight.member_id === memberId)?.weight ?? 1,
  }));
}

export function draftFromSnapshot(snapshot: AllocationInputSnapshot | null | undefined): {
  direct_shares: DraftDirectShare[];
  common_shares: DraftCommonShare[];
} {
  if (!snapshot) {
    return {
      direct_shares: [],
      common_shares: [],
    };
  }

  return {
    direct_shares:
      snapshot.direct_shares.length > 0
        ? snapshot.direct_shares.map((item) => ({
            member_id: item.member_id,
            amount: item.amount_cents / 100,
            source_items: item.source_items ?? [],
          }))
        : [],
    common_shares: snapshot.common_shares.map((item) => ({
      amount: item.amount_cents / 100,
      participant_ids: item.participants.map((participant) => participant.member_id),
      participant_weights: item.participants.map((participant) => ({
        member_id: participant.member_id,
        weight: participant.weight,
      })),
      source_items: item.source_items ?? [],
    })),
  };
}
