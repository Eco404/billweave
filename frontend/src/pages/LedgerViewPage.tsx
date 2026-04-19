import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DatePicker,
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
import { formatCents, formatDateTime, formatDraftRemainingTime, parseApiDateTime } from '../app/format';
import { ExpenseDetailModal } from '../components/ExpenseDetailModal';
import { ExpenseEditorModal } from '../components/ExpenseEditorModal';
import { ExpenseReceiptModal } from '../components/ExpenseReceiptModal';
import { LedgerFormModal } from '../components/LedgerFormModal';
import { LedgerWorkspaceNav } from '../components/LedgerWorkspaceNav';
import { SettlementPreviewModal } from '../components/SettlementPreviewModal';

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
  remainingText: string;
  deleteMode: 'draft' | 'attachment';
}

function canWrite(role: Ledger['current_user_role']) {
  return role === 'editor' || role === 'manager';
}

function detailText(expense: Expense, memberNameMap: Map<number, string>) {
  return expense.shares
    .map((share) => `${memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`} ${formatCents(share.amount_cents)}`)
    .join(' / ');
}

function payerText(expense: Expense, memberNameMap: Map<number, string>) {
  if (expense.payers.length === 0) {
    return memberNameMap.get(expense.payer_member_id) ?? `成员 ${expense.payer_member_id}`;
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

export function LedgerViewPage({ mode, currentUserId }: LedgerViewPageProps) {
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
    mutationFn: (expenseId: number) => api.delete<{ message: string }>(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    onSuccess: async () => {
      message.success('账单已删除');
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除账单失败');
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: ({ draftId, attachmentId, deleteMode }: Pick<DraftCardItem, 'draftId' | 'attachmentId' | 'deleteMode'>) => {
      if (deleteMode === 'draft' && draftId != null) {
        return api.delete<{ message: string }>(`/ledgers/${ledgerId}/expense-drafts/${draftId}`);
      }
      if (attachmentId != null) {
        return api.delete<{ message: string }>(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
      }
      return Promise.resolve({ message: 'ok' });
    },
    onSuccess: async () => {
      message.success('账单草稿已删除');
      await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除账单草稿失败');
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
      const title = attachment?.file_name || note || '未命名草稿';
      const statusText = attachment
        ? latestJob?.status === 'done'
          ? '已解析'
          : latestJob?.status === 'failed'
            ? '解析失败'
            : latestJob?.status === 'processing' || latestJob?.status === 'queued'
              ? '解析中'
              : '未解析'
        : '已保存草稿';

      return {
        key: `draft-${draft.id}`,
        draftId: draft.id,
        attachmentId: draft.attachment_id,
        receiptJobId: draft.receipt_parse_job_id,
        title,
        statusText,
        timestamp: draft.updated_at,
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
            ? '已解析'
            : latestJob?.status === 'failed'
              ? '解析失败'
              : latestJob?.status === 'processing' || latestJob?.status === 'queued'
                ? '解析中'
                : '未解析';

        return {
          key: `attachment-${attachment.id}`,
          draftId: null,
          attachmentId: attachment.id,
          receiptJobId: latestJob?.status === 'done' ? latestJob.id : null,
          title: attachment.file_name,
          statusText,
          timestamp: attachment.created_at,
          remainingText: formatDraftRemainingTime(
            attachment.created_at,
            ledger?.draft_auto_cleanup_enabled ?? true,
            ledger?.draft_expiry_hours ?? 24,
          ),
          deleteMode: 'attachment' as const,
        };
      });

    return [...persistedDrafts, ...attachmentOnlyDrafts].sort((left, right) => right.timestamp.localeCompare(left.timestamp));
  }, [
    attachmentsQuery.data,
    expenseDraftsQuery.data,
    latestReceiptJobMap,
    ledger?.draft_auto_cleanup_enabled,
    ledger?.draft_expiry_hours,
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
    return <Result status="404" title="账本不存在" />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <div className="workspace-header">
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {ledger?.name ?? `账本 ${ledgerId}`}
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              在这里查看账单、筛选记录，也可以直接开始记账或进行结算预览。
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
        title="筛选与操作"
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
                记账
              </Button>
            ) : null}
            <Button disabled={!canPreviewSettlement} onClick={() => setPreviewOpen(true)}>
              结算
            </Button>
          </Space>
        }
      >
        <div className="filter-grid">
          <Input
            placeholder="搜索付款人、明细或备注"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Select
            allowClear
            placeholder="付款成员"
            value={payerMemberId}
            onChange={(value) => setPayerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            allowClear
            placeholder="消费成员"
            value={consumerMemberId}
            onChange={(value) => setConsumerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            value={lockedFilter}
            onChange={setLockedFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'unlocked', label: '未结算' },
              { value: 'locked', label: '已结算' },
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
            清空筛选
          </Button>
          <Tag color="cyan">共 {filteredExpenses.length} 笔</Tag>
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
              <span>{`账单草稿 (${draftCards.length})`}</span>
              <Typography.Text type="secondary">{draftsExpanded ? '收起' : '展开'}</Typography.Text>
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
                  title: '草稿',
                  dataIndex: 'title',
                  render: (_, record) => (
                    <Typography.Text ellipsis={{ tooltip: record.title }} strong>
                      {record.title}
                    </Typography.Text>
                  ),
                },
                {
                  title: '状态',
                  dataIndex: 'statusText',
                },
                {
                  title: '更新时间',
                  dataIndex: 'timestamp',
                  render: (value: string) => formatDateTime(value),
                },
                ...(showDraftRemainingTime
                  ? [
                      {
                        title: '剩余时间',
                        dataIndex: 'remainingText',
                      },
                    ]
                  : []),
                {
                  title: '操作',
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
                        继续填写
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
                        删除
                      </Button>
                    </Space>
                  ),
                },
              ]}
            />
          ) : null}
        </Card>
      ) : null}

      <Card className="page-card" title="账单列表">
        <Table<Expense>
          rowKey="id"
          loading={expensesQuery.isLoading || ledgerQuery.isLoading || membersQuery.isLoading}
          dataSource={filteredExpenses}
          pagination={false}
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
              title: '明细',
              render: (_, record) => <Typography.Text>{detailText(record, memberNameMap)}</Typography.Text>,
            },
            {
              title: '备注',
              render: (_, record) => record.note || '-',
            },
            {
              title: '操作',
              render: (_, record) => (
                <Space wrap>
                  <Button size="small" onClick={() => setReceiptExpense(record)}>
                    票据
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
                            编辑
                          </Button>
                          <Popconfirm
                            title="删除这笔账单？"
                            description="删除账单时会同时删除关联票据。"
                            onConfirm={() => deleteMutation.mutate(record.id)}
                            okText="删除"
                            cancelText="取消"
                          >
                            <Button size="small" danger disabled={deleteMutation.isPending}>
                              删除
                            </Button>
                          </Popconfirm>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Button size="small" onClick={() => setDetailExpense(record)}>
                        明细
                      </Button>
                      <Tag color="red">已结算</Tag>
                    </>
                  )}
                </Space>
              ),
            },
          ]}
        />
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
