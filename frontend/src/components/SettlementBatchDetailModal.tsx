import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Table, Typography } from 'antd';

import { filterExpensesByRelatedMember } from '../app/expenseRelations';
import { api } from '../api/client';
import {
  formatCents,
  formatDateTime,
  formatMemberFallback,
  formatSettlementBatchStatus,
  parseApiDateTime,
} from '../app/format';
import type { Expense, LedgerMember, SettlementBatch, SettlementPreview } from '../api/types';
import { useI18n } from '../i18n';
import { BalanceTag } from './BalanceTag';
import { ExpenseDetailModal } from './ExpenseDetailModal';
import { RelatedExpensesModal } from './RelatedExpensesModal';

interface SettlementBatchDetailModalProps {
  open: boolean;
  ledgerId: string;
  batch: SettlementBatch | null;
  expenses: Expense[];
  members: LedgerMember[];
  onClose: () => void;
}

function payerText(expense: Expense, memberNameMap: Map<number, string>) {
  if (expense.payers.length === 0) {
    return memberNameMap.get(expense.payer_member_id) ?? formatMemberFallback(expense.payer_member_id);
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? formatMemberFallback(payer.member_id)} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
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

export function SettlementBatchDetailModal({
  open,
  ledgerId,
  batch,
  expenses,
  members,
  onClose,
}: SettlementBatchDetailModalProps) {
  const { t } = useI18n();
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);
  const [relatedMember, setRelatedMember] = useState<{ id: number; name: string } | null>(null);

  const detailQuery = useQuery({
    queryKey: ['settlement-batch-detail', ledgerId, batch?.id],
    queryFn: () => api.get<SettlementPreview>(`/ledgers/${ledgerId}/settlement-batches/${batch?.id}/detail-preview`),
    enabled: open && Boolean(batch?.id),
  });

  useEffect(() => {
    if (!open) {
      setDetailExpense(null);
      setRelatedMember(null);
    }
  }, [open]);

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const batchExpenses = useMemo(
    () =>
      batch
        ? sortExpensesNewestFirst(
            batch.expense_ids
              .map((expenseId) => expenses.find((expense) => expense.id === expenseId))
              .filter((expense): expense is Expense => Boolean(expense)),
          )
        : [],
    [batch, expenses],
  );
  const relatedExpenses = useMemo(() => {
    if (!relatedMember) {
      return [];
    }
    return filterExpensesByRelatedMember(batchExpenses, relatedMember.id);
  }, [batchExpenses, relatedMember]);

  return (
    <>
      <Modal
        open={open}
        title={t('ui.settlement.detail_title')}
        onCancel={onClose}
        width={1080}
        wrapClassName="billweave-modal"
        destroyOnHidden
        footer={null}
      >
        <div className="stack">
          {batch ? (
            <Typography.Text type="secondary">
              {t('ui.settlement.batch_summary', {
                status: formatSettlementBatchStatus(batch.status),
                count: batch.expense_ids.length,
              })}
            </Typography.Text>
          ) : null}

          <div className="settlement-expense-table">
            <Table<Expense>
              rowKey="id"
              pagination={false}
              size="small"
              dataSource={batchExpenses}
              scroll={{ y: 320 }}
              locale={{ emptyText: t('ui.settlement.batch_expenses_empty') }}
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

          {detailQuery.isError ? (
            <Alert type="error" message={detailQuery.error instanceof Error ? detailQuery.error.message : t('ui.common.loading_failed')} />
          ) : null}

          {detailQuery.data ? (
            <div className="stack">
              <Table
                rowKey="member_id"
                pagination={false}
                size="small"
                dataSource={detailQuery.data.balances}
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
                dataSource={detailQuery.data.transfers}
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
