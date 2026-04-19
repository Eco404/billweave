import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Popconfirm, Result, Space, Table, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../api/client';
import type { Expense, Ledger, LedgerBalanceRow, LedgerMember, SettlementBatch, UserOption } from '../api/types';
import { filterExpensesByRelatedMember } from '../app/expenseRelations';
import { formatCents, formatDate, formatDateTime, formatUserLabel, parseApiDateTime } from '../app/format';
import { BalanceTag } from '../components/BalanceTag';
import { LedgerFormModal } from '../components/LedgerFormModal';
import { LedgerWorkspaceNav } from '../components/LedgerWorkspaceNav';
import { MemberFormModal } from '../components/MemberFormModal';
import { RelatedExpensesModal } from '../components/RelatedExpensesModal';
import { SettlementBatchDetailModal } from '../components/SettlementBatchDetailModal';

interface LedgerManagePageProps {
  currentUserId: number;
}

function getBatchSortTime(batch: SettlementBatch) {
  return new Date(batch.confirmed_at ?? batch.created_at).getTime();
}

function getBatchExpenseRangeText(batch: SettlementBatch, expenseMap: Map<number, Expense>) {
  const batchExpenses = batch.expense_ids
    .map((expenseId) => expenseMap.get(expenseId))
    .filter((expense): expense is Expense => Boolean(expense))
    .sort(
      (left, right) =>
        (parseApiDateTime(left.expense_date)?.valueOf() ?? 0) - (parseApiDateTime(right.expense_date)?.valueOf() ?? 0),
    );

  if (batchExpenses.length === 0) {
    return '-';
  }

  const startLabel = formatDate(batchExpenses[0].expense_date);
  const endLabel = formatDate(batchExpenses[batchExpenses.length - 1].expense_date);
  return startLabel === endLabel ? startLabel : `${startLabel} ~ ${endLabel}`;
}

export function LedgerManagePage({ currentUserId }: LedgerManagePageProps) {
  const { ledgerId } = useParams();
  const queryClient = useQueryClient();
  const [ledgerEditOpen, setLedgerEditOpen] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<LedgerMember | null>(null);
  const [detailBatch, setDetailBatch] = useState<SettlementBatch | null>(null);
  const [relatedMember, setRelatedMember] = useState<{ id: number; name: string } | null>(null);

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

  const balancesQuery = useQuery({
    queryKey: ['balances', ledgerId],
    queryFn: () => api.get<LedgerBalanceRow[]>(`/ledgers/${ledgerId}/balances`),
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

  const userOptionsQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
  });

  const cancelBatchMutation = useMutation({
    mutationFn: (batchId: number) => api.post<SettlementBatch>(`/ledgers/${ledgerId}/settlement-batches/${batchId}/cancel`),
    onSuccess: async () => {
      message.success('结算批次已撤销');
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '撤销结算失败');
    },
  });

  const deleteMemberMutation = useMutation({
    mutationFn: (memberId: number) => api.delete<{ message: string }>(`/ledgers/${ledgerId}/members/${memberId}`),
    onSuccess: async () => {
      message.success('成员已删除');
      await queryClient.invalidateQueries({ queryKey: ['members', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除成员失败');
    },
  });

  if (!ledgerId) {
    return <Result status="404" title="账本不存在" />;
  }

  const ledger = ledgerQuery.data;
  const members = membersQuery.data ?? [];
  const expenses = expensesQuery.data ?? [];
  const expenseMap = useMemo(() => new Map(expenses.map((expense) => [expense.id, expense])), [expenses]);
  const relatedExpenses = useMemo(() => {
    if (!relatedMember) {
      return [];
    }
    return filterExpensesByRelatedMember(expenses, relatedMember.id);
  }, [expenses, relatedMember]);
  const userOptions = userOptionsQuery.data ?? [];
  const userNameMap = new Map(userOptions.map((item) => [item.id, formatUserLabel(item.username, item.email)]));
  const canManageMembers = ledger?.current_user_role === 'manager';
  const canConfirmSettlement = ledger?.current_user_role === 'manager';

  const visibleBatches = useMemo(
    () =>
      [...(batchesQuery.data ?? [])]
        .filter((batch) => batch.status !== 'cancelled')
        .sort((left, right) => {
          const timeDiff = getBatchSortTime(right) - getBatchSortTime(left);
          if (timeDiff !== 0) {
            return timeDiff;
          }
          return right.id - left.id;
        }),
    [batchesQuery.data],
  );

  return (
    <div className="stack">
      <Card className="page-card">
        <div className="workspace-header">
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {ledger?.name ?? `账本 ${ledgerId}`}
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              在这里查看成员、对账余额和结算历史。
            </Typography.Paragraph>
          </div>
          <LedgerWorkspaceNav
            ledgerId={ledgerId}
            activeKey="manage"
            onEdit={() => setLedgerEditOpen(true)}
            canEditLedger={ledger?.current_user_role === 'manager'}
            canEnterEntry={ledger?.current_user_role === 'editor' || ledger?.current_user_role === 'manager'}
          />
        </div>
      </Card>

      {canManageMembers ? (
        <Card
          className="page-card"
          title="成员"
          extra={
            <Button
              type="primary"
              onClick={() => {
                setEditingMember(null);
                setMemberModalOpen(true);
              }}
            >
              添加成员
            </Button>
          }
        >
          <Table<LedgerMember>
            rowKey="id"
            loading={membersQuery.isLoading}
            dataSource={members}
            pagination={false}
            columns={[
              { title: '名称', dataIndex: 'name' },
              {
                title: '关联系统用户',
                render: (_, record) =>
                  record.linked_user_id ? userNameMap.get(record.linked_user_id) ?? record.linked_user_id : '-',
              },
              {
                title: '状态',
                render: (_, record) => (record.is_active ? '启用' : '停用'),
              },
              {
                title: '操作',
                render: (_, record) => (
                  <Space wrap>
                    <Button
                      size="small"
                      onClick={() => {
                        setEditingMember(record);
                        setMemberModalOpen(true);
                      }}
                    >
                      编辑
                    </Button>
                    <Popconfirm
                      title="确认删除这个成员？"
                      description="只有该成员没有相关账目时才允许删除。"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => deleteMemberMutation.mutate(record.id)}
                    >
                      <Button size="small" danger disabled={deleteMemberMutation.isPending}>
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      <Card className="page-card" title="当前对账">
        <Table<LedgerBalanceRow>
          rowKey="member_id"
          loading={balancesQuery.isLoading}
          dataSource={balancesQuery.data ?? []}
          pagination={false}
          onRow={(record) => ({
            onClick: () => setRelatedMember({ id: record.member_id, name: record.member_name }),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: '成员', dataIndex: 'member_name' },
            { title: '已付款', render: (_, record) => formatCents(record.paid_total_cents) },
            { title: '应承担', render: (_, record) => formatCents(record.owed_total_cents) },
            {
              title: '余额',
              render: (_, record) => <BalanceTag balanceCents={record.balance_cents} />,
            },
          ]}
        />
      </Card>

      <Card className="page-card" title="结算记录">
        <Table<SettlementBatch>
          rowKey="id"
          loading={batchesQuery.isLoading}
          dataSource={visibleBatches}
          pagination={false}
          columns={[
            {
              title: '结算时间',
              render: (_, record) => formatDateTime(record.confirmed_at ?? record.created_at),
            },
            { title: '模式', dataIndex: 'mode' },
            {
              title: '状态',
              render: (_, record) => <Tag color="green">{record.status}</Tag>,
            },
            {
              title: '时间范围',
              render: (_, record) => getBatchExpenseRangeText(record, expenseMap),
            },
            {
              title: '账单数',
              render: (_, record) => record.expense_ids.length,
            },
            {
              title: '操作',
              render: (_, record) => (
                <Space wrap>
                  <Button size="small" onClick={() => setDetailBatch(record)}>
                    明细
                  </Button>
                  {canConfirmSettlement ? (
                    <Popconfirm
                      title="撤销这个结算？"
                      description="撤销后相关账单会重新变为可结算状态。"
                      okText="撤销"
                      cancelText="取消"
                      onConfirm={() => cancelBatchMutation.mutate(record.id)}
                    >
                      <Button size="small" danger disabled={cancelBatchMutation.isPending}>
                        撤销
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <MemberFormModal
        open={memberModalOpen}
        ledgerId={ledgerId}
        userOptions={userOptions}
        initialMember={editingMember}
        onClose={() => {
          setMemberModalOpen(false);
          setEditingMember(null);
        }}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['members', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
        }}
      />

      <LedgerFormModal
        open={ledgerEditOpen}
        currentUserId={currentUserId}
        userOptions={userOptions}
        initialLedger={ledger ?? null}
        onClose={() => setLedgerEditOpen(false)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
          await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId] });
        }}
      />

      <SettlementBatchDetailModal
        open={Boolean(detailBatch)}
        ledgerId={ledgerId}
        batch={detailBatch}
        expenses={expenses}
        members={members}
        onClose={() => setDetailBatch(null)}
      />

      <RelatedExpensesModal
        open={Boolean(relatedMember)}
        ledgerId={ledgerId}
        memberName={relatedMember?.name ?? ''}
        expenses={relatedExpenses}
        members={members}
        onClose={() => setRelatedMember(null)}
      />
    </div>
  );
}
