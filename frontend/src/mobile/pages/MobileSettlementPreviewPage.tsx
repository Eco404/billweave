import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense, Ledger, LedgerMember, SettlementBatch, SettlementPreview } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import {
  MobileBalancesCard,
  MobileDetailLink,
  MobileExpensePreviewCard,
  MobileTransfersCard,
} from '../components/MobileFinanceCards';
import { MobilePanelCard, MobileSectionCard } from '../components/MobileCard';
import { normalizeExpenseIds, sameExpenseIds, useMobileBack, useMobileNavigate, useMobileRouteState } from '../navigation';
import { buildMemberNameMap, canManageLedger, canPreviewLedger, sortExpensesNewestFirst } from '../presentation';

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

function useLedgerPreviewContext(ledgerId?: string) {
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
  const [preview, setPreview] = useState<SettlementPreview | null>(storedState.preview);
  const [confirmArmed, setConfirmArmed] = useState(storedState.confirmArmed);
  const [expensesExpanded, setExpensesExpanded] = useState(storedState.expensesExpanded);
  const initializedRef = useRef(false);

  const { ledger, memberNameMap, unsettledExpenses, isLoading } = useLedgerPreviewContext(ledgerId);
  const canPreview = ledger ? canPreviewLedger(ledger.current_user_role) : false;
  const canConfirm = ledger ? canManageLedger(ledger.current_user_role) : false;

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
      goBack();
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
    if (isLoading) {
      return;
    }

    const availableIds = unsettledExpenses.map((expense) => expense.id);
    const filteredSelectedIds = normalizeExpenseIds(
      selectedExpenseIds.filter((expenseId) => availableIds.includes(expenseId)),
    );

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

      const previewExpenseIds = normalizeExpenseIds(preview?.expense_ids ?? []);
      if (!sameExpenseIds(previewExpenseIds, initialSelectedIds) && canPreview) {
        previewMutation.mutate(initialSelectedIds);
      }
      return;
    }

    if (!sameExpenseIds(filteredSelectedIds, selectedExpenseIds)) {
      setSelectedExpenseIds(filteredSelectedIds);
      setConfirmArmed(false);
      if (filteredSelectedIds.length === 0) {
        setPreview(null);
      } else if (canPreview) {
        previewMutation.mutate(filteredSelectedIds);
      }
    }
  }, [canPreview, isLoading, preview, previewMutation, selectedExpenseIds, unsettledExpenses]);

  const normalizedSelectedIds = normalizeExpenseIds(selectedExpenseIds);
  const normalizedPreviewIds = normalizeExpenseIds(preview?.expense_ids ?? []);
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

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
              disabled={!preview || selectedExpenseIds.length === 0 || isPreviewStale}
              onClick={() => confirmMutation.mutate()}
            >
              再次确认结算
            </Button>
          </div>
        )
      : canConfirm
        ? (
            <div className="mobile-footer-actions">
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
                disabled={!preview || selectedExpenseIds.length === 0 || isPreviewStale}
                onClick={() => setConfirmArmed(true)}
              >
                确认结算
              </Button>
            </div>
          )
        : (
            <Button
              type="primary"
              block
              disabled={selectedExpenseIds.length === 0}
              loading={previewMutation.isPending}
              onClick={() => previewMutation.mutate(selectedExpenseIds)}
            >
              更新预览
            </Button>
          );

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
            <Tag color="cyan">{`已选 ${selectedExpenseIds.length} 笔`}</Tag>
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
                  selected={selectedExpenseIds.includes(expense.id)}
                  onToggleSelected={(checked) => toggleExpense(expense.id, checked)}
                  action={<MobileDetailLink onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}`)} />}
                />
              ))}
            </div>
          </MobileSectionCard>
        )}

        {selectedExpenseIds.length === 0 ? <Alert type="warning" message="请至少选择一笔账单后再生成预览。" /> : null}
        {isPreviewStale ? <Alert type="warning" message="账单范围已变化，请先点击“更新预览”。" /> : null}
        {confirmArmed && canConfirm ? <Alert type="warning" message="确认后，选中的账单会被锁定为已结算状态。" /> : null}

        {preview ? (
          <>
            <MobileBalancesCard balances={preview.balances} />
            <MobileTransfersCard
              transfers={preview.transfers}
              memberNameMap={memberNameMap}
              emptyText="本次范围内无需转账。"
            />
          </>
        ) : null}
      </div>
    </MobilePage>
  );
}
