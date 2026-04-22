import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Space, Typography } from 'antd';

import { api } from '../api/client';
import { formatCents, formatDateTime, formatMemberFallback, formatPayerMode } from '../app/format';
import type { Attachment, Expense, ExpensePayer, LedgerMember } from '../api/types';
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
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
      title={t('ui.expense_detail.title')}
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
              <Typography.Text type="secondary">{t('ui.common.datetime')}</Typography.Text>
              <Typography.Text strong>{formatDateTime(expense.expense_date)}</Typography.Text>
            </div>
            <div className="readonly-field">
              <Typography.Text type="secondary">{t('ui.common.currency')}</Typography.Text>
              <Typography.Text strong>{expense.currency}</Typography.Text>
            </div>
            <div className="readonly-field">
              <Typography.Text type="secondary">{t('ui.expense_detail.payer_mode_label')}</Typography.Text>
              <Typography.Text strong>{formatPayerMode(expense.payer_mode)}</Typography.Text>
            </div>
          </div>

          <div className="stack-tight">
            <div className="workspace-header">
              <Typography.Title level={5} style={{ margin: 0 }}>
                {t('ui.expense_detail.payment_info')}
              </Typography.Title>
            </div>

            {expense.payer_mode === 'multi' ? (
              <div className="payer-grid">
                {displayPayers.map((payer, index) => (
                  <div key={`${payer.member_id}-${index}`} className="payer-card">
                    <div className="payer-card-header">
                      <Typography.Text strong>{t('ui.expense_detail.payer_index', { index: index + 1 })}</Typography.Text>
                    </div>
                    <div className="payer-card-fields">
                      <div className="readonly-field">
                        <Typography.Text type="secondary">{t('ui.common.member')}</Typography.Text>
                        <Typography.Text strong>
                          {memberNameMap.get(payer.member_id) ?? formatMemberFallback(payer.member_id)}
                        </Typography.Text>
                      </div>
                      <div className="readonly-field">
                        <Typography.Text type="secondary">{t('ui.common.amount')}</Typography.Text>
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
                  <Typography.Text type="secondary">{t('ui.common.payer')}</Typography.Text>
                  <Typography.Text strong>
                    {memberNameMap.get(displayPayers[0]?.member_id ?? expense.payer_member_id) ??
                      formatMemberFallback(displayPayers[0]?.member_id ?? expense.payer_member_id)}
                  </Typography.Text>
                </div>
                <div className="readonly-row">
                  <Typography.Text type="secondary">{t('ui.common.amount')}</Typography.Text>
                  <Typography.Text strong>
                    {formatCents(displayPayers[0]?.amount_cents ?? expense.total_amount_cents)} {expense.currency}
                  </Typography.Text>
                </div>
              </div>
            )}
          </div>

          <div className="stack-tight">
            <Typography.Title level={5} style={{ margin: 0 }}>
              {t('ui.common.note')}
            </Typography.Title>
            <div className="readonly-field">
              {expense.note ? (
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {expense.note}
                </Typography.Paragraph>
              ) : (
                <Typography.Text type="secondary">{t('ui.expense_detail.no_note')}</Typography.Text>
              )}
            </div>
          </div>

          <div className="grid-two">
            <div className="stack-tight">
              <Typography.Title level={5} style={{ margin: 0 }}>
                {t('ui.expense_detail.direct_shares')}
              </Typography.Title>
              {directShares.length > 0 ? (
                <div className="readonly-list">
                  {directShares.map((share) => (
                    <div key={`direct-${share.member_id}-${share.amount_cents}`} className="readonly-row">
                      <Typography.Text>{memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)}</Typography.Text>
                      <Typography.Text strong>
                        {formatCents(share.amount_cents)} {expense.currency}
                      </Typography.Text>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="readonly-empty">{t('ui.expense_detail.no_direct_shares')}</div>
              )}
            </div>

            <div className="stack-tight">
              <Typography.Title level={5} style={{ margin: 0 }}>
                {t('ui.expense_detail.common_shares')}
              </Typography.Title>
              {commonShares.length > 0 ? (
                <div className="stack">
                  {commonShares.map((commonShare, index) => (
                    <div key={`common-${index}-${commonShare.amount_cents}`} className="weights-box compact-box">
                      <div className="common-share-card-header">
                        <Typography.Text strong>{t('ui.expense_detail.common_share_index', { index: index + 1 })}</Typography.Text>
                        <Typography.Text strong>
                          {formatCents(commonShare.amount_cents)} {expense.currency}
                        </Typography.Text>
                      </div>
                      {commonShare.participants.length > 0 ? (
                        <div className="stack-tight">
                          {commonShare.participants.map((participant) => (
                            <div key={`${index}-${participant.member_id}`} className="readonly-row">
                              <Typography.Text>
                                {memberNameMap.get(participant.member_id) ?? formatMemberFallback(participant.member_id)}
                              </Typography.Text>
                              <Typography.Text strong>{t('ui.expense_detail.weight', { weight: participant.weight })}</Typography.Text>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="readonly-empty">{t('ui.expense_detail.no_common_participants')}</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="readonly-empty">{t('ui.expense_detail.no_common_shares')}</div>
              )}
            </div>
          </div>

          <div className="summary-section">
            <div className="summary-bar">
              <div>
                <Typography.Text type="secondary">{t('ui.expense_detail.total_amount')}</Typography.Text>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {formatCents(expense.total_amount_cents)} {expense.currency}
                </Typography.Title>
              </div>
              <div className="detail-list detail-list-inline">
                {expense.shares.map((share) => (
                  <span key={share.id} className="detail-pill">
                    {memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)}
                    <strong>{formatCents(share.amount_cents)}</strong>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="stack-tight">
            <Typography.Title level={5} style={{ margin: 0 }}>
              {t('ui.expense_detail.attachments')}
            </Typography.Title>
            {attachmentsQuery.isError ? (
              <div className="readonly-empty">{t('ui.expense_detail.attachments_load_failed')}</div>
            ) : attachmentsQuery.isLoading ? (
              <div className="readonly-empty">{t('ui.expense_detail.attachments_loading')}</div>
            ) : expenseAttachments.length > 0 ? (
              <div className="readonly-list">
                {expenseAttachments.map((attachment) => (
                  <div key={attachment.id} className="readonly-row">
                    <div className="stack-tight">
                      <Typography.Text strong>{attachment.file_name}</Typography.Text>
                      <Typography.Text type="secondary">{attachment.mime_type}</Typography.Text>
                    </div>
                    <Button href={buildAttachmentFileUrl(ledgerId, attachment.id)} target="_blank">
                      {t('ui.common.view_receipt')}
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="readonly-empty">{t('ui.expense_detail.no_receipt')}</div>
            )}
          </div>

          <Space className="modal-actions modal-actions-left">
            <Button type="primary" onClick={onClose}>
              {t('ui.common.confirm')}
            </Button>
          </Space>
        </div>
      ) : null}
    </Modal>
  );
}
