import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { describeApiMessage } from '../../api/client';
import { useI18n } from '../../i18n';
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
  const { t } = useI18n();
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

  const normalizedSelectedIds = useMemo(() => normalizeExpenseIds(selectedExpenseIds), [selectedExpenseIds]);
  const selectionKey = normalizedSelectedIds.join(',');

  const previewQuery = useQuery({
    queryKey: ['settlement-preview', ledgerId, selectionKey],
    queryFn: async () => {
      const response = await fetch(`/api/ledgers/${ledgerId}/settlements/preview`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_ids: normalizedSelectedIds }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const detail =
          payload && typeof payload === 'object' && 'detail' in payload ? (payload as { detail: unknown }).detail : null;
        throw new Error(describeApiMessage(detail as never, t('ui.settlement.preview_failed')));
      }
      return payload as SettlementPreview;
    },
    enabled: canPreview && normalizedSelectedIds.length > 0,
    placeholderData: (previousData) => previousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const preview = previewQuery.data ?? null;
  const normalizedPreviewIds = useMemo(() => normalizeExpenseIds(preview?.expense_ids ?? []), [preview]);
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

  const confirmMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/ledgers/${ledgerId}/settlement-batches/confirm`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope_hash: preview?.scope_hash,
          mode: 'manual',
          expense_ids: normalizedSelectedIds,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const detail =
          payload && typeof payload === 'object' && 'detail' in payload ? (payload as { detail: unknown }).detail : null;
        throw new Error(describeApiMessage(detail as never, t('ui.settlement.confirm_failed')));
      }
      return payload as SettlementBatch;
    },
    onSuccess: async () => {
      message.success(t('ui.settlement.confirm_success'));
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      goBack();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.settlement.confirm_failed'));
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
    message.error(previewQuery.error instanceof Error ? previewQuery.error.message : t('ui.settlement.preview_failed'));
  }, [previewQuery.error, previewQuery.errorUpdatedAt, previewQuery.isError, t]);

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
              {t('ui.common.cancel')}
            </Button>
            <Button
              type="primary"
              danger
              block
              loading={confirmMutation.isPending}
              disabled={!preview || normalizedSelectedIds.length === 0 || isPreviewStale || previewQuery.isFetching}
              onClick={() => confirmMutation.mutate()}
            >
              {t('ui.mobile_settlement_preview.confirm_again')}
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
              {t('ui.settlement.confirm_action')}
            </Button>
          )
        : null;

  return (
    <MobilePage
      title={t('ui.settlement.preview_title')}
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={footerActions}
    >
      <div className="mobile-stack">
        <MobilePanelCard compact>
          <div className="mobile-card-title">{t('ui.mobile_settlement_preview.scope_title')}</div>
          <Space size={[8, 8]} wrap>
            <Tag color="cyan">{t('ui.settlement.selected_count', { count: normalizedSelectedIds.length })}</Tag>
            <Button size="small" onClick={() => setSelectedExpenseIds(unsettledExpenses.map((expense) => expense.id))}>
              {t('ui.common.select_all')}
            </Button>
            <Button size="small" onClick={() => setSelectedExpenseIds([])}>
              {t('ui.common.clear_selection')}
            </Button>
          </Space>
        </MobilePanelCard>

        {unsettledExpenses.length === 0 ? (
          <MobilePanelCard>
            <Empty description={t('ui.settlement.no_unsettled_expenses')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </MobilePanelCard>
        ) : (
          <MobileSectionCard
            title={t('ui.mobile_settlement_preview.expenses_title')}
            count={<Typography.Text type="secondary">{t('ui.mobile_settlement_preview.expense_count', { count: unsettledExpenses.length })}</Typography.Text>}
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

        {normalizedSelectedIds.length === 0 ? <Alert type="warning" message={t('ui.settlement.select_at_least_one_expense')} /> : null}
        {normalizedSelectedIds.length > 0 && previewQuery.isFetching && !preview ? (
          <Alert type="info" message={t('ui.settlement.updating_preview')} />
        ) : null}
        {confirmArmed && canConfirm ? <Alert type="warning" message={t('ui.settlement.confirm_description')} /> : null}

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
            <MobileTransfersCard
              transfers={preview.transfers}
              memberNameMap={memberNameMap}
              emptyText={t('ui.settlement.no_transfer_needed')}
            />
          </div>
        ) : null}
      </div>
    </MobilePage>
  );
}
