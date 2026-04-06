import type { Expense, Ledger } from '../api/types';

export function canMutateExpense(
  expense: Expense,
  role: Ledger['current_user_role'] | undefined,
  currentUserId: number,
) {
  if (!role || expense.is_locked) {
    return false;
  }
  if (role === 'manager') {
    return true;
  }
  if (role === 'editor') {
    return expense.created_by_user_id === currentUserId;
  }
  return false;
}
