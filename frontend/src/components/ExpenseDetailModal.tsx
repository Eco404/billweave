import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Space, Typography } from 'antd';

import { api } from '../api/client';
import { formatCents, formatDateTime } from '../app/format';
import type { Attachment, Expense, ExpensePayer, LedgerMember } from '../api/types';

interface ExpenseDetailModalProps {
  open: boolean;
  ledgerId: string;
  expense: Expense | null;
  members: LedgerMember[];
  onClose: () => void;
}

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

function payerModeLabel(mode: Expense['payer_mode']) {
  return mode === 'multi' ? '多人付款' : '单人付款';
}

function fallbackPayers(expense: Expense): ExpensePayer[] {
  if (expense.payers.length > 0) {
    return expense.payers;
  }

  return [
    {
      id: 0,
      member_id: expense.payer_member_id,
      amount_cents: expense.total_amount_cents,
    },
  ];
}

export function ExpenseDetailModal({ open, ledgerId, expense, members, onClose }: ExpenseDetailModalProps) {
  const attachmentsQuery = useQuery({
    queryKey: ['attachments', ledgerId],
    queryFn: () => api.get<Attachment[]>(`/ledgers/${ledgerId}/attachments`),
    enabled: open && Boolean(expense?.id),
  });

  const memberNameMap = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const displayPayers = useMemo(() => (expense ? fallbackPayers(expense) : []), [expense]);
  const directShares = useMemo(
    () =>
      expense?.allocation_input?.direct_shares ??
      expense?.shares.map((share) => ({ member_id: share.member_id, amount_cents: share.amount_cents })) ??
      [],
    [expense],
  );
  const commonShares = expense?.allocation_input?.common_shares ?? [];

  const expenseAttachments = useMemo(
    () => (attachmentsQuery.data ?? []).filter((attachment) => attachment.expense_id === expense?.id),
    [attachmentsQuery.data, expense?.id],
  );

  return (
    <Modal
      open={open}
      title="账单明细"
      onCancel={onClose}
      footer={null}
      width={1040}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      {expense ? (
        <div className="stack">
          <div className="grid-three">
            <div className="readonly-field">
              <Typography.Text type="secondary">日期时间</Typography.Text>
              <Typography.Text strong>{formatDateTime(expense.expense_date)}</Typography.Text>
            </div>
            <div className="readonly-field">
              <Typography.Text type="secondary">账本币种</Typography.Text>
              <Typography.Text strong>{expense.currency}</Typography.Text>
            </div>
            <div className="readonly-field">
              <Typography.Text type="secondary">付款模式</Typography.Text>
              <Typography.Text strong>{payerModeLabel(expense.payer_mode)}</Typography.Text>
            </div>
          </div>

          <div className="stack-tight">
            <div className="workspace-header">
              <Typography.Title level={5} style={{ margin: 0 }}>
                付款信息
              </Typography.Title>
            </div>

            {expense.payer_mode === 'multi' ? (
              <div className="payer-grid">
                {displayPayers.map((payer, index) => (
                  <div key={`${payer.member_id}-${index}`} className="payer-card">
                    <div className="payer-card-header">
                      <Typography.Text strong>{`付款人 ${index + 1}`}</Typography.Text>
                    </div>
                    <div className="payer-card-fields">
                      <div className="readonly-field">
                        <Typography.Text type="secondary">付款成员</Typography.Text>
                        <Typography.Text strong>
                          {memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`}
                        </Typography.Text>
                      </div>
                      <div className="readonly-field">
                        <Typography.Text type="secondary">付款金额</Typography.Text>
                        <Typography.Text strong>
                          {formatCents(payer.amount_cents)} {expense.currency}
                        </Typography.Text>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="readonly-list">
                <div className="readonly-row">
                  <Typography.Text type="secondary">付款人</Typography.Text>
                  <Typography.Text strong>
                    {memberNameMap.get(displayPayers[0]?.member_id ?? expense.payer_member_id) ??
                      `成员 ${displayPayers[0]?.member_id ?? expense.payer_member_id}`}
                  </Typography.Text>
                </div>
                <div className="readonly-row">
                  <Typography.Text type="secondary">付款金额</Typography.Text>
                  <Typography.Text strong>
                    {formatCents(displayPayers[0]?.amount_cents ?? expense.total_amount_cents)} {expense.currency}
                  </Typography.Text>
                </div>
              </div>
            )}
          </div>

          <div className="stack-tight">
            <Typography.Title level={5} style={{ margin: 0 }}>
              备注
            </Typography.Title>
            <div className="readonly-field">
              {expense.note ? (
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {expense.note}
                </Typography.Paragraph>
              ) : (
                <Typography.Text type="secondary">未填写备注</Typography.Text>
              )}
            </div>
          </div>

          <div className="grid-two">
            <div className="stack-tight">
              <Typography.Title level={5} style={{ margin: 0 }}>
                分摊
              </Typography.Title>
              {directShares.length > 0 ? (
                <div className="readonly-list">
                  {directShares.map((share) => (
                    <div key={`direct-${share.member_id}-${share.amount_cents}`} className="readonly-row">
                      <Typography.Text>{memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}</Typography.Text>
                      <Typography.Text strong>
                        {formatCents(share.amount_cents)} {expense.currency}
                      </Typography.Text>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="readonly-empty">暂无分摊</div>
              )}
            </div>

            <div className="stack-tight">
              <Typography.Title level={5} style={{ margin: 0 }}>
                公摊
              </Typography.Title>
              {commonShares.length > 0 ? (
                <div className="stack">
                  {commonShares.map((commonShare, index) => (
                    <div key={`common-${index}-${commonShare.amount_cents}`} className="weights-box compact-box">
                      <div className="common-share-card-header">
                        <Typography.Text strong>{`公摊 ${index + 1}`}</Typography.Text>
                        <Typography.Text strong>
                          {formatCents(commonShare.amount_cents)} {expense.currency}
                        </Typography.Text>
                      </div>
                      {commonShare.participants.length > 0 ? (
                        <div className="stack-tight">
                          {commonShare.participants.map((participant) => (
                            <div key={`${index}-${participant.member_id}`} className="readonly-row">
                              <Typography.Text>
                                {memberNameMap.get(participant.member_id) ?? `成员 ${participant.member_id}`}
                              </Typography.Text>
                              <Typography.Text strong>{`权重 ${participant.weight}`}</Typography.Text>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="readonly-empty">未选择参与成员</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="readonly-empty">暂无公摊</div>
              )}
            </div>
          </div>

          <div className="summary-section">
            <div className="summary-bar">
              <div>
                <Typography.Text type="secondary">账单总额</Typography.Text>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {formatCents(expense.total_amount_cents)} {expense.currency}
                </Typography.Title>
              </div>
              <div className="detail-list detail-list-inline">
                {expense.shares.map((share) => (
                  <span key={share.id} className="detail-pill">
                    {memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`}
                    <strong>{formatCents(share.amount_cents)}</strong>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="stack-tight">
            <Typography.Title level={5} style={{ margin: 0 }}>
              票据
            </Typography.Title>
            {attachmentsQuery.isError ? (
              <div className="readonly-empty">票据信息加载失败</div>
            ) : attachmentsQuery.isLoading ? (
              <div className="readonly-empty">正在加载票据信息...</div>
            ) : expenseAttachments.length > 0 ? (
              <div className="readonly-list">
                {expenseAttachments.map((attachment) => (
                  <div key={attachment.id} className="readonly-row">
                    <div className="stack-tight">
                      <Typography.Text strong>{attachment.file_name}</Typography.Text>
                      <Typography.Text type="secondary">{attachment.mime_type}</Typography.Text>
                    </div>
                    <Button href={buildAttachmentFileUrl(ledgerId, attachment.id)} target="_blank">
                      查看票据
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="readonly-empty">未绑定票据</div>
            )}
          </div>

          <Space className="modal-actions modal-actions-left">
            <Button type="primary" onClick={onClose}>
              确定
            </Button>
          </Space>
        </div>
      ) : null}
    </Modal>
  );
}
