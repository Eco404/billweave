import type { AllocationInputSnapshot, AllocationSourceItem } from '../api/types';
import type { DraftCommonShare, DraftDirectShare } from './allocations';

export interface AssignedReceiptItem extends AllocationSourceItem {
  assignment_label: string;
}

function formatMemberName(memberId: number, memberNameMap: Map<number, string>) {
  return memberNameMap.get(memberId) ?? `成员 ${memberId}`;
}

export function formatDirectAssignmentLabel(memberId: number | undefined, memberNameMap: Map<number, string>) {
  if (!memberId) {
    return '分摊 · 未指定成员';
  }
  return `分摊 · ${formatMemberName(memberId, memberNameMap)}`;
}

export function formatCommonAssignmentLabel(memberIds: number[] | undefined, memberNameMap: Map<number, string>) {
  const labels = (memberIds ?? []).map((memberId) => formatMemberName(memberId, memberNameMap)).join(' / ');
  return labels ? `公摊 · ${labels}` : '公摊';
}

export function collectAssignedReceiptItems(
  directShares: DraftDirectShare[],
  commonShares: DraftCommonShare[],
  memberNameMap: Map<number, string>,
) {
  const assigned: AssignedReceiptItem[] = [];

  directShares.forEach((share) => {
    const assignmentLabel = formatDirectAssignmentLabel(share.member_id, memberNameMap);
    (share.source_items ?? []).forEach((item) => {
      assigned.push({
        ...item,
        assignment_label: assignmentLabel,
      });
    });
  });

  commonShares.forEach((share) => {
    const assignmentLabel = formatCommonAssignmentLabel(share.participant_ids, memberNameMap);
    (share.source_items ?? []).forEach((item) => {
      assigned.push({
        ...item,
        assignment_label: assignmentLabel,
      });
    });
  });

  return assigned;
}

export function buildReceiptItemAssignmentMap(
  allocationInput: AllocationInputSnapshot | null | undefined,
  memberNameMap: Map<number, string>,
) {
  const assignmentMap = new Map<string, string[]>();

  const addLabel = (itemId: string, label: string) => {
    const current = assignmentMap.get(itemId) ?? [];
    if (!current.includes(label)) {
      assignmentMap.set(itemId, [...current, label]);
    }
  };

  (allocationInput?.direct_shares ?? []).forEach((share) => {
    const label = formatDirectAssignmentLabel(share.member_id, memberNameMap);
    (share.source_items ?? []).forEach((item) => addLabel(item.item_id, label));
  });

  (allocationInput?.common_shares ?? []).forEach((share) => {
    const label = formatCommonAssignmentLabel(
      share.participants.map((participant) => participant.member_id),
      memberNameMap,
    );
    (share.source_items ?? []).forEach((item) => addLabel(item.item_id, label));
  });

  return assignmentMap;
}
