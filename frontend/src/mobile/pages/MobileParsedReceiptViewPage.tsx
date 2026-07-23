import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Space, Tag, Typography } from 'antd';
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Attachment, Expense, LedgerMember, ParsedReceiptItem, ReceiptJob } from '../../api/types';
import { buildReceiptItemAssignmentMap } from '../../app/receiptAssignments';
import { formatCents } from '../../app/format';
import { useI18n } from '../../i18n';
import { MobileCardTitle, MobilePanelCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';
import { buildRawTextPreview, getReceiptSearchQuery, normalizeParsedResult } from '../receiptParse';

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

function findReceiptJob(receiptJobs: ReceiptJob[], attachmentId: number, receiptJobId?: number | null) {
  if (receiptJobId) {
    const matched = receiptJobs.find((job) => job.id === receiptJobId && job.attachment_id === attachmentId);
    if (matched) {
      return matched;
    }
  }

  return [...receiptJobs]
    .filter((job) => job.attachment_id === attachmentId)
    .sort((left, right) => right.id - left.id)[0] ?? null;
}

function ParsedReceiptItemCard({
  item,
  assignmentLabels,
}: {
  item: ParsedReceiptItem;
  assignmentLabels: string[];
}) {
  const { t } = useI18n();
  const rawTextPreview = buildRawTextPreview(item);

  return (
    <div className="receipt-parse-assistant__item readonly">
      <div className="mobile-parse-item-header">
        <div className="mobile-parse-item-name-wrap">
          <div className="mobile-parse-item-name">{item.name}</div>
          {item.inferred_name ? <Typography.Text type="secondary" className="receipt-parse-assistant__inferred-name">{item.inferred_name}</Typography.Text> : null}
        </div>
        <div className="mobile-parse-item-amount">{formatCents(item.amount_cents)}</div>
      </div>
      <div className="receipt-parse-assistant__item-actions">
        <Space size={6} wrap>
          <Tag>{item.kind}</Tag>
          {assignmentLabels.map((label) => (
            <Tag key={`${item.item_id}-${label}`} color="green">
              {label}
            </Tag>
          ))}
        </Space>
        <Button
          type="text"
          className="receipt-parse-assistant__item-search"
          icon={<SearchOutlined />}
          aria-label={t('ui.common.search')}
          title={t('ui.common.search')}
          onClick={() => {
            const query = getReceiptSearchQuery(item);
            window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, '_blank', 'noopener,noreferrer');
          }}
        />
      </div>
      {rawTextPreview ? <Typography.Text type="secondary">{rawTextPreview}</Typography.Text> : null}
    </div>
  );
}

export function MobileParsedReceiptViewPage() {
  const { t, translateMessage } = useI18n();
  const { ledgerId, attachmentId } = useParams();
  const attachmentIdNumber = Number(attachmentId);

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

  const expensesQuery = useQuery({
    queryKey: ['expenses', ledgerId],
    queryFn: () => api.get<Expense[]>(`/ledgers/${ledgerId}/expenses`),
    enabled: Boolean(ledgerId),
  });

  const membersQuery = useQuery({
    queryKey: ['members', ledgerId],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`),
    enabled: Boolean(ledgerId),
  });

  const attachment = useMemo(
    () => (attachmentsQuery.data ?? []).find((item) => item.id === attachmentIdNumber) ?? null,
    [attachmentIdNumber, attachmentsQuery.data],
  );
  const expense = useMemo(
    () => (expensesQuery.data ?? []).find((item) => item.attachment_id === attachmentIdNumber) ?? null,
    [attachmentIdNumber, expensesQuery.data],
  );
  const receiptJob = useMemo(
    () => findReceiptJob(receiptJobsQuery.data ?? [], attachmentIdNumber, expense?.receipt_parse_job_id),
    [attachmentIdNumber, expense?.receipt_parse_job_id, receiptJobsQuery.data],
  );
  const parsedResult = useMemo(() => normalizeParsedResult(receiptJob), [receiptJob]);
  const memberNameMap = useMemo(
    () => new Map((membersQuery.data ?? []).map((member) => [member.id, member.name])),
    [membersQuery.data],
  );
  const assignmentMap = useMemo(
    () => buildReceiptItemAssignmentMap(expense?.allocation_input, memberNameMap),
    [expense?.allocation_input, memberNameMap],
  );

  const isLoading =
    attachmentsQuery.isLoading || receiptJobsQuery.isLoading || expensesQuery.isLoading || membersQuery.isLoading;

  return (
    <MobilePage
      title={t('ui.mobile_parsed_receipt.title')}
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
    >
      {isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">{t('ui.mobile_parsed_receipt.loading')}</Typography.Text>
        </MobilePanelCard>
      ) : !attachment ? (
        <MobilePanelCard>
          <Empty description={t('ui.mobile_parsed_receipt.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <div className="mobile-stack">
          <MobilePanelCard compact>
            <div className="mobile-kv-row">
              <Typography.Text strong className="mobile-file-name" title={attachment.file_name}>
                {parsedResult?.merchant_candidate || attachment.file_name}
              </Typography.Text>
              <Button href={buildAttachmentFileUrl(String(ledgerId), attachment.id)} target="_blank">
                {t('ui.common.view_receipt')}
              </Button>
            </div>
            <div className="mobile-inline-tags">
              {parsedResult?.date_candidate ? <Tag>{parsedResult.date_candidate}</Tag> : null}
              {parsedResult?.total_amount_candidate != null ? (
                <Tag color="blue">{t('ui.receipt.total_candidate', { amount: parsedResult.total_amount_candidate.toFixed(2) })}</Tag>
              ) : null}
            </div>
            {parsedResult?.warnings?.length ? (
              <Typography.Text type="warning">
                {parsedResult.warnings.map((warning) => translateMessage(warning)).join(' ')}
              </Typography.Text>
            ) : null}
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>{t('ui.mobile_parsed_receipt.items_title')}</MobileCardTitle>
            {parsedResult?.items?.length ? (
              <div className="receipt-parse-assistant__list">
                {parsedResult.items.map((item) => (
                  <ParsedReceiptItemCard
                    key={item.item_id}
                    item={item}
                    assignmentLabels={assignmentMap.get(item.item_id) ?? []}
                  />
                ))}
              </div>
            ) : (
              <Typography.Text type="secondary">{t('ui.mobile_parsed_receipt.no_result')}</Typography.Text>
            )}
          </MobilePanelCard>
        </div>
      )}
    </MobilePage>
  );
}
