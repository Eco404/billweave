import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { Ledger } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

export function MobileDeleteLedgerPage() {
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
    mutationFn: () => api.delete<{ message: string }>(`/ledgers/${ledgerId}`),
    onSuccess: async () => {
      message.success('账本已删除');
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
      navigate('/mobile/ledgers', { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除账本失败');
    },
  });

  const ledger = ledgerQuery.data ?? null;
  const canDelete = ledger ? confirmName.trim() === ledger.name : false;

  return (
    <MobilePage
      title="删除账本"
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
          确认删除
        </Button>
      }
    >
      <div className="mobile-stack">
        <section className="mobile-surface-card mobile-panel">
          <div className="mobile-warning-block">
            <div className="mobile-card-title">删除后无法恢复</div>
            <Typography.Text type="secondary">
              删除账本会连同账单、成员、结算历史和所有已存储票据一起清理。
            </Typography.Text>
          </div>
        </section>

        {ledger ? (
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <Typography.Text type="secondary">请输入账本名称后再确认删除</Typography.Text>
            <Typography.Text strong>{ledger.name}</Typography.Text>
            <Input
              size="large"
              placeholder="输入账本名称"
              value={confirmName}
              onChange={(event) => setConfirmName(event.target.value)}
            />
          </section>
        ) : null}
      </div>
    </MobilePage>
  );
}
