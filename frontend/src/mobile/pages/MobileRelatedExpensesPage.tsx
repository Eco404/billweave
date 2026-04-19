import { useQuery } from '@tanstack/react-query';
import { Empty, Typography } from 'antd';
import { useMemo } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, LedgerMember } from '../../api/types';
import { filterExpensesByRelatedMember } from '../../app/expenseRelations';
import { MobileDetailLink, MobileExpensePreviewCard } from '../components/MobileFinanceCards';
import { MobileCardTitle, MobilePanelCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';
import { buildMemberNameMap, sortExpensesNewestFirst } from '../presentation';

interface RelatedExpensesLocationState {
  expenseIds?: number[];
  memberId?: number;
  memberName?: string;
  backFallback?: string;
}

export function MobileRelatedExpensesPage() {
  const { ledgerId } = useParams();
  const location = useLocation();
  const navigate = useMobileNavigate();
  const state = (location.state ?? {}) as RelatedExpensesLocationState;

  const expensesQuery = useQuery({
    queryKey: ['expenses', ledgerId],
    queryFn: () => api.get<Expense[]>(`/ledgers/${ledgerId}/expenses`),
    enabled: Boolean(ledgerId),
  });

  const membersQuery = useQuery({
    queryKey: ['members', ledgerId],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`),
    enabled: Boolean(ledgerId),
  });

  const memberNameMap = useMemo(() => buildMemberNameMap(membersQuery.data ?? []), [membersQuery.data]);
  const memberId = state.memberId ?? null;
  const allExpenses = expensesQuery.data ?? [];
  const isLoading = expensesQuery.isLoading || membersQuery.isLoading;

  const scopedExpenses = useMemo(() => {
    const selectedIds = new Set(state.expenseIds ?? []);
    const selectedExpenses =
      selectedIds.size > 0 ? allExpenses.filter((expense) => selectedIds.has(expense.id)) : allExpenses;
    if (memberId == null) {
      return sortExpensesNewestFirst(selectedExpenses);
    }
    return sortExpensesNewestFirst(filterExpensesByRelatedMember(selectedExpenses, memberId));
  }, [allExpenses, memberId, state.expenseIds]);

  return (
    <MobilePage
      title="相关账单"
      subtitle={state.memberName ?? ''}
      leftMode="back"
      backFallback={state.backFallback ?? (ledgerId ? `/mobile/ledgers/${ledgerId}/settlements/preview` : '/mobile/ledgers')}
    >
      {isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载相关账单...</Typography.Text>
        </MobilePanelCard>
      ) : scopedExpenses.length === 0 ? (
        <MobilePanelCard>
          <Empty description="当前没有相关账单" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <MobilePanelCard>
          <MobileCardTitle>账单列表</MobileCardTitle>
          <div className="mobile-stack compact">
            {scopedExpenses.map((expense) => (
              <MobileExpensePreviewCard
                key={expense.id}
                expense={expense}
                memberNameMap={memberNameMap}
                action={<MobileDetailLink onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}?readonly=1`)} />}
              />
            ))}
          </div>
        </MobilePanelCard>
      )}
    </MobilePage>
  );
}
