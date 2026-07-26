import { PlayCircleOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Empty, Input, InputNumber, Modal, Select, Space, Tag, Typography, message } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '../api/client';
import type {
  AllocationSourceItem,
  AvailableModelProfile,
  Attachment,
  CurrentUser,
  LedgerMember,
  ParsedReceiptItem,
  ParsedReceiptResult,
  ReceiptJob,
} from '../api/types';
import { centsToAmountNumber, formatCents, normalizeApiDateTime, parseAmountToCents } from '../app/format';
import { syncParticipantWeights, type DraftCommonShare, type DraftDirectShare } from '../app/allocations';
import {
  getCapabilityProviders,
  RECEIPT_RECOGNIZER_CAPABILITY,
  useRuntimeCapabilities,
} from '../app/pluginCapabilities';
import { collectAssignedReceiptItems } from '../app/receiptAssignments';
import {
  getPreferredReceiptModel,
  getPreferredReceiptRecognizer,
  setPreferredReceiptModel,
  setPreferredReceiptRecognizer,
} from '../app/receiptRecognitionPreferences';
import { useTaskEventsConnected } from '../app/TaskEvents';
import { useI18n } from '../i18n';

interface EditableReceiptItem extends ParsedReceiptItem {
  amount: number | null;
}

const MODEL_GATEWAY_RESOURCE = 'model_gateway';

class ConsentCancelledError extends Error {}

interface ReceiptParseAssistantUpdate {
  directShares?: DraftDirectShare[];
  commonShares?: DraftCommonShare[];
  receiptJob?: ReceiptJob | null;
}

interface ReceiptParseAssistantProps {
  mode: 'desktop' | 'mobile';
  open: boolean;
  ledgerId: string;
  attachment: Attachment | null;
  receiptJob: ReceiptJob | null;
  members: LedgerMember[];
  directShares: DraftDirectShare[];
  commonShares: DraftCommonShare[];
  onUpdate: (update: ReceiptParseAssistantUpdate) => void;
  onClose: () => void;
}

interface ReceiptParseAssistantContentProps extends ReceiptParseAssistantProps {
  hideFooter?: boolean;
  onCompleteActionChange?: (action: (() => Promise<void>) | null) => void;
}

function buildRawTextPreview(item: { name: string; raw_text: string }) {
  const normalizedName = item.name.replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizedRawText = item.raw_text.replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalizedRawText) {
    return null;
  }
  if (normalizedRawText.toLowerCase() === normalizedName) {
    return null;
  }
  return item.raw_text;
}

function normalizeParsedResult(job: ReceiptJob | null): ParsedReceiptResult | null {
  const payload = job?.parsed_result_json;
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items = rawItems.reduce<ParsedReceiptItem[]>((accumulator, rawItem, index) => {
      if (!rawItem || typeof rawItem !== 'object') {
        return accumulator;
      }
      const item = rawItem as Record<string, unknown>;
      const amount_cents = Number(item.amount_cents);
      const item_id = typeof item.item_id === 'string' ? item.item_id : `item-${index + 1}`;
      const name = typeof item.name === 'string' ? item.name : '';
      const raw_text = typeof item.raw_text === 'string' ? item.raw_text : name;
      if (!name || !Number.isFinite(amount_cents)) {
        return accumulator;
      }
      accumulator.push({
        item_id,
        raw_text,
        name,
        amount_cents,
        kind: typeof item.kind === 'string' ? item.kind : 'unknown',
        detail: typeof item.detail === 'string' ? item.detail : null,
        confidence: typeof item.confidence === 'number' ? item.confidence : null,
        search_query: typeof item.search_query === 'string' ? item.search_query : null,
        inferred_name: typeof item.inferred_name === 'string' ? item.inferred_name : null,
        parent_item_id: typeof item.parent_item_id === 'string' ? item.parent_item_id : null,
        default_selected: item.default_selected !== false,
      });
      return accumulator;
    }, []);

  return {
    merchant_candidate: typeof record.merchant_candidate === 'string' ? record.merchant_candidate : null,
    merchant_rule: typeof record.merchant_rule === 'string' ? record.merchant_rule : null,
    date_candidate: typeof record.date_candidate === 'string' ? record.date_candidate : null,
    total_amount_candidate:
      typeof record.total_amount_candidate === 'number' ? record.total_amount_candidate : null,
    currency_candidate: typeof record.currency_candidate === 'string' ? record.currency_candidate : null,
    items,
    ignored_lines: Array.isArray(record.ignored_lines)
      ? record.ignored_lines.filter((line): line is string => typeof line === 'string')
      : [],
    warnings: Array.isArray(record.warnings)
      ? record.warnings.filter((line): line is string | { code: string; params?: Record<string, string | number | boolean | null> } =>
          typeof line === 'string' || Boolean(line && typeof line === 'object' && typeof (line as { code?: unknown }).code === 'string'))
      : [],
  };
}

function toEditableItems(result: ParsedReceiptResult | null): EditableReceiptItem[] {
  return (result?.items ?? []).map((item) => ({
    ...item,
    amount: centsToAmountNumber(item.amount_cents),
  }));
}

function toSourceItems(items: EditableReceiptItem[]): AllocationSourceItem[] {
  return items.map((item) => ({
    item_id: item.item_id,
    name: item.name.trim() || item.raw_text,
    amount_cents: parseAmountToCents(item.amount),
    kind: item.kind ?? null,
    raw_text: item.raw_text ?? null,
    search_query: item.search_query ?? null,
    inferred_name: item.inferred_name ?? null,
    parent_item_id: item.parent_item_id ?? null,
  }));
}

function buildUpdatedParsedResult(
  currentResult: ParsedReceiptResult | null,
  editableItems: EditableReceiptItem[],
  targetItemIds?: string[],
): ParsedReceiptResult | null {
  if (!currentResult) {
    return null;
  }

  const editableItemMap = new Map(editableItems.map((item) => [item.item_id, item]));
  const targetIdSet = targetItemIds ? new Set(targetItemIds) : null;

  return {
    ...currentResult,
    items: currentResult.items.map((item) => {
      if (targetIdSet && !targetIdSet.has(item.item_id)) {
        return item;
      }

      const editableItem = editableItemMap.get(item.item_id);
      if (!editableItem) {
        return item;
      }

      return {
        ...item,
        name: editableItem.name.trim() || item.name,
        amount_cents: parseAmountToCents(editableItem.amount),
      };
    }),
  };
}

function getItemsTotalCents(items: EditableReceiptItem[]) {
  return items.reduce((sum, item) => sum + parseAmountToCents(item.amount), 0);
}

function formatElapsedDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const paddedMinutes = String(minutes).padStart(2, '0');
  const paddedSeconds = String(seconds).padStart(2, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${paddedMinutes}:${paddedSeconds}`
    : `${paddedMinutes}:${paddedSeconds}`;
}

export function ReceiptParseAssistantContent({
  mode,
  open,
  ledgerId,
  attachment,
  receiptJob,
  members,
  directShares,
  commonShares,
  onUpdate,
  onClose,
  hideFooter = false,
  onCompleteActionChange,
}: ReceiptParseAssistantContentProps) {
  const queryClient = useQueryClient();
  const taskEventsConnected = useTaskEventsConnected();
  const { t, translateMessage } = useI18n();
  const [editableItems, setEditableItems] = useState<EditableReceiptItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetMemberId, setTargetMemberId] = useState<number | undefined>(undefined);
  const [commonParticipantIds, setCommonParticipantIds] = useState<number[]>([]);
  const [commonWeights, setCommonWeights] = useState<Array<{ member_id: number; weight?: number | null }>>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string | undefined>(undefined);
  const [selectedModelProfileId, setSelectedModelProfileId] = useState<number | undefined>(undefined);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [parseRequestStartedAt, setParseRequestStartedAt] = useState<number | null>(null);
  const [elapsedClock, setElapsedClock] = useState(() => Date.now());
  const notifiedJobIdRef = useRef<number | null>(null);
  const currentUserId = queryClient.getQueryData<CurrentUser>(['session'])?.id;
  const allMemberIds = members.map((member) => member.id);
  const capabilitiesQuery = useRuntimeCapabilities(open);
  const recognizerProviders = useMemo(
    () => getCapabilityProviders(capabilitiesQuery.data, RECEIPT_RECOGNIZER_CAPABILITY),
    [capabilitiesQuery.data],
  );
  const recognizerAvailable = recognizerProviders.length > 0;
  const selectedProvider = recognizerProviders.find((provider) => provider.plugin_id === selectedProviderId);
  const availableModelsQuery = useQuery({
    queryKey: ['available-model-profiles', selectedProviderId],
    queryFn: () => api.get<AvailableModelProfile[]>(`/model-providers/available/${selectedProviderId}`),
    enabled: open && Boolean(selectedProviderId && selectedProvider?.resources.includes(MODEL_GATEWAY_RESOURCE)),
  });
  const requiresModel = Boolean(selectedProvider?.resources.includes(MODEL_GATEWAY_RESOURCE));
  const executionDisclosures = selectedProvider?.execution_disclosures ?? [];
  const selectedModelProfile = availableModelsQuery.data?.find((profile) => profile.id === selectedModelProfileId);

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const assignedItems = useMemo(
    () => collectAssignedReceiptItems(directShares, commonShares, memberNameMap),
    [commonShares, directShares, memberNameMap],
  );
  const assignedItemIds = useMemo(() => new Set(assignedItems.map((item) => item.item_id)), [assignedItems]);

  const parseMutation = useMutation({
    mutationFn: async ({ force = false }: { force?: boolean }) => {
      if (!attachment) {
        throw new Error(t('ui.receipt.upload_first'));
      }
      if (!selectedProviderId) {
        throw new Error(
          recognizerAvailable
            ? t('ui.receipt.recognizer_select_required')
            : t('ui.receipt.recognizer_unavailable'),
        );
      }
      if (requiresModel && !selectedModelProfileId) {
        throw new Error(t('ui.receipt.model_required'));
      }
      let acceptedDisclosureIds: string[] = [];
      if (executionDisclosures.length > 0) {
        const disclosureConsentGranted = await new Promise<boolean>((resolve) => {
          Modal.confirm({
            title: t('ui.execution_disclosure.consent_title'),
            content: (
              <div className="stack-tight">
                <Typography.Text>{t('ui.execution_disclosure.consent_description')}</Typography.Text>
                <ul>
                  {Array.from(new Set(executionDisclosures.flatMap((item) => item.data_categories))).map(
                    (category) => (
                      <li key={category}>
                        {t(`ui.execution_disclosure.data_categories.${category}`, { category })}
                      </li>
                    ),
                  )}
                </ul>
                <Typography.Text type="secondary">
                  {t('ui.execution_disclosure.storage_target', {
                    target: executionDisclosures.map((item) => item.storage_target).join(', '),
                  })}
                </Typography.Text>
              </div>
            ),
            okText: t('ui.execution_disclosure.consent_accept'),
            cancelText: t('ui.common.cancel'),
            okButtonProps: { danger: true },
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!disclosureConsentGranted) {
          throw new ConsentCancelledError();
        }
        acceptedDisclosureIds = executionDisclosures.map((item) => item.disclosure_id);
      }
      if (requiresModel && selectedModelProfile?.consent_required && !selectedModelProfile.consented) {
        const accepted = await new Promise<boolean>((resolve) => {
          Modal.confirm({
            title: t('ui.model.external_data_consent_title'),
            content: (
              <div className="stack-tight">
                <Typography.Text>
                  {t('ui.model.external_data_consent_description', {
                    provider: selectedModelProfile.connection_name,
                    model: selectedModelProfile.profile_name,
                    host: selectedModelProfile.target_host,
                  })}
                </Typography.Text>
                {selectedModelProfile.privacy_notice ? (
                  <Typography.Text type="secondary">{selectedModelProfile.privacy_notice}</Typography.Text>
                ) : null}
              </div>
            ),
            okText: t('ui.model.external_data_consent_accept'),
            cancelText: t('ui.common.cancel'),
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!accepted) {
          throw new ConsentCancelledError();
        }
        await api.post<AvailableModelProfile>(
          `/model-providers/available/${selectedProviderId}/consent`,
          { model_profile_id: selectedModelProfileId },
        );
        await availableModelsQuery.refetch();
      }
      const params = new URLSearchParams({ provider_plugin_id: selectedProviderId });
      if (selectedModelProfileId) {
        params.set('model_profile_id', String(selectedModelProfileId));
      }
      if (force) {
        params.set('force', 'true');
      }
      acceptedDisclosureIds.forEach((disclosureId) => params.append('accepted_disclosure_id', disclosureId));
      setParseRequestStartedAt(Date.now());
      return api.post<ReceiptJob>(`/ledgers/${ledgerId}/attachments/${attachment.id}/parse?${params}`);
    },
    onSuccess: async (job) => {
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      onUpdate({ receiptJob: job });
      if (job.status === 'done') {
        notifiedJobIdRef.current = job.id;
        message.success(t('ui.receipt.parse_success'));
        return;
      }
      if (job.status === 'failed') {
        notifiedJobIdRef.current = job.id;
        message.error(translateMessage(job.error, 'ui.receipt.parse_failed'));
        return;
      }
      setActiveJobId(job.id);
    },
    onError: (error) => {
      setParseRequestStartedAt(null);
      if (error instanceof ConsentCancelledError) {
        return;
      }
      message.error(error instanceof Error ? error.message : t('ui.receipt.parse_failed'));
    },
  });

  const activeJobQuery = useQuery({
    queryKey: ['receipt-job', ledgerId, activeJobId],
    queryFn: () => api.get<ReceiptJob>(`/ledgers/${ledgerId}/receipt-jobs/${activeJobId}`),
    enabled: open && activeJobId != null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status !== 'queued' && status !== 'processing' && status != null) {
        return false;
      }
      return taskEventsConnected ? 30_000 : 1000;
    },
  });

  useEffect(() => {
    const job = activeJobQuery.data;
    if (!job || (job.status !== 'done' && job.status !== 'failed') || notifiedJobIdRef.current === job.id) {
      return;
    }
    notifiedJobIdRef.current = job.id;
    onUpdate({ receiptJob: job });
    void queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
    if (job.status === 'done') {
      message.success(t('ui.receipt.parse_success'));
    } else {
      message.error(translateMessage(job.error, 'ui.receipt.parse_failed'));
    }
  }, [activeJobQuery.data, ledgerId, onUpdate, queryClient, t, translateMessage]);

  const saveParsedResultMutation = useMutation({
    mutationFn: async (payload: { jobId: number; parsedResultJson: ParsedReceiptResult }) =>
      api.patch<ReceiptJob>(`/ledgers/${ledgerId}/receipt-jobs/${payload.jobId}`, {
        parsed_result_json: payload.parsedResultJson,
      }),
    onSuccess: async (job) => {
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      onUpdate({ receiptJob: job });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.receipt.parse_failed'));
    },
  });

  const effectiveJob = [activeJobQuery.data, parseMutation.data, receiptJob].find(
    (job) => job?.attachment_id === attachment?.id,
  ) ?? null;
  const parsedResult = useMemo(() => normalizeParsedResult(effectiveJob), [effectiveJob]);
  const hasParsedResult = effectiveJob?.status === 'done' && parsedResult != null;
  const editableItemsTotalCents = useMemo(() => getItemsTotalCents(editableItems), [editableItems]);
  const displayWarnings = parsedResult?.warnings ?? [];
  const effectiveJobIsParsing = effectiveJob?.status === 'queued' || effectiveJob?.status === 'processing';
  const parsingInProgress = effectiveJobIsParsing || (parseMutation.isPending && parseRequestStartedAt != null);
  const jobStartedAt = effectiveJobIsParsing
    ? Date.parse(normalizeApiDateTime(effectiveJob.created_at))
    : Number.NaN;
  const parsingStartedAt = Number.isFinite(jobStartedAt) ? jobStartedAt : parseRequestStartedAt;
  const elapsedSeconds = parsingStartedAt == null
    ? 0
    : Math.max(0, Math.floor((elapsedClock - parsingStartedAt) / 1000));

  useEffect(() => {
    if (!parsingInProgress) {
      return;
    }
    setElapsedClock(Date.now());
    const interval = window.setInterval(() => setElapsedClock(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [parsingInProgress, parsingStartedAt]);

  useEffect(() => {
    if (!open) {
      setSelectedProviderId(undefined);
      return;
    }
    setSelectedProviderId((current) => {
      if (current && recognizerProviders.some((provider) => provider.plugin_id === current)) {
        return current;
      }
      if (
        receiptJob?.provider_plugin_id
        && recognizerProviders.some(
          (provider) => provider.plugin_id === receiptJob.provider_plugin_id,
        )
      ) {
        return receiptJob.provider_plugin_id;
      }
      const preferredProviderId = currentUserId ? getPreferredReceiptRecognizer(currentUserId) : undefined;
      if (preferredProviderId && recognizerProviders.some((provider) => provider.plugin_id === preferredProviderId)) {
        return preferredProviderId;
      }
      return recognizerProviders.length === 1 ? recognizerProviders[0].plugin_id : undefined;
    });
  }, [currentUserId, open, receiptJob?.provider_plugin_id, recognizerProviders]);

  useEffect(() => {
    if (!requiresModel) {
      setSelectedModelProfileId(undefined);
      return;
    }
    const models = availableModelsQuery.data ?? [];
    setSelectedModelProfileId((current) => {
      if (current && models.some((profile) => profile.id === current)) {
        return current;
      }
      if (
        receiptJob
        && receiptJob.provider_plugin_id === selectedProviderId
        && receiptJob.model_profile_id
        && models.some((profile) => profile.id === receiptJob.model_profile_id)
      ) {
        return receiptJob.model_profile_id;
      }
      const preferredModelId = currentUserId && selectedProviderId
        ? getPreferredReceiptModel(currentUserId, selectedProviderId)
        : undefined;
      if (preferredModelId && models.some((profile) => profile.id === preferredModelId)) {
        return preferredModelId;
      }
      const defaultProfile = models.find((profile) => profile.is_default);
      return defaultProfile?.id ?? (models.length === 1 ? models[0].id : undefined);
    });
  }, [availableModelsQuery.data, currentUserId, receiptJob?.model_profile_id, receiptJob?.provider_plugin_id, requiresModel, selectedProviderId]);

  useEffect(() => {
    if (!open) {
      setSelectedIds([]);
      setActiveJobId(null);
      setParseRequestStartedAt(null);
      notifiedJobIdRef.current = null;
      return;
    }
    setEditableItems(toEditableItems(parsedResult));
  }, [open, parsedResult]);

  useEffect(() => {
    setSelectedIds((current) => current.filter((itemId) => !assignedItemIds.has(itemId)));
  }, [assignedItemIds]);

  const handleParse = () => {
    if (currentUserId && selectedProviderId) {
      setPreferredReceiptRecognizer(currentUserId, selectedProviderId);
      if (selectedModelProfileId) {
        setPreferredReceiptModel(currentUserId, selectedProviderId, selectedModelProfileId);
      }
    }
    parseMutation.mutate({ force: hasParsedResult });
  };

  const availableItems = editableItems.filter((item) => !assignedItemIds.has(item.item_id));
  const selectedItems = availableItems.filter((item) => selectedIds.includes(item.item_id));
  const selectedTotalCents = selectedItems.reduce((sum, item) => sum + parseAmountToCents(item.amount), 0);

  const handleItemChange = (itemId: string, patch: Partial<EditableReceiptItem>) => {
    setEditableItems((current) =>
      current.map((item) => (item.item_id === itemId ? { ...item, ...patch } : item)),
    );
  };

  const persistEditedItems = useCallback(async (targetItemIds?: string[]) => {
    if (!effectiveJob || effectiveJob.status !== 'done') {
      return;
    }

    const nextParsedResult = buildUpdatedParsedResult(parsedResult, editableItems, targetItemIds);
    if (!nextParsedResult) {
      return;
    }

    await saveParsedResultMutation.mutateAsync({
      jobId: effectiveJob.id,
      parsedResultJson: nextParsedResult,
    });
  }, [editableItems, effectiveJob, parsedResult, saveParsedResultMutation]);

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const handleAssignDirect = async () => {
    if (!targetMemberId) {
      message.warning(t('ui.receipt.need_member_for_direct'));
      return;
    }
    if (selectedItems.length === 0) {
      message.warning(t('ui.receipt.need_items'));
      return;
    }
    if (selectedTotalCents === 0) {
      message.warning(t('ui.receipt.zero_total_not_allowed'));
      return;
    }
    const nextDirectShares: DraftDirectShare[] = [
      ...directShares,
      {
        member_id: targetMemberId,
        amount: centsToAmountNumber(selectedTotalCents),
        source_items: toSourceItems(selectedItems),
      },
    ];
    onUpdate({ directShares: nextDirectShares });
    await persistEditedItems(selectedItems.map((item) => item.item_id));
    clearSelection();
    setTargetMemberId(undefined);
    message.success(t('ui.receipt.direct_added'));
  };

  const handleAssignCommon = async () => {
    if (selectedItems.length === 0) {
      message.warning(t('ui.receipt.need_items'));
      return;
    }
    if (commonParticipantIds.length === 0) {
      message.warning(t('ui.receipt.need_common_members'));
      return;
    }
    if (selectedTotalCents === 0) {
      message.warning(t('ui.receipt.zero_total_not_allowed'));
      return;
    }
    const nextCommonShares: DraftCommonShare[] = [
      ...commonShares,
      {
        amount: centsToAmountNumber(selectedTotalCents),
        participant_ids: commonParticipantIds,
        participant_weights: syncParticipantWeights(commonParticipantIds, commonWeights),
        source_items: toSourceItems(selectedItems),
      },
    ];
    onUpdate({ commonShares: nextCommonShares });
    await persistEditedItems(selectedItems.map((item) => item.item_id));
    clearSelection();
    setCommonParticipantIds([]);
    setCommonWeights([]);
    message.success(t('ui.receipt.common_added'));
  };

  const handleComplete = useCallback(async () => {
    await persistEditedItems();
    onClose();
  }, [onClose, persistEditedItems]);

  useEffect(() => {
    if (!onCompleteActionChange) {
      return;
    }

    onCompleteActionChange(handleComplete);
    return () => onCompleteActionChange(null);
  }, [onCompleteActionChange, handleComplete]);

  const renderAssignmentCard = () => (
      <div className={`receipt-parse-assistant__card${mode === 'mobile' ? ' mobile' : ''}`}>
      <div className="receipt-parse-assistant__section-header">
        <Typography.Text strong>{t('ui.receipt.selected_items')}</Typography.Text>
        <Typography.Text type="secondary">
          {selectedItems.length > 0
            ? t('ui.receipt.selected_total', { amount: formatCents(selectedTotalCents) })
            : t('ui.receipt.selection_hint')}
        </Typography.Text>
      </div>
      <div className="receipt-parse-assistant__assignment-grid">
        <div className="receipt-parse-assistant__assignment-block">
          <Typography.Text strong>{t('ui.receipt.assign_direct')}</Typography.Text>
          <Select
            placeholder={t('ui.receipt.select_member')}
            value={targetMemberId}
            onChange={(value) => setTargetMemberId(value)}
            getPopupContainer={(node) => node.parentElement ?? document.body}
            popupClassName="receipt-parse-assistant__popup"
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Button type="primary" disabled={selectedItems.length === 0} onClick={handleAssignDirect}>
            {t('ui.receipt.create_direct')}
          </Button>
        </div>

        <div className="receipt-parse-assistant__assignment-block">
          <Typography.Text strong>{t('ui.receipt.assign_common')}</Typography.Text>
          <Select
            mode="multiple"
            placeholder={t('ui.receipt.select_common_members')}
            value={commonParticipantIds}
            onChange={(memberIds) => {
              setCommonParticipantIds(memberIds);
              setCommonWeights(syncParticipantWeights(memberIds, commonWeights));
            }}
            getPopupContainer={(node) => node.parentElement ?? document.body}
            popupClassName="receipt-parse-assistant__popup"
            popupRender={(menu) => (
              <>
                <div className="select-popup-action-bar" onMouseDown={(event) => event.preventDefault()}>
                  <Button
                    type="link"
                    size="small"
                    disabled={allMemberIds.length === 0}
                    onClick={() => {
                      setCommonParticipantIds(allMemberIds);
                      setCommonWeights(syncParticipantWeights(allMemberIds, commonWeights));
                    }}
                  >
                    {t('ui.common.select_all')}
                  </Button>
                </div>
                {menu}
              </>
            )}
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          {commonParticipantIds.length > 0 ? (
            <div className="receipt-parse-assistant__weight-list">
              {commonParticipantIds.map((memberId, index) => (
                <div key={memberId} className="receipt-parse-assistant__weight-row">
                  <span>{memberNameMap.get(memberId) ?? t('ui.common.member_fallback', { id: memberId })}</span>
                  <InputNumber
                    min={1}
                    precision={0}
                    value={Number(commonWeights.find((item) => item.member_id === memberId)?.weight ?? 1)}
                    onChange={(value) => {
                      setCommonWeights((current) =>
                        syncParticipantWeights(commonParticipantIds, current).map((item, itemIndex) =>
                          itemIndex === index ? { ...item, weight: Number(value ?? 1) } : item,
                        ),
                      );
                    }}
                  />
                </div>
              ))}
            </div>
          ) : null}
          <Button type="primary" disabled={selectedItems.length === 0} onClick={handleAssignCommon}>
            {t('ui.receipt.create_common')}
          </Button>
        </div>
      </div>
    </div>
  );

  const renderItemCard = (item: EditableReceiptItem) => {
    const rawTextPreview = buildRawTextPreview(item);

    return (
      <div key={item.item_id} className={`receipt-parse-assistant__item${selectedIds.includes(item.item_id) ? ' selected' : ''}`}>
      <div className="receipt-parse-assistant__item-top">
        <div className="receipt-parse-assistant__item-top-meta">
          <Checkbox
            checked={selectedIds.includes(item.item_id)}
            onChange={(event) => {
              const linkedChildIds = availableItems
                .filter((candidate) => candidate.parent_item_id === item.item_id && candidate.default_selected !== false)
                .map((candidate) => candidate.item_id);
              setSelectedIds((current) => {
                const affectedIds = [item.item_id, ...linkedChildIds];
                if (!event.target.checked) {
                  return current.filter((value) => !affectedIds.includes(value));
                }
                return [...new Set([...current, ...affectedIds])];
              });
            }}
          />
          <Tag>{item.kind}</Tag>
        </div>
        <Button
          type="text"
          className="receipt-parse-assistant__item-search"
          icon={<SearchOutlined />}
          aria-label={t('ui.common.search')}
          title={t('ui.common.search')}
          onClick={() => {
            const query = item.search_query ?? item.name;
            window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank', 'noopener,noreferrer');
          }}
        >
          {mode === 'mobile' ? null : t('ui.common.search')}
        </Button>
      </div>
      <div className="receipt-parse-assistant__item-grid">
        <div className="receipt-parse-assistant__item-name-field">
          <Input
            value={item.name}
            onChange={(event) => handleItemChange(item.item_id, { name: event.target.value })}
            placeholder={t('ui.receipt.item_name_placeholder')}
          />
          {item.inferred_name ? <Typography.Text type="secondary" className="receipt-parse-assistant__inferred-name">{item.inferred_name}</Typography.Text> : null}
        </div>
        <InputNumber
          value={item.amount}
          step={0.01}
          precision={2}
          style={{ width: '100%' }}
          onChange={(value) => handleItemChange(item.item_id, { amount: typeof value === 'number' ? value : null })}
        />
      </div>
      {rawTextPreview ? <Typography.Text type="secondary">{rawTextPreview}</Typography.Text> : null}
    </div>
    );
  };

  return (
    <div className={`receipt-parse-assistant${mode === 'mobile' ? ' mobile' : ''}`}>
      {!attachment ? (
        <Alert type="warning" message={t('ui.receipt.upload_first')} />
      ) : (
        <>
          <div className="receipt-parse-assistant__summary">
            <div className="receipt-parse-assistant__summary-main">
              <Typography.Title
                level={mode === 'mobile' ? 5 : 4}
                style={{ margin: 0 }}
                className="receipt-parse-assistant__summary-title"
                title={parsedResult?.merchant_candidate || attachment.file_name}
              >
                {parsedResult?.merchant_candidate || attachment.file_name}
              </Typography.Title>
              <Space wrap>
                {parsedResult?.date_candidate ? <Tag>{parsedResult.date_candidate}</Tag> : null}
                {(parsedResult?.total_amount_candidate != null || editableItemsTotalCents !== 0) ? (
                  <Tag color="blue">
                    {t('ui.receipt.total_candidate', { amount: (
                      parsedResult?.total_amount_candidate ??
                      (editableItemsTotalCents !== 0 ? editableItemsTotalCents / 100 : 0)
                    ).toFixed(2) })}
                  </Tag>
                ) : null}
                {attachment ? (
                  <Tag className="receipt-parse-assistant__file-tag" title={attachment.file_name}>
                    {attachment.file_name}
                  </Tag>
                ) : null}
              </Space>
            </div>
            <Space
              className="receipt-parse-assistant__controls"
              direction="vertical"
              align={mode === 'mobile' ? 'start' : 'end'}
              size="small"
            >
              {recognizerProviders.length > 1 ? (
                <Select
                  aria-label={t('ui.receipt.recognizer_label')}
                  placeholder={t('ui.receipt.recognizer_select')}
                  value={selectedProviderId}
                  onChange={(value) => {
                    setSelectedProviderId(value);
                    setSelectedModelProfileId(undefined);
                    if (currentUserId) {
                      setPreferredReceiptRecognizer(currentUserId, value);
                    }
                  }}
                  options={recognizerProviders.map((provider) => ({
                    value: provider.plugin_id,
                    label: provider.name,
                  }))}
                  className="receipt-parse-assistant__provider-select"
                />
              ) : null}
              {requiresModel ? (
                <Select
                  aria-label={t('ui.receipt.model_label')}
                  placeholder={t('ui.receipt.model_select')}
                  value={selectedModelProfileId}
                  loading={availableModelsQuery.isLoading}
                  onChange={(value) => {
                    setSelectedModelProfileId(value);
                    if (currentUserId && selectedProviderId) {
                      setPreferredReceiptModel(currentUserId, selectedProviderId, value);
                    }
                  }}
                  options={(availableModelsQuery.data ?? []).map((profile) => ({
                    value: profile.id,
                    label: `${profile.connection_name} · ${profile.profile_name}`,
                  }))}
                  className="receipt-parse-assistant__provider-select"
                />
              ) : null}
              <Button
                block={mode === 'mobile'}
                icon={hasParsedResult ? <ReloadOutlined /> : <PlayCircleOutlined />}
                loading={parseMutation.isPending || effectiveJob?.status === 'queued' || effectiveJob?.status === 'processing'}
                disabled={capabilitiesQuery.isLoading || !selectedProviderId || (requiresModel && !selectedModelProfileId) || effectiveJob?.status === 'queued' || effectiveJob?.status === 'processing'}
                onClick={handleParse}
              >
                {t(hasParsedResult ? 'ui.receipt.rerun' : 'ui.receipt.start_parse')}
              </Button>
            </Space>
          </div>

          {!capabilitiesQuery.isLoading && !recognizerAvailable ? (
            <Alert type="warning" message={t('ui.receipt.recognizer_unavailable')} />
          ) : null}

          {executionDisclosures.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              message={t('ui.execution_disclosure.notice_title')}
              description={t('ui.execution_disclosure.notice_description')}
            />
          ) : null}

          {displayWarnings.length ? (
            <Alert
              type="warning"
              message={translateMessage(displayWarnings[0])}
              description={
                displayWarnings.length > 1
                  ? displayWarnings.slice(1).map((warning) => translateMessage(warning)).join(' ')
                  : undefined
              }
            />
          ) : null}

          {effectiveJob?.status === 'failed' ? (
            <Alert type="error" message={translateMessage(effectiveJob.error, 'ui.receipt.parse_failed')} />
          ) : null}

          {parsingInProgress ? (
            <Alert
              type="info"
              message={t('ui.receipt.parsing_elapsed', { elapsed: formatElapsedDuration(elapsedSeconds) })}
            />
          ) : null}

          {renderAssignmentCard()}

          <div className="receipt-parse-assistant__section-header">
            <Typography.Text strong>{t('ui.receipt.available_items', { count: availableItems.length })}</Typography.Text>
            <Space size="small">
              <Button size="small" onClick={() => setSelectedIds(availableItems.map((item) => item.item_id))} disabled={availableItems.length === 0}>
                {t('ui.common.select_all')}
              </Button>
              <Button size="small" onClick={clearSelection} disabled={selectedIds.length === 0}>
                {t('ui.common.clear_selection')}
              </Button>
            </Space>
          </div>

          {availableItems.length === 0 ? (
            <div className="receipt-parse-assistant__card">
              <Empty description={t('ui.receipt.no_available_items')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
            </div>
          ) : (
            <div className="receipt-parse-assistant__list">{availableItems.map(renderItemCard)}</div>
          )}

          {assignedItems.length > 0 ? (
            <>
              <div className="receipt-parse-assistant__section-header">
                <Typography.Text strong>{t('ui.receipt.assigned_items', { count: assignedItems.length })}</Typography.Text>
                <Typography.Text type="secondary">{t('ui.receipt.assigned_hint')}</Typography.Text>
              </div>
              <div className="receipt-parse-assistant__list">
                {assignedItems.map((item) => (
                  <div key={`${item.assignment_label}-${item.item_id}`} className="receipt-parse-assistant__item readonly">
                    <div className="receipt-parse-assistant__item-top">
                      <Typography.Text strong>{item.name}</Typography.Text>
                      <Tag color="green">{item.assignment_label}</Tag>
                    </div>
                    <div className="receipt-parse-assistant__item-actions">
                      <Typography.Text>{formatCents(item.amount_cents)}</Typography.Text>
                      <Button
                        type="text"
                        className="receipt-parse-assistant__item-search"
                        icon={<SearchOutlined />}
                        aria-label={t('ui.common.search')}
                        title={t('ui.common.search')}
                        onClick={() => {
                          const query = item.search_query ?? item.name;
                          window.open(
                            `https://www.google.com/search?q=${encodeURIComponent(query)}`,
                            '_blank',
                            'noopener,noreferrer',
                          );
                        }}
                      >
                        {mode === 'mobile' ? null : t('ui.common.search')}
                      </Button>
                    </div>
                    {item.raw_text ? <Typography.Text type="secondary">{item.raw_text}</Typography.Text> : null}
                  </div>
                ))}
              </div>
            </>
          ) : null}

          {hideFooter ? null : (
            <div className="receipt-parse-assistant__footer">
              <Button type="primary" onClick={() => void handleComplete()}>
                {t('ui.common.complete')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function ReceiptParseAssistantModal(props: ReceiptParseAssistantProps) {
  const { t } = useI18n();

  return (
    <Modal
      open={props.open}
      title={t('ui.receipt.parse_title')}
      onCancel={props.onClose}
      footer={null}
      width={980}
      destroyOnHidden
      wrapClassName="billweave-modal"
    >
      <ReceiptParseAssistantContent {...props} />
    </Modal>
  );
}
