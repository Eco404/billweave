import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';

import { formatCents, formatDateTime, parseApiDateTime } from '../app/format';
import type { Expense, LedgerMember, SettlementBatch, SettlementPreview } from '../api/types';
import { BalanceTag } from './BalanceTag';
import { ExpenseDetailModal } from './ExpenseDetailModal';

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
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<number[]>([]);
  const [preview, setPreview] = useState<SettlementPreview | null>(null);
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const unsettledExpenses = useMemo(
    () => sortExpensesNewestFirst(expenses.filter((expense) => !expense.is_locked)),
    [expenses],
  );
  const normalizedSelectedIds = [...selectedExpenseIds].sort((left, right) => left - right);
  const normalizedPreviewIds = [...(preview?.expense_ids ?? [])].sort((left, right) => left - right);
  const isPreviewStale =
    preview !== null &&
    (normalizedPreviewIds.length !== normalizedSelectedIds.length ||
      normalizedPreviewIds.some((expenseId, index) => expenseId !== normalizedSelectedIds[index]));

  const previewMutation = useMutation({
    mutationFn: (expenseIds: number[]) =>
      fetch(`/api/ledgers/${ledgerId}/settlements/preview`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expense_ids: expenseIds }),
      }).then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(typeof payload?.detail === 'string' ? payload.detail : '结算预览失败');
        }
        return payload as SettlementPreview;
      }),
    onSuccess: (data) => {
      setPreview(data);
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '结算预览失败');
    },
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      fetch(`/api/ledgers/${ledgerId}/settlement-batches/confirm`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope_hash: preview?.scope_hash,
          mode: 'manual',
          expense_ids: selectedExpenseIds,
        }),
      }).then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(typeof payload?.detail === 'string' ? payload.detail : '确认结算失败');
        }
        return payload as SettlementBatch;
      }),
    onSuccess: async () => {
      message.success('结算已确认');
      await onConfirmed();
      setPreview(null);
      setDetailExpense(null);
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '确认结算失败');
    },
  });

  useEffect(() => {
    if (!open) {
      setSelectedExpenseIds([]);
      setPreview(null);
      setDetailExpense(null);
      return;
    }

    const defaultIds = unsettledExpenses.map((expense) => expense.id);
    setSelectedExpenseIds(defaultIds);

    if (defaultIds.length > 0 && canPreview) {
      previewMutation.mutate(defaultIds);
    } else {
      setPreview(null);
    }
  }, [canPreview, open, unsettledExpenses]);

  const confirmDisabled = !canConfirm || !preview || selectedExpenseIds.length === 0 || isPreviewStale;

  return (
    <>
      <Modal
        open={open}
        title="结算预览"
        onCancel={onClose}
        width={1080}
        wrapClassName="billweave-modal"
        destroyOnHidden
        footer={null}
      >
        <div className="stack">
          {unsettledExpenses.length === 0 ? (
            <Alert type="info" message="当前没有可结算的账单。" />
          ) : (
            <>
              <Space wrap className="workspace-actions">
                <Button
                  disabled={!canPreview || selectedExpenseIds.length === 0}
                  loading={previewMutation.isPending}
                  onClick={() => previewMutation.mutate(selectedExpenseIds)}
                >
                  更新预览
                </Button>
                <Button onClick={() => setSelectedExpenseIds(unsettledExpenses.map((expense) => expense.id))}>全选</Button>
                <Button onClick={() => setSelectedExpenseIds([])}>清空选择</Button>
                <Tag color="cyan">已选 {selectedExpenseIds.length} 笔</Tag>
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

              {selectedExpenseIds.length === 0 ? <Alert type="warning" message="请至少选择一笔账单后再生成预览。" /> : null}
              {isPreviewStale ? <Alert type="warning" message="结算范围已变更，请先点击“更新预览”再确认结算。" /> : null}

              {preview ? (
                <div className="stack">
                  <Table
                    rowKey="member_id"
                    pagination={false}
                    size="small"
                    dataSource={preview.balances}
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
                    dataSource={preview.transfers}
                    locale={{ emptyText: '本次范围内无需转账' }}
                    columns={[
                      {
                        title: '付款成员',
                        render: (_, record) => memberNameMap.get(record.from_member_id) ?? `成员 ${record.from_member_id}`,
                      },
                      {
                        title: '收款成员',
                        render: (_, record) => memberNameMap.get(record.to_member_id) ?? `成员 ${record.to_member_id}`,
                      },
                      {
                        title: '金额',
                        render: (_, record) => formatCents(record.amount_cents),
                      },
                    ]}
                  />
                </div>
              ) : null}

              <Space className="modal-actions modal-actions-left">
                {canConfirm ? (
                  <Popconfirm
                    title="确认执行这次结算？"
                    description="确认后，选中的账单会被锁定为已结算。"
                    okText="确认结算"
                    cancelText="取消"
                    disabled={confirmDisabled}
                    onConfirm={() => confirmMutation.mutate()}
                  >
                    <Button type="primary" disabled={confirmDisabled} loading={confirmMutation.isPending}>
                      确认结算
                    </Button>
                  </Popconfirm>
                ) : null}
                <Button onClick={onClose}>取消</Button>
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
    </>
  );
}
