import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Space, Tag, Typography } from 'antd';
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Attachment, Expense, LedgerMember, ParsedReceiptItem, ReceiptJob } from '../../api/types';
import { buildReceiptItemAssignmentMap } from '../../app/receiptAssignments';
import { formatCents } from '../../app/format';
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
  const rawTextPreview = buildRawTextPreview(item);

  return (
    <div className="receipt-parse-assistant__item readonly">
      <div className="mobile-parse-item-header">
        <div className="mobile-parse-item-name">{item.name}</div>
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
      title="查看票据解析"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
    >
      {isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载票据解析...</Typography.Text>
        </MobilePanelCard>
      ) : !attachment ? (
        <MobilePanelCard>
          <Empty description="票据不存在" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <div className="mobile-stack">
          <MobilePanelCard compact>
            <div className="mobile-kv-row">
              <Typography.Text strong className="mobile-file-name" title={attachment.file_name}>
                {parsedResult?.merchant_candidate || attachment.file_name}
              </Typography.Text>
              <Button href={buildAttachmentFileUrl(String(ledgerId), attachment.id)} target="_blank">
                查看票据
              </Button>
            </div>
            <div className="mobile-inline-tags">
              {parsedResult?.date_candidate ? <Tag>{parsedResult.date_candidate}</Tag> : null}
              {parsedResult?.total_amount_candidate != null ? (
                <Tag color="blue">{`总额候选 ${parsedResult.total_amount_candidate.toFixed(2)}`}</Tag>
              ) : null}
            </div>
            {parsedResult?.warnings?.length ? (
              <Typography.Text type="warning">{parsedResult.warnings.join(' ')}</Typography.Text>
            ) : null}
          </MobilePanelCard>

          <MobilePanelCard>
            <MobileCardTitle>解析项目</MobileCardTitle>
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
              <Typography.Text type="secondary">这张票据暂无可查看的解析结果。</Typography.Text>
            )}
          </MobilePanelCard>
        </div>
      )}
    </MobilePage>
  );
}
