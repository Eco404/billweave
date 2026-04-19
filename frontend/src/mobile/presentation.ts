import dayjs from 'dayjs';

import type { Expense, ExpensePayer, Ledger, LedgerMember, SettlementBatch } from '../api/types';
import { formatCents, formatDate, parseApiDateTime } from '../app/format';
import { filterExpensesByRelatedMember as filterRelatedExpenses } from '../app/expenseRelations';

export const MOBILE_WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function canWriteLedger(role: Ledger['current_user_role']) {
  return role === 'editor' || role === 'manager';
}

export function canPreviewLedger(_role: Ledger['current_user_role']) {
  return true;
}

export function canManageLedger(role: Ledger['current_user_role']) {
  return role === 'manager';
}

export function buildMemberNameMap(members: LedgerMember[]) {
  return new Map(members.map((member) => [member.id, member.name]));
}

export function fallbackPayers(expense: Expense): ExpensePayer[] {
  if (expense.payers.length > 0) {
    return expense.payers;
  }

  return [
    {
      id: 0,
      member_id: expense.payer_member_id,
      amount_cents: expense.total_amount_cents,
    },
  ];
}

export function getExpensePayerText(expense: Expense, memberNameMap: Map<number, string>) {
  return fallbackPayers(expense)
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

export function getExpenseDetailText(expense: Expense, memberNameMap: Map<number, string>) {
  return expense.shares
    .map((share) => `${memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`} ${formatCents(share.amount_cents)}`)
    .join(' / ');
}

export function sortExpensesNewestFirst(expenses: Expense[]) {
  return [...expenses].sort((left, right) => {
    const timeDiff =
      (parseApiDateTime(right.expense_date)?.valueOf() ?? 0) - (parseApiDateTime(left.expense_date)?.valueOf() ?? 0);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return right.id - left.id;
  });
}

export function filterExpensesByRelatedMember(expenses: Expense[], memberId: number) {
  return filterRelatedExpenses(expenses, memberId);
}

export interface MobileMonthGroup {
  key: string;
  label: string;
  incomeCents: number;
  expenseCents: number;
  expenses: Expense[];
}

export function groupExpensesByMonth(expenses: Expense[]): MobileMonthGroup[] {
  const groups = new Map<string, MobileMonthGroup>();

  sortExpensesNewestFirst(expenses).forEach((expense) => {
    const expenseDate = parseApiDateTime(expense.expense_date) ?? dayjs();
    const key = expenseDate.format('YYYY-MM');
    const current =
      groups.get(key) ??
      ({
        key,
        label: expenseDate.format('YYYY年M月'),
        incomeCents: 0,
        expenseCents: 0,
        expenses: [],
      } satisfies MobileMonthGroup);

    current.expenses.push(expense);
    if (expense.total_amount_cents >= 0) {
      current.expenseCents += expense.total_amount_cents;
    } else {
      current.incomeCents += Math.abs(expense.total_amount_cents);
    }
    groups.set(key, current);
  });

  return Array.from(groups.values()).sort((left, right) => right.key.localeCompare(left.key));
}

export function getBatchSortTime(batch: SettlementBatch) {
  return new Date(batch.confirmed_at ?? batch.created_at).getTime();
}

export function getBatchExpenseRangeText(batch: SettlementBatch, expenseMap: Map<number, Expense>) {
  const batchExpenses = batch.expense_ids
    .map((expenseId) => expenseMap.get(expenseId))
    .filter((expense): expense is Expense => Boolean(expense))
    .sort(
      (left, right) =>
        (parseApiDateTime(left.expense_date)?.valueOf() ?? 0) - (parseApiDateTime(right.expense_date)?.valueOf() ?? 0),
    );

  if (batchExpenses.length === 0) {
    return '-';
  }

  const startLabel = formatDate(batchExpenses[0].expense_date);
  const endLabel = formatDate(batchExpenses[batchExpenses.length - 1].expense_date);
  return startLabel === endLabel ? startLabel : `${startLabel} ~ ${endLabel}`;
}
