import { DeleteOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { formatDateTime } from '../../app/format';
import { MobileBalancesCard, MobileDetailLink, MobileExpensePreviewCard, MobileTransfersCard } from '../components/MobileFinanceCards';
import { MobilePanelCard, MobileSectionCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';
import { SwipeRow } from '../components/SwipeRow';
import { useMobileBack, useMobileNavigate, useMobileRouteState } from '../navigation';
import { buildMemberNameMap, canManageLedger, getBatchExpenseRangeText, sortExpensesNewestFirst } from '../presentation';

interface SettlementBatchDetailState {
  cancelArmed: boolean;
  includedExpensesExpanded: boolean;
}

const DEFAULT_DETAIL_STATE: SettlementBatchDetailState = {
  cancelArmed: false,
  includedExpensesExpanded: false,
};

export function MobileSettlementBatchDetailPage() {
  const { ledgerId, batchId } = useParams();
  const navigate = useMobileNavigate();
  const goBack = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}/manage` : '/mobile/ledgers');
  const queryClient = useQueryClient();
  const [storedState, setStoredState] = useMobileRouteState<SettlementBatchDetailState>(
    'settlement-batch-detail',
    DEFAULT_DETAIL_STATE,
  );
  const [cancelArmed, setCancelArmed] = useState(storedState.cancelArmed);
  const [includedExpensesExpanded, setIncludedExpensesExpanded] = useState(storedState.includedExpensesExpanded);

  const ledgerQuery = useQuery({
    queryKey: ['ledger', ledgerId],
    queryFn: () => api.get<Ledger>(`/ledgers/${ledgerId}`),
    enabled: Boolean(ledgerId),
  });

  const membersQuery = useQuery({
    queryKey: ['members', ledgerId],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`),
    enabled: Boolean(ledgerId),
  });

  const expensesQuery = useQuery({
    queryKey: ['expenses', ledgerId],
    queryFn: () => api.get<Expense[]>(`/ledgers/${ledgerId}/expenses`),
    enabled: Boolean(ledgerId),
  });

  const batchesQuery = useQuery({
    queryKey: ['settlement-batches', ledgerId],
    queryFn: () => api.get<SettlementBatch[]>(`/ledgers/${ledgerId}/settlement-batches`),
    enabled: Boolean(ledgerId),
  });

  const detailQuery = useQuery({
    queryKey: ['settlement-batch-detail', ledgerId, batchId],
    queryFn: () => api.get<SettlementPreview>(`/ledgers/${ledgerId}/settlement-batches/${batchId}/detail-preview`),
    enabled: Boolean(ledgerId && batchId),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.post<SettlementBatch>(`/ledgers/${ledgerId}/settlement-batches/${batchId}/cancel`),
    onSuccess: async () => {
      message.success('结算已撤销');
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      goBack();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '撤销结算失败');
    },
  });

  const batch = (batchesQuery.data ?? []).find((item) => String(item.id) === batchId) ?? null;
  const expenseMap = useMemo(
    () => new Map((expensesQuery.data ?? []).map((expense) => [expense.id, expense])),
    [expensesQuery.data],
  );
  const batchExpenses = useMemo(
    () =>
      batch
        ? sortExpensesNewestFirst(
            batch.expense_ids
              .map((expenseId) => expenseMap.get(expenseId))
              .filter((expense): expense is Expense => Boolean(expense)),
          )
        : [],
    [batch, expenseMap],
  );
  const memberNameMap = useMemo(() => buildMemberNameMap(membersQuery.data ?? []), [membersQuery.data]);
  const canCancel = ledgerQuery.data ? canManageLedger(ledgerQuery.data.current_user_role) : false;

  useEffect(() => {
    setStoredState({
      cancelArmed,
      includedExpensesExpanded,
    });
  }, [cancelArmed, includedExpensesExpanded, setStoredState]);

  return (
    <MobilePage
      title="结算明细"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}/manage` : '/mobile/ledgers'}
      stickyFooter={
        canCancel && batch ? (
          cancelArmed ? (
            <div className="mobile-footer-actions">
              <Button block onClick={() => setCancelArmed(false)}>
                取消
              </Button>
              <Button type="primary" danger block loading={cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>
                再次确认撤销
              </Button>
            </div>
          ) : (
            <Button type="primary" danger block onClick={() => setCancelArmed(true)}>
              撤销结算
            </Button>
          )
        ) : null
      }
    >
      {batchesQuery.isLoading || detailQuery.isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载结算明细...</Typography.Text>
        </MobilePanelCard>
      ) : !batch ? (
        <MobilePanelCard>
          <Empty description="未找到该结算批次" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <div className="mobile-stack">
          <MobilePanelCard compact>
            <div className="mobile-card-title">批次信息</div>
            <div className="mobile-kv-list">
              <div className="mobile-kv-row">
                <div>
                  <div className="mobile-kv-title">确认时间</div>
                  <div className="mobile-kv-caption">{formatDateTime(batch.confirmed_at ?? batch.created_at)}</div>
                </div>
                <div className="mobile-kv-value">{batch.mode === 'manual' ? '手动' : '定时'}</div>
              </div>
              <div className="mobile-kv-row">
                <div>
                  <div className="mobile-kv-title">账单范围</div>
                  <div className="mobile-kv-caption">{getBatchExpenseRangeText(batch, expenseMap)}</div>
                </div>
                <div className="mobile-kv-value">{`${batch.expense_ids.length} 笔`}</div>
              </div>
            </div>
          </MobilePanelCard>

          {cancelArmed ? <Alert type="warning" message="撤销后，相关账单会重新回到未结清状态。" /> : null}

          <MobileSectionCard
            title="包含账单"
            count={<Typography.Text type="secondary">{`${batchExpenses.length} 笔`}</Typography.Text>}
            expanded={includedExpensesExpanded}
            onToggle={() => setIncludedExpensesExpanded((value) => !value)}
          >
            {batchExpenses.length > 0 ? (
              <div className="mobile-stack compact">
                {batchExpenses.map((expense) => (
                  <MobileExpensePreviewCard
                    key={expense.id}
                    expense={expense}
                    memberNameMap={memberNameMap}
                    action={<MobileDetailLink onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}`)} />}
                  />
                ))}
              </div>
            ) : (
              <Typography.Text type="secondary">没有可展示的账单。</Typography.Text>
            )}
          </MobileSectionCard>

          {detailQuery.isError ? (
            <Alert type="error" message={detailQuery.error instanceof Error ? detailQuery.error.message : '加载失败'} />
          ) : detailQuery.data ? (
            <>
              <MobileBalancesCard
                balances={detailQuery.data.balances}
                onRowClick={(balance) =>
                  navigate(`/mobile/ledgers/${ledgerId}/related-expenses`, {
                    state: {
                      expenseIds: batch.expense_ids,
                      memberId: balance.member_id,
                      memberName: balance.member_name,
                      backFallback: `/mobile/ledgers/${ledgerId}/settlement-batches/${batchId}`,
                    },
                  })
                }
              />
              <MobileTransfersCard
                transfers={detailQuery.data.transfers}
                memberNameMap={memberNameMap}
                emptyText="该批次范围内无需转账。"
              />
            </>
          ) : null}
        </div>
      )}
    </MobilePage>
  );
}
