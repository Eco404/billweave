import { Button, Checkbox, Typography } from 'antd';
import type { ReactNode } from 'react';

import type { Expense, LedgerBalanceRow, SettlementTransfer } from '../../api/types';
import { formatCents, formatDateTime, formatMemberFallback } from '../../app/format';
import { useI18n } from '../../i18n';
import { BalanceTag } from '../../components/BalanceTag';
import { getExpenseDetailText, getExpensePayerText } from '../presentation';
import { MobileCardTitle, MobilePanelCard } from './MobileCard';

interface MobileExpensePreviewCardProps {
  expense: Expense;
  memberNameMap: Map<number, string>;
  action?: ReactNode;
  selected?: boolean;
  onToggleSelected?: (checked: boolean) => void;
}

export function MobileExpensePreviewCard({
  expense,
  memberNameMap,
  action,
  selected,
  onToggleSelected,
}: MobileExpensePreviewCardProps) {
  const { t } = useI18n();

  return (
    <div className="mobile-subcard mobile-preview-card">
      <div className="mobile-preview-card-header">
        <div className={onToggleSelected ? 'mobile-select-main' : 'mobile-select-content'}>
          {onToggleSelected ? (
            <Checkbox checked={selected} onChange={(event) => onToggleSelected(event.target.checked)} />
          ) : null}
          <div className="mobile-select-content">
            <div className="mobile-select-title-row">
              <strong>{formatCents(expense.total_amount_cents)}</strong>
              <Typography.Text type="secondary">{formatDateTime(expense.expense_date)}</Typography.Text>
            </div>
            <div className="mobile-select-caption">{getExpensePayerText(expense, memberNameMap)}</div>
            <div className="mobile-select-caption">{getExpenseDetailText(expense, memberNameMap) || t('ui.mobile_finance.no_shares')}</div>
            <div className="mobile-select-caption">{expense.note || t('ui.mobile_finance.no_note')}</div>
          </div>
        </div>
        {action ? <div className="mobile-preview-card-actions">{action}</div> : null}
      </div>
    </div>
  );
}

export function MobileBalancesCard({
  title,
  balances,
  onRowClick,
}: {
  title?: string;
  balances: LedgerBalanceRow[];
  onRowClick?: (balance: LedgerBalanceRow) => void;
}) {
  const { t } = useI18n();

  return (
    <MobilePanelCard>
      <MobileCardTitle>{title ?? t('ui.mobile_finance.balance_title')}</MobileCardTitle>
      <div className="mobile-kv-list">
        {balances.map((balance) => (
          <div
            key={balance.member_id}
            className={`mobile-kv-row${onRowClick ? ' mobile-kv-row-clickable' : ''}`}
            onClick={onRowClick ? () => onRowClick(balance) : undefined}
            role={onRowClick ? 'button' : undefined}
            tabIndex={onRowClick ? 0 : undefined}
            onKeyDown={
              onRowClick
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onRowClick(balance);
                    }
                  }
                : undefined
            }
          >
            <div>
              <div className="mobile-kv-title">{balance.member_name}</div>
              <div className="mobile-kv-caption">
                {t('ui.mobile_finance.balance_caption', {
                  paid: formatCents(balance.paid_total_cents),
                  owed: formatCents(balance.owed_total_cents),
                })}
              </div>
            </div>
            <BalanceTag balanceCents={balance.balance_cents} />
          </div>
        ))}
      </div>
    </MobilePanelCard>
  );
}

export function MobileTransfersCard({
  title,
  transfers,
  memberNameMap,
  emptyText,
}: {
  title?: string;
  transfers: SettlementTransfer[];
  memberNameMap: Map<number, string>;
  emptyText: string;
}) {
  const { t } = useI18n();

  return (
    <MobilePanelCard>
      <MobileCardTitle>{title ?? t('ui.mobile_finance.transfer_title')}</MobileCardTitle>
      {transfers.length > 0 ? (
        <div className="mobile-kv-list">
          {transfers.map((transfer, index) => (
            <div
              key={`${transfer.from_member_id}-${transfer.to_member_id}-${transfer.amount_cents}-${index}`}
              className="mobile-kv-row"
            >
              <div className="mobile-kv-title">
                {(memberNameMap.get(transfer.from_member_id) ?? formatMemberFallback(transfer.from_member_id)) +
                  ' -> ' +
                  (memberNameMap.get(transfer.to_member_id) ?? formatMemberFallback(transfer.to_member_id))}
              </div>
              <div className="mobile-kv-value">{formatCents(transfer.amount_cents)}</div>
            </div>
          ))}
        </div>
      ) : (
        <Typography.Text type="secondary">{emptyText}</Typography.Text>
      )}
    </MobilePanelCard>
  );
}

export function MobileDetailLink({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();

  return (
    <Button type="link" onClick={onClick}>
      {t('ui.common.details')}
    </Button>
  );
}
