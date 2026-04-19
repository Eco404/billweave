import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  DatePicker,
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
import { centsToAmountNumber, formatCents, parseAmountToCents, parseApiDateTime } from '../../app/format';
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

export function MobileExpenseFormPage() {
  const { ledgerId, expenseId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const { activeLocationKey } = useMobileShell();
  const isEditing = Boolean(expenseId);
  const goBackAfterSave = useMobileBack(
    ledgerId ? (isEditing && expenseId ? `/mobile/ledgers/${ledgerId}/expenses/${expenseId}` : `/mobile/ledgers/${ledgerId}`) : '/mobile/ledgers',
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
    const seededJobId =
      initialDraftReceiptJobId ??
      (latestJob?.status === 'done' ? latestJob.id : undefined);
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
    sharePreviewError = error instanceof Error ? error.message : '分摊计算失败';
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
      message.success('票据已上传，可以继续解析，也可以直接保存账单。');
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      if (initialExpense) {
        await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, initialExpense.id] });
        await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      }
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '票据上传失败');
    },
  });

  const deleteReceiptMutation = useMutation({
    mutationFn: async (attachmentId: number) => {
      await api.delete<{ message: string }>(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
    },
    onSuccess: async () => {
      form.setFieldValue('attachment_id', undefined);
      form.setFieldValue('receipt_parse_job_id', undefined);
      if (!initialExpense && activeDraft) {
        const refreshedDraft = await api.get<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts/${activeDraft.id}`);
        setSessionDraft(refreshedDraft);
        await queryClient.invalidateQueries({ queryKey: ['expense-draft', ledgerId, activeDraft.id] });
      }
      message.success('票据已删除');
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      if (initialExpense) {
        await queryClient.invalidateQueries({ queryKey: ['expense', ledgerId, initialExpense.id] });
        await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      }
      await queryClient.invalidateQueries({ queryKey: ['expense-drafts', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '票据删除失败');
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: ExpenseEditorFormValues) => {
      const finalShares = buildFinalShares(values.direct_shares ?? [], values.common_shares ?? []);
      if (!values.expense_date) {
        throw new Error('请选择日期时间');
      }
      if (finalShares.shares.length === 0) {
        throw new Error('请至少填写一条有效分摊');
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
          throw new Error('请至少填写一位付款人');
        }
        if (payers.reduce((sum, payer) => sum + payer.amount_cents, 0) !== finalShares.totalAmountCents) {
          throw new Error('多付款人的付款合计必须和分摊合计一致');
        }
        payerMemberId = payers[0].member_id;
      } else {
        if (!payerMemberId) {
          throw new Error('请选择付款人');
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
    onSuccess: async (expense) => {
      message.success(initialExpense ? '账单已更新' : '账单已创建');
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
      message.error(error instanceof Error ? error.message : '保存失败');
    },
  });

  const saveDraftMutation = useMutation({
    mutationFn: async (values: ExpenseEditorFormValues) => upsertDraft(values),
    onSuccess: async () => {
      message.success('账单草稿已保存');
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      navigate(`/mobile/ledgers/${ledgerId}`);
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '保存草稿失败');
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
    (selectedJobById && selectedAttachment && selectedJobById.attachment_id === selectedAttachment.id && selectedJobById.status === 'done'
      ? selectedJobById
      : latestDoneJob ?? attachmentJobs[0] ?? null) ?? null;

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
      title={isEditing ? '编辑账单' : '记账'}
      subtitle={ledger?.name ?? ''}
      leftMode="back"
      backFallback={ledgerId ? (isEditing ? `/mobile/ledgers/${ledgerId}/expenses/${expenseId}` : `/mobile/ledgers/${ledgerId}`) : '/mobile/ledgers'}
      stickyFooter={
        canEdit ? (
          isEditing ? (
            <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
              保存修改
            </Button>
          ) : (
            <div className="mobile-footer-actions">
              <Button loading={saveDraftMutation.isPending} onClick={() => saveDraftMutation.mutate(form.getFieldsValue(true))}>
                保存草稿
              </Button>
              <Button type="primary" loading={saveMutation.isPending} onClick={() => form.submit()}>
                保存账单
              </Button>
            </div>
          )
        ) : null
      }
    >
      {loading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载记账页面...</Typography.Text>
        </div>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          {!canEdit ? <Alert type="warning" message="当前权限不允许记账或编辑账单。" /> : null}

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
            <div className="mobile-card-title">基础信息</div>
            <Form.Item
              label="日期时间"
              name="expense_date"
              rules={[{ required: true, message: '请选择日期时间' }]}
              style={{ marginBottom: 0 }}
            >
              <DatePicker showTime={{ format: 'HH:mm' }} format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
            </Form.Item>
            <div className="mobile-inline-meta">
              <span className="mobile-inline-label">账本币种</span>
              <Tag color="blue">{ledgerCurrency}</Tag>
            </div>
            <div className="mobile-stack compact">
              <div className="mobile-inline-label">付款模式</div>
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
                  单人付款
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
                  多付款人
                </button>
              </div>
            </div>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">付款信息</div>
            {watchedPayerMode === 'single' ? (
              <Form.Item
                label="付款人"
                name="payer_member_id"
                rules={[{ required: true, message: '请选择付款人' }]}
                style={{ marginBottom: 0 }}
              >
                <Select options={members.map((member) => ({ value: member.id, label: member.name }))} />
              </Form.Item>
            ) : (
              <Form.List name="payers">
                {(fields, { add, remove }) => (
                  <div className="mobile-stack compact">
                    {fields.map((field) => (
                      <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                        <div className="mobile-subcard-floating-action">
                          <Button size="small" onClick={() => remove(field.name)}>
                            移除
                          </Button>
                        </div>
                        <div className="mobile-stack compact">
                          <Form.Item
                            label="成员"
                            name={[field.name, 'member_id']}
                            rules={[{ required: true, message: '请选择成员' }]}
                            style={{ marginBottom: 0 }}
                          >
                            <Select options={members.map((member) => ({ value: member.id, label: member.name }))} />
                          </Form.Item>
                          <Form.Item label="金额" name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                            <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                          </Form.Item>
                        </div>
                      </div>
                    ))}
                    <Button onClick={() => add({ member_id: undefined, amount: undefined })}>添加付款人</Button>
                  </div>
                )}
              </Form.List>
            )}
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">备注</div>
            <Form.Item name="note" style={{ marginBottom: 0 }}>
              <Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} placeholder="可选，用于补充说明" />
            </Form.Item>
            {noteSuggestions.length > 0 ? (
              <div className="mobile-stack compact">
                <Typography.Text type="secondary">快捷备注</Typography.Text>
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
            <div className="mobile-card-title">分摊</div>
            <Form.List name="direct_shares">
              {(fields, { add, remove }) => (
                <div className="mobile-stack compact">
                  {fields.map((field) => (
                    <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                      <div className="mobile-subcard-floating-action">
                        <Button size="small" onClick={() => remove(field.name)}>
                          移除
                        </Button>
                      </div>
                      <div className="mobile-stack compact">
                        <Form.Item
                          label="成员"
                          name={[field.name, 'member_id']}
                          rules={[{ required: true, message: '请选择成员' }]}
                          style={{ marginBottom: 0 }}
                        >
                          <Select options={members.map((member) => ({ value: member.id, label: member.name }))} />
                        </Form.Item>
                        <Form.Item label="金额" name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                          <InputNumber step={0.01} precision={2} style={{ width: '100%' }} placeholder="支持负值" />
                        </Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button onClick={() => add({ member_id: undefined, amount: undefined, source_items: [] })}>添加分摊</Button>
                </div>
              )}
            </Form.List>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">公摊</div>
            <Form.List name="common_shares">
              {(fields, { add, remove }) => (
                <div className="mobile-stack compact">
                  {fields.map((field) => (
                    <div key={field.key} className="mobile-subcard mobile-subcard-with-floating-action">
                      <div className="mobile-subcard-floating-action">
                        <Button size="small" onClick={() => remove(field.name)}>
                          移除
                        </Button>
                      </div>
                      <div className="mobile-stack compact">
                        <Form.Item label="公摊总额" name={[field.name, 'amount']} style={{ marginBottom: 0 }}>
                          <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                        </Form.Item>
                        <Form.Item label="参与成员" name={[field.name, 'participant_ids']} style={{ marginBottom: 0 }}>
                          <Select
                            mode="multiple"
                            placeholder="选择参与成员"
                            options={members.map((member) => ({ value: member.id, label: member.name }))}
                            popupRender={(menu) => (
                              <>
                                <div className="select-popup-action-bar" onMouseDown={(event) => event.preventDefault()}>
                                  <Button
                                    type="link"
                                    size="small"
                                    disabled={allMemberIds.length === 0}
                                    onClick={() => updateCommonShareParticipants(field.name, allMemberIds)}
                                  >
                                    全选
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
                                <Typography.Text type="secondary">权重设置</Typography.Text>
                                {participantIds.map((memberId: number, weightIndex: number) => (
                                  <div key={memberId} className="mobile-kv-row">
                                    <div className="mobile-kv-title">
                                      {memberNameMap.get(memberId) ?? `成员 ${memberId}`}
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
                  <Button onClick={() => add({ amount: undefined, participant_ids: [], participant_weights: [], source_items: [] })}>
                    添加公摊
                  </Button>
                </div>
              )}
            </Form.List>
          </section>

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">自动汇总总额</div>
            <div className="mobile-summary-total">
              {formatCents(sharePreview.totalAmountCents)} {ledgerCurrency}
            </div>
            {watchedPayerMode === 'multi' ? (
              <Typography.Text type={multiPayerMismatch ? 'danger' : 'secondary'}>
                付款合计：{formatCents(multiPayerTotalCents)} {ledgerCurrency}
              </Typography.Text>
            ) : null}
            <div className="mobile-chip-row">
              {sharePreview.shares.map((share) => (
                <span key={share.member_id} className="mobile-chip">
                  {memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}
                  <strong>{formatCents(share.amount_cents)}</strong>
                </span>
              ))}
            </div>
          </section>

          {sharePreviewError ? <Alert type="error" message={sharePreviewError} /> : null}
          {multiPayerMismatch ? <Alert type="error" message="多付款人的付款合计必须与自动汇总总额一致。" /> : null}

          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">票据</div>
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
                    {selectedJob?.status === 'done'
                      ? '已解析，可继续分配项目'
                      : selectedJob?.status === 'failed'
                        ? '解析失败，可重新解析'
                        : selectedJob?.status === 'processing' || selectedJob?.status === 'queued'
                          ? '正在解析票据'
                          : '已绑定票据'}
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
                    disabled={deleteReceiptMutation.isPending}
                  >
                    解析
                  </Button>
                  <Button href={buildAttachmentFileUrl(String(ledgerId), selectedAttachment.id)} target="_blank">
                    查看票据
                  </Button>
                  <Button
                    danger
                    loading={deleteReceiptMutation.isPending}
                    onClick={() => deleteReceiptMutation.mutate(selectedAttachment.id)}
                  >
                    删除票据
                  </Button>
                </Space>
              </div>
            ) : (
              <Button
                type="primary"
                loading={uploadMutation.isPending}
                onClick={() => document.getElementById('mobile-expense-upload-input')?.click()}
              >
                上传票据
              </Button>
            )}
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
