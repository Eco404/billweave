import { FileSearchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Empty, Tag, Typography } from 'antd';
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type {
  Attachment,
  CurrentUser,
  Expense,
  Ledger,
  LedgerMember,
  ReceiptJob,
} from '../../api/types';
import { canMutateExpense } from '../../app/expensePermissions';
import { formatCents, formatDateTime } from '../../app/format';
import { MobilePage } from '../components/MobilePage';
import { MobileCardTitle, MobilePanelCard } from '../components/MobileCard';
import { useMobileNavigate } from '../navigation';
import { normalizeParsedResult } from '../receiptParse';
import { buildMemberNameMap, fallbackPayers } from '../presentation';

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

function payerModeLabel(mode: Expense['payer_mode']) {
  return mode === 'multi' ? '多付款人' : '单人付款';
}

export function MobileExpenseDetailPage() {
  const { ledgerId, expenseId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();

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

  const ledger = ledgerQuery.data ?? null;
  const expense = expenseQuery.data ?? null;
  const members = membersQuery.data ?? [];
  const memberNameMap = useMemo(() => buildMemberNameMap(members), [members]);
  const displayPayers = expense ? fallbackPayers(expense) : [];
  const directShares =
    expense?.allocation_input?.direct_shares ??
    expense?.shares.map((share) => ({ member_id: share.member_id, amount_cents: share.amount_cents })) ??
    [];
  const commonShares = expense?.allocation_input?.common_shares ?? [];
  const attachments = (attachmentsQuery.data ?? []).filter((attachment) => attachment.expense_id === expense?.id);
  const currentUser = queryClient.getQueryData<CurrentUser>(['session']) ?? null;
  const canEdit = expense && currentUser ? canMutateExpense(expense, ledger?.current_user_role, currentUser.id) : false;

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
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载账单...</Typography.Text>
        </MobilePanelCard>
      ) : !expense ? (
        <MobilePanelCard>
          <Empty description="账单不存在" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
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
            {expense.shares.length > 0 ? (
              <div className="mobile-chip-row" style={{ marginTop: 16 }}>
                {expense.shares.map((share) => (
                  <span key={`hero-share-${share.member_id}`} className="mobile-chip">
                    {memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}
                    <strong>{formatCents(share.amount_cents)}</strong>
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          <MobilePanelCard>
            <MobileCardTitle>付款信息</MobileCardTitle>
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
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>分摊</MobileCardTitle>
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
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>公摊</MobileCardTitle>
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
              <Typography.Text type="secondary">无公摊条目</Typography.Text>
            )}
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>备注</MobileCardTitle>
            {expense.note ? (
              <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>{expense.note}</Typography.Paragraph>
            ) : (
              <Typography.Text type="secondary">无备注</Typography.Text>
            )}
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>已绑定票据</MobileCardTitle>
            {attachments.length > 0 ? (
              <div className="mobile-stack compact">
                {attachments.map((attachment) => {
                  const latestJob = latestReceiptJobMap.get(attachment.id) ?? null;
                  const parsedResult = normalizeParsedResult(latestJob);
                  const canViewParsedResult = latestJob?.status === 'done' && parsedResult !== null;
                  const fileUrl = buildAttachmentFileUrl(String(ledgerId), attachment.id);
                  return (
                    <div key={attachment.id} className="mobile-file-row mobile-file-row-with-actions">
                      <button
                        type="button"
                        className="mobile-file-row mobile-file-row-clickable mobile-file-row-main"
                        onClick={() => window.open(fileUrl, '_blank', 'noopener,noreferrer')}
                      >
                        <div className="mobile-file-meta">
                          <div className="mobile-file-name">{attachment.file_name}</div>
                          <div className="mobile-file-caption">{attachment.mime_type}</div>
                        </div>
                      </button>
                      {canViewParsedResult ? (
                        <Button
                          className="mobile-icon-button"
                          shape="circle"
                          icon={<FileSearchOutlined />}
                          onClick={() => navigate(`/mobile/ledgers/${ledgerId}/attachments/${attachment.id}/parsed`)}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <Typography.Text type="secondary">未绑定票据</Typography.Text>
            )}
          </MobilePanelCard>
        </div>
      )}
    </MobilePage>
  );
}
