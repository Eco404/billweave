import type { Expense } from '../api/types';

export function getExpenseConsumerMemberIds(expense: Expense) {
  return [...new Set(expense.shares.map((share) => share.member_id))];
}

export function getExpenseRelatedMemberIds(expense: Expense) {
  const payerIds =
    expense.payers.length > 0 ? expense.payers.map((payer) => payer.member_id) : [expense.payer_member_id];
  return [...new Set([...payerIds, ...getExpenseConsumerMemberIds(expense)])];
}

export function isExpenseRelatedToMember(expense: Expense, memberId: number) {
  return getExpenseRelatedMemberIds(expense).includes(memberId);
}

export function filterExpensesByRelatedMember(expenses: Expense[], memberId: number) {
  return expenses.filter((expense) => isExpenseRelatedToMember(expense, memberId));
}
