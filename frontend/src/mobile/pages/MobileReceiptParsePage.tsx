import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Attachment, LedgerMember, ReceiptJob } from '../../api/types';
import type { DraftCommonShare, DraftDirectShare } from '../../app/allocations';
import { ReceiptParseAssistantContent } from '../../components/ReceiptParseAssistant';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';
import { useMobileBack } from '../navigation';
import {
  readMobileReceiptParseSession,
  writeMobileReceiptParseSession,
  type MobileReceiptParseSession,
} from '../receiptParseSession';

function readSearchParamNumber(params: URLSearchParams, key: string) {
  const value = Number(params.get(key) ?? '');
  return Number.isFinite(value) && value > 0 ? value : null;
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

export function MobileReceiptParsePage() {
  const { t } = useI18n();
  const { ledgerId, attachmentId } = useParams();
  const [searchParams] = useSearchParams();
  const goBack = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers');

  const attachmentIdNumber = Number(attachmentId);
  const sessionKey = searchParams.get('session_key');
  const receiptJobId = readSearchParamNumber(searchParams, 'receipt_job_id');
  const [completeAction, setCompleteAction] = useState<(() => Promise<void>) | null>(null);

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

  const membersQuery = useQuery({
    queryKey: ['members', ledgerId],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`),
    enabled: Boolean(ledgerId),
  });

  const attachment = useMemo(
    () => (attachmentsQuery.data ?? []).find((item) => item.id === attachmentIdNumber) ?? null,
    [attachmentIdNumber, attachmentsQuery.data],
  );
  const receiptJob = useMemo(
    () => findReceiptJob(receiptJobsQuery.data ?? [], attachmentIdNumber, receiptJobId),
    [attachmentIdNumber, receiptJobId, receiptJobsQuery.data],
  );
  const [parseSession, setParseSession] = useState<MobileReceiptParseSession | null>(() =>
    readMobileReceiptParseSession(sessionKey),
  );
  const handleCompleteActionChange = useCallback((action: (() => Promise<void>) | null) => {
    setCompleteAction(() => action);
  }, []);

  useEffect(() => {
    setParseSession(readMobileReceiptParseSession(sessionKey));
  }, [sessionKey]);

  const handleUpdate = (update: {
    directShares?: DraftDirectShare[];
    commonShares?: DraftCommonShare[];
    receiptJob?: ReceiptJob | null;
  }) => {
    if (!sessionKey || !attachment) {
      return;
    }

    const current = parseSession ?? readMobileReceiptParseSession(sessionKey);
    const nextSession: MobileReceiptParseSession = {
      attachment_id: attachment.id,
      receipt_parse_job_id:
        update.receiptJob?.status === 'done'
          ? update.receiptJob.id
          : (current?.receipt_parse_job_id ?? receiptJob?.id ?? null),
      direct_shares: update.directShares ?? current?.direct_shares ?? parseSession?.direct_shares ?? [],
      common_shares: update.commonShares ?? current?.common_shares ?? parseSession?.common_shares ?? [],
      updated_at: Date.now(),
    };
    setParseSession(nextSession);
    writeMobileReceiptParseSession(sessionKey, nextSession);
  };

  return (
    <MobilePage
      title={t('ui.receipt.parse_title')}
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        <Button
          type="primary"
          block
          onClick={() => {
            if (completeAction) {
              void completeAction();
              return;
            }
            goBack();
          }}
        >
          {t('ui.common.complete')}
        </Button>
      }
    >
      {attachmentsQuery.isLoading || receiptJobsQuery.isLoading || membersQuery.isLoading ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_receipt_parse.loading')}</Typography.Text>
        </div>
      ) : !attachment ? (
        <div className="mobile-surface-card mobile-panel">
          <Empty description={t('ui.mobile_receipt_parse.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </div>
      ) : (
        <ReceiptParseAssistantContent
          mode="mobile"
          open
          hideFooter
          ledgerId={ledgerId ?? ''}
          attachment={attachment}
          receiptJob={receiptJob}
          members={membersQuery.data ?? []}
          directShares={parseSession?.direct_shares ?? []}
          commonShares={parseSession?.common_shares ?? []}
          onUpdate={handleUpdate}
          onCompleteActionChange={handleCompleteActionChange}
          onClose={goBack}
        />
      )}
    </MobilePage>
  );
}
