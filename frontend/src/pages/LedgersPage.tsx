import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Popconfirm, Space, Switch, Table, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';

import { api } from '../api/client';
import type { Attachment, CurrentUser, Ledger, LedgerMember, ReceiptJob, UserOption } from '../api/types';
import { DeleteLedgerModal } from '../components/DeleteLedgerModal';
import { ExpenseEditorModal } from '../components/ExpenseEditorModal';
import { LedgerFormModal } from '../components/LedgerFormModal';

interface LedgersPageProps {
  user: CurrentUser;
}

function canWrite(role: Ledger['current_user_role']) {
  return role === 'editor' || role === 'manager';
}

export function LedgersPage({ user }: LedgersPageProps) {
  const queryClient = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingLedger, setEditingLedger] = useState<Ledger | null>(null);
  const [entryLedger, setEntryLedger] = useState<Ledger | null>(null);
  const [deletingLedger, setDeletingLedger] = useState<Ledger | null>(null);

  const ledgersQuery = useQuery({
    queryKey: ['ledgers'],
    queryFn: () => api.get<Ledger[]>('/ledgers'),
  });
  const userOptionsQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
  });
  const membersQuery = useQuery({
    queryKey: ['members', String(entryLedger?.id ?? '')],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${entryLedger?.id}/members`),
    enabled: Boolean(entryLedger?.id),
  });
  const attachmentsQuery = useQuery({
    queryKey: ['attachments', String(entryLedger?.id ?? '')],
    queryFn: () => api.get<Attachment[]>(`/ledgers/${entryLedger?.id}/attachments`),
    enabled: Boolean(entryLedger?.id),
  });
  const receiptJobsQuery = useQuery({
    queryKey: ['receipt-jobs', String(entryLedger?.id ?? '')],
    queryFn: () => api.get<ReceiptJob[]>(`/ledgers/${entryLedger?.id}/receipt-jobs`),
    enabled: Boolean(entryLedger?.id),
  });

  const preferenceMutation = useMutation({
    mutationFn: ({
      ledgerId,
      payload,
    }: {
      ledgerId: number;
      payload: { is_pinned?: boolean; is_archived?: boolean };
    }) => api.patch<Ledger>(`/ledgers/${ledgerId}/preferences`, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
    },
  });

  const ledgers = ledgersQuery.data ?? [];
  const visibleLedgers = ledgers.filter((ledger) => !ledger.is_archived);
  const archivedLedgers = ledgers.filter((ledger) => ledger.is_archived);

  const handlePreferenceChange = (ledgerId: number, payload: { is_pinned?: boolean; is_archived?: boolean }) => {
    preferenceMutation.mutate({ ledgerId, payload });
  };

  const renderLedgerActions = (record: Ledger, archived: boolean) => {
    const isPreferencePending =
      preferenceMutation.isPending && preferenceMutation.variables?.ledgerId === record.id;

    return (
      <Space wrap>
        <Button
          type="primary"
          size="small"
          disabled={!canWrite(record.current_user_role)}
          onClick={() => setEntryLedger(record)}
        >
          记账
        </Button>
        <Link to={`/ledgers/${record.id}/view`}>
          <Button size="small">查看</Button>
        </Link>
        {!archived ? (
          <Button
            size="small"
            disabled={isPreferencePending}
            onClick={() => handlePreferenceChange(record.id, { is_pinned: !record.is_pinned })}
          >
            {record.is_pinned ? '取消置顶' : '置顶'}
          </Button>
        ) : null}
        <Button
          size="small"
          disabled={isPreferencePending}
          onClick={() => handlePreferenceChange(record.id, { is_archived: !record.is_archived })}
        >
          {archived ? '取消归档' : '归档'}
        </Button>
        {record.current_user_role === 'manager' ? (
          <Popconfirm
            title="删除这个账本？"
            description="下一步还需要再次输入账本名称确认。"
            okText="继续"
            cancelText="取消"
            onConfirm={() => setDeletingLedger(record)}
          >
            <Button size="small" danger>
              删除
            </Button>
          </Popconfirm>
        ) : null}
      </Space>
    );
  };

  const columns = (archived: boolean) => [
    {
      title: '账本名称',
      render: (_: unknown, record: Ledger) => (
        <Space size="small">
          <Link to={`/ledgers/${record.id}/view`}>{record.name}</Link>
          {!archived && record.is_pinned ? <Tag color="gold">已置顶</Tag> : null}
        </Space>
      ),
    },
    { title: '币种', dataIndex: 'currency' as const },
    {
      title: '结算模式',
      render: (_: unknown, record: Ledger) =>
        record.settlement_mode === 'manual'
          ? '手动'
          : `定时 / ${record.settlement_cycle === 'weekly' ? '每周' : '每月'}`,
    },
    {
      title: '我的权限',
      render: (_: unknown, record: Ledger) => <Tag color="blue">{record.current_user_role}</Tag>,
    },
    {
      title: '操作',
      render: (_: unknown, record: Ledger) => renderLedgerActions(record, archived),
    },
  ];

  return (
    <div className="stack">
      <Card className="page-card">
        <div className="workspace-header">
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              账本
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              点击账本名称进入账单页面。
            </Typography.Paragraph>
          </div>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建账本
          </Button>
        </div>
      </Card>

      <Card className="page-card" title="账本列表">
        <Table<Ledger>
          rowKey="id"
          loading={ledgersQuery.isLoading}
          dataSource={visibleLedgers}
          pagination={false}
          columns={columns(false)}
          locale={{ emptyText: '当前没有可见账本' }}
        />
      </Card>

      <Card
        className="page-card"
        title="已归档账本"
        extra={
          <Space size="small">
            <Typography.Text type="secondary">显示内容</Typography.Text>
            <Switch checked={showArchived} onChange={setShowArchived} />
          </Space>
        }
      >
        {showArchived ? (
          <Table<Ledger>
            rowKey="id"
            loading={ledgersQuery.isLoading}
            dataSource={archivedLedgers}
            pagination={false}
            columns={columns(true)}
            locale={{ emptyText: '当前没有已归档账本' }}
          />
        ) : (
          <Typography.Text type="secondary">已归档账本已折叠，切换右侧开关展开查看。</Typography.Text>
        )}
      </Card>

      <LedgerFormModal
        open={createOpen}
        currentUserId={user.id}
        userOptions={userOptionsQuery.data ?? []}
        onClose={() => setCreateOpen(false)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
        }}
      />

      <LedgerFormModal
        open={Boolean(editingLedger)}
        currentUserId={user.id}
        userOptions={userOptionsQuery.data ?? []}
        initialLedger={editingLedger}
        onClose={() => setEditingLedger(null)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
          if (editingLedger) {
            await queryClient.invalidateQueries({ queryKey: ['ledger', String(editingLedger.id)] });
          }
        }}
      />

      <DeleteLedgerModal
        open={Boolean(deletingLedger)}
        ledger={deletingLedger}
        onClose={() => setDeletingLedger(null)}
        onDeleted={async () => {
          await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
          setDeletingLedger(null);
        }}
      />

      <ExpenseEditorModal
        open={Boolean(entryLedger)}
        ledgerId={String(entryLedger?.id ?? '')}
        ledgerCurrency={entryLedger?.currency ?? 'CNY'}
        members={membersQuery.data ?? []}
        receiptJobs={receiptJobsQuery.data ?? []}
        attachments={attachmentsQuery.data ?? []}
        onClose={() => setEntryLedger(null)}
        onSaved={async () => {
          if (!entryLedger) {
            return;
          }
          await queryClient.invalidateQueries({ queryKey: ['expenses', String(entryLedger.id)] });
          await queryClient.invalidateQueries({ queryKey: ['expense-drafts', String(entryLedger.id)] });
          await queryClient.invalidateQueries({ queryKey: ['balances', String(entryLedger.id)] });
          await queryClient.invalidateQueries({ queryKey: ['attachments', String(entryLedger.id)] });
          await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', String(entryLedger.id)] });
          setEntryLedger(null);
        }}
      />
    </div>
  );
}
