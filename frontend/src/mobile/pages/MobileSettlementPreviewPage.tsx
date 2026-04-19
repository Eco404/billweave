import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { MobileBalancesCard, MobileDetailLink, MobileExpensePreviewCard, MobileTransfersCard } from '../components/MobileFinanceCards';
import { MobilePanelCard, MobileSectionCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';
import { normalizeExpenseIds, useMobileBack, useMobileNavigate, useMobileRouteState } from '../navigation';
import { buildMemberNameMap, canManageLedger, canPreviewLedger, sortExpensesNewestFirst } from '../presentation';

interface SettlementPreviewPageState {
  selectedExpenseIds: number[];
  confirmArmed: boolean;
  expensesExpanded: boolean;
}

const DEFAULT_PAGE_STATE: SettlementPreviewPageState = {
  selectedExpenseIds: [],
  confirmArmed: false,
  expensesExpanded: false,
};

export function useLedgerPreviewContext(ledgerId?: string) {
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

  return {
    ledger: ledgerQuery.data ?? null,
    memberNameMap: buildMemberNameMap(membersQuery.data ?? []),
    unsettledExpenses: useMemo(
      () => sortExpensesNewestFirst((expensesQuery.data ?? []).filter((expense) => !expense.is_locked)),
      [expensesQuery.data],
    ),
    isLoading: ledgerQuery.isLoading || membersQuery.isLoading || expensesQuery.isLoading,
  };
}

export function MobileSettlementPreviewPage() {
  const { ledgerId } = useParams();
  const navigate = useMobileNavigate();
  const goBack = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers');
  const queryClient = useQueryClient();
  const [storedState, setStoredState] = useMobileRouteState<SettlementPreviewPageState>(
    'settlement-preview',
    DEFAULT_PAGE_STATE,
  );
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<number[]>(storedState.selectedExpenseIds);
  const [confirmArmed, setConfirmArmed] = useState(storedState.confirmArmed);
  const [expensesExpanded, setExpensesExpanded] = useState(storedState.expensesExpanded);

  const { ledger, memberNameMap, unsettledExpenses, isLoading } = useLedgerPreviewContext(ledgerId);
  const canPreview = ledger ? canPreviewLedger(ledger.current_user_role) : false;
  const canConfirm = ledger ? canManageLedger(ledger.current_user_role) : false;

  const normalizedSelectedIds = useMemo(
    () => normalizeExpenseIds(selectedExpenseIds),
    [selectedExpenseIds],
  );
  const selectionKey = normalizedSelectedIds.join(',');

  const previewQuery = useQuery({
    queryKey: ['settlement-preview', ledgerId, selectionKey],
    queryFn: () => api.post<SettlementPreview>(`/ledgers/${ledgerId}/settlements/preview`, { expense_ids: normalizedSelectedIds }),
    enabled: canPreview && normalizedSelectedIds.length > 0,
    placeholderData: (previousData) => previousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const preview = previewQuery.data ?? null;
  const normalizedPreviewIds = useMemo(
    () => normalizeExpenseIds(preview?.expense_ids ?? []),
    [preview],
  );
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

  const confirmMutation = useMutation({
    mutationFn: () =>
      api.post<SettlementBatch>(`/ledgers/${ledgerId}/settlement-batches/confirm`, {
        scope_hash: preview?.scope_hash,
        mode: 'manual',
        expense_ids: normalizedSelectedIds,
      }),
    onSuccess: async () => {
      message.success('结算已确认');
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      goBack();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '确认结算失败');
    },
  });

  useEffect(() => {
    setStoredState({
      selectedExpenseIds,
      confirmArmed,
      expensesExpanded,
    });
  }, [confirmArmed, expensesExpanded, selectedExpenseIds, setStoredState]);

  useEffect(() => {
    if (isLoading) {
      return;
    }

    const availableIds = unsettledExpenses.map((expense) => expense.id);
    const defaultIds = availableIds;

    setSelectedExpenseIds((current) => {
      const filteredCurrent = normalizeExpenseIds(current.filter((expenseId) => availableIds.includes(expenseId)));
      const next = filteredCurrent.length > 0 ? filteredCurrent : defaultIds;
      if (next.length === filteredCurrent.length && next.every((expenseId, index) => expenseId === filteredCurrent[index])) {
        return current;
      }
      setConfirmArmed(false);
      return next;
    });
  }, [isLoading, unsettledExpenses]);

  useEffect(() => {
    if (!previewQuery.isError) {
      return;
    }
    message.error(previewQuery.error instanceof Error ? previewQuery.error.message : '结算预览失败');
  }, [previewQuery.error, previewQuery.errorUpdatedAt, previewQuery.isError]);

  const toggleExpense = (expenseId: number, checked: boolean) => {
    setConfirmArmed(false);
    setSelectedExpenseIds((current) =>
      checked ? normalizeExpenseIds([...current, expenseId]) : current.filter((id) => id !== expenseId),
    );
  };

  const footerActions = !canPreview
    ? null
    : confirmArmed && canConfirm
      ? (
          <div className="mobile-footer-actions">
            <Button block onClick={() => setConfirmArmed(false)}>
              取消
            </Button>
            <Button
              type="primary"
              danger
              block
              loading={confirmMutation.isPending}
              disabled={!preview || normalizedSelectedIds.length === 0 || isPreviewStale || previewQuery.isFetching}
              onClick={() => confirmMutation.mutate()}
            >
              再次确认结算
            </Button>
          </div>
        )
      : canConfirm
        ? (
            <Button
              type="primary"
              block
              disabled={!preview || normalizedSelectedIds.length === 0 || isPreviewStale || previewQuery.isFetching}
              onClick={() => setConfirmArmed(true)}
            >
              确认结算
            </Button>
          )
        : null;

  return (
    <MobilePage
      title="结算预览"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={footerActions}
    >
      <div className="mobile-stack">
        <MobilePanelCard compact>
          <div className="mobile-card-title">结算范围</div>
          <Space size={[8, 8]} wrap>
            <Tag color="cyan">{`已选 ${normalizedSelectedIds.length} 笔`}</Tag>
            <Button size="small" onClick={() => setSelectedExpenseIds(unsettledExpenses.map((expense) => expense.id))}>
              全选
            </Button>
            <Button size="small" onClick={() => setSelectedExpenseIds([])}>
              清空
            </Button>
          </Space>
        </MobilePanelCard>

        {unsettledExpenses.length === 0 ? (
          <MobilePanelCard>
            <Empty description="当前没有可结算账单" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </MobilePanelCard>
        ) : (
          <MobileSectionCard
            title="待结算账单"
            count={<Typography.Text type="secondary">{`${unsettledExpenses.length} 笔`}</Typography.Text>}
            expanded={expensesExpanded}
            onToggle={() => setExpensesExpanded((value) => !value)}
          >
            <div className="mobile-stack compact">
              {unsettledExpenses.map((expense) => (
                <MobileExpensePreviewCard
                  key={expense.id}
                  expense={expense}
                  memberNameMap={memberNameMap}
                  selected={normalizedSelectedIds.includes(expense.id)}
                  onToggleSelected={(checked) => toggleExpense(expense.id, checked)}
                  action={<MobileDetailLink onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}?readonly=1`)} />}
                />
              ))}
            </div>
          </MobileSectionCard>
        )}

        {normalizedSelectedIds.length === 0 ? <Alert type="warning" message="请至少选择一笔账单后再生成预览。" /> : null}
        {normalizedSelectedIds.length > 0 && previewQuery.isFetching && !preview ? (
          <Alert type="info" message="正在更新结算预览..." />
        ) : null}
        {confirmArmed && canConfirm ? <Alert type="warning" message="确认后，选中的账单会被锁定为已结算状态。" /> : null}

        {preview ? (
          <div
            className={[
              'mobile-stack',
              'mobile-preview-results',
              previewQuery.isFetching ? 'mobile-preview-results--updating' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <MobileBalancesCard
              balances={preview.balances}
              onRowClick={(balance) =>
                navigate(`/mobile/ledgers/${ledgerId}/related-expenses`, {
                  state: {
                    expenseIds: normalizedSelectedIds,
                    memberId: balance.member_id,
                    memberName: balance.member_name,
                    backFallback: `/mobile/ledgers/${ledgerId}/settlements/preview`,
                  },
                })
              }
            />
            <MobileTransfersCard transfers={preview.transfers} memberNameMap={memberNameMap} emptyText="本次范围内无需转账。" />
          </div>
        ) : null}
      </div>
    </MobilePage>
  );
}
