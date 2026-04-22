import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Popconfirm, Space, Switch, Table, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';

import { api } from '../api/client';
import { formatAccessRole } from '../app/format';
import type { Attachment, CurrentUser, Ledger, LedgerMember, ReceiptJob, UserOption } from '../api/types';
import { DeleteLedgerModal } from '../components/DeleteLedgerModal';
import { ExpenseEditorModal } from '../components/ExpenseEditorModal';
import { LedgerFormModal } from '../components/LedgerFormModal';
import { useI18n } from '../i18n';

interface LedgersPageProps {
  user: CurrentUser;
}

function canWrite(role: Ledger['current_user_role']) {
  return role === 'editor' || role === 'manager';
}

export function LedgersPage({ user }: LedgersPageProps) {
  const { t } = useI18n();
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

  const renderSettlementMode = (record: Ledger) => {
    if (record.settlement_mode === 'manual') {
      return t('ui.ledgers.settlement_mode_manual');
    }
    return record.settlement_cycle === 'weekly'
      ? t('ui.ledgers.settlement_mode_scheduled_weekly')
      : t('ui.ledgers.settlement_mode_scheduled_monthly');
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
          {t('ui.ledgers.entry')}
        </Button>
        <Link to={`/ledgers/${record.id}/view`}>
          <Button size="small">{t('ui.common.view')}</Button>
        </Link>
        {!archived ? (
          <Button
            size="small"
            disabled={isPreferencePending}
            onClick={() => handlePreferenceChange(record.id, { is_pinned: !record.is_pinned })}
          >
            {record.is_pinned ? t('ui.ledgers.unpin') : t('ui.ledgers.pin')}
          </Button>
        ) : null}
        <Button
          size="small"
          disabled={isPreferencePending}
          onClick={() => handlePreferenceChange(record.id, { is_archived: !record.is_archived })}
        >
          {archived ? t('ui.ledgers.unarchive') : t('ui.ledgers.archive')}
        </Button>
        {record.created_by_user_id === user.id ? (
          <Popconfirm
            title={t('ui.ledgers.delete_confirm_title')}
            description={t('ui.ledgers.delete_confirm_description')}
            okText={t('ui.ledgers.delete_continue')}
            cancelText={t('ui.common.cancel')}
            onConfirm={() => setDeletingLedger(record)}
          >
            <Button size="small" danger>
              {t('ui.common.delete')}
            </Button>
          </Popconfirm>
        ) : null}
      </Space>
    );
  };

  const columns = (archived: boolean) => [
    {
      title: t('ui.ledgers.name'),
      render: (_: unknown, record: Ledger) => (
        <Space size="small">
          <Link to={`/ledgers/${record.id}/view`}>{record.name}</Link>
          {!archived && record.is_pinned ? <Tag color="gold">{t('ui.ledgers.pinned_tag')}</Tag> : null}
        </Space>
      ),
    },
    { title: t('ui.common.currency'), dataIndex: 'currency' as const },
    {
      title: t('ui.ledgers.settlement_mode'),
      render: (_: unknown, record: Ledger) => renderSettlementMode(record),
    },
    {
      title: t('ui.ledgers.my_access'),
      render: (_: unknown, record: Ledger) => <Tag color="blue">{formatAccessRole(record.current_user_role)}</Tag>,
    },
    {
      title: t('ui.common.actions'),
      render: (_: unknown, record: Ledger) => renderLedgerActions(record, archived),
    },
  ];

  return (
    <div className="stack">
      <Card className="page-card">
        <div className="workspace-header">
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {t('ui.ledgers.title')}
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('ui.ledgers.description')}
            </Typography.Paragraph>
          </div>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            {t('ui.ledgers.create')}
          </Button>
        </div>
      </Card>

      <Card className="page-card" title={t('ui.ledgers.list_title')}>
        <Table<Ledger>
          rowKey="id"
          loading={ledgersQuery.isLoading}
          dataSource={visibleLedgers}
          pagination={false}
          columns={columns(false)}
          locale={{ emptyText: t('ui.ledgers.empty_visible') }}
        />
      </Card>

      <Card
        className="page-card"
        title={t('ui.ledgers.archived_title')}
        extra={
          <Space size="small">
            <Typography.Text type="secondary">{t('ui.ledgers.show_archived')}</Typography.Text>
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
            locale={{ emptyText: t('ui.ledgers.empty_archived') }}
          />
        ) : (
          <Typography.Text type="secondary">{t('ui.ledgers.archived_collapsed')}</Typography.Text>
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
