import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Expense } from '../../api/types';
import { formatCents, formatDateTime } from '../../app/format';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

export function MobileDeleteExpensePage() {
  const { ledgerId, expenseId } = useParams();
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();

  const expenseQuery = useQuery({
    queryKey: ['expense', ledgerId, expenseId],
    queryFn: () => api.get<Expense>(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    enabled: Boolean(ledgerId && expenseId),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete<{ message: string }>(`/ledgers/${ledgerId}/expenses/${expenseId}`),
    onSuccess: async () => {
      message.success('账单已删除');
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['attachments', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      navigate(`/mobile/ledgers/${ledgerId}`, { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除账单失败');
    },
  });

  const expense = expenseQuery.data ?? null;

  return (
    <MobilePage
      title="删除账单"
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        <Button type="primary" danger block loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate()}>
          确认删除
        </Button>
      }
    >
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel">
          <div className="mobile-warning-block">
            <div className="mobile-card-title">删除后无法恢复</div>
            <Typography.Text type="secondary">
              删除账单时，会一并清理这笔账单绑定的票据文件。请确认这就是你要删除的记录。
            </Typography.Text>
          </div>
        </section>

        {expense ? (
          <section className="mobile-surface-card mobile-panel">
            <div className="mobile-kv-list">
              <div className="mobile-kv-row">
                <div>
                  <div className="mobile-kv-title">日期时间</div>
                  <div className="mobile-kv-caption">{formatDateTime(expense.expense_date)}</div>
                </div>
                <div className="mobile-kv-value">
                  {formatCents(expense.total_amount_cents)} {expense.currency}
                </div>
              </div>
              <div className="mobile-kv-row">
                <div className="mobile-kv-title">备注</div>
                <div className="mobile-kv-caption">{expense.note || '无备注'}</div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </MobilePage>
  );
}
