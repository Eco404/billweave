import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Empty, Space, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { formatCents, formatDateTime } from '../../app/format';
import { BalanceTag } from '../../components/BalanceTag';
import { MobilePage } from '../components/MobilePage';
import {
  normalizeExpenseIds,
  sameExpenseIds,
  useMobileBack,
  useMobileNavigate,
  useMobileRouteState,
} from '../navigation';
import {
  buildMemberNameMap,
  canManageLedger,
  canWriteLedger,
  getExpenseDetailText,
  getExpensePayerText,
  sortExpensesNewestFirst,
} from '../presentation';

interface SettlementPreviewPageState {
  selectedExpenseIds: number[];
  preview: SettlementPreview | null;
  confirmArmed: boolean;
  expensesExpanded: boolean;
}

const DEFAULT_PAGE_STATE: SettlementPreviewPageState = {
  selectedExpenseIds: [],
  preview: null,
  confirmArmed: false,
  expensesExpanded: false,
};

export function MobileSettlementPreviewPage() {
  const { ledgerId } = useParams();
  const navigate = useMobileNavigate();
  const goBackToLedger = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers');
  const queryClient = useQueryClient();
  const [storedState, setStoredState] = useMobileRouteState<SettlementPreviewPageState>(
    'settlement-preview',
    DEFAULT_PAGE_STATE,
  );
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<number[]>(storedState.selectedExpenseIds);
  const [preview, setPreview] = useState<SettlementPreview | null>(storedState.preview);
  const [confirmArmed, setConfirmArmed] = useState(storedState.confirmArmed);
  const [expensesExpanded, setExpensesExpanded] = useState(storedState.expensesExpanded);
  const initializedRef = useRef(false);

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

  const members = membersQuery.data ?? [];
  const memberNameMap = useMemo(() => buildMemberNameMap(members), [members]);
  const unsettledExpenses = useMemo(
    () => sortExpensesNewestFirst((expensesQuery.data ?? []).filter((expense) => !expense.is_locked)),
    [expensesQuery.data],
  );
  const canPreview = ledgerQuery.data ? canWriteLedger(ledgerQuery.data.current_user_role) : false;
  const canConfirm = ledgerQuery.data ? canManageLedger(ledgerQuery.data.current_user_role) : false;
  const previewMutation = useMutation({
    mutationFn: (expenseIds: number[]) =>
      api.post<SettlementPreview>(`/ledgers/${ledgerId}/settlements/preview`, { expense_ids: expenseIds }),
    onSuccess: (data) => {
      setPreview(data);
      setConfirmArmed(false);
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '结算预览失败');
    },
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      api.post<SettlementBatch>(`/ledgers/${ledgerId}/settlement-batches/confirm`, {
        scope_hash: preview?.scope_hash,
        mode: 'manual',
        expense_ids: selectedExpenseIds,
      }),
    onSuccess: async () => {
      message.success('结算已确认');
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      goBackToLedger();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '确认结算失败');
    },
  });

  useEffect(() => {
    setStoredState({
      selectedExpenseIds,
      preview,
      confirmArmed,
      expensesExpanded,
    });
  }, [confirmArmed, expensesExpanded, preview, selectedExpenseIds, setStoredState]);

  useEffect(() => {
    if (expensesQuery.isLoading) {
      return;
    }

    const availableIds = unsettledExpenses.map((expense) => expense.id);
    const filteredSelectedIds = normalizeExpenseIds(selectedExpenseIds.filter((expenseId) => availableIds.includes(expenseId)));

    if (!initializedRef.current) {
      initializedRef.current = true;
      const initialSelectedIds = filteredSelectedIds.length > 0 ? filteredSelectedIds : availableIds;

      if (!sameExpenseIds(initialSelectedIds, selectedExpenseIds)) {
        setSelectedExpenseIds(initialSelectedIds);
      }

      if (initialSelectedIds.length === 0) {
        setPreview(null);
        return;
      }

      const previewExpenseIds = normalizeExpenseIds(
        (preview?.expense_ids ?? []).filter((expenseId) => availableIds.includes(expenseId)),
      );
      if (!sameExpenseIds(previewExpenseIds, initialSelectedIds)) {
        previewMutation.mutate(initialSelectedIds);
      }
      return;
    }

    if (!sameExpenseIds(filteredSelectedIds, selectedExpenseIds)) {
      setSelectedExpenseIds(filteredSelectedIds);
      setConfirmArmed(false);
      if (filteredSelectedIds.length === 0) {
        setPreview(null);
      } else {
        previewMutation.mutate(filteredSelectedIds);
      }
    }
  }, [expensesQuery.isLoading, preview, previewMutation, selectedExpenseIds, unsettledExpenses]);

  const normalizedSelectedIds = normalizeExpenseIds(selectedExpenseIds);
  const normalizedPreviewIds = normalizeExpenseIds(preview?.expense_ids ?? []);
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

  const toggleExpense = (expenseId: number, checked: boolean) => {
    setConfirmArmed(false);
    setSelectedExpenseIds((current) => {
      if (checked) {
        return normalizeExpenseIds([...current, expenseId]);
      }
      return current.filter((id) => id !== expenseId);
    });
  };

  const footerActions = canPreview ? (
    <div className="mobile-footer-actions">
      {confirmArmed ? (
        <>
          <Button block onClick={() => setConfirmArmed(false)}>
            取消
          </Button>
          <Button
            type="primary"
            danger
            block
            loading={confirmMutation.isPending}
            disabled={!canConfirm || !preview || selectedExpenseIds.length === 0 || isPreviewStale}
            onClick={() => confirmMutation.mutate()}
          >
            再次确认结算
          </Button>
        </>
      ) : (
        <>
          <Button
            block
            disabled={selectedExpenseIds.length === 0}
            loading={previewMutation.isPending}
            onClick={() => previewMutation.mutate(selectedExpenseIds)}
          >
            更新预览
          </Button>
          <Button
            type="primary"
            block
            disabled={!canConfirm || !preview || selectedExpenseIds.length === 0 || isPreviewStale}
            onClick={() => setConfirmArmed(true)}
          >
            确认结算
          </Button>
        </>
      )}
    </div>
  ) : null;

  return (
    <MobilePage
      title="结算预览"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}/manage` : '/mobile/ledgers'}
      stickyFooter={footerActions}
    >
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel mobile-stack compact">
          <div className="mobile-card-title">结算范围</div>
          <Space size={[8, 8]} wrap>
            <Tag color="cyan">{`已选 ${selectedExpenseIds.length} 笔`}</Tag>
            <Button size="small" onClick={() => setSelectedExpenseIds(unsettledExpenses.map((expense) => expense.id))}>
              全选
            </Button>
            <Button size="small" onClick={() => setSelectedExpenseIds([])}>
              清空
            </Button>
          </Space>
        </section>

        {unsettledExpenses.length === 0 ? (
          <section className="mobile-surface-card mobile-panel">
            <Empty description="当前没有可结算账单" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </section>
        ) : (
          <section className="mobile-surface-card">
            <div className="mobile-section-header">
              <div className="mobile-section-title">
                <strong>待结算账单</strong>
                <Typography.Text type="secondary">{`${unsettledExpenses.length} 笔`}</Typography.Text>
              </div>
              <button type="button" className="mobile-section-toggle" onClick={() => setExpensesExpanded((value) => !value)}>
                {expensesExpanded ? '收起' : '展开'}
              </button>
            </div>
            {expensesExpanded ? (
              <div className="mobile-section-body">
                <div className="mobile-stack compact">
                  {unsettledExpenses.map((expense) => (
                    <div key={expense.id} className="mobile-subcard mobile-preview-card">
                      <div className="mobile-preview-card-header">
                        <div className="mobile-select-main">
                          <Checkbox
                            checked={selectedExpenseIds.includes(expense.id)}
                            onChange={(event) => toggleExpense(expense.id, event.target.checked)}
                          />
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
              </div>
            ) : null}
          </section>
        )}

        {selectedExpenseIds.length === 0 ? <Alert type="warning" message="请至少选择一笔账单后再生成预览。" /> : null}
        {isPreviewStale ? <Alert type="warning" message="账单选择已变化，请先点击“更新预览”。" /> : null}
        {confirmArmed ? <Alert type="warning" message="确认后，选中的账单会被锁定为已结清状态。" /> : null}

        {preview ? (
          <>
            <section className="mobile-surface-card mobile-panel">
              <div className="mobile-card-title">余额</div>
              <div className="mobile-kv-list">
                {preview.balances.map((balance) => (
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
              {preview.transfers.length > 0 ? (
                <div className="mobile-kv-list">
                  {preview.transfers.map((transfer, index) => (
                    <div key={`${transfer.from_member_id}-${transfer.to_member_id}-${transfer.amount_cents}-${index}`} className="mobile-kv-row">
                      <div>
                        <div className="mobile-kv-title">
                          {(memberNameMap.get(transfer.from_member_id) ?? `成员 ${transfer.from_member_id}`) +
                            ' -> ' +
                            (memberNameMap.get(transfer.to_member_id) ?? `成员 ${transfer.to_member_id}`)}
                        </div>
                      </div>
                      <div className="mobile-kv-value">{formatCents(transfer.amount_cents)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <Typography.Text type="secondary">本次范围内无需转账。</Typography.Text>
              )}
            </section>
          </>
        ) : null}
      </div>
    </MobilePage>
  );
}
