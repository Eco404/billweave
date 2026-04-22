import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense } from '../../api/types';
import { formatCents, formatDateTime } from '../../app/format';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

export function MobileDeleteExpensePage() {
  const { t } = useI18n();
  const { ledgerId, expenseId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();

  const expenseQuery = useQuery({
    queryKey: ['expense', ledgerId, expenseId],
    queryFn: () => api.get<Expense>(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    enabled: Boolean(ledgerId && expenseId),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    onSuccess: async () => {
      message.success(t('message.expense.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      navigate(`/mobile/ledgers/${ledgerId}`, { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledger_view.delete_failed'));
    },
  });

  const expense = expenseQuery.data ?? null;

  return (
    <MobilePage
      title={t('ui.mobile_delete_expense.title')}
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        <Button type="primary" danger block loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate()}>
          {t('ui.ledgers.delete_confirm_action')}
        </Button>
      }
    >
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel">
          <div className="mobile-warning-block">
            <div className="mobile-card-title">{t('ui.mobile_delete_expense.warning_title')}</div>
            <Typography.Text type="secondary">{t('ui.mobile_delete_expense.warning_description')}</Typography.Text>
          </div>
        </section>

        {expense ? (
          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-kv-list">
              <div className="mobile-kv-row">
                <div>
                  <div className="mobile-kv-title">{t('ui.common.datetime')}</div>
                  <div className="mobile-kv-caption">{formatDateTime(expense.expense_date)}</div>
                </div>
                <div className="mobile-kv-value">
                  {formatCents(expense.total_amount_cents)} {expense.currency}
                </div>
              </div>
              <div className="mobile-kv-row">
                <div className="mobile-kv-title">{t('ui.common.note')}</div>
                <div className="mobile-kv-caption">{expense.note || t('ui.mobile_delete_expense.no_note')}</div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </MobilePage>
  );
}
