import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Popconfirm, Result, Space, Table, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../api/client';
import type { Expense, Ledger, LedgerBalanceRow, LedgerMember, SettlementBatch, UserOption } from '../api/types';
import { filterExpensesByRelatedMember } from '../app/expenseRelations';
import {
  formatCents,
  formatDate,
  formatDateTime,
  formatSettlementBatchStatus,
  formatSettlementMode,
  formatUserLabel,
  parseApiDateTime,
} from '../app/format';
import { BalanceTag } from '../components/BalanceTag';
import { LedgerFormModal } from '../components/LedgerFormModal';
import { LedgerWorkspaceNav } from '../components/LedgerWorkspaceNav';
import { MemberFormModal } from '../components/MemberFormModal';
import { RelatedExpensesModal } from '../components/RelatedExpensesModal';
import { SettlementBatchDetailModal } from '../components/SettlementBatchDetailModal';
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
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
      message.success(t('ui.ledger_manage.cancel_success'));
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledger_manage.cancel_failed'));
    },
  });

  const deleteMemberMutation = useMutation({
    mutationFn: (memberId: number) => api.delete(`/ledgers/${ledgerId}/members/${memberId}`),
    onSuccess: async () => {
      message.success(t('message.ledger.member.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['members', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.members.delete_failed'));
    },
  });

  if (!ledgerId) {
    return <Result status="404" title={t('ui.ledgers.not_found')} />;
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
              {ledger?.name ?? `${t('ui.ledgers.title')} ${ledgerId}`}
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('ui.ledger_manage.description')}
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
          title={t('ui.members.title')}
          extra={
            <Button
              type="primary"
              onClick={() => {
                setEditingMember(null);
                setMemberModalOpen(true);
              }}
            >
              {t('ui.members.add')}
            </Button>
          }
        >
          <Table<LedgerMember>
            rowKey="id"
            loading={membersQuery.isLoading}
            dataSource={members}
            pagination={false}
            columns={[
              { title: t('ui.members.name'), dataIndex: 'name' },
              {
                title: t('ui.members.linked_user'),
                render: (_, record) =>
                  record.linked_user_id ? userNameMap.get(record.linked_user_id) ?? record.linked_user_id : t('ui.common.none'),
              },
              {
                title: t('ui.members.status'),
                render: (_, record) => (record.is_active ? t('ui.common.status_active') : t('ui.common.status_inactive')),
              },
              {
                title: t('ui.common.actions'),
                render: (_, record) => (
                  <Space wrap>
                    <Button
                      size="small"
                      onClick={() => {
                        setEditingMember(record);
                        setMemberModalOpen(true);
                      }}
                    >
                      {t('ui.common.edit')}
                    </Button>
                    <Popconfirm
                      title={t('ui.members.delete_confirm_title')}
                      description={t('ui.members.delete_confirm_description')}
                      okText={t('ui.common.delete')}
                      cancelText={t('ui.common.cancel')}
                      onConfirm={() => deleteMemberMutation.mutate(record.id)}
                    >
                      <Button size="small" danger disabled={deleteMemberMutation.isPending}>
                        {t('ui.common.delete')}
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      <Card className="page-card" title={t('ui.ledger_manage.balances_title')}>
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
            { title: t('ui.common.member'), dataIndex: 'member_name' },
            { title: t('ui.common.paid'), render: (_, record) => formatCents(record.paid_total_cents) },
            { title: t('ui.common.owed'), render: (_, record) => formatCents(record.owed_total_cents) },
            {
              title: t('ui.common.balance'),
              render: (_, record) => <BalanceTag balanceCents={record.balance_cents} />,
            },
          ]}
        />
      </Card>

      <Card className="page-card" title={t('ui.ledger_manage.settlements_title')}>
        <Table<SettlementBatch>
          rowKey="id"
          loading={batchesQuery.isLoading}
          dataSource={visibleBatches}
          pagination={false}
          columns={[
            {
              title: t('ui.ledger_manage.settlement_time'),
              render: (_, record) => formatDateTime(record.confirmed_at ?? record.created_at),
            },
            { title: t('ui.common.mode'), render: (_, record) => formatSettlementMode(record.mode) },
            {
              title: t('ui.common.status'),
              render: (_, record) => <Tag color="green">{formatSettlementBatchStatus(record.status)}</Tag>,
            },
            {
              title: t('ui.ledger_manage.time_range'),
              render: (_, record) => getBatchExpenseRangeText(record, expenseMap),
            },
            {
              title: t('ui.ledger_manage.expense_count'),
              render: (_, record) => record.expense_ids.length,
            },
            {
              title: t('ui.common.actions'),
              render: (_, record) => (
                <Space wrap>
                  <Button size="small" onClick={() => setDetailBatch(record)}>
                    {t('ui.common.details')}
                  </Button>
                  {canConfirmSettlement ? (
                    <Popconfirm
                      title={t('ui.ledger_manage.cancel_confirm_title')}
                      description={t('ui.ledger_manage.cancel_confirm_description')}
                      okText={t('ui.settlement.cancel_action')}
                      cancelText={t('ui.common.cancel')}
                      onConfirm={() => cancelBatchMutation.mutate(record.id)}
                    >
                      <Button size="small" danger disabled={cancelBatchMutation.isPending}>
                        {t('ui.settlement.cancel_action')}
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
