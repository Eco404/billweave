import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tooltip,
  Typography,
  message,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';

import { api } from '../api/client';
import type {
  Attachment,
  AttachmentUploadResponse,
  Expense,
  ExpenseDraft,
  ExpensePayerMode,
  LedgerMember,
  ReceiptJob,
} from '../api/types';
import {
  buildFinalShares,
  draftFromSnapshot,
  syncParticipantWeights,
  type DraftCommonShare,
  type DraftDirectShare,
} from '../app/allocations';
import { hydrateExpenseDraftPayload, serializeExpenseDraftPayload } from '../app/expenseDrafts';
import {
  getCapabilityProviders,
  RECEIPT_RECOGNIZER_CAPABILITY,
  useRuntimeCapabilities,
} from '../app/pluginCapabilities';
import {
  centsToAmountNumber,
  formatCents,
  formatMemberFallback,
  formatPayerMode,
  parseAmountToCents,
  parseApiDateTime,
} from '../app/format';
import { useI18n } from '../i18n';
import { ReceiptParseAssistantModal } from './ReceiptParseAssistant';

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

interface ExpenseEditorModalProps {
  open: boolean;
  ledgerId: string;
  ledgerCurrency: string;
  members: LedgerMember[];
  receiptJobs: ReceiptJob[];
  attachments: Attachment[];
  initialExpense?: Expense | null;
  initialDraftId?: number | null;
  initialAttachmentId?: number | null;
  initialReceiptJobId?: number | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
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

function findLatestReceiptJobForAttachment(receiptJobs: ReceiptJob[], attachmentId: number) {
  return [...receiptJobs]
    .filter((job) => job.attachment_id === attachmentId)
    .sort((left, right) => right.id - left.id)[0] ?? null;
}

export function ExpenseEditorModal({
  open,
  ledgerId,
  ledgerCurrency,
  members,
  receiptJobs,
  attachments,
  initialExpense,
  initialDraftId,
  initialAttachmentId,
  initialReceiptJobId,
  onClose,
  onSaved,
}: ExpenseEditorModalProps) {
  const { t } = useI18n();
  const [form] = Form.useForm<ExpenseEditorFormValues>();
  const [parseAssistantOpen, setParseAssistantOpen] = useState(false);
  const [sessionDraft, setSessionDraft] = useState<ExpenseDraft | null>(null);
  const seededDraftRef = useRef(false);
  const queryClient = useQueryClient();
  const watchedPayerMode = Form.useWatch('payer_mode', form) ?? 'single';
  const watchedPayers = Form.useWatch('payers', form) ?? [];
  const watchedDirectShares = Form.useWatch('direct_shares', form) ?? [];
  const watchedCommonShares = Form.useWatch('common_shares', form) ?? [];
  const watchedNote = Form.useWatch('note', form) ?? '';
  const selectedAttachmentId = Form.useWatch('attachment_id', form);
  const selectedReceiptJobId = Form.useWatch('receipt_parse_job_id', form);
  const capabilitiesQuery = useRuntimeCapabilities(open);
  const receiptRecognitionAvailable = useMemo(
    () => getCapabilityProviders(capabilitiesQuery.data, RECEIPT_RECOGNIZER_CAPABILITY).length > 0,
    [capabilitiesQuery.data],
  );

  const expensesQuery = useQuery({
    queryKey: ['expenses', ledgerId],
    queryFn: () => api.get<Expense[]>(`/ledgers/${ledgerId}/expenses`),
    enabled: open && Boolean(ledgerId),
  });

  const draftQuery = useQuery({
    queryKey: ['expense-draft', ledgerId, initialDraftId],
    queryFn: () => api.get<ExpenseDraft>(`/ledgers/${ledgerId}/expense-drafts/${initialDraftId}`),
    enabled: open && Boolean(ledgerId && initialDraftId),
  });
  const activeDraft = sessionDraft ?? draftQuery.data ?? null;

  useEffect(() => {
    if (!open) {
      setParseAssistantOpen(false);
      setSessionDraft(null);
      seededDraftRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    setSessionDraft(null);
    seededDraftRef.current = false;
  }, [initialAttachmentId, initialDraftId, initialReceiptJobId, initialExpense?.id]);

  useEffect(() => {
    if (!open) {
      return;
    }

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
  }, [form, initialExpense, open]);

  useEffect(() => {
    if (!open || initialExpense || seededDraftRef.current) {
      return;
    }
    if (initialDraftId != null) {
      if (draftQuery.isLoading) {
        return;
      }
      const nextValues = createEmptyValues();
      const hydratedDraft = hydrateExpenseDraftPayload(draftQuery.data ?? null);
      if (hydratedDraft) {
        form.setFieldsValue({
          ...nextValues,
          ...hydratedDraft,
          expense_date: hydratedDraft.expense_date ?? dayjs(),
          attachment_id: hydratedDraft.attachment_id ?? undefined,
          receipt_parse_job_id: hydratedDraft.receipt_parse_job_id ?? undefined,
        });
      }
      seededDraftRef.current = true;
      return;
    }
    if (initialAttachmentId == null) {
      seededDraftRef.current = true;
      return;
    }

    const draftAttachment =
      attachments.find((attachment) => attachment.id === initialAttachmentId && attachment.expense_id == null) ?? null;
    if (!draftAttachment) {
      seededDraftRef.current = true;
      return;
    }
    const latestJob = findLatestReceiptJobForAttachment(receiptJobs, draftAttachment.id);
    const seededReceiptJobId = initialReceiptJobId ?? (latestJob?.status === 'done' ? latestJob.id : undefined);
    form.setFieldsValue({
      attachment_id: draftAttachment.id,
      receipt_parse_job_id: seededReceiptJobId,
    });
    seededDraftRef.current = true;
  }, [
    attachments,
    draftQuery.data,
    draftQuery.isLoading,
    form,
    initialAttachmentId,
    initialDraftId,
    initialExpense,
    initialReceiptJobId,
    open,
    receiptJobs,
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
      message.success(t('ui.receipt.upload_success'));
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
      await onSaved();
      onClose();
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
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.expense_editor.draft_save_failed'));
    },
  });

  const memberNameMap = new Map(members.map((member) => [member.id, member.name]));
  const memberOptions = members.map((member) => ({ value: member.id, label: member.name }));
  const selectedAttachment = attachments.find((attachment) => attachment.id === selectedAttachmentId) ?? null;
  const attachmentJobs = selectedAttachment
    ? [...receiptJobs]
        .filter((job) => job.attachment_id === selectedAttachment.id)
        .sort((left, right) => right.id - left.id)
    : [];
  const selectedJobById =
    selectedReceiptJobId ? receiptJobs.find((job) => job.id === selectedReceiptJobId) ?? null : null;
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

  const normalizedCurrentNote = watchedNote.trim().toLowerCase();
  const noteSuggestions: string[] = [];
  const usedNotes = new Set<string>();
  const allMemberIds = members.map((member) => member.id);

  for (const expense of [...(expensesQuery.data ?? [])].sort((left, right) => right.expense_date.localeCompare(left.expense_date))) {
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

  return (
    <>
      <Modal
        open={open}
        title={initialExpense ? t('ui.expense_editor.title_edit') : t('ui.expense_editor.title_create')}
        onCancel={onClose}
        footer={null}
        width={1040}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
          <Form.Item name="payer_mode" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="attachment_id" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="receipt_parse_job_id" hidden>
            <Input />
          </Form.Item>

          <div className="grid-three">
            <Form.Item
              label={t('ui.common.datetime')}
              name="expense_date"
              rules={[{ required: true, message: t('ui.expense_editor.select_date_time') }]}
            >
              <DatePicker showTime={{ format: 'HH:mm' }} format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label={t('ui.common.currency')}>
              <Input value={ledgerCurrency} readOnly />
            </Form.Item>
            <Form.Item label={t('ui.expense_detail.payer_mode_label')}>
              <Space wrap>
                <Typography.Text>{formatPayerMode(watchedPayerMode)}</Typography.Text>
                <Button
                  onClick={() => {
                    const nextMode: ExpensePayerMode = watchedPayerMode === 'single' ? 'multi' : 'single';
                    form.setFieldValue('payer_mode', nextMode);

                    if (nextMode === 'multi') {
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
                    }
                  }}
                >
                  {watchedPayerMode === 'single'
                    ? t('ui.expense_editor.switch_to_multi')
                    : t('ui.expense_editor.switch_to_single')}
                </Button>
              </Space>
            </Form.Item>
          </div>

          <div className="stack-tight">
            <div className="workspace-header">
              <Typography.Title level={5} style={{ margin: 0 }}>
                {t('ui.expense_detail.payment_info')}
              </Typography.Title>
            </div>

            {watchedPayerMode === 'single' ? (
              <Form.Item
                label={t('ui.common.payer')}
                name="payer_member_id"
                rules={[{ required: true, message: t('ui.expense_editor.need_payer_member') }]}
              >
                <Select options={memberOptions} />
              </Form.Item>
            ) : (
              <Form.List name="payers">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    <div className="payer-grid">
                      {fields.map((field, index) => (
                        <div key={field.key} className="payer-card">
                          <div className="payer-card-header">
                            <Typography.Text strong>{t('ui.expense_detail.payer_index', { index: index + 1 })}</Typography.Text>
                            <Button size="small" onClick={() => remove(field.name)}>
                              {t('ui.common.remove')}
                            </Button>
                          </div>
                          <div className="payer-card-fields">
                            <Form.Item
                              className="payer-card-field"
                              name={[field.name, 'member_id']}
                              label={t('ui.common.member')}
                              rules={[{ required: true, message: t('ui.ledgers.visible_user_required') }]}
                            >
                              <Select options={memberOptions} />
                            </Form.Item>
                            <Form.Item
                              className="payer-card-field"
                              name={[field.name, 'amount']}
                              label={t('ui.expense_editor.payer_amount')}
                            >
                              <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                            </Form.Item>
                          </div>
                        </div>
                      ))}
                    </div>
                    <Button onClick={() => add({ member_id: undefined, amount: undefined })}>
                      {t('ui.expense_editor.add_payer')}
                    </Button>
                  </div>
                )}
              </Form.List>
            )}
          </div>

          <Form.Item label={t('ui.common.note')} name="note">
            <Input.TextArea rows={3} placeholder={t('ui.expense_editor.note_placeholder')} />
          </Form.Item>

          {noteSuggestions.length > 0 ? (
            <div className="stack-tight" style={{ marginTop: -8, marginBottom: 16 }}>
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

          <div className="grid-two">
            <div>
              <Typography.Title level={5}>{t('ui.expense_detail.direct_shares')}</Typography.Title>
              <Form.List name="direct_shares">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    {fields.map((field) => (
                      <div key={field.key} className="share-row">
                        <Form.Item
                          className="share-row-member"
                          name={[field.name, 'member_id']}
                          rules={[{ required: true, message: t('ui.ledgers.visible_user_required') }]}
                        >
                          <Select placeholder={t('ui.expense_editor.member_placeholder')} options={memberOptions} />
                        </Form.Item>
                        <Form.Item className="share-row-amount" name={[field.name, 'amount']}>
                          <InputNumber
                            step={0.01}
                            precision={2}
                            placeholder={t('ui.expense_editor.amount_placeholder')}
                            style={{ width: '100%' }}
                          />
                        </Form.Item>
                        <Button className="share-row-action" onClick={() => remove(field.name)}>
                          {t('ui.common.remove')}
                        </Button>
                      </div>
                    ))}
                    <Button onClick={() => add({ member_id: undefined, amount: undefined, source_items: [] })}>
                      {t('ui.expense_editor.add_direct_share')}
                    </Button>
                  </div>
                )}
              </Form.List>
            </div>

            <div>
              <Typography.Title level={5}>{t('ui.expense_detail.common_shares')}</Typography.Title>
              <Form.List name="common_shares">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    {fields.map((field) => (
                      <div key={field.key} className="weights-box compact-box">
                        <div className="common-share-card-header">
                          <Typography.Text strong>{t('ui.expense_detail.common_share_index', { index: field.name + 1 })}</Typography.Text>
                          <Button size="small" onClick={() => remove(field.name)}>
                            {t('ui.common.remove')}
                          </Button>
                        </div>

                        <div className="common-share-grid">
                          <Form.Item
                            className="common-share-amount"
                            name={[field.name, 'amount']}
                            label={t('ui.expense_editor.common_total')}
                          >
                            <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                          </Form.Item>
                          <Form.Item
                            className="common-share-members"
                            name={[field.name, 'participant_ids']}
                            label={t('ui.expense_editor.participants')}
                          >
                            <Select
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
                        </div>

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
                              <div className="stack-tight">
                                <Typography.Text type="secondary">{t('ui.expense_editor.weight_settings')}</Typography.Text>
                                {participantIds.map((memberId: number, index: number) => (
                                  <div key={memberId} className="weight-row">
                                    <Typography.Text className="weight-name">
                                      {memberNameMap.get(memberId) ?? formatMemberFallback(memberId)}
                                    </Typography.Text>
                                    <Form.Item
                                      name={[field.name, 'participant_weights', index, 'member_id']}
                                      initialValue={memberId}
                                      hidden
                                    >
                                      <Input />
                                    </Form.Item>
                                    <Form.Item
                                      className="weight-input"
                                      name={[field.name, 'participant_weights', index, 'weight']}
                                      initialValue={
                                        participantWeights.find((item: { member_id: number }) => item.member_id === memberId)
                                          ?.weight ?? 1
                                      }
                                    >
                                      <InputNumber min={1} precision={0} style={{ width: '100%' }} />
                                    </Form.Item>
                                  </div>
                                ))}
                              </div>
                            );
                          }}
                        </Form.Item>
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
            </div>
          </div>

          <div className="summary-section">
            <div className="summary-bar">
              <div>
                <Typography.Text type="secondary">{t('ui.expense_editor.summary_total')}</Typography.Text>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {formatCents(sharePreview.totalAmountCents)} {ledgerCurrency}
                </Typography.Title>
                {watchedPayerMode === 'multi' ? (
                  <Typography.Text type={multiPayerMismatch ? 'danger' : 'secondary'}>
                    {t('ui.expense_editor.payer_total', { amount: `${formatCents(multiPayerTotalCents)} ${ledgerCurrency}` })}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="detail-list detail-list-inline">
                {sharePreview.shares.map((share) => (
                  <span key={share.member_id} className="detail-pill">
                    {memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)}
                    <strong>{formatCents(share.amount_cents)}</strong>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {sharePreviewError ? <Alert type="error" message={sharePreviewError} /> : null}
          {multiPayerMismatch ? <Alert type="error" message={t('ui.expense_editor.multi_payer_total_mismatch')} /> : null}

          <div className="stack">
            <Typography.Title level={5}>{t('ui.expense_detail.attachments')}</Typography.Title>
            <input
              id="expense-upload-input"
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
              <Space wrap>
                <Tooltip
                  title={
                    !capabilitiesQuery.isLoading && !receiptRecognitionAvailable
                      ? t('ui.receipt.recognizer_unavailable')
                      : undefined
                  }
                >
                  <Button
                    type="primary"
                    onClick={() => setParseAssistantOpen(true)}
                    disabled={
                      deleteReceiptMutation.isPending
                      || capabilitiesQuery.isLoading
                      || !receiptRecognitionAvailable
                    }
                  >
                    {t('ui.receipt.parse_title')}
                  </Button>
                </Tooltip>
                <Button href={buildAttachmentFileUrl(ledgerId, selectedAttachment.id)} target="_blank">
                  {t('ui.common.view_receipt')}
                </Button>
                <Popconfirm
                  title={t('ui.expense_editor.delete_receipt_title')}
                  description={t('ui.expense_editor.delete_receipt_description')}
                  okText={t('ui.common.delete')}
                  cancelText={t('ui.common.cancel')}
                  onConfirm={() => deleteReceiptMutation.mutate(selectedAttachment.id)}
                >
                  <Button danger loading={deleteReceiptMutation.isPending}>
                    {t('ui.expense_editor.delete_receipt')}
                  </Button>
                </Popconfirm>
              </Space>
            ) : (
              <Button loading={uploadMutation.isPending} onClick={() => document.getElementById('expense-upload-input')?.click()}>
                {t('ui.expense_editor.upload_receipt')}
              </Button>
            )}

            {selectedAttachment ? (
              <Alert
                type="info"
                message={
                  <span className="receipt-bound-file-name" title={selectedAttachment.file_name}>
                    {t('ui.expense_editor.receipt_bound_message', { file_name: selectedAttachment.file_name })}
                  </span>
                }
                description={
                  selectedJob?.status === 'done'
                    ? t('ui.expense_editor.receipt_bound_parsed')
                    : t('ui.expense_editor.receipt_bound_unparsed')
                }
              />
            ) : (
              <Typography.Text type="secondary">{t('ui.expense_editor.receipt_optional_hint')}</Typography.Text>
            )}
          </div>

          <Space className="modal-actions">
            {!initialExpense ? (
              <Button loading={saveDraftMutation.isPending} onClick={() => saveDraftMutation.mutate(form.getFieldsValue(true))}>
                {t('ui.expense_editor.save_draft')}
              </Button>
            ) : null}
            <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
              {initialExpense ? t('ui.expense_editor.update_action') : t('ui.expense_editor.create_action')}
            </Button>
            <Button onClick={onClose}>{t('ui.common.cancel')}</Button>
          </Space>
        </Form>
      </Modal>

      <ReceiptParseAssistantModal
        mode="desktop"
        open={parseAssistantOpen}
        ledgerId={ledgerId}
        attachment={selectedAttachment}
        receiptJob={selectedJob}
        members={members}
        directShares={watchedDirectShares}
        commonShares={watchedCommonShares}
        onClose={() => setParseAssistantOpen(false)}
        onUpdate={(update) => {
          if (update.directShares) {
            form.setFieldValue('direct_shares', update.directShares);
          }
          if (update.commonShares) {
            form.setFieldValue('common_shares', update.commonShares);
          }
          if (update.receiptJob?.status === 'done') {
            form.setFieldValue('attachment_id', update.receiptJob.attachment_id);
            form.setFieldValue('receipt_parse_job_id', update.receiptJob.id);
          }
          if (!initialExpense) {
            const nextValues = form.getFieldsValue(true) as ExpenseEditorFormValues;
            void upsertDraft(nextValues);
          }
        }}
      />
    </>
  );
}
