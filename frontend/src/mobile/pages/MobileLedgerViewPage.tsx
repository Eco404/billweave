import {
  DeleteOutlined,
  PlusOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Drawer, Empty, Input, Select, Typography, message } from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Attachment, CurrentUser, Expense, ExpenseDraft, ExpensePage, Ledger, LedgerMember, ReceiptJob } from '../../api/types';
import { canMutateExpense } from '../../app/expensePermissions';
import { formatCents, formatDraftRemainingTime, parseApiDateTime } from '../../app/format';
import { useI18n } from '../../i18n';
import { MobileFab } from '../components/MobileFab';
import { MobilePage } from '../components/MobilePage';
import { SwipeRow } from '../components/SwipeRow';
import { useMobileNavigate, useMobileRouteState } from '../navigation';
import {
  buildMemberNameMap,
  canManageLedger,
  canPreviewLedger,
  canWriteLedger,
  getExpenseDetailText,
  getExpensePayerText,
  getMobileWeekdayLabels,
  groupExpensesByMonth,
} from '../presentation';

const PAGE_SIZE = 100;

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

interface LedgerViewPageState {
  draftsExpanded: boolean;
  expandedMonths: Record<string, boolean>;
  searchOpen: boolean;
  keyword: string;
  payerMemberId: number | null;
  consumerMemberId: number | null;
  lockedFilter: 'all' | 'locked' | 'unlocked';
  dateFromIso: string | null;
  dateToIso: string | null;
}

const DEFAULT_PAGE_STATE: LedgerViewPageState = {
  draftsExpanded: false,
  expandedMonths: {},
  searchOpen: false,
  keyword: '',
  payerMemberId: null,
  consumerMemberId: null,
  lockedFilter: 'all',
  dateFromIso: null,
  dateToIso: null,
};

function parseStoredDateBoundary(value: string | null) {
  if (!value) {
    return null;
  }

  const parsed = dayjs(value);
  return parsed.isValid() ? parsed : null;
}

function buildStoredDateRange(dateFromIso: string | null, dateToIso: string | null): [Dayjs | null, Dayjs | null] | null {
  const start = parseStoredDateBoundary(dateFromIso);
  const end = parseStoredDateBoundary(dateToIso);
  return start || end ? [start, end] : null;
}

export function MobileLedgerViewPage() {
  const { t } = useI18n();
  const { ledgerId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [storedPageState, setStoredPageState] = useMobileRouteState<LedgerViewPageState>('ledger-view', DEFAULT_PAGE_STATE);
  const [searchOpen, setSearchOpen] = useState(storedPageState.searchOpen);
  const [keyword, setKeyword] = useState(storedPageState.keyword);
  const [payerMemberId, setPayerMemberId] = useState<number | undefined>(storedPageState.payerMemberId ?? undefined);
  const [consumerMemberId, setConsumerMemberId] = useState<number | undefined>(
    storedPageState.consumerMemberId ?? undefined,
  );
  const [lockedFilter, setLockedFilter] = useState<'all' | 'locked' | 'unlocked'>(storedPageState.lockedFilter);
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(() =>
    buildStoredDateRange(storedPageState.dateFromIso, storedPageState.dateToIso),
  );
  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>(storedPageState.expandedMonths);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pendingToolsTarget, setPendingToolsTarget] = useState<string | null>(null);
  const [draftsExpanded, setDraftsExpanded] = useState(storedPageState.draftsExpanded);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const deferredKeyword = useDeferredValue(keyword.trim());
  const dateFromIso = dateRange?.[0]?.toISOString() ?? null;
  const dateToIso = dateRange?.[1]?.toISOString() ?? null;
  const weekdayLabels = useMemo(() => getMobileWeekdayLabels(), [t]);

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
    enabled: Boolean(ledgerId && ledgerQuery.data && canWriteLedger(ledgerQuery.data.current_user_role)),
  });

  const expensesQuery = useInfiniteQuery({
    queryKey: [
      'expenses-page',
      ledgerId,
      deferredKeyword,
      payerMemberId ?? null,
      consumerMemberId ?? null,
      lockedFilter,
      dateFromIso,
      dateToIso,
    ],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      params.set('offset', String(Number(pageParam)));
      params.set('limit', String(PAGE_SIZE));
      if (deferredKeyword) {
        params.set('keyword', deferredKeyword);
      }
      if (payerMemberId) {
        params.set('payer_member_id', String(payerMemberId));
      }
      if (consumerMemberId) {
        params.set('consumer_member_id', String(consumerMemberId));
      }
      if (lockedFilter !== 'all') {
        params.set('lock_state', lockedFilter);
      }
      if (dateFromIso) {
        params.set('date_from', dateFromIso);
      }
      if (dateToIso) {
        params.set('date_to', dateToIso);
      }
      return api.get<ExpensePage>(`/ledgers/${ledgerId}/expenses/page?${params.toString()}`);
    },
    enabled: Boolean(ledgerId),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => (lastPage.has_more ? lastPage.next_offset ?? undefined : undefined),
  });

  const deleteMutation = useMutation({
    mutationFn: (expenseId: number) => api.delete(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    onSuccess: async () => {
      message.success(t('message.expense.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledger_view.delete_failed'));
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: async ({ draftId, attachmentId, deleteMode }: Pick<DraftCardItem, 'draftId' | 'attachmentId' | 'deleteMode'>) => {
      if (deleteMode === 'draft' && draftId != null) {
        await api.delete(`/ledgers/${ledgerId}/expense-drafts/${draftId}`);
        return;
      }
      if (attachmentId != null) {
        await api.delete(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
      }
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

  const ledger = ledgerQuery.data ?? null;
  const currentUser = queryClient.getQueryData<CurrentUser>(['session']) ?? null;
  const members = membersQuery.data ?? [];
  const memberNameMap = useMemo(() => buildMemberNameMap(members), [members]);
  const canCreateOrEdit = ledger ? canWriteLedger(ledger.current_user_role) : false;
  const canEditLedger = ledger ? canManageLedger(ledger.current_user_role) : false;
  const canPreviewSettlement = ledger ? canPreviewLedger(ledger.current_user_role) : false;
  const showDraftRemainingTime = ledger?.draft_auto_cleanup_enabled ?? true;

  const attachmentLatestJobMap = useMemo(() => {
    const map = new Map<number, ReceiptJob>();
    for (const job of receiptJobsQuery.data ?? []) {
      const current = map.get(job.attachment_id);
      if (!current || job.id > current.id) {
        map.set(job.attachment_id, job);
      }
    }
    return map;
  }, [receiptJobsQuery.data]);

  const clearSearchState = () => {
    setSearchOpen(false);
    setKeyword('');
    setPayerMemberId(undefined);
    setConsumerMemberId(undefined);
    setLockedFilter('all');
    setDateRange(null);
  };

  const loadedExpenses = useMemo(
    () => expensesQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [expensesQuery.data],
  );

  const draftCards = useMemo<DraftCardItem[]>(() => {
    const drafts = expenseDraftsQuery.data ?? [];
    const attachmentMap = new Map((attachmentsQuery.data ?? []).map((attachment) => [attachment.id, attachment]));
    const referencedAttachmentIds = new Set(
      drafts.map((draft) => draft.attachment_id).filter((value): value is number => value != null),
    );

    const persistedDrafts = drafts.map((draft) => {
      const attachment = draft.attachment_id != null ? attachmentMap.get(draft.attachment_id) ?? null : null;
      const latestJob = draft.attachment_id != null ? attachmentLatestJobMap.get(draft.attachment_id) ?? null : null;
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
        const latestJob = attachmentLatestJobMap.get(attachment.id) ?? null;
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
    attachmentLatestJobMap,
    attachmentsQuery.data,
    expenseDraftsQuery.data,
    ledger?.draft_auto_cleanup_enabled,
    ledger?.draft_expiry_hours,
    t,
  ]);

  const monthGroups = useMemo(() => groupExpensesByMonth(loadedExpenses), [loadedExpenses]);

  useEffect(() => {
    setStoredPageState({
      draftsExpanded,
      expandedMonths,
      searchOpen,
      keyword,
      payerMemberId: payerMemberId ?? null,
      consumerMemberId: consumerMemberId ?? null,
      lockedFilter,
      dateFromIso,
      dateToIso,
    });
  }, [
    consumerMemberId,
    dateFromIso,
    dateToIso,
    draftsExpanded,
    expandedMonths,
    keyword,
    lockedFilter,
    payerMemberId,
    searchOpen,
    setStoredPageState,
  ]);

  useEffect(() => {
    setExpandedMonths((current) => {
      if (monthGroups.length === 0) {
        return current;
      }

      if (Object.keys(current).length === 0) {
        return monthGroups.reduce<Record<string, boolean>>((next, group, index) => {
          next[group.key] = index === 0;
          return next;
        }, {});
      }

      let changed = false;
      const next = { ...current };
      monthGroups.forEach((group) => {
        if (!(group.key in next)) {
          next[group.key] = false;
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, [monthGroups]);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('mobile-overlay-open', toolsOpen);
    document.body.classList.toggle('mobile-overlay-open', toolsOpen);

    return () => {
      document.documentElement.classList.remove('mobile-overlay-open');
      document.body.classList.remove('mobile-overlay-open');
    };
  }, [toolsOpen]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !expensesQuery.hasNextPage || expensesQuery.isFetchingNextPage) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && expensesQuery.hasNextPage && !expensesQuery.isFetchingNextPage) {
          void expensesQuery.fetchNextPage();
        }
      },
      { rootMargin: '320px 0px' },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [expensesQuery.fetchNextPage, expensesQuery.hasNextPage, expensesQuery.isFetchingNextPage]);

  const queueToolsNavigation = (target: string) => {
    setPendingToolsTarget(target);
    setToolsOpen(false);
  };

  if (!ledgerId) {
    return (
      <MobilePage title={t('ui.shell.ledger')} leftMode="back" backFallback="/mobile/ledgers">
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.ledgers.not_found')}</Typography.Text>
        </div>
      </MobilePage>
    );
  }

  return (
    <MobilePage
      title={t('ui.shell.ledger')}
      subtitle={ledger?.name ?? ''}
      leftMode="back"
      backFallback="/mobile/ledgers"
      floatingAction={
        canCreateOrEdit ? (
          <MobileFab draggable={false} onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/new`)}>
            <PlusOutlined />
          </MobileFab>
        ) : null
      }
      rightActions={
        <div className="mobile-toolbar-group">
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<SearchOutlined />}
            onClick={() => {
              if (searchOpen) {
                clearSearchState();
                return;
              }
              setSearchOpen(true);
            }}
          />
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<SettingOutlined />}
            onClick={() => setToolsOpen(true)}
          />
        </div>
      }
    >
      {searchOpen ? (
        <div className="mobile-surface-card mobile-panel mobile-stack compact">
          <Input
            allowClear
            size="large"
            placeholder={t('ui.ledger_view.search_placeholder')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Select
            allowClear
            size="large"
            placeholder={t('ui.ledger_view.payer_member')}
            value={payerMemberId}
            onChange={(value) => setPayerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            allowClear
            size="large"
            placeholder={t('ui.ledger_view.consumer_member')}
            value={consumerMemberId}
            onChange={(value) => setConsumerMemberId(value)}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Select
            size="large"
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
      ) : null}

      {canCreateOrEdit && draftCards.length > 0 ? (
        <section className="mobile-surface-card">
          <div className="mobile-section-header">
            <div className="mobile-section-title">
              <strong>{t('ui.ledger_view.drafts_title', { count: draftCards.length })}</strong>
            </div>
            <button
              type="button"
              className="mobile-section-toggle"
              onClick={() => setDraftsExpanded((current) => !current)}
            >
              {draftsExpanded ? t('ui.common.collapse') : t('ui.common.expand')}
            </button>
          </div>

          {draftsExpanded ? (
            <div className="mobile-section-body">
              <div className="mobile-draft-list">
                {draftCards.map((draft) => {
                  const continueUrl =
                    draft.draftId != null
                      ? `/mobile/ledgers/${ledgerId}/expenses/new?draft_id=${draft.draftId}`
                      : draft.receiptJobId != null
                        ? `/mobile/ledgers/${ledgerId}/expenses/new?attachment_id=${draft.attachmentId}&receipt_job_id=${draft.receiptJobId}`
                        : `/mobile/ledgers/${ledgerId}/expenses/new?attachment_id=${draft.attachmentId}`;
                  const draftDate = parseApiDateTime(draft.timestamp)?.format('YYYY-MM-DD HH:mm') ?? '';

                  return (
                    <SwipeRow
                      key={draft.key}
                      actions={[
                        {
                          key: 'delete',
                          icon: <DeleteOutlined />,
                          label: t('ui.common.delete'),
                          tone: 'danger',
                          onClick: () =>
                            deleteDraftMutation.mutate({
                              draftId: draft.draftId,
                              attachmentId: draft.attachmentId,
                              deleteMode: draft.deleteMode,
                            }),
                        },
                      ]}
                    >
                      <div className="mobile-draft-card">
                        <div className="mobile-draft-item" onClick={() => navigate(continueUrl)}>
                          <div className="mobile-draft-main">
                            <div className="mobile-draft-name">{draft.title}</div>
                            <div className="mobile-draft-caption">
                              {[
                                draft.statusText,
                                draftDate || null,
                                showDraftRemainingTime
                                  ? t('ui.mobile_ledger_view.remaining_time', { value: draft.remainingText })
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' / ')}
                            </div>
                          </div>
                        </div>
                      </div>
                    </SwipeRow>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {expensesQuery.isLoading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_ledger_view.loading')}</Typography.Text>
        </div>
      ) : expensesQuery.isError ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_ledger_view.load_failed')}</Typography.Text>
        </div>
      ) : monthGroups.length === 0 ? (
        <div className="mobile-surface-card mobile-panel">
          <Empty description={t('ui.mobile_ledger_view.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </div>
      ) : (
        <section className="mobile-stack">
          {monthGroups.map((group) => (
            <section key={group.key} className="mobile-surface-card">
              <div className="mobile-section-header">
                <div className="mobile-section-title">
                  <strong>{group.label}</strong>
                </div>
                <button
                  type="button"
                  className="mobile-section-toggle"
                  onClick={() =>
                    setExpandedMonths((current) => ({ ...current, [group.key]: !current[group.key] }))
                  }
                >
                  {expandedMonths[group.key] ? t('ui.common.collapse') : t('ui.common.expand')}
                </button>
              </div>

              {expandedMonths[group.key] ? (
                <div className="mobile-section-body">
                  <div className="mobile-month-list">
                    {group.expenses.map((expense: Expense) => {
                      const expenseDate = parseApiDateTime(expense.expense_date);
                      const content = (
                        <div className="mobile-expense-card">
                          <div
                            className="mobile-expense-item"
                            onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}`)}
                          >
                            <div className="mobile-expense-date">
                              <strong>{expenseDate?.format('DD') ?? '--'}</strong>
                              <span>{expenseDate ? weekdayLabels[expenseDate.day()] : '-'}</span>
                            </div>
                            <div className="mobile-expense-main">
                              <div className="mobile-expense-line primary">{getExpensePayerText(expense, memberNameMap)}</div>
                              <div className="mobile-expense-line secondary">
                                {getExpenseDetailText(expense, memberNameMap) || t('ui.mobile_finance.no_shares')}
                              </div>
                              <div className="mobile-expense-line tertiary">
                                {expense.note
                                  ? `${expenseDate?.format('HH:mm') ?? '--:--'} · ${expense.note}`
                                  : expenseDate?.format('HH:mm') ?? '--:--'}
                              </div>
                            </div>
                            <div className="mobile-expense-side">
                              {expense.is_locked ? <div className="mobile-expense-settled">{t('ui.ledger_view.settled_tag')}</div> : null}
                              <div className="mobile-expense-amount">{formatCents(expense.total_amount_cents)}</div>
                            </div>
                          </div>
                        </div>
                      );

                      const canMutate = currentUser
                        ? canMutateExpense(expense, ledger?.current_user_role, currentUser.id)
                        : false;

                      if (expense.is_locked || !canMutate) {
                        return <div key={expense.id}>{content}</div>;
                      }

                      return (
                        <SwipeRow
                          key={expense.id}
                          actions={[
                            {
                              key: 'delete',
                              icon: <DeleteOutlined />,
                              label: t('ui.common.delete'),
                              tone: 'danger',
                              onClick: () => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expense.id}/delete`),
                            },
                          ]}
                        >
                          {content}
                        </SwipeRow>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </section>
          ))}
        </section>
      )}

      {!expensesQuery.isLoading && monthGroups.length > 0 ? (
        <div ref={loadMoreRef} className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">
            {expensesQuery.isFetchingNextPage
              ? t('ui.mobile_ledger_view.loading_more')
              : expensesQuery.hasNextPage
                ? t('ui.mobile_ledger_view.has_more', { count: loadedExpenses.length })
                : t('ui.mobile_ledger_view.all_loaded', { count: loadedExpenses.length })}
          </Typography.Text>
        </div>
      ) : null}

      <Drawer
        open={toolsOpen}
        onClose={() => setToolsOpen(false)}
        afterOpenChange={(open) => {
          if (!open && pendingToolsTarget) {
            const target = pendingToolsTarget;
            setPendingToolsTarget(null);
            navigate(target);
          }
        }}
        placement="bottom"
        height="auto"
        closable={false}
        destroyOnHidden
        rootClassName="mobile-drawer"
      >
        <div className="mobile-stack">
          <Typography.Title level={5} style={{ margin: 0 }}>
            {t('ui.mobile_ledger_view.tools_title')}
          </Typography.Title>
          {canEditLedger ? (
            <button
              type="button"
              className="mobile-sheet-option"
              onClick={() => queueToolsNavigation(`/mobile/ledgers/${ledgerId}/edit`)}
            >
              <div className="mobile-sheet-option-main">
                <div className="mobile-simple-row-title">{t('ui.common.settings')}</div>
                <div className="mobile-simple-row-caption">{t('ui.mobile_ledger_view.settings_caption')}</div>
              </div>
            </button>
          ) : null}
          <button
            type="button"
            className="mobile-sheet-option"
            onClick={() => queueToolsNavigation(`/mobile/ledgers/${ledgerId}/manage`)}
          >
            <div className="mobile-sheet-option-main">
              <div className="mobile-simple-row-title">{t('ui.common.manage')}</div>
              <div className="mobile-simple-row-caption">{t('ui.mobile_ledger_view.manage_caption')}</div>
            </div>
          </button>
          <button
            type="button"
            className="mobile-sheet-option"
            disabled={!canPreviewSettlement}
            onClick={() => queueToolsNavigation(`/mobile/ledgers/${ledgerId}/settlements/preview`)}
          >
            <div className="mobile-sheet-option-main">
              <div className="mobile-simple-row-title">{t('ui.ledger_view.settlement_action')}</div>
              <div className="mobile-simple-row-caption">{t('ui.mobile_ledger_view.settlement_caption')}</div>
            </div>
          </button>
        </div>
      </Drawer>
    </MobilePage>
  );
}
