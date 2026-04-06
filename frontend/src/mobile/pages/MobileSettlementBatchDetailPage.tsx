import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { formatCents, formatDateTime } from '../../app/format';
import { BalanceTag } from '../../components/BalanceTag';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate, useMobileRouteState } from '../navigation';
import {
  buildMemberNameMap,
  canManageLedger,
  getBatchExpenseRangeText,
  getExpenseDetailText,
  getExpensePayerText,
  sortExpensesNewestFirst,
} from '../presentation';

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
      navigate(`/mobile/ledgers/${ledgerId}/manage`, { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '撤销结算失败');
    },
  });

  useEffect(() => {
    setStoredState({
      cancelArmed,
      includedExpensesExpanded,
    });
  }, [cancelArmed, includedExpensesExpanded, setStoredState]);

  const batch = (batchesQuery.data ?? []).find((item) => String(item.id) === batchId) ?? null;
  const expenses = expensesQuery.data ?? [];
  const expenseMap = useMemo(() => new Map(expenses.map((expense) => [expense.id, expense])), [expenses]);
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
  return (
    <MobilePage
      title="结算明细"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}/manage` : '/mobile/ledgers'}
      stickyFooter={
        canCancel && batch ? (
          <div className="mobile-footer-actions">
            {cancelArmed ? (
              <>
                <Button block onClick={() => setCancelArmed(false)}>
                  取消
                </Button>
                <Button type="primary" danger block loading={cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>
                  再次确认撤销
                </Button>
              </>
            ) : (
              <Button type="primary" danger block onClick={() => setCancelArmed(true)}>
                撤销结算
              </Button>
            )}
          </div>
        ) : null
      }
    >
      {batchesQuery.isLoading || detailQuery.isLoading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载结算明细...</Typography.Text>
        </div>
      ) : !batch ? (
        <div className="mobile-surface-card mobile-panel">
          <Empty description="未找到该结算批次" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </div>
      ) : (
        <div className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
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
          </section>

          {cancelArmed ? <Alert type="warning" message="撤销后，相关账单会重新回到未结清状态。" /> : null}

          <section className="mobile-surface-card">
            <div className="mobile-section-header">
              <div className="mobile-section-title">
                <strong>包含账单</strong>
                <Typography.Text type="secondary">{`${batchExpenses.length} 笔`}</Typography.Text>
              </div>
              <button
                type="button"
                className="mobile-section-toggle"
                onClick={() => setIncludedExpensesExpanded((value) => !value)}
              >
                {includedExpensesExpanded ? '收起' : '展开'}
              </button>
            </div>
            {includedExpensesExpanded ? (
              <div className="mobile-section-body">
                {batchExpenses.length > 0 ? (
                  <div className="mobile-stack compact">
                    {batchExpenses.map((expense) => (
                      <div key={expense.id} className="mobile-subcard mobile-preview-card">
                        <div className="mobile-preview-card-header">
                          <div className="mobile-select-content">
                            <div className="mobile-select-title-row">
                              <strong>{formatCents(expense.total_amount_cents)}</strong>
                              <Typography.Text type="secondary">{formatDateTime(expense.expense_date)}</Typography.Text>
                            </div>
                            <div className="mobile-select-caption">{getExpensePayerText(expense, memberNameMap)}</div>
                            <div className="mobile-select-caption">
                              {getExpenseDetailText(expense, memberNameMap) || '无分摊条目'}
                            </div>
                            <div className="mobile-select-caption">{expense.note || '无备注'}</div>
                          </div>
                          <div className="mobile-preview-card-actions">
                            <Button
                              type="link"
                              onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}`)}
                            >
                              明细
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">没有可展示的账单。</Typography.Text>
                )}
              </div>
            ) : null}
          </section>

          {detailQuery.isError ? (
            <Alert type="error" message={detailQuery.error instanceof Error ? detailQuery.error.message : '加载失败'} />
          ) : detailQuery.data ? (
            <>
              <section className="mobile-surface-card mobile-panel">
                <div className="mobile-card-title">余额</div>
                <div className="mobile-kv-list">
                  {detailQuery.data.balances.map((balance) => (
                    <div key={balance.member_id} className="mobile-kv-row">
                      <div>
                        <div className="mobile-kv-title">{balance.member_name}</div>
                        <div className="mobile-kv-caption">
                          已付 {formatCents(balance.paid_total_cents)} / 应承担 {formatCents(balance.owed_total_cents)}
                        </div>
                      </div>
                      <BalanceTag balanceCents={balance.balance_cents} />
                    </div>
                  ))}
                </div>
              </section>

              <section className="mobile-surface-card mobile-panel">
                <div className="mobile-card-title">转账建议</div>
                {detailQuery.data.transfers.length > 0 ? (
                  <div className="mobile-kv-list">
                    {detailQuery.data.transfers.map((transfer, index) => (
                      <div
                        key={`${transfer.from_member_id}-${transfer.to_member_id}-${transfer.amount_cents}-${index}`}
                        className="mobile-kv-row"
                      >
                        <div className="mobile-kv-title">
                          {(memberNameMap.get(transfer.from_member_id) ?? `成员 ${transfer.from_member_id}`) +
                            ' -> ' +
                            (memberNameMap.get(transfer.to_member_id) ?? `成员 ${transfer.to_member_id}`)}
                        </div>
                        <div className="mobile-kv-value">{formatCents(transfer.amount_cents)}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">该批次范围内无需转账。</Typography.Text>
                )}
              </section>
            </>
          ) : null}
        </div>
      )}
    </MobilePage>
  );
}
