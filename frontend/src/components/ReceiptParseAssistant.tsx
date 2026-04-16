import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Empty, Input, InputNumber, Modal, Select, Space, Tag, Typography, message } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '../api/client';
import type {
  AllocationSourceItem,
  Attachment,
  LedgerMember,
  ParsedReceiptItem,
  ParsedReceiptResult,
  ReceiptJob,
} from '../api/types';
import { centsToAmountNumber, formatCents, parseAmountToCents } from '../app/format';
import { syncParticipantWeights, type DraftCommonShare, type DraftDirectShare } from '../app/allocations';

interface EditableReceiptItem extends ParsedReceiptItem {
  amount: number | null;
}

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

interface AssignedReceiptItem extends AllocationSourceItem {
  assignment_label: string;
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
      ? record.warnings.filter((line): line is string => typeof line === 'string')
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

function collectAssignedItems(
  directShares: DraftDirectShare[],
  commonShares: DraftCommonShare[],
  memberNameMap: Map<number, string>,
): AssignedReceiptItem[] {
  const assigned: AssignedReceiptItem[] = [];

  directShares.forEach((share) => {
    const memberName = share.member_id ? memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}` : '未指定成员';
    (share.source_items ?? []).forEach((item) => {
      assigned.push({
        ...item,
        assignment_label: `分摊 / ${memberName}`,
      });
    });
  });

  commonShares.forEach((share) => {
    const labelMembers = (share.participant_ids ?? [])
      .map((memberId) => memberNameMap.get(memberId) ?? `成员 ${memberId}`)
      .join(' / ');
    (share.source_items ?? []).forEach((item) => {
      assigned.push({
        ...item,
        assignment_label: labelMembers ? `公摊 / ${labelMembers}` : '公摊',
      });
    });
  });

  return assigned;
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
  const [editableItems, setEditableItems] = useState<EditableReceiptItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetMemberId, setTargetMemberId] = useState<number | undefined>(undefined);
  const [commonParticipantIds, setCommonParticipantIds] = useState<number[]>([]);
  const [commonWeights, setCommonWeights] = useState<Array<{ member_id: number; weight?: number | null }>>([]);
  const autoParseKeyRef = useRef<string | null>(null);
  const allMemberIds = members.map((member) => member.id);

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const assignedItems = useMemo(
    () => collectAssignedItems(directShares, commonShares, memberNameMap),
    [commonShares, directShares, memberNameMap],
  );
  const assignedItemIds = useMemo(() => new Set(assignedItems.map((item) => item.item_id)), [assignedItems]);

  const parseMutation = useMutation({
    mutationFn: async () => {
      if (!attachment) {
        throw new Error('请先上传票据。');
      }
      return api.post<ReceiptJob>(`/ledgers/${ledgerId}/attachments/${attachment.id}/parse`);
    },
    onSuccess: async (job) => {
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      if (job.status === 'done') {
        onUpdate({ receiptJob: job });
        message.success('票据解析完成');
        return;
      }
      message.error(job.error_message ?? '票据解析失败');
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '票据解析失败');
    },
  });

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
      message.error(error instanceof Error ? error.message : '票据解析失败');
    },
  });

  const savedParsedResult = useMemo(() => normalizeParsedResult(receiptJob), [receiptJob]);
  const shouldSuppressSavedFailedJob =
    open && attachment != null && receiptJob?.status === 'failed' && !(savedParsedResult?.items?.length ?? 0);
  const effectiveJob =
    parseMutation.isPending || shouldSuppressSavedFailedJob ? parseMutation.data ?? null : parseMutation.data ?? receiptJob;
  const parsedResult = useMemo(() => normalizeParsedResult(effectiveJob), [effectiveJob]);
  const editableItemsTotalCents = useMemo(() => getItemsTotalCents(editableItems), [editableItems]);
  const displayWarnings = parsedResult?.warnings ?? [];

  useEffect(() => {
    if (!open) {
      setSelectedIds([]);
      autoParseKeyRef.current = null;
      return;
    }
    setEditableItems(toEditableItems(parsedResult));
  }, [open, parsedResult]);

  useEffect(() => {
    if (!open || !attachment) {
      return;
    }
    const autoParseKey = `${attachment.id}:${receiptJob?.id ?? 'none'}:${receiptJob?.status ?? 'none'}`;
    if (autoParseKeyRef.current === autoParseKey) {
      return;
    }
    if (parsedResult?.items?.length) {
      autoParseKeyRef.current = autoParseKey;
      return;
    }
    if (parseMutation.isPending) {
      return;
    }
    autoParseKeyRef.current = autoParseKey;
    parseMutation.mutate();
  }, [attachment, open, parseMutation, parsedResult?.items?.length, receiptJob?.id, receiptJob?.status]);

  useEffect(() => {
    setSelectedIds((current) => current.filter((itemId) => !assignedItemIds.has(itemId)));
  }, [assignedItemIds]);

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
      message.warning('请先选择分摊成员');
      return;
    }
    if (selectedItems.length === 0) {
      message.warning('请先勾选要分配的项目');
      return;
    }
    if (selectedTotalCents === 0) {
      message.warning('所选项目的金额合计不能为 0');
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
    message.success('已新增一条分摊');
  };

  const handleAssignCommon = async () => {
    if (selectedItems.length === 0) {
      message.warning('请先勾选要分配的项目');
      return;
    }
    if (commonParticipantIds.length === 0) {
      message.warning('请先选择公摊成员');
      return;
    }
    if (selectedTotalCents === 0) {
      message.warning('所选项目的金额合计不能为 0');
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
    message.success('已新增一条公摊');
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
        <Typography.Text strong>已选项目</Typography.Text>
        <Typography.Text type="secondary">
          {selectedItems.length > 0 ? `合计 ${formatCents(selectedTotalCents)}` : '先勾选项目，再分配到分摊或公摊'}
        </Typography.Text>
      </div>
      <div className="receipt-parse-assistant__assignment-grid">
        <div className="receipt-parse-assistant__assignment-block">
          <Typography.Text strong>分配到分摊</Typography.Text>
          <Select
            placeholder="选择成员"
            value={targetMemberId}
            onChange={(value) => setTargetMemberId(value)}
            getPopupContainer={(node) => node.parentElement ?? document.body}
            popupClassName="receipt-parse-assistant__popup"
            options={members.map((member) => ({ value: member.id, label: member.name }))}
          />
          <Button type="primary" disabled={selectedItems.length === 0} onClick={handleAssignDirect}>
            新建分摊
          </Button>
        </div>

        <div className="receipt-parse-assistant__assignment-block">
          <Typography.Text strong>分配到公摊</Typography.Text>
          <Select
            mode="multiple"
            placeholder="选择公摊成员"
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
                    全选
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
                  <span>{memberNameMap.get(memberId) ?? `成员 ${memberId}`}</span>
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
            新建公摊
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
              setSelectedIds((current) =>
                event.target.checked ? [...current, item.item_id] : current.filter((value) => value !== item.item_id),
              );
            }}
          />
          <Tag>{item.kind}</Tag>
          {typeof item.confidence === 'number' ? (
            <Typography.Text type="secondary">{`置信度 ${Math.round(item.confidence * 100)}%`}</Typography.Text>
          ) : null}
        </div>
        <Button
          type="text"
          className="receipt-parse-assistant__item-search"
          icon={<SearchOutlined />}
          onClick={() => {
            const query = item.search_query ?? item.name;
            window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank', 'noopener,noreferrer');
          }}
        />
      </div>
      <div className="receipt-parse-assistant__item-grid">
        <Input
          value={item.name}
          onChange={(event) => handleItemChange(item.item_id, { name: event.target.value })}
          placeholder="项目名称"
        />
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
        <Alert type="warning" message="请先上传票据，再进行解析。" />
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
                    {`总候选额 ${(
                      parsedResult?.total_amount_candidate ??
                      (editableItemsTotalCents !== 0 ? editableItemsTotalCents / 100 : 0)
                    ).toFixed(2)}`}
                  </Tag>
                ) : null}
                {attachment ? (
                  <Tag className="receipt-parse-assistant__file-tag" title={attachment.file_name}>
                    {attachment.file_name}
                  </Tag>
                ) : null}
              </Space>
            </div>
            <Button icon={<ReloadOutlined />} loading={parseMutation.isPending} onClick={() => parseMutation.mutate()}>
              重新解析
            </Button>
          </div>

          {displayWarnings.length ? (
            <Alert
              type="warning"
              message={displayWarnings[0]}
              description={displayWarnings.length > 1 ? displayWarnings.slice(1).join(' ') : undefined}
            />
          ) : null}

          {effectiveJob?.status === 'failed' ? (
            <Alert type="error" message={effectiveJob.error_message ?? '票据解析失败'} />
          ) : null}

          {parseMutation.isPending && !parsedResult?.items?.length ? (
            <Alert type="info" message="正在解析票据，请稍候..." />
          ) : null}

          {renderAssignmentCard()}

          <div className="receipt-parse-assistant__section-header">
            <Typography.Text strong>{`未分配项目 (${availableItems.length})`}</Typography.Text>
            <Space size="small">
              <Button size="small" onClick={() => setSelectedIds(availableItems.map((item) => item.item_id))} disabled={availableItems.length === 0}>
                全选
              </Button>
              <Button size="small" onClick={clearSelection} disabled={selectedIds.length === 0}>
                清空选择
              </Button>
            </Space>
          </div>

          {availableItems.length === 0 ? (
            <div className="receipt-parse-assistant__card">
              <Empty description="当前没有可继续分配的项目" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            </div>
          ) : (
            <div className="receipt-parse-assistant__list">{availableItems.map(renderItemCard)}</div>
          )}

          {assignedItems.length > 0 ? (
            <>
              <div className="receipt-parse-assistant__section-header">
                <Typography.Text strong>{`已分配项目 (${assignedItems.length})`}</Typography.Text>
                <Typography.Text type="secondary">移除对应的分摊或公摊后，这些项目会重新可选。</Typography.Text>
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
                        icon={<SearchOutlined />}
                        onClick={() => {
                          const query = item.search_query ?? item.name;
                          window.open(
                            `https://www.google.com/search?q=${encodeURIComponent(query)}`,
                            '_blank',
                            'noopener,noreferrer',
                          );
                        }}
                      >
                        搜索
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
                完成
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ReceiptParseAssistantModal(props: ReceiptParseAssistantProps) {
  return (
    <Modal
      open={props.open}
      title="票据解析"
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


