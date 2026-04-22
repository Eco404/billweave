import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';

import type { Expense, LedgerMember, SettlementBatch, SettlementPreview } from '../api/types';
import { filterExpensesByRelatedMember } from '../app/expenseRelations';
import {
  formatCents,
  formatDateTime,
  formatMemberFallback,
  parseApiDateTime,
} from '../app/format';
import { describeApiMessage } from '../api/client';
import { useI18n } from '../i18n';
import { BalanceTag } from './BalanceTag';
import { ExpenseDetailModal } from './ExpenseDetailModal';
import { RelatedExpensesModal } from './RelatedExpensesModal';

interface SettlementPreviewModalProps {
  open: boolean;
  ledgerId: string;
  expenses: Expense[];
  members: LedgerMember[];
  canPreview: boolean;
  canConfirm: boolean;
  onClose: () => void;
  onConfirmed: () => Promise<void> | void;
}

function sortExpensesNewestFirst(expenses: Expense[]) {
  return [...expenses].sort((left, right) => {
    const timeDiff =
      (parseApiDateTime(right.expense_date)?.valueOf() ?? 0) - (parseApiDateTime(left.expense_date)?.valueOf() ?? 0);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return right.id - left.id;
  });
}

function payerText(expense: Expense, memberNameMap: Map<number, string>) {
  if (expense.payers.length === 0) {
    return memberNameMap.get(expense.payer_member_id) ?? formatMemberFallback(expense.payer_member_id);
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? formatMemberFallback(payer.member_id)} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

export function SettlementPreviewModal({
  open,
  ledgerId,
  expenses,
  members,
  canPreview,
  canConfirm,
  onClose,
  onConfirmed,
}: SettlementPreviewModalProps) {
  const { t } = useI18n();
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<number[]>([]);
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);
  const [relatedMember, setRelatedMember] = useState<{ id: number; name: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const unsettledExpenses = useMemo(
    () => sortExpensesNewestFirst(expenses.filter((expense) => !expense.is_locked)),
    [expenses],
  );
  const normalizedSelectedIds = useMemo(
    () => [...selectedExpenseIds].sort((left, right) => left - right),
    [selectedExpenseIds],
  );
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
    enabled: open && canPreview && normalizedSelectedIds.length > 0,
    placeholderData: (previousData) => previousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const preview = previewQuery.data ?? null;
  const normalizedPreviewIds = useMemo(
    () => [...(preview?.expense_ids ?? [])].sort((left, right) => left - right),
    [preview],
  );
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

  const relatedExpenses = useMemo(() => {
    if (!relatedMember) {
      return [];
    }
    const selectedIds = new Set(selectedExpenseIds);
    return filterExpensesByRelatedMember(
      unsettledExpenses.filter((expense) => selectedIds.has(expense.id)),
      relatedMember.id,
    );
  }, [relatedMember, selectedExpenseIds, unsettledExpenses]);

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
      await onConfirmed();
      setDetailExpense(null);
      setRelatedMember(null);
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.settlement.confirm_failed'));
    },
  });

  useEffect(() => {
    if (!open) {
      setSelectedExpenseIds([]);
      setDetailExpense(null);
      setRelatedMember(null);
      setConfirmOpen(false);
      return;
    }

    const defaultIds = unsettledExpenses.map((expense) => expense.id);
    setSelectedExpenseIds((current) => {
      const currentSorted = [...current].sort((left, right) => left - right);
      if (
        currentSorted.length === defaultIds.length &&
        currentSorted.every((expenseId, index) => expenseId === defaultIds[index])
      ) {
        return current;
      }
      return defaultIds;
    });
  }, [open, unsettledExpenses]);

  useEffect(() => {
    if (!previewQuery.isError) {
      return;
    }
    message.error(previewQuery.error instanceof Error ? previewQuery.error.message : t('ui.settlement.preview_failed'));
  }, [previewQuery.error, previewQuery.errorUpdatedAt, previewQuery.isError, t]);

  const confirmDisabled =
    !canConfirm || !preview || selectedExpenseIds.length === 0 || isPreviewStale || previewQuery.isFetching;

  useEffect(() => {
    if (confirmDisabled && confirmOpen) {
      setConfirmOpen(false);
    }
  }, [confirmDisabled, confirmOpen]);

  return (
    <>
      <Modal
        open={open}
        title={t('ui.settlement.preview_title')}
        onCancel={onClose}
        width={1080}
        wrapClassName="billweave-modal"
        destroyOnHidden
        footer={null}
      >
        <div className="stack">
          {unsettledExpenses.length === 0 ? (
            <Alert type="info" message={t('ui.settlement.no_unsettled_expenses')} />
          ) : (
            <>
              <Space wrap className="workspace-actions">
                <Button onClick={() => setSelectedExpenseIds(unsettledExpenses.map((expense) => expense.id))}>
                  {t('ui.common.select_all')}
                </Button>
                <Button onClick={() => setSelectedExpenseIds([])}>{t('ui.common.clear_selection')}</Button>
                <Tag color="cyan">{t('ui.settlement.selected_count', { count: selectedExpenseIds.length })}</Tag>
              </Space>

              <div className="settlement-expense-table">
                <Table<Expense>
                  rowKey="id"
                  pagination={false}
                  size="small"
                  dataSource={unsettledExpenses}
                  scroll={{ y: 320 }}
                  rowSelection={{
                    selectedRowKeys: selectedExpenseIds,
                    onChange: (selectedRowKeys) => setSelectedExpenseIds(selectedRowKeys as number[]),
                  }}
                  columns={[
                    {
                      title: t('ui.common.amount'),
                      render: (_, record) => `${formatCents(record.total_amount_cents)} ${record.currency}`,
                    },
                    {
                      title: t('ui.common.date'),
                      render: (_, record) => formatDateTime(record.expense_date),
                    },
                    {
                      title: t('ui.common.payer'),
                      render: (_, record) => <Typography.Text>{payerText(record, memberNameMap)}</Typography.Text>,
                    },
                    {
                      title: t('ui.common.note'),
                      render: (_, record) => record.note || t('ui.common.none'),
                    },
                    {
                      title: t('ui.common.actions'),
                      render: (_, record) => (
                        <Button type="link" onClick={() => setDetailExpense(record)}>
                          {t('ui.common.details')}
                        </Button>
                      ),
                    },
                  ]}
                />
              </div>

              {selectedExpenseIds.length === 0 ? (
                <Alert type="warning" message={t('ui.settlement.select_at_least_one_expense')} />
              ) : null}
              {selectedExpenseIds.length > 0 && previewQuery.isFetching && !preview ? (
                <Alert type="info" message={t('ui.settlement.updating_preview')} />
              ) : null}

              {preview ? (
                <div
                  className={[
                    'stack',
                    'settlement-preview-results',
                    previewQuery.isFetching ? 'settlement-preview-results--updating' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <Table
                    rowKey="member_id"
                    pagination={false}
                    size="small"
                    dataSource={preview.balances}
                    onRow={(record) => ({
                      onClick: () => setRelatedMember({ id: record.member_id, name: record.member_name }),
                      style: { cursor: 'pointer' },
                    })}
                    columns={[
                      { title: t('ui.common.member'), dataIndex: 'member_name' },
                      { title: t('ui.common.paid'), render: (_, record) => formatCents(record.paid_total_cents) },
                      { title: t('ui.common.owed'), render: (_, record) => formatCents(record.owed_total_cents) },
                      { title: t('ui.common.balance'), render: (_, record) => <BalanceTag balanceCents={record.balance_cents} /> },
                    ]}
                  />
                  <Table
                    rowKey={(record) => `${record.from_member_id}-${record.to_member_id}-${record.amount_cents}`}
                    pagination={false}
                    size="small"
                    dataSource={preview.transfers}
                    locale={{ emptyText: t('ui.settlement.no_transfer_needed') }}
                    columns={[
                      {
                        title: t('ui.settlement.transfer_from'),
                        render: (_, record) => memberNameMap.get(record.from_member_id) ?? formatMemberFallback(record.from_member_id),
                      },
                      {
                        title: t('ui.settlement.transfer_to'),
                        render: (_, record) => memberNameMap.get(record.to_member_id) ?? formatMemberFallback(record.to_member_id),
                      },
                      {
                        title: t('ui.common.amount'),
                        render: (_, record) => formatCents(record.amount_cents),
                      },
                    ]}
                  />
                </div>
              ) : null}

              <Space className="modal-actions modal-actions-left">
                {canConfirm ? (
                  <Popconfirm
                    open={confirmOpen}
                    title={t('ui.settlement.confirm_title')}
                    description={t('ui.settlement.confirm_description')}
                    okText={t('ui.settlement.confirm_action')}
                    cancelText={t('ui.common.cancel')}
                    disabled={confirmDisabled}
                    okButtonProps={{ disabled: confirmDisabled, loading: confirmMutation.isPending }}
                    onOpenChange={(nextOpen) => setConfirmOpen(confirmDisabled ? false : nextOpen)}
                    onCancel={() => setConfirmOpen(false)}
                    onConfirm={() => confirmMutation.mutate()}
                  >
                    <Button type="primary" disabled={confirmDisabled} loading={confirmMutation.isPending}>
                      {t('ui.settlement.confirm_action')}
                    </Button>
                  </Popconfirm>
                ) : null}
                <Button onClick={onClose}>{t('ui.common.cancel')}</Button>
              </Space>
            </>
          )}
        </div>
      </Modal>

      <ExpenseDetailModal
        open={Boolean(detailExpense)}
        ledgerId={ledgerId}
        expense={detailExpense}
        members={members}
        onClose={() => setDetailExpense(null)}
      />

      <RelatedExpensesModal
        open={Boolean(relatedMember)}
        ledgerId={ledgerId}
        memberName={relatedMember?.name ?? ''}
        expenses={relatedExpenses}
        members={members}
        onClose={() => setRelatedMember(null)}
      />
    </>
  );
}
