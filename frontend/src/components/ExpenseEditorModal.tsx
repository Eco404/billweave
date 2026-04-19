import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Collapse,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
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
import { centsToAmountNumber, formatCents, parseAmountToCents, parseApiDateTime } from '../app/format';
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
    const seededReceiptJobId =
      initialReceiptJobId ??
      (latestJob?.status === 'done' ? latestJob.id : undefined);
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
      message.success('票据已上传，可以按需继续解析，也可以直接保存账单。');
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
    onSuccess: async () => {
      message.success(initialExpense ? '账单已更新' : '账单已创建');
      await onSaved();
      onClose();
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
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '保存草稿失败');
    },
  });

  const memberNameMap = new Map(members.map((member) => [member.id, member.name]));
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
        title={initialExpense ? '编辑账单' : '新增账单'}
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
            <Form.Item label="日期时间" name="expense_date" rules={[{ required: true, message: '请选择日期时间' }]}>
              <DatePicker showTime={{ format: 'HH:mm' }} format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="账本币种">
              <Input value={ledgerCurrency} readOnly />
            </Form.Item>
            <Form.Item label="付款模式">
              <Space wrap>
                <Typography.Text>{watchedPayerMode === 'single' ? '单人付款' : '多付款人'}</Typography.Text>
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
                  {watchedPayerMode === 'single' ? '切换到多付款人' : '切换到单人付款'}
                </Button>
              </Space>
            </Form.Item>
          </div>

          <div className="stack-tight">
            <div className="workspace-header">
              <Typography.Title level={5} style={{ margin: 0 }}>
                付款信息
              </Typography.Title>
            </div>

            {watchedPayerMode === 'single' ? (
              <Form.Item label="付款人" name="payer_member_id" rules={[{ required: true, message: '请选择付款人' }]}>
                <Select options={members.map((member) => ({ value: member.id, label: member.name }))} />
              </Form.Item>
            ) : (
              <Form.List name="payers">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    <div className="payer-grid">
                      {fields.map((field, index) => (
                        <div key={field.key} className="payer-card">
                          <div className="payer-card-header">
                            <Typography.Text strong>{`付款人 ${index + 1}`}</Typography.Text>
                            <Button size="small" onClick={() => remove(field.name)}>
                              移除
                            </Button>
                          </div>
                          <div className="payer-card-fields">
                            <Form.Item
                              className="payer-card-field"
                              name={[field.name, 'member_id']}
                              label="付款成员"
                              rules={[{ required: true, message: '请选择成员' }]}
                            >
                              <Select options={members.map((member) => ({ value: member.id, label: member.name }))} />
                            </Form.Item>
                            <Form.Item className="payer-card-field" name={[field.name, 'amount']} label="付款金额">
                              <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                            </Form.Item>
                          </div>
                        </div>
                      ))}
                    </div>
                    <Button onClick={() => add({ member_id: undefined, amount: undefined })}>添加付款人</Button>
                  </div>
                )}
              </Form.List>
            )}
          </div>

          <Form.Item label="备注" name="note">
            <Input.TextArea rows={3} placeholder="可选，用于补充说明" />
          </Form.Item>

          {noteSuggestions.length > 0 ? (
            <div className="stack-tight" style={{ marginTop: -8, marginBottom: 16 }}>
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

          <div className="grid-two">
            <div>
              <Typography.Title level={5}>分摊</Typography.Title>
              <Form.List name="direct_shares">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    {fields.map((field) => (
                      <div key={field.key} className="share-row">
                        <Form.Item
                          className="share-row-member"
                          name={[field.name, 'member_id']}
                          rules={[{ required: true, message: '请选择成员' }]}
                        >
                          <Select placeholder="成员" options={members.map((member) => ({ value: member.id, label: member.name }))} />
                        </Form.Item>
                        <Form.Item className="share-row-amount" name={[field.name, 'amount']}>
                          <InputNumber step={0.01} precision={2} placeholder="金额，支持负值" style={{ width: '100%' }} />
                        </Form.Item>
                        <Button className="share-row-action" onClick={() => remove(field.name)}>
                          移除
                        </Button>
                      </div>
                    ))}
                    <Button onClick={() => add({ member_id: undefined, amount: undefined, source_items: [] })}>添加分摊</Button>
                  </div>
                )}
              </Form.List>
            </div>

            <div>
              <Typography.Title level={5}>公摊</Typography.Title>
              <Form.List name="common_shares">
                {(fields, { add, remove }) => (
                  <div className="stack">
                    {fields.map((field) => (
                      <div key={field.key} className="weights-box compact-box">
                        <div className="common-share-card-header">
                          <Typography.Text strong>{`公摊 ${field.name + 1}`}</Typography.Text>
                          <Button size="small" onClick={() => remove(field.name)}>
                            移除
                          </Button>
                        </div>

                        <div className="common-share-grid">
                          <Form.Item className="common-share-amount" name={[field.name, 'amount']} label="公摊总额">
                            <InputNumber step={0.01} precision={2} style={{ width: '100%' }} />
                          </Form.Item>
                          <Form.Item className="common-share-members" name={[field.name, 'participant_ids']} label="参与成员">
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
                                <Typography.Text type="secondary">权重设置</Typography.Text>
                                {participantIds.map((memberId: number, index: number) => (
                                  <div key={memberId} className="weight-row">
                                    <Typography.Text className="weight-name">
                                      {memberNameMap.get(memberId) ?? `成员 ${memberId}`}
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
                    <Button onClick={() => add({ amount: undefined, participant_ids: [], participant_weights: [], source_items: [] })}>
                      添加公摊
                    </Button>
                  </div>
                )}
              </Form.List>
            </div>
          </div>

          <div className="summary-section">
            <div className="summary-bar">
              <div>
                <Typography.Text type="secondary">自动汇总总额</Typography.Text>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {formatCents(sharePreview.totalAmountCents)} {ledgerCurrency}
                </Typography.Title>
                {watchedPayerMode === 'multi' ? (
                  <Typography.Text type={multiPayerMismatch ? 'danger' : 'secondary'}>
                    付款合计：{formatCents(multiPayerTotalCents)} {ledgerCurrency}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="detail-list detail-list-inline">
                {sharePreview.shares.map((share) => (
                  <span key={share.member_id} className="detail-pill">
                    {memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}
                    <strong>{formatCents(share.amount_cents)}</strong>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {sharePreviewError ? <Alert type="error" message={sharePreviewError} /> : null}
          {multiPayerMismatch ? <Alert type="error" message="多付款人的付款合计必须与分摊合计一致。" /> : null}

          <div className="stack">
            <Typography.Title level={5}>票据</Typography.Title>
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
                <Button type="primary" onClick={() => setParseAssistantOpen(true)} disabled={deleteReceiptMutation.isPending}>
                  解析
                </Button>
                <Button href={buildAttachmentFileUrl(ledgerId, selectedAttachment.id)} target="_blank">
                  查看票据
                </Button>
                <Popconfirm
                  title="删除这张票据？"
                  description="删除后当前账单会解除绑定。"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={() => deleteReceiptMutation.mutate(selectedAttachment.id)}
                >
                  <Button danger loading={deleteReceiptMutation.isPending}>
                    删除票据
                  </Button>
                </Popconfirm>
              </Space>
            ) : (
              <Button loading={uploadMutation.isPending} onClick={() => document.getElementById('expense-upload-input')?.click()}>
                上传票据
              </Button>
            )}

            {selectedAttachment ? (
              <Alert
                type="info"
                message={
                  <span className="receipt-bound-file-name" title={selectedAttachment.file_name}>
                    {`已绑定票据：${selectedAttachment.file_name}`}
                  </span>
                }
                description={selectedJob?.status === 'done' ? '解析结果已可用于分配到分摊或公摊。' : '当前仅上传并绑定了票据，尚未开始解析。'}
              />
            ) : (
              <Typography.Text type="secondary">不上传票据也可以直接记账。</Typography.Text>
            )}
          </div>

          <Space className="modal-actions">
            {!initialExpense ? (
              <Button loading={saveDraftMutation.isPending} onClick={() => saveDraftMutation.mutate(form.getFieldsValue(true))}>
                保存草稿
              </Button>
            ) : null}
            <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
              {initialExpense ? '保存修改' : '创建账单'}
            </Button>
            <Button onClick={onClose}>取消</Button>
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
