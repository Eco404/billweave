import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DatePicker,
  Collapse,
  Input,
  Popconfirm,
  Result,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { useNavigate, useParams } from 'react-router-dom';

import { api } from '../api/client';
import type { Attachment, Expense, ExpenseDraft, Ledger, LedgerMember, ReceiptJob, UserOption } from '../api/types';
import { canMutateExpense } from '../app/expensePermissions';
import { getExpenseConsumerMemberIds } from '../app/expenseRelations';
import {
  formatCents,
  formatDateTime,
  formatDraftRemainingTime,
  formatMemberFallback,
  parseApiDateTime,
} from '../app/format';
import { ExpenseDetailModal } from '../components/ExpenseDetailModal';
import { ExpenseEditorModal } from '../components/ExpenseEditorModal';
import { ExpenseReceiptModal } from '../components/ExpenseReceiptModal';
import { LedgerFormModal } from '../components/LedgerFormModal';
import { LedgerWorkspaceNav } from '../components/LedgerWorkspaceNav';
import { SettlementPreviewModal } from '../components/SettlementPreviewModal';
import { useI18n } from '../i18n';

interface LedgerViewPageProps {
  mode: 'view' | 'entry';
  currentUserId: number;
}

interface DraftCardItem {
  key: string;
  draftId: number | null;
  attachmentId: number | null;
  receiptJobId: number | null;
  title: string;
  statusText: string;
  timestamp: string;
  sortTimestamp: string;
  remainingText: string;
  deleteMode: 'draft' | 'attachment';
}

function canWrite(role: Ledger['current_user_role']) {
  return role === 'editor' || role === 'manager';
}

function detailText(expense: Expense, memberNameMap: Map<number, string>) {
  return expense.shares
    .map((share) => `${memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)} ${formatCents(share.amount_cents)}`)
    .join(' / ');
}

function payerText(expense: Expense, memberNameMap: Map<number, string>) {
  if (expense.payers.length === 0) {
    return memberNameMap.get(expense.payer_member_id) ?? formatMemberFallback(expense.payer_member_id);
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? formatMemberFallback(payer.member_id)} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

export function LedgerViewPage({ mode, currentUserId }: LedgerViewPageProps) {
  const { t, locale } = useI18n();
  const { ledgerId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [composerOpen, setComposerOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);
  const [receiptExpense, setReceiptExpense] = useState<Expense | null>(null);
  const [ledgerEditOpen, setLedgerEditOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [draftsExpanded, setDraftsExpanded] = useState(false);
  const [draftSeed, setDraftSeed] = useState<{
    draftId?: number | null;
    attachmentId?: number | null;
    receiptJobId?: number | null;
  } | null>(null);
  const [keyword, setKeyword] = useState('');
  const [payerMemberId, setPayerMemberId] = useState<number | undefined>(undefined);
  const [consumerMemberId, setConsumerMemberId] = useState<number | undefined>(undefined);
  const [lockedFilter, setLockedFilter] = useState<'all' | 'locked' | 'unlocked'>('all');
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);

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

  const attachmentsQuery = useQuery({
    queryKey: ['attachments', ledgerId],
    queryFn: () => api.get<Attachment[]>(`/ledgers/${ledgerId}/attachments`),
    enabled: Boolean(ledgerId),
  });

  const receiptJobsQuery = useQuery({
    queryKey: ['receipt-jobs', ledgerId],
    queryFn: () => api.get<ReceiptJob[]>(`/ledgers/${ledgerId}/receipt-jobs`),
    enabled: Boolean(ledgerId),
  });

  const expenseDraftsQuery = useQuery({
    queryKey: ['expense-drafts', ledgerId],
    queryFn: () => api.get<ExpenseDraft[]>(`/ledgers/${ledgerId}/expense-drafts`),
    enabled: Boolean(ledgerId && ledgerQuery.data && canWrite(ledgerQuery.data.current_user_role)),
  });

  const userOptionsQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
  });

  const deleteMutation = useMutation({
    mutationFn: (expenseId: number) => api.delete(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    onSuccess: async () => {
      message.success(t('message.expense.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledger_view.delete_failed'));
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: ({ draftId, attachmentId, deleteMode }: Pick<DraftCardItem, 'draftId' | 'attachmentId' | 'deleteMode'>) => {
      if (deleteMode === 'draft' && draftId != null) {
        return api.delete(`/ledgers/${ledgerId}/expense-drafts/${draftId}`);
      }
      if (attachmentId != null) {
        return api.delete(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
      }
      return Promise.resolve({ message: 'ok' });
    },
    onSuccess: async () => {
      message.success(t('ui.ledger_view.draft_deleted'));
      await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledger_view.draft_delete_failed'));
    },
  });

  const ledger = ledgerQuery.data;
  const members = membersQuery.data ?? [];
  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const canCreateOrEdit = ledger ? canWrite(ledger.current_user_role) : false;
  const canPreviewSettlement = Boolean(ledger);
  const canConfirmSettlement = ledger?.current_user_role === 'manager';
  const showDraftRemainingTime = ledger?.draft_auto_cleanup_enabled ?? true;
  const canMutateCurrentExpense = (expense: Expense) =>
    canMutateExpense(expense, ledger?.current_user_role, currentUserId);

  const latestReceiptJobMap = useMemo(() => {
    const map = new Map<number, ReceiptJob>();
    for (const job of receiptJobsQuery.data ?? []) {
      const current = map.get(job.attachment_id);
      if (!current || job.id > current.id) {
        map.set(job.attachment_id, job);
      }
    }
    return map;
  }, [receiptJobsQuery.data]);

  const draftCards = useMemo<DraftCardItem[]>(() => {
    const drafts = expenseDraftsQuery.data ?? [];
    const attachmentMap = new Map((attachmentsQuery.data ?? []).map((attachment) => [attachment.id, attachment]));
    const referencedAttachmentIds = new Set(
      drafts.map((draft) => draft.attachment_id).filter((value): value is number => value != null),
    );

    const persistedDrafts = drafts.map((draft) => {
      const attachment = draft.attachment_id != null ? attachmentMap.get(draft.attachment_id) ?? null : null;
      const latestJob = draft.attachment_id != null ? latestReceiptJobMap.get(draft.attachment_id) ?? null : null;
      const note = typeof draft.payload_json?.note === 'string' ? draft.payload_json.note.trim() : '';
      const title = attachment?.file_name || note || t('ui.ledger_view.draft_title_fallback');
      const statusText = attachment
        ? latestJob?.status === 'done'
          ? t('ui.ledger_view.draft_status.parsed')
          : latestJob?.status === 'failed'
            ? t('ui.ledger_view.draft_status.failed')
            : latestJob?.status === 'processing' || latestJob?.status === 'queued'
              ? t('ui.ledger_view.draft_status.processing')
              : t('ui.ledger_view.draft_status.not_parsed')
        : t('ui.ledger_view.draft_status.saved');

      return {
        key: `draft-${draft.id}`,
        draftId: draft.id,
        attachmentId: draft.attachment_id,
        receiptJobId: draft.receipt_parse_job_id,
        title,
        statusText,
        timestamp: draft.payload_json?.expense_date ?? draft.created_at,
        sortTimestamp: draft.updated_at,
        remainingText: formatDraftRemainingTime(
          draft.updated_at,
          ledger?.draft_auto_cleanup_enabled ?? true,
          ledger?.draft_expiry_hours ?? 24,
        ),
        deleteMode: 'draft' as const,
      };
    });

    const attachmentOnlyDrafts = (attachmentsQuery.data ?? [])
      .filter((attachment) => attachment.expense_id == null && !referencedAttachmentIds.has(attachment.id))
      .map((attachment) => {
        const latestJob = latestReceiptJobMap.get(attachment.id) ?? null;
        const statusText =
          latestJob?.status === 'done'
            ? t('ui.ledger_view.draft_status.parsed')
            : latestJob?.status === 'failed'
              ? t('ui.ledger_view.draft_status.failed')
              : latestJob?.status === 'processing' || latestJob?.status === 'queued'
                ? t('ui.ledger_view.draft_status.processing')
                : t('ui.ledger_view.draft_status.not_parsed');

        return {
          key: `attachment-${attachment.id}`,
          draftId: null,
          attachmentId: attachment.id,
          receiptJobId: latestJob?.status === 'done' ? latestJob.id : null,
          title: attachment.file_name,
          statusText,
          timestamp: attachment.created_at,
          sortTimestamp: attachment.created_at,
          remainingText: formatDraftRemainingTime(
            attachment.created_at,
            ledger?.draft_auto_cleanup_enabled ?? true,
            ledger?.draft_expiry_hours ?? 24,
          ),
          deleteMode: 'attachment' as const,
        };
      });

    return [...persistedDrafts, ...attachmentOnlyDrafts].sort((left, right) => right.sortTimestamp.localeCompare(left.sortTimestamp));
  }, [
    attachmentsQuery.data,
    expenseDraftsQuery.data,
    latestReceiptJobMap,
    ledger?.draft_auto_cleanup_enabled,
    ledger?.draft_expiry_hours,
    t,
  ]);

  const filteredExpenses = useMemo(() => {
    return [...(expensesQuery.data ?? [])]
      .filter((expense) => {
        const payerIds =
          expense.payers.length > 0 ? expense.payers.map((payer) => payer.member_id) : [expense.payer_member_id];

        if (payerMemberId && !payerIds.includes(payerMemberId)) {
          return false;
        }

        if (consumerMemberId && !getExpenseConsumerMemberIds(expense).includes(consumerMemberId)) {
          return false;
        }

        if (lockedFilter === 'locked' && !expense.is_locked) {
          return false;
        }

        if (lockedFilter === 'unlocked' && expense.is_locked) {
          return false;
        }

        const expenseDate = parseApiDateTime(expense.expense_date);
        if (dateRange?.[0] && expenseDate?.isBefore(dateRange[0], 'minute')) {
          return false;
        }
        if (dateRange?.[1] && expenseDate?.isAfter(dateRange[1], 'minute')) {
          return false;
        }

        if (!keyword.trim()) {
          return true;
        }

        const normalizedKeyword = keyword.trim().toLowerCase();
        const payers = payerText(expense, memberNameMap).toLowerCase();
        const note = expense.note?.toLowerCase() ?? '';

        return (
          payers.includes(normalizedKeyword) ||
          note.includes(normalizedKeyword) ||
          detailText(expense, memberNameMap).toLowerCase().includes(normalizedKeyword)
        );
      })
      .sort((left, right) => {
        const timeDiff =
          (parseApiDateTime(right.expense_date)?.valueOf() ?? 0) - (parseApiDateTime(left.expense_date)?.valueOf() ?? 0);
        if (timeDiff !== 0) {
          return timeDiff;
        }
        return right.id - left.id;
      });
  }, [consumerMemberId, dateRange, expensesQuery.data, keyword, lockedFilter, memberNameMap, payerMemberId]);

  const expenseMonthGroups = useMemo(() => {
    const groups = new Map<string, { key: string; label: string; expenses: Expense[] }>();

    for (const expense of filteredExpenses) {
      const expenseDate = parseApiDateTime(expense.expense_date);
      const key = expenseDate?.format('YYYY-MM') ?? 'unknown';
      const current =
        groups.get(key) ??
        ({
          key,
          label: expenseDate
            ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(expenseDate.toDate())
            : '-',
          expenses: [],
        } satisfies { key: string; label: string; expenses: Expense[] });

      current.expenses.push(expense);
      groups.set(key, current);
    }

    return Array.from(groups.values());
  }, [filteredExpenses, locale]);

  useEffect(() => {
    if (!ledgerId || mode !== 'entry' || !ledger) {
      return;
    }

    if (!canWrite(ledger.current_user_role)) {
      navigate(`/ledgers/${ledgerId}/view`, { replace: true });
      return;
    }

    setEditingExpense(null);
    setComposerOpen(true);
  }, [ledger, ledgerId, mode, navigate]);

  const handleCloseComposer = () => {
    setComposerOpen(false);
    setEditingExpense(null);
    setDraftSeed(null);

    if (mode === 'entry' && ledgerId) {
      navigate(`/ledgers/${ledgerId}/view`, { replace: true });
    }
  };

  if (!ledgerId) {
    return <Result status="404" title={t('ui.ledgers.not_found')} />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <div className="workspace-header">
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {ledger?.name ?? `${t('ui.ledgers.title')} ${ledgerId}`}
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('ui.ledger_view.description')}
            </Typography.Paragraph>
          </div>
          <LedgerWorkspaceNav
            ledgerId={ledgerId}
            activeKey={mode}
            onEdit={() => setLedgerEditOpen(true)}
            canEditLedger={ledger?.current_user_role === 'manager'}
            canEnterEntry={canCreateOrEdit}
          />
        </div>
      </Card>

      <Card
        className="page-card"
        title={t('ui.ledger_view.filters_title')}
        extra={
          <Space wrap>
            {canCreateOrEdit ? (
              <Button
                type="primary"
                onClick={() => {
                  setEditingExpense(null);
                  setDraftSeed(null);
                  setComposerOpen(true);
                }}
              >
                {t('ui.ledgers.entry')}
              </Button>
            ) : null}
            <Button disabled={!canPreviewSettlement} onClick={() => setPreviewOpen(true)}>
              {t('ui.ledger_view.settlement_action')}
            </Button>
          </Space>
        }
      >
        <div className="filter-grid">
          <Input
            placeholder={t('ui.ledger_view.search_placeholder')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Select
            allowClear
            placeholder={t('ui.ledger_view.payer_member')}
            value={payerMemberId}
            onChange={(value) => setPayerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            allowClear
            placeholder={t('ui.ledger_view.consumer_member')}
            value={consumerMemberId}
            onChange={(value) => setConsumerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            value={lockedFilter}
            onChange={setLockedFilter}
            options={[
              { value: 'all', label: t('ui.ledger_view.locked_filter.all') },
              { value: 'unlocked', label: t('ui.ledger_view.locked_filter.unlocked') },
              { value: 'locked', label: t('ui.ledger_view.locked_filter.locked') },
            ]}
          />
          <DatePicker.RangePicker
            showTime={{ format: 'HH:mm' }}
            format="YYYY-MM-DD HH:mm"
            value={dateRange}
            onChange={(value) => setDateRange(value)}
          />
        </div>

        <Space wrap>
          <Button
            onClick={() => {
              setKeyword('');
              setPayerMemberId(undefined);
              setConsumerMemberId(undefined);
              setLockedFilter('all');
              setDateRange(null);
            }}
          >
            {t('ui.ledger_view.clear_filters')}
          </Button>
          <Tag color="cyan">{t('ui.ledger_view.total_count', { count: filteredExpenses.length })}</Tag>
        </Space>
      </Card>

      {canCreateOrEdit && draftCards.length > 0 ? (
        <Card
          className="page-card"
          title={
            <div
              onClick={() => setDraftsExpanded((current) => !current)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setDraftsExpanded((current) => !current);
                }
              }}
              role="button"
              tabIndex={0}
              style={{
                display: 'flex',
                width: '100%',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
                userSelect: 'none',
              }}
            >
              <span>{t('ui.ledger_view.drafts_title', { count: draftCards.length })}</span>
              <Typography.Text type="secondary">
                {draftsExpanded ? t('ui.common.collapse') : t('ui.common.expand')}
              </Typography.Text>
            </div>
          }
        >
          {draftsExpanded ? (
            <Table<DraftCardItem>
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={draftCards}
              columns={[
                {
                  title: t('ui.ledger_view.draft_column'),
                  dataIndex: 'title',
                  render: (_, record) => (
                    <Typography.Text ellipsis={{ tooltip: record.title }} strong>
                      {record.title}
                    </Typography.Text>
                  ),
                },
                {
                  title: t('ui.common.status'),
                  dataIndex: 'statusText',
                },
                {
                  title: t('ui.common.datetime'),
                  dataIndex: 'timestamp',
                  render: (value: string) => formatDateTime(value),
                },
                ...(showDraftRemainingTime
                  ? [
                      {
                        title: t('ui.ledger_view.remaining_time'),
                        dataIndex: 'remainingText',
                      },
                    ]
                  : []),
                {
                  title: t('ui.common.actions'),
                  width: 220,
                  render: (_, record) => (
                    <Space wrap>
                      <Button
                        type="primary"
                        onClick={() => {
                          setEditingExpense(null);
                          setDraftSeed({
                            draftId: record.draftId,
                            attachmentId: record.attachmentId,
                            receiptJobId: record.receiptJobId,
                          });
                          setComposerOpen(true);
                        }}
                      >
                        {t('ui.ledger_view.continue_edit')}
                      </Button>
                      <Button
                        danger
                        loading={deleteDraftMutation.isPending}
                        onClick={() =>
                          deleteDraftMutation.mutate({
                            draftId: record.draftId,
                            attachmentId: record.attachmentId,
                            deleteMode: record.deleteMode,
                          })
                        }
                      >
                        {t('ui.common.delete')}
                      </Button>
                    </Space>
                  ),
                },
              ]}
            />
          ) : null}
        </Card>
      ) : null}

      <Card
        className="page-card"
        title={t('ui.ledger_view.expense_list_title')}
        loading={expensesQuery.isLoading || ledgerQuery.isLoading || membersQuery.isLoading}
      >
        {expenseMonthGroups.length === 0 ? (
          <Typography.Text type="secondary">{t('ui.mobile_ledger_view.empty')}</Typography.Text>
        ) : (
        <Collapse
          key={expenseMonthGroups.map((group) => group.key).join(',')}
          defaultActiveKey={expenseMonthGroups.map((group) => group.key)}
          items={expenseMonthGroups.map((group) => ({
            key: group.key,
            label: `${group.label} (${group.expenses.length})`,
            children: (
        <Table<Expense>
          rowKey="id"
          loading={expensesQuery.isLoading || ledgerQuery.isLoading || membersQuery.isLoading}
          dataSource={group.expenses}
          pagination={false}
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
              title: t('ui.common.details'),
              render: (_, record) => <Typography.Text>{detailText(record, memberNameMap)}</Typography.Text>,
            },
            {
              title: t('ui.common.note'),
              render: (_, record) => record.note || t('ui.common.none'),
            },
            {
              title: t('ui.common.actions'),
              render: (_, record) => (
                <Space wrap>
                  <Button size="small" onClick={() => setReceiptExpense(record)}>
                    {t('ui.ledger_view.receipt_action')}
                  </Button>
                  {!record.is_locked ? (
                    <>
                      {canMutateCurrentExpense(record) ? (
                        <>
                          <Button
                            size="small"
                            onClick={() => {
                              setEditingExpense(record);
                              setDraftSeed(null);
                              setComposerOpen(true);
                            }}
                          >
                            {t('ui.common.edit')}
                          </Button>
                          <Popconfirm
                            title={t('ui.ledger_view.delete_confirm_title')}
                            description={t('ui.ledger_view.delete_confirm_description')}
                            onConfirm={() => deleteMutation.mutate(record.id)}
                            okText={t('ui.common.delete')}
                            cancelText={t('ui.common.cancel')}
                          >
                            <Button size="small" danger disabled={deleteMutation.isPending}>
                              {t('ui.common.delete')}
                            </Button>
                          </Popconfirm>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Button size="small" onClick={() => setDetailExpense(record)}>
                        {t('ui.common.details')}
                      </Button>
                      <Tag color="red">{t('ui.ledger_view.settled_tag')}</Tag>
                    </>
                  )}
                </Space>
              ),
            },
          ]}
        />
            ),
          }))}
          bordered={false}
        />
        )}
      </Card>

      <ExpenseEditorModal
        open={composerOpen}
        ledgerId={ledgerId}
        ledgerCurrency={ledger?.currency ?? 'CNY'}
        members={members}
        receiptJobs={receiptJobsQuery.data ?? []}
        attachments={attachmentsQuery.data ?? []}
        initialExpense={editingExpense}
        initialDraftId={draftSeed?.draftId ?? null}
        initialAttachmentId={draftSeed?.attachmentId ?? null}
        initialReceiptJobId={draftSeed?.receiptJobId ?? null}
        onClose={handleCloseComposer}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
          if (mode === 'entry') {
            navigate(`/ledgers/${ledgerId}/view`, { replace: true });
          }
        }}
      />

      <ExpenseReceiptModal
        open={Boolean(receiptExpense)}
        ledgerId={ledgerId}
        expense={receiptExpense}
        attachments={attachmentsQuery.data ?? []}
        receiptJobs={receiptJobsQuery.data ?? []}
        canManage={receiptExpense ? canMutateCurrentExpense(receiptExpense) : false}
        onClose={() => setReceiptExpense(null)}
        onChanged={async () => {
          await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
        }}
      />

      <ExpenseDetailModal
        open={Boolean(detailExpense)}
        ledgerId={ledgerId}
        expense={detailExpense}
        members={members}
        onClose={() => setDetailExpense(null)}
      />

      <LedgerFormModal
        open={ledgerEditOpen}
        currentUserId={currentUserId}
        userOptions={userOptionsQuery.data ?? []}
        initialLedger={ledger ?? null}
        onClose={() => setLedgerEditOpen(false)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
          await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId] });
        }}
      />

      <SettlementPreviewModal
        open={previewOpen}
        ledgerId={ledgerId}
        expenses={expensesQuery.data ?? []}
        members={members}
        canPreview={canPreviewSettlement}
        canConfirm={canConfirmSettlement}
        onClose={() => setPreviewOpen(false)}
        onConfirmed={async () => {
          await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
          await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
        }}
      />
    </div>
  );
}
