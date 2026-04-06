import { FileSearchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Empty, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type {
  Attachment,
  CurrentUser,
  Expense,
  Ledger,
  LedgerMember,
  ParsedReceiptItem,
  ParsedReceiptResult,
  ReceiptJob,
} from '../../api/types';
import { canMutateExpense } from '../../app/expensePermissions';
import { formatCents, formatDateTime } from '../../app/format';
import { MobilePage } from '../components/MobilePage';
import { SwipeRow } from '../components/SwipeRow';
import { useMobileNavigate } from '../navigation';
import { buildMemberNameMap, fallbackPayers } from '../presentation';

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

function payerModeLabel(mode: Expense['payer_mode']) {
  return mode === 'multi' ? '多人付款' : '单人付款';
}

function normalizeParsedResult(job: ReceiptJob | null): ParsedReceiptResult | null {
  const payload = job?.parsed_result_json;
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const items = (Array.isArray(record.items) ? record.items : []).reduce<ParsedReceiptItem[]>((accumulator, rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object') {
      return accumulator;
    }
    const item = rawItem as Record<string, unknown>;
    const amountCents = Number(item.amount_cents);
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || !Number.isFinite(amountCents)) {
      return accumulator;
    }
    accumulator.push({
      item_id: typeof item.item_id === 'string' ? item.item_id : `item-${index + 1}`,
      raw_text: typeof item.raw_text === 'string' ? item.raw_text : name,
      name,
      amount_cents: amountCents,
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

function buildRawTextPreview(item: ParsedReceiptItem) {
  const normalizedName = item.name.replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizedRawText = item.raw_text.replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalizedRawText) {
    return null;
  }
  if (normalizedRawText.toLowerCase() === normalizedName) {
    return null;
  }
  if (item.detail && item.detail.trim() === normalizedRawText) {
    return null;
  }
  return item.raw_text;
}

export function MobileExpenseDetailPage() {
  const { ledgerId, expenseId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [parsePreviewAttachmentId, setParsePreviewAttachmentId] = useState<number | null>(null);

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

  const currentUser = queryClient.getQueryData<CurrentUser>(['session']) ?? null;
  const expense = expenseQuery.data ?? null;
  const ledger = ledgerQuery.data ?? null;
  const members = membersQuery.data ?? [];
  const memberNameMap = useMemo(() => buildMemberNameMap(members), [members]);
  const displayPayers = expense ? fallbackPayers(expense) : [];
  const directShares =
    expense?.allocation_input?.direct_shares ??
    expense?.shares.map((share) => ({ member_id: share.member_id, amount_cents: share.amount_cents })) ??
    [];
  const commonShares = expense?.allocation_input?.common_shares ?? [];
  const attachments = (attachmentsQuery.data ?? []).filter((attachment) => attachment.expense_id === expense?.id);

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

  const canEdit = expense && currentUser
    ? canMutateExpense(expense, ledger?.current_user_role, currentUser.id)
    : false;

  const previewAttachment = parsePreviewAttachmentId
    ? attachments.find((attachment) => attachment.id === parsePreviewAttachmentId) ?? null
    : null;
  const previewJob = previewAttachment ? latestReceiptJobMap.get(previewAttachment.id) ?? null : null;
  const previewParsedResult = useMemo(() => normalizeParsedResult(previewJob), [previewJob]);

  return (
    <MobilePage
      title="账单详情"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        canEdit ? (
          <Button type="primary" block onClick={() => navigate(`/mobile/ledgers/${ledgerId}/expenses/${expenseId}/edit`)}>
            编辑账单
          </Button>
        ) : null
      }
    >
      {expenseQuery.isLoading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载账单...</Typography.Text>
        </div>
      ) : !expense ? (
        <div className="mobile-surface-card mobile-panel">
          <Empty description="账单不存在" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </div>
      ) : (
        <div className="mobile-stack">
          <section className="mobile-surface-card mobile-detail-hero">
            <div className="mobile-detail-hero-meta">
              <div>
                <Typography.Text type="secondary">账单金额</Typography.Text>
                <div className="mobile-detail-hero-amount">
                  {formatCents(expense.total_amount_cents)} {expense.currency}
                </div>
              </div>
              {expense.is_locked ? <Tag color="green">已结清</Tag> : <Tag color="blue">未结清</Tag>}
            </div>
            <div className="mobile-detail-grid">
              <div className="mobile-detail-cell">
                <div className="mobile-detail-label">日期时间</div>
                <div className="mobile-detail-value">{formatDateTime(expense.expense_date)}</div>
              </div>
              <div className="mobile-detail-cell">
                <div className="mobile-detail-label">付款模式</div>
                <div className="mobile-detail-value">{payerModeLabel(expense.payer_mode)}</div>
              </div>
            </div>
          </section>

          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-card-title">付款信息</div>
            <div className="mobile-kv-list">
              {displayPayers.map((payer, index) => (
                <div key={`${payer.member_id}-${index}`} className="mobile-kv-row">
                  <div className="mobile-kv-title">{memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`}</div>
                  <div className="mobile-kv-value">
                    {formatCents(payer.amount_cents)} {expense.currency}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-card-title">分摊</div>
            {directShares.length > 0 ? (
              <div className="mobile-kv-list">
                {directShares.map((share) => (
                  <div key={`share-${share.member_id}-${share.amount_cents}`} className="mobile-kv-row">
                    <div className="mobile-kv-title">{memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}</div>
                    <div className="mobile-kv-value">
                      {formatCents(share.amount_cents)} {expense.currency}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Typography.Text type="secondary">无分摊条目</Typography.Text>
            )}
          </section>

          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-card-title">公摊</div>
            {commonShares.length > 0 ? (
              <div className="mobile-stack compact">
                {commonShares.map((commonShare, index) => (
                  <div key={`common-share-${index}`} className="mobile-subcard">
                    <div className="mobile-subcard-header">
                      <strong>{`公摊 ${index + 1}`}</strong>
                      <span>
                        {formatCents(commonShare.amount_cents)} {expense.currency}
                      </span>
                    </div>
                    <div className="mobile-kv-list compact">
                      {commonShare.participants.map((participant) => (
                        <div key={`${index}-${participant.member_id}`} className="mobile-kv-row">
                          <div className="mobile-kv-title">
                            {memberNameMap.get(participant.member_id) ?? `成员 ${participant.member_id}`}
                          </div>
                          <div className="mobile-kv-caption">{`权重 ${participant.weight}`}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Typography.Text type="secondary">没有公摊条目。</Typography.Text>
            )}
          </section>

          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-card-title">备注</div>
            {expense.note ? (
              <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>{expense.note}</Typography.Paragraph>
            ) : (
              <Typography.Text type="secondary">无备注</Typography.Text>
            )}
          </section>

          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-card-title">已绑定票据</div>
            {attachments.length > 0 ? (
              <div className="mobile-stack compact">
                {attachments.map((attachment) => {
                  const latestJob = latestReceiptJobMap.get(attachment.id) ?? null;
                  const parsedResult = normalizeParsedResult(latestJob);
                  const canViewParsedResult = latestJob?.status === 'done' && parsedResult !== null;
                  const fileUrl = buildAttachmentFileUrl(String(ledgerId), attachment.id);
                  const rowContent = (
                    <button
                      type="button"
                      className="mobile-file-row mobile-file-row-clickable"
                      onClick={() => window.open(fileUrl, '_blank', 'noopener,noreferrer')}
                    >
                      <div className="mobile-file-meta">
                        <div className="mobile-file-name">{attachment.file_name}</div>
                        <div className="mobile-file-caption">{attachment.mime_type}</div>
                      </div>
                    </button>
                  );

                  if (!canViewParsedResult) {
                    return <div key={attachment.id}>{rowContent}</div>;
                  }

                  return (
                    <SwipeRow
                      key={attachment.id}
                      actions={[
                        {
                          key: 'parse-result',
                          icon: <FileSearchOutlined />,
                          label: '查看解析',
                          onClick: () => setParsePreviewAttachmentId(attachment.id),
                        },
                      ]}
                    >
                      {rowContent}
                    </SwipeRow>
                  );
                })}
              </div>
            ) : (
              <Typography.Text type="secondary">未绑定票据</Typography.Text>
            )}
          </section>
        </div>
      )}

      <Drawer
        open={Boolean(parsePreviewAttachmentId)}
        onClose={() => setParsePreviewAttachmentId(null)}
        placement="bottom"
        height="78vh"
        closable={false}
        destroyOnHidden
        rootClassName="mobile-drawer"
      >
        <div className="mobile-stack">
          <Typography.Title level={5} style={{ margin: 0 }}>
            票据解析
          </Typography.Title>

          {previewAttachment ? (
            <div className="mobile-surface-card mobile-panel mobile-stack compact">
              <Typography.Text strong className="mobile-file-name">
                {previewParsedResult?.merchant_candidate || previewAttachment.file_name}
              </Typography.Text>
              <div className="mobile-inline-tags">
                {previewParsedResult?.date_candidate ? <Tag>{previewParsedResult.date_candidate}</Tag> : null}
                {previewParsedResult?.total_amount_candidate != null ? (
                  <Tag color="blue">{`候选总额 ${previewParsedResult.total_amount_candidate.toFixed(2)}`}</Tag>
                ) : null}
              </div>
              {previewParsedResult?.warnings?.length ? (
                <Typography.Text type="warning">{previewParsedResult.warnings.join(' ')}</Typography.Text>
              ) : null}
            </div>
          ) : null}

          {previewParsedResult?.items?.length ? (
            <div className="mobile-stack compact">
              {previewParsedResult.items.map((item) => {
                const rawTextPreview = buildRawTextPreview(item);
                return (
                  <div key={item.item_id} className="mobile-surface-card mobile-panel mobile-stack compact">
                    <div className="mobile-parse-item-header">
                      <div className="mobile-parse-item-name">{item.name}</div>
                      <div className="mobile-parse-item-amount">{formatCents(item.amount_cents)}</div>
                    </div>
                    <div className="mobile-inline-tags">
                      <Tag>{item.kind}</Tag>
                    </div>
                    {item.detail ? <Typography.Text type="secondary">{item.detail}</Typography.Text> : null}
                    {rawTextPreview ? <Typography.Text type="secondary">{rawTextPreview}</Typography.Text> : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mobile-surface-card mobile-panel">
              <Typography.Text type="secondary">这张票据暂无可查看的解析结果。</Typography.Text>
            </div>
          )}
        </div>
      </Drawer>
    </MobilePage>
  );
}
