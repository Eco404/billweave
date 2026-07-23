import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';

import { api } from '../../api/client';
import type {
  Attachment,
  AttachmentUploadResponse,
  Expense,
  ExpenseDraft,
  ExpensePayerMode,
  Ledger,
  LedgerMember,
  ReceiptJob,
} from '../../api/types';
import {
  buildFinalShares,
  draftFromSnapshot,
  syncParticipantWeights,
  type DraftCommonShare,
  type DraftDirectShare,
} from '../../app/allocations';
import { hydrateExpenseDraftPayload, serializeExpenseDraftPayload } from '../../app/expenseDrafts';
import {
  getCapabilityProviders,
  RECEIPT_RECOGNIZER_CAPABILITY,
  useRuntimeCapabilities,
} from '../../app/pluginCapabilities';
import {
  centsToAmountNumber,
  formatCents,
  formatMemberFallback,
  parseAmountToCents,
  parseApiDateTime,
} from '../../app/format';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';
import { useMobileShell } from '../layout/MobileShell';
import { useMobileBack, useMobileNavigate } from '../navigation';
import { readMobileReceiptParseSession, writeMobileReceiptParseSession } from '../receiptParseSession';
import { buildMemberNameMap, canWriteLedger } from '../presentation';

interface DraftPayer {
  member_id?: number;
  amount?: number | null;
}

interface ExpenseEditorFormValues {
  payer_mode: ExpensePayerMode;
  payer_member_id?: number;
  payers: DraftPayer[];
  expense_date?: Dayjs;
  note?: string;
  attachment_id?: number;
  receipt_parse_job_id?: number;
  direct_shares: DraftDirectShare[];
  common_shares: DraftCommonShare[];
}

interface MobileDateTimePickerProps {
  value?: Dayjs;
  onChange?: (value: Dayjs) => void;
}

function MobileDateTimePicker({ value, onChange }: MobileDateTimePickerProps) {
  const current = value?.isValid() ? value : dayjs();
  const updateValue = (datePart: string, timePart: string) => {
    const nextValue = dayjs(`${datePart}T${timePart}`);
    if (nextValue.isValid()) {
      onChange?.(nextValue);
    }
  };

  return (
    <div className="mobile-native-datetime">
      <div className="mobile-native-datetime-field">
        <input
          type="date"
          value={current.format('YYYY-MM-DD')}
          inputMode="none"
          onChange={(event) => updateValue(event.target.value, current.format('HH:mm'))}
        />
      </div>
      <div className="mobile-native-datetime-field">
        <input
          type="time"
          value={current.format('HH:mm')}
          inputMode="none"
          step={60}
          onChange={(event) => updateValue(current.format('YYYY-MM-DD'), event.target.value)}
        />
      </div>
    </div>
  );
}

function createEmptyValues(): ExpenseEditorFormValues {
  return {
    payer_mode: 'single',
    payer_member_id: undefined,
    payers: [],
    expense_date: dayjs(),
    note: undefined,
    attachment_id: undefined,
    receipt_parse_job_id: undefined,
    direct_shares: [],
    common_shares: [],
  };
}

function createEmptyPayers(count = 2): DraftPayer[] {
  return Array.from({ length: count }, () => ({
    member_id: undefined,
    amount: undefined,
  }));
}

function normalizeDraftPayers(expense: Expense): DraftPayer[] {
  return expense.payers.map((payer) => ({
    member_id: payer.member_id,
    amount: centsToAmountNumber(payer.amount_cents),
  }));
}

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

function findLatestReceiptJobForAttachment(jobs: ReceiptJob[], attachmentId: number) {
  return [...jobs]
    .filter((job) => job.attachment_id === attachmentId)
    .sort((left, right) => right.id - left.id)[0] ?? null;
}

function getReceiptStatusText(
  receiptJob: ReceiptJob | null,
  t: (key: string) => string,
  options?: { fallbackBound?: boolean },
) {
  if (receiptJob?.status === 'done') {
    return t('ui.mobile_expense_form.receipt_status_parsed');
  }
  if (receiptJob?.status === 'failed') {
    return t('ui.mobile_expense_form.receipt_status_failed');
  }
  if (receiptJob?.status === 'processing' || receiptJob?.status === 'queued') {
    return t('ui.mobile_expense_form.receipt_status_processing');
  }
  return options?.fallbackBound ? t('ui.mobile_expense_form.receipt_status_bound') : t('ui.ledger_view.draft_status.not_parsed');
}

export function MobileExpenseFormPage() {
  const { t } = useI18n();
  const { ledgerId, expenseId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const { activeLocationKey } = useMobileShell();
  const isEditing = Boolean(expenseId);
  const goBackAfterSave = useMobileBack(
    ledgerId
      ? isEditing && expenseId
        ? `/mobile/ledgers/${ledgerId}/expenses/${expenseId}`
        : `/mobile/ledgers/${ledgerId}`
      : '/mobile/ledgers',
  );
  const [form] = Form.useForm<ExpenseEditorFormValues>();
  const [sessionDraft, setSessionDraft] = useState<ExpenseDraft | null>(null);
  const seededDraftRef = useRef(false);
  const lastAppliedParseSessionRef = useRef<number | null>(null);

  const draftAttachmentId = Number(searchParams.get('attachment_id') ?? '');
  const initialDraftAttachmentId = Number.isFinite(draftAttachmentId) && draftAttachmentId > 0 ? draftAttachmentId : null;
  const draftIdValue = Number(searchParams.get('draft_id') ?? '');
  const initialDraftId = Number.isFinite(draftIdValue) && draftIdValue > 0 ? draftIdValue : null;
  const draftReceiptJobId = Number(searchParams.get('receipt_job_id') ?? '');
  const initialDraftReceiptJobId = Number.isFinite(draftReceiptJobId) && draftReceiptJobId > 0 ? draftReceiptJobId : null;

  useEffect(() => {
    setSessionDraft(null);
    seededDraftRef.current = false;
  }, [initialDraftAttachmentId, initialDraftId, initialDraftReceiptJobId, expenseId]);

  const ledgerQuery = useQuery({
    queryKey: ['ledger', ledgerId],
    queryFn: () => api.get<Ledger>(`/ledgers/${ledgerId}`),
    enabled: Boolean(ledgerId),
  });

  const expenseQuery = useQuery({
    queryKey: ['expense', ledgerId, expenseId],
    queryFn: () => api.get<Expense>(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    enabled: Boolean(ledgerId && expenseId),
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

  const capabilitiesQuery = useRuntimeCapabilities(Boolean(ledgerId));
  const receiptRecognitionAvailable = useMemo(
    () => getCapabilityProviders(capabilitiesQuery.data, RECEIPT_RECOGNIZER_CAPABILITY).length > 0,
    [capabilitiesQuery.data],
  );

  const draftQuery = useQuery({
    queryKey: ['expense-draft', ledgerId, initialDraftId],
    queryFn: () => api.get<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts/${initialDraftId}`),
    enabled: Boolean(ledgerId && initialDraftId),
  });

  const ledger = ledgerQuery.data ?? null;
  const initialExpense = expenseQuery.data ?? null;
  const members = membersQuery.data ?? [];
  const ledgerCurrency = ledger?.currency ?? 'CNY';
  const memberNameMap = useMemo(() => buildMemberNameMap(members), [members]);
  const memberOptions = useMemo(() => members.map((member) => ({ value: member.id, label: member.name })), [members]);
  const canEdit = ledger ? canWriteLedger(ledger.current_user_role) : false;
  const allMemberIds = members.map((member) => member.id);

  const watchedPayerMode = Form.useWatch('payer_mode', form) ?? 'single';
  const watchedPayers = Form.useWatch('payers', form) ?? [];
  const watchedDirectShares = Form.useWatch('direct_shares', form) ?? [];
  const watchedCommonShares = Form.useWatch('common_shares', form) ?? [];
  const watchedNote = Form.useWatch('note', form) ?? '';
  const selectedAttachmentId = Form.useWatch('attachment_id', form);
  const selectedReceiptJobId = Form.useWatch('receipt_parse_job_id', form);
  const activeDraft = sessionDraft ?? draftQuery.data ?? null;
  const isActivePage = activeLocationKey === location.key;
  const parseSessionKey = location.key;

  useEffect(() => {
    seededDraftRef.current = false;
    form.resetFields();

    if (!initialExpense) {
      form.setFieldsValue(createEmptyValues());
      return;
    }

    const draft = initialExpense.allocation_input
      ? draftFromSnapshot(initialExpense.allocation_input)
      : {
          direct_shares: initialExpense.shares.map((share) => ({
            member_id: share.member_id,
            amount: centsToAmountNumber(share.amount_cents),
          })),
          common_shares: [],
        };

    form.setFieldsValue({
      payer_mode: initialExpense.payer_mode,
      payer_member_id: initialExpense.payer_member_id,
      payers: normalizeDraftPayers(initialExpense),
      expense_date: parseApiDateTime(initialExpense.expense_date) ?? dayjs(),
      note: initialExpense.note ?? undefined,
      attachment_id: initialExpense.attachment_id ?? undefined,
      receipt_parse_job_id: initialExpense.receipt_parse_job_id ?? undefined,
      direct_shares: draft.direct_shares,
      common_shares: draft.common_shares,
    });
  }, [form, initialExpense]);

  useEffect(() => {
    if (isEditing || seededDraftRef.current) {
      return;
    }
    if (initialDraftId != null) {
      if (draftQuery.isLoading) {
        return;
      }
      const hydratedDraft = hydrateExpenseDraftPayload(draftQuery.data ?? null);
      if (hydratedDraft) {
        form.setFieldsValue({
          ...createEmptyValues(),
          ...hydratedDraft,
          expense_date: hydratedDraft.expense_date ?? dayjs(),
          attachment_id: hydratedDraft.attachment_id ?? undefined,
          receipt_parse_job_id: hydratedDraft.receipt_parse_job_id ?? undefined,
        });
      }
      seededDraftRef.current = true;
      return;
    }
    if (initialDraftAttachmentId == null) {
      seededDraftRef.current = true;
      return;
    }
    if (attachmentsQuery.isLoading || receiptJobsQuery.isLoading) {
      return;
    }

    const draftAttachment = (attachmentsQuery.data ?? []).find(
      (attachment) => attachment.id === initialDraftAttachmentId && attachment.expense_id == null,
    );
    if (!draftAttachment) {
      seededDraftRef.current = true;
      return;
    }

    const latestJob = findLatestReceiptJobForAttachment(receiptJobsQuery.data ?? [], draftAttachment.id);
    const seededJobId = initialDraftReceiptJobId ?? (latestJob?.status === 'done' ? latestJob.id : undefined);
    form.setFieldsValue({
      attachment_id: draftAttachment.id,
      receipt_parse_job_id: seededJobId,
    });
    seededDraftRef.current = true;
  }, [
    attachmentsQuery.data,
    attachmentsQuery.isLoading,
    draftQuery.data,
    draftQuery.isLoading,
    form,
    initialDraftAttachmentId,
    initialDraftId,
    initialDraftReceiptJobId,
    isEditing,
    receiptJobsQuery.data,
    receiptJobsQuery.isLoading,
  ]);

  let sharePreviewError = '';
  let sharePreview: ReturnType<typeof buildFinalShares> = {
    shares: [],
    totalAmountCents: 0,
    snapshot: {
      direct_shares: [],
      common_shares: [],
    },
  };

  try {
    sharePreview = buildFinalShares(watchedDirectShares, watchedCommonShares);
  } catch (error) {
    sharePreviewError = error instanceof Error ? error.message : t('ui.expense_editor.share_compute_failed');
  }

  const multiPayerRows = watchedPayers
    .map((payer) => ({
      member_id: payer.member_id,
      amount_cents: parseAmountToCents(payer.amount),
    }))
    .filter((payer) => payer.member_id && payer.amount_cents !== 0) as Array<{
    member_id: number;
    amount_cents: number;
  }>;
  const multiPayerTotalCents = multiPayerRows.reduce((sum, payer) => sum + payer.amount_cents, 0);
  const multiPayerMismatch = watchedPayerMode === 'multi' && multiPayerTotalCents !== sharePreview.totalAmountCents;

  const buildDraftUpsertPayload = (values: ExpenseEditorFormValues, overrides?: Partial<ExpenseEditorFormValues>) => {
    const mergedValues = {
      ...values,
      ...overrides,
    };
    return {
      attachment_id: mergedValues.attachment_id ?? null,
      receipt_parse_job_id: mergedValues.receipt_parse_job_id ?? null,
      payload_json: serializeExpenseDraftPayload(mergedValues),
    };
  };

  const upsertDraft = async (values: ExpenseEditorFormValues, overrides?: Partial<ExpenseEditorFormValues>) => {
    const payload = buildDraftUpsertPayload(values, overrides);
    const draft = activeDraft
      ? await api.patch<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts/${activeDraft.id}`, payload)
      : await api.post<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts`, payload);
    setSessionDraft(draft);
    await queryClient.invalidateQueries({ queryKey: ['expense-draft', ledgerId, draft.id] });
    await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
    return draft;
  };

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return api.post<AttachmentUploadResponse>(`/ledgers/${ledgerId}/attachments`, formData);
    },
    onSuccess: async (result) => {
      form.setFieldValue('attachment_id', result.attachment.id);
      form.setFieldValue('receipt_parse_job_id', undefined);
      if (initialExpense) {
        await api.patch<Expense>(`/ledgers/${ledgerId}/expenses/${initialExpense.id}`, {
          attachment_id: result.attachment.id,
          receipt_parse_job_id: null,
        });
        await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, initialExpense.id] });
        await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      } else {
        await upsertDraft(form.getFieldsValue(true), {
          attachment_id: result.attachment.id,
          receipt_parse_job_id: undefined,
        });
      }
      message.success(t('ui.mobile_expense_form.receipt_uploaded'));
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      if (initialExpense) {
        await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, initialExpense.id] });
        await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      }
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.receipt.upload_failed'));
    },
  });

  const deleteReceiptMutation = useMutation({
    mutationFn: async (attachmentId: number) => {
      await api.delete(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
    },
    onSuccess: async () => {
      form.setFieldValue('attachment_id', undefined);
      form.setFieldValue('receipt_parse_job_id', undefined);
      if (!initialExpense && activeDraft) {
        const refreshedDraft = await api.get<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts/${activeDraft.id}`);
        setSessionDraft(refreshedDraft);
        await queryClient.invalidateQueries({ queryKey: ['expense-draft', ledgerId, activeDraft.id] });
      }
      message.success(t('message.receipt.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      if (initialExpense) {
        await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, initialExpense.id] });
        await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      }
      await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.receipt.delete_failed'));
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: ExpenseEditorFormValues) => {
      const finalShares = buildFinalShares(values.direct_shares ?? [], values.common_shares ?? []);
      if (!values.expense_date) {
        throw new Error(t('ui.expense_editor.select_date_time'));
      }
      if (finalShares.shares.length === 0) {
        throw new Error(t('ui.expense_editor.need_valid_share'));
      }

      let payerMemberId = values.payer_member_id;
      let payers: Array<{ member_id: number; amount_cents: number }> = [];

      if (values.payer_mode === 'multi') {
        payers = (values.payers ?? [])
          .map((payer) => ({
            member_id: payer.member_id,
            amount_cents: parseAmountToCents(payer.amount),
          }))
          .filter((payer) => payer.member_id && payer.amount_cents !== 0) as Array<{
          member_id: number;
          amount_cents: number;
        }>;

        if (payers.length === 0) {
          throw new Error(t('ui.expense_editor.need_at_least_one_payer'));
        }
        if (payers.reduce((sum, payer) => sum + payer.amount_cents, 0) !== finalShares.totalAmountCents) {
          throw new Error(t('ui.expense_editor.multi_payer_total_mismatch'));
        }
        payerMemberId = payers[0].member_id;
      } else {
        if (!payerMemberId) {
          throw new Error(t('ui.expense_editor.need_payer_member'));
        }
        payers = [
          {
            member_id: payerMemberId,
            amount_cents: finalShares.totalAmountCents,
          },
        ];
      }

      const payload = {
        draft_id: !initialExpense ? activeDraft?.id ?? null : null,
        payer_mode: values.payer_mode,
        payer_member_id: payerMemberId,
        payers,
        expense_date: values.expense_date.toISOString(),
        note: values.note?.trim() || null,
        attachment_id: values.attachment_id ?? null,
        receipt_parse_job_id: values.receipt_parse_job_id ?? null,
        source_type: values.receipt_parse_job_id ? 'receipt_assisted' : 'manual',
        shares: finalShares.shares,
        allocation_input: finalShares.snapshot,
      };

      if (initialExpense) {
        return api.patch<Expense>(`/ledgers/${ledgerId}/expenses/${initialExpense.id}`, payload);
      }
      return api.post<Expense>(`/ledgers/${ledgerId}/expenses`, payload);
    },
    onSuccess: async () => {
      message.success(initialExpense ? t('ui.expense_editor.update_success') : t('ui.expense_editor.create_success'));
      await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, expenseId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      goBackAfterSave();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.expense_editor.save_failed'));
    },
  });

  const saveDraftMutation = useMutation({
    mutationFn: async (values: ExpenseEditorFormValues) => upsertDraft(values),
    onSuccess: async () => {
      message.success(t('ui.expense_editor.draft_saved'));
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      navigate(`/mobile/ledgers/${ledgerId}`);
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.expense_editor.draft_save_failed'));
    },
  });

  const selectedAttachment =
    (attachmentsQuery.data ?? []).find((attachment) => attachment.id === selectedAttachmentId) ?? null;
  const attachmentJobs = selectedAttachment
    ? [...(receiptJobsQuery.data ?? [])]
        .filter((job) => job.attachment_id === selectedAttachment.id)
        .sort((left, right) => right.id - left.id)
    : [];
  const selectedJobById =
    selectedReceiptJobId ? (receiptJobsQuery.data ?? []).find((job) => job.id === selectedReceiptJobId) ?? null : null;
  const latestDoneJob = attachmentJobs.find((job) => job.status === 'done') ?? null;
  const selectedJob =
    (
      selectedJobById &&
      selectedAttachment &&
      selectedJobById.attachment_id === selectedAttachment.id &&
      selectedJobById.status === 'done'
        ? selectedJobById
        : latestDoneJob ?? attachmentJobs[0] ?? null
    ) ?? null;

  useEffect(() => {
    if (!selectedAttachment) {
      return;
    }
    if (selectedJob?.status === 'done') {
      if (selectedReceiptJobId !== selectedJob.id) {
        form.setFieldValue('receipt_parse_job_id', selectedJob.id);
      }
      return;
    }
    if (selectedReceiptJobId) {
      form.setFieldValue('receipt_parse_job_id', undefined);
    }
  }, [form, selectedAttachment, selectedJob, selectedReceiptJobId]);

  useEffect(() => {
    if (!isActivePage) {
      return;
    }

    const parseSession = readMobileReceiptParseSession(parseSessionKey);
    if (!parseSession || parseSession.updated_at === lastAppliedParseSessionRef.current) {
      return;
    }
    if (selectedAttachmentId && parseSession.attachment_id !== selectedAttachmentId) {
      return;
    }

    form.setFieldValue('direct_shares', parseSession.direct_shares);
    form.setFieldValue('common_shares', parseSession.common_shares);
    form.setFieldValue('attachment_id', parseSession.attachment_id);
    form.setFieldValue('receipt_parse_job_id', parseSession.receipt_parse_job_id ?? undefined);
    lastAppliedParseSessionRef.current = parseSession.updated_at;

    if (!initialExpense) {
      const nextValues = {
        ...(form.getFieldsValue(true) as ExpenseEditorFormValues),
        direct_shares: parseSession.direct_shares,
        common_shares: parseSession.common_shares,
        attachment_id: parseSession.attachment_id,
        receipt_parse_job_id: parseSession.receipt_parse_job_id ?? undefined,
      };
      void upsertDraft(nextValues);
    }
  }, [form, initialExpense, isActivePage, parseSessionKey, selectedAttachmentId]);

  const normalizedCurrentNote = watchedNote.trim().toLowerCase();
  const noteSuggestions: string[] = [];
  const usedNotes = new Set<string>();

  for (const expense of [...(expensesQuery.data ?? [])].sort((left, right) =>
    right.expense_date.localeCompare(left.expense_date),
  )) {
    const note = expense.note?.trim();
    if (!note || usedNotes.has(note)) {
      continue;
    }
    if (initialExpense && expense.id === initialExpense.id) {
      continue;
    }
    usedNotes.add(note);

    const normalizedSuggestion = note.toLowerCase();
    if (normalizedCurrentNote) {
      if (normalizedSuggestion === normalizedCurrentNote) {
        continue;
      }
      if (!normalizedSuggestion.includes(normalizedCurrentNote)) {
        continue;
      }
    }

    noteSuggestions.push(note);
    if (noteSuggestions.length >= 30) {
      break;
    }
  }

  const updateCommonShareParticipants = (fieldName: number, memberIds: number[]) => {
    const currentWeights = form.getFieldValue(['common_shares', fieldName, 'participant_weights']) ?? [];
    form.setFieldValue(['common_shares', fieldName, 'participant_ids'], memberIds);
    form.setFieldValue(
      ['common_shares', fieldName, 'participant_weights'],
      syncParticipantWeights(memberIds, currentWeights),
    );
  };

  const loading = ledgerQuery.isLoading || membersQuery.isLoading || (isEditing && expenseQuery.isLoading);

  return (
    <MobilePage
      title={isEditing ? t('ui.expense_editor.title_edit') : t('ui.expense_editor.title_create')}
      subtitle={ledger?.name ?? ''}
      leftMode="back"
      backFallback={
        ledgerId
          ? isEditing
            ? `/mobile/ledgers/${ledgerId}/expenses/${expenseId}`
            : `/mobile/ledgers/${ledgerId}`
          : '/mobile/ledgers'
      }
      stickyFooter={
        canEdit ? (
          isEditing ? (
            <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
              {t('ui.expense_editor.update_action')}
            </Button>
          ) : (
            <div className="mobile-footer-actions">
              <Button loading={saveDraftMutation.isPending} onClick={() => saveDraftMutation.mutate(form.getFieldsValue(true))}>
                {t('ui.expense_editor.save_draft')}
              </Button>
              <Button type="primary" loading={saveMutation.isPending} onClick={() => form.submit()}>
                {t('ui.expense_editor.create_action')}
              </Button>
            </div>
          )
        ) : null
      }
    >
      {loading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_expense_form.loading')}</Typography.Text>
        </div>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          {!canEdit ? <Alert type="warning" message={t('ui.mobile_expense_form.no_permission')} /> : null}

          <Form.Item name="payer_mode" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="attachment_id" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="receipt_parse_job_id" hidden>
            <Input />
          </Form.Item>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.mobile_expense_form.basic_info_title')}</div>
            <Form.Item
              label={t('ui.common.datetime')}
              name="expense_date"
              rules={[{ required: true, message: t('ui.expense_editor.select_date_time') }]}
              style={{ marginBottom: 0 }}
            >
              <MobileDateTimePicker />
            </Form.Item>
            <div className="mobile-inline-meta">
              <span className="mobile-inline-label">{t('ui.common.currency')}</span>
              <Tag color="blue">{ledgerCurrency}</Tag>
            </div>
            <div className="mobile-stack compact">
              <div className="mobile-inline-label">{t('ui.expense_detail.payer_mode_label')}</div>
              <div className="mobile-segmented">
                <button
                  type="button"
                  className={`mobile-segmented-option${watchedPayerMode === 'single' ? ' active' : ''}`}
                  onClick={() => {
                    form.setFieldValue('payer_mode', 'single');
                    const firstPayer = (form.getFieldValue('payers') ?? []).find((payer: DraftPayer) => payer.member_id);
                    if (firstPayer?.member_id) {
                      form.setFieldValue('payer_member_id', firstPayer.member_id);
                    }
                  }}
                >
                  {t('ui.mobile_expense_form.payer_mode_single')}
                </button>
                <button
                  type="button"
                  className={`mobile-segmented-option${watchedPayerMode === 'multi' ? ' active' : ''}`}
                  onClick={() => {
                    form.setFieldValue('payer_mode', 'multi');
                    const currentPayers = form.getFieldValue('payers') ?? [];
                    if (currentPayers.length > 0) {
                      return;
                    }
                    const currentPayerId = form.getFieldValue('payer_member_id');
                    if (currentPayerId) {
                      form.setFieldValue('payers', [
                        {
                          member_id: currentPayerId,
                          amount: centsToAmountNumber(sharePreview.totalAmountCents),
                        },
                        { member_id: undefined, amount: undefined },
                      ]);
                      return;
                    }
                    form.setFieldValue('payers', createEmptyPayers());
                  }}
                >
                  {t('ui.mobile_expense_form.payer_mode_multi')}
                </button>
              </div>
            </div>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.expense_detail.payment_info')}</div>
            {watchedPayerMode === 'single' ? (
              <Form.Item
                label={t('ui.common.payer')}
                name="payer_member_id"
                rules={[{ required: true, message: t('ui.expense_editor.need_payer_member') }]}
                style={{ marginBottom: 0 }}
              >
                <Select options={memberOptions} />
              </Form.Item>
            ) : (
              <Form.List name="payers">
                {(fields, { add, remove }) => (
                  <div className="mobile-stack compact">
                    {fields.map((field) => (
                      <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                        <div className="mobile-subcard-floating-action">
                          <Button size="small" onClick={() => remove(field.name)}>
                            {t('ui.common.remove')}
                          </Button>
                        </div>
                        <div className="mobile-stack compact">
                          <Form.Item
                            label={t('ui.common.member')}
                            name={[field.name, 'member_id']}
                            rules={[{ required: true, message: t('ui.ledgers.visible_user_required') }]}
                            style={{ marginBottom: 0 }}
                          >
                            <Select options={memberOptions} />
                          </Form.Item>
                          <Form.Item label={t('ui.expense_editor.payer_amount')} name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                            <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                          </Form.Item>
                        </div>
                      </div>
                    ))}
                    <Button onClick={() => add({ member_id: undefined, amount: undefined })}>
                      {t('ui.expense_editor.add_payer')}
                    </Button>
                  </div>
                )}
              </Form.List>
            )}
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.common.note')}</div>
            <Form.Item name="note" style={{ marginBottom: 0 }}>
              <Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} placeholder={t('ui.expense_editor.note_placeholder')} />
            </Form.Item>
            {noteSuggestions.length > 0 ? (
              <div className="mobile-stack compact">
                <Typography.Text type="secondary">{t('ui.expense_editor.quick_notes')}</Typography.Text>
                <div className="note-suggestions-row">
                  {noteSuggestions.map((note) => (
                    <Tooltip key={note} title={note}>
                      <Button className="note-suggestion-pill" size="small" onClick={() => form.setFieldValue('note', note)}>
                        <span className="note-suggestion-label">{note}</span>
                      </Button>
                    </Tooltip>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.expense_detail.direct_shares')}</div>
            <Form.List name="direct_shares">
              {(fields, { add, remove }) => (
                <div className="mobile-stack compact">
                  {fields.map((field) => (
                    <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                      <div className="mobile-subcard-floating-action">
                        <Button size="small" onClick={() => remove(field.name)}>
                          {t('ui.common.remove')}
                        </Button>
                      </div>
                      <div className="mobile-stack compact">
                        <Form.Item
                          label={t('ui.common.member')}
                          name={[field.name, 'member_id']}
                          rules={[{ required: true, message: t('ui.ledgers.visible_user_required') }]}
                          style={{ marginBottom: 0 }}
                        >
                          <Select options={memberOptions} />
                        </Form.Item>
                        <Form.Item label={t('ui.common.amount')} name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                          <InputNumber
                            step={0.01}
                            precision={2}
                            style={{ width: '100%' }}
                            placeholder={t('ui.mobile_expense_form.amount_placeholder')}
                          />
                        </Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button onClick={() => add({ member_id: undefined, amount: undefined, source_items: [] })}>
                    {t('ui.expense_editor.add_direct_share')}
                  </Button>
                </div>
              )}
            </Form.List>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.expense_detail.common_shares')}</div>
            <Form.List name="common_shares">
              {(fields, { add, remove }) => (
                <div className="mobile-stack compact">
                  {fields.map((field) => (
                    <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                      <div className="mobile-subcard-floating-action">
                        <Button size="small" onClick={() => remove(field.name)}>
                          {t('ui.common.remove')}
                        </Button>
                      </div>
                      <div className="mobile-stack compact">
                        <Form.Item label={t('ui.expense_editor.common_total')} name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                          <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                        </Form.Item>
                        <Form.Item
                          label={t('ui.expense_editor.participants')}
                          name={[field.name, 'participant_ids']}
                          style={{ marginBottom: 0 }}
                        >
                          <Select
                            showSearch={false}
                            mode="multiple"
                            placeholder={t('ui.expense_editor.participants_placeholder')}
                            options={memberOptions}
                            popupRender={(menu) => (
                              <>
                                <div className="select-popup-action-bar" onMouseDown={(event) => event.preventDefault()}>
                                  <Button
                                    type="link"
                                    size="small"
                                    disabled={allMemberIds.length === 0}
                                    onClick={() => updateCommonShareParticipants(field.name, allMemberIds)}
                                  >
                                    {t('ui.common.select_all')}
                                  </Button>
                                </div>
                                {menu}
                              </>
                            )}
                            onChange={(memberIds: number[]) => updateCommonShareParticipants(field.name, memberIds)}
                          />
                        </Form.Item>

                        <Form.Item
                          noStyle
                          shouldUpdate={(previousValues, currentValues) =>
                            previousValues.common_shares?.[field.name]?.participant_ids !==
                              currentValues.common_shares?.[field.name]?.participant_ids ||
                            previousValues.common_shares?.[field.name]?.participant_weights !==
                              currentValues.common_shares?.[field.name]?.participant_weights
                          }
                        >
                          {() => {
                            const participantIds: number[] =
                              form.getFieldValue(['common_shares', field.name, 'participant_ids']) ?? [];
                            const participantWeights =
                              form.getFieldValue(['common_shares', field.name, 'participant_weights']) ?? [];

                            if (participantIds.length === 0) {
                              return null;
                            }

                            return (
                              <div className="mobile-stack compact">
                                <Typography.Text type="secondary">{t('ui.expense_editor.weight_settings')}</Typography.Text>
                                {participantIds.map((memberId: number, weightIndex: number) => (
                                  <div key={memberId} className="mobile-kv-row">
                                    <div className="mobile-kv-title">
                                      {memberNameMap.get(memberId) ?? formatMemberFallback(memberId)}
                                    </div>
                                    <div className="mobile-inline-field">
                                      <Form.Item
                                        name={[field.name, 'participant_weights', weightIndex, 'member_id']}
                                        initialValue={memberId}
                                        hidden
                                      >
                                        <Input />
                                      </Form.Item>
                                      <Form.Item
                                        name={[field.name, 'participant_weights', weightIndex, 'weight']}
                                        initialValue={
                                          participantWeights.find((item: { member_id: number }) => item.member_id === memberId)
                                            ?.weight ?? 1
                                        }
                                        style={{ marginBottom: 0 }}
                                      >
                                        <InputNumber min={1} precision={0} style={{ width: 92 }} />
                                      </Form.Item>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          }}
                        </Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button
                    onClick={() => add({ amount: undefined, participant_ids: [], participant_weights: [], source_items: [] })}
                  >
                    {t('ui.receipt.create_common')}
                  </Button>
                </div>
              )}
            </Form.List>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.expense_editor.summary_total')}</div>
            <div className="mobile-summary-total">
              {formatCents(sharePreview.totalAmountCents)} {ledgerCurrency}
            </div>
            {watchedPayerMode === 'multi' ? (
              <Typography.Text type={multiPayerMismatch ? 'danger' : 'secondary'}>
                {t('ui.expense_editor.payer_total', { amount: `${formatCents(multiPayerTotalCents)} ${ledgerCurrency}` })}
              </Typography.Text>
            ) : null}
            <div className="mobile-chip-row">
              {sharePreview.shares.map((share) => (
                <span key={share.member_id} className="mobile-chip">
                  {memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)}
                  <strong>{formatCents(share.amount_cents)}</strong>
                </span>
              ))}
            </div>
          </section>

          {sharePreviewError ? <Alert type="error" message={sharePreviewError} /> : null}
          {multiPayerMismatch ? <Alert type="error" message={t('ui.expense_editor.multi_payer_total_mismatch')} /> : null}

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.expense_detail.attachments')}</div>
            <input
              id="mobile-expense-upload-input"
              type="file"
              accept=".pdf,image/*"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  uploadMutation.mutate(file);
                }
                event.target.value = '';
              }}
            />

            {selectedAttachment ? (
              <div className="mobile-file-card">
                <div className="mobile-file-meta">
                  <div className="mobile-file-name" title={selectedAttachment.file_name}>
                    {selectedAttachment.file_name}
                  </div>
                  <div className="mobile-file-caption">
                    {getReceiptStatusText(selectedJob, t, { fallbackBound: true })}
                  </div>
                </div>
                <Space size="small" wrap>
                  <Button
                    type="primary"
                    onClick={() => {
                      if (!selectedAttachment) {
                        return;
                      }
                      writeMobileReceiptParseSession(parseSessionKey, {
                        attachment_id: selectedAttachment.id,
                        receipt_parse_job_id: selectedJob?.id ?? null,
                        direct_shares: watchedDirectShares,
                        common_shares: watchedCommonShares,
                        updated_at: Date.now(),
                      });
                      navigate(
                        `/mobile/ledgers/${ledgerId}/attachments/${selectedAttachment.id}/parse?session_key=${encodeURIComponent(parseSessionKey)}${
                          selectedJob?.id ? `&receipt_job_id=${selectedJob.id}` : ''
                        }`,
                      );
                    }}
                    disabled={
                      deleteReceiptMutation.isPending
                      || capabilitiesQuery.isLoading
                      || !receiptRecognitionAvailable
                    }
                    title={
                      !capabilitiesQuery.isLoading && !receiptRecognitionAvailable
                        ? t('ui.receipt.recognizer_unavailable')
                        : undefined
                    }
                  >
                    {t('ui.receipt.parse_title')}
                  </Button>
                  <Button href={buildAttachmentFileUrl(String(ledgerId), selectedAttachment.id)} target="_blank">
                    {t('ui.common.view_receipt')}
                  </Button>
                  <Button
                    danger
                    loading={deleteReceiptMutation.isPending}
                    onClick={() => deleteReceiptMutation.mutate(selectedAttachment.id)}
                  >
                    {t('ui.expense_editor.delete_receipt')}
                  </Button>
                </Space>
              </div>
            ) : (
              <Button
                type="primary"
                loading={uploadMutation.isPending}
                onClick={() => document.getElementById('mobile-expense-upload-input')?.click()}
              >
                {t('ui.expense_editor.upload_receipt')}
              </Button>
            )}
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
