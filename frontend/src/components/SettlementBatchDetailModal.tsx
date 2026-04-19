import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Table, Typography } from 'antd';

import { filterExpensesByRelatedMember } from '../app/expenseRelations';
import { api } from '../api/client';
import { formatCents, formatDateTime, parseApiDateTime } from '../app/format';
import type { Expense, LedgerMember, SettlementBatch, SettlementPreview } from '../api/types';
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
    return memberNameMap.get(expense.payer_member_id) ?? `成员 ${expense.payer_member_id}`;
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`} ${formatCents(payer.amount_cents)}`)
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
        title="结算明细"
        onCancel={onClose}
        width={1080}
        wrapClassName="billweave-modal"
        destroyOnHidden
        footer={null}
      >
        <div className="stack">
          {batch ? (
            <Typography.Text type="secondary">
              状态：{batch.status}，账单数：{batch.expense_ids.length}
            </Typography.Text>
          ) : null}

          <div className="settlement-expense-table">
            <Table<Expense>
              rowKey="id"
              pagination={false}
              size="small"
              dataSource={batchExpenses}
              scroll={{ y: 320 }}
              locale={{ emptyText: '未找到该批次关联账单' }}
              columns={[
                {
                  title: '金额',
                  render: (_, record) => `${formatCents(record.total_amount_cents)} ${record.currency}`,
                },
                {
                  title: '日期',
                  render: (_, record) => formatDateTime(record.expense_date),
                },
                {
                  title: '付款人',
                  render: (_, record) => <Typography.Text>{payerText(record, memberNameMap)}</Typography.Text>,
                },
                {
                  title: '备注',
                  render: (_, record) => record.note || '-',
                },
                {
                  title: '操作',
                  render: (_, record) => (
                    <Button type="link" onClick={() => setDetailExpense(record)}>
                      明细
                    </Button>
                  ),
                },
              ]}
            />
          </div>

          {detailQuery.isError ? (
            <Alert type="error" message={detailQuery.error instanceof Error ? detailQuery.error.message : '加载失败'} />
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
                  { title: '成员', dataIndex: 'member_name' },
                  { title: '已付款', render: (_, record) => formatCents(record.paid_total_cents) },
                  { title: '应承担', render: (_, record) => formatCents(record.owed_total_cents) },
                  { title: '余额', render: (_, record) => <BalanceTag balanceCents={record.balance_cents} /> },
                ]}
              />
              <Table
                rowKey={(record) => `${record.from_member_id}-${record.to_member_id}-${record.amount_cents}`}
                pagination={false}
                size="small"
                dataSource={detailQuery.data.transfers}
                locale={{ emptyText: '该批次范围内无需转账' }}
                columns={[
                  {
                    title: '付款成员',
                    render: (_, record) =>
                      memberNameMap.get(record.from_member_id) ?? `成员 ${record.from_member_id}`,
                  },
                  {
                    title: '收款成员',
                    render: (_, record) =>
                      memberNameMap.get(record.to_member_id) ?? `成员 ${record.to_member_id}`,
                  },
                  {
                    title: '金额',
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
