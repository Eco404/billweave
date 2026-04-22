import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Ledger } from '../../api/types';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

export function MobileDeleteLedgerPage() {
  const { t } = useI18n();
  const { ledgerId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [confirmName, setConfirmName] = useState('');

  const ledgerQuery = useQuery({
    queryKey: ['ledger', ledgerId],
    queryFn: () => api.get<Ledger>(`/ledgers/${ledgerId}`),
    enabled: Boolean(ledgerId),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/ledgers/${ledgerId}`),
    onSuccess: async () => {
      message.success(t('ui.ledgers.delete_success'));
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
      navigate('/mobile/ledgers', { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledgers.delete_failed'));
    },
  });

  const ledger = ledgerQuery.data ?? null;
  const canDelete = ledger ? confirmName.trim() === ledger.name : false;

  return (
    <MobilePage
      title={t('ui.ledgers.delete_title')}
      leftMode="back"
      backFallback="/mobile/ledgers"
      stickyFooter={
        <Button
          type="primary"
          danger
          block
          disabled={!canDelete}
          loading={deleteMutation.isPending}
          onClick={() => deleteMutation.mutate()}
        >
          {t('ui.ledgers.delete_confirm_action')}
        </Button>
      }
    >
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel">
          <div className="mobile-warning-block">
            <div className="mobile-card-title">{t('ui.mobile_delete_ledger.warning_title')}</div>
            <Typography.Text type="secondary">{t('ui.ledgers.delete_warning')}</Typography.Text>
          </div>
        </section>

        {ledger ? (
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <Typography.Text type="secondary">{t('ui.mobile_delete_ledger.confirm_hint')}</Typography.Text>
            <Typography.Text strong>{ledger.name}</Typography.Text>
            <Input
              size="large"
              placeholder={t('ui.mobile_delete_ledger.input_placeholder')}
              value={confirmName}
              onChange={(event) => setConfirmName(event.target.value)}
            />
          </section>
        ) : null}
      </div>
    </MobilePage>
  );
}
