import { useState } from 'react';
import { Button, Modal, Table, Typography } from 'antd';

import type { Expense, LedgerMember } from '../api/types';
import { ExpenseDetailModal } from './ExpenseDetailModal';
import { formatCents, formatDateTime, formatMemberFallback } from '../app/format';
import { useI18n } from '../i18n';

interface RelatedExpensesModalProps {
  open: boolean;
  ledgerId: string;
  memberName: string;
  expenses: Expense[];
  members: LedgerMember[];
  onClose: () => void;
}

function payerText(expense: Expense, memberNameMap: Map<number, string>) {
  if (expense.payers.length === 0) {
    return memberNameMap.get(expense.payer_member_id) ?? formatMemberFallback(expense.payer_member_id);
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? formatMemberFallback(payer.member_id)} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

function detailText(expense: Expense, memberNameMap: Map<number, string>) {
  return expense.shares
    .map((share) => `${memberNameMap.get(share.member_id) ?? formatMemberFallback(share.member_id)} ${formatCents(share.amount_cents)}`)
    .join(' / ');
}

export function RelatedExpensesModal({
  open,
  ledgerId,
  memberName,
  expenses,
  members,
  onClose,
}: RelatedExpensesModalProps) {
  const { t } = useI18n();
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);
  const memberNameMap = new Map(members.map((member) => [member.id, member.name]));

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        footer={null}
        width={980}
        destroyOnHidden
        wrapClassName="billweave-modal"
        title={
          <div>
            <div>{t('ui.related_expenses.title')}</div>
            <Typography.Text type="secondary">{memberName}</Typography.Text>
          </div>
        }
      >
        <Table<Expense>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={expenses}
          locale={{ emptyText: t('ui.related_expenses.empty') }}
          columns={[
            {
              title: t('ui.common.amount'),
              render: (_, record) => `${formatCents(record.total_amount_cents)} ${record.currency}`,
            },
            {
              title: t('ui.common.date'),
              render: (_, record) => formatDateTime(record.expense_date),
            },
            {
              title: t('ui.common.payer'),
              render: (_, record) => payerText(record, memberNameMap),
            },
            {
              title: t('ui.common.details'),
              render: (_, record) => detailText(record, memberNameMap),
            },
            {
              title: t('ui.common.note'),
              render: (_, record) => record.note || t('ui.common.none'),
            },
            {
              title: t('ui.common.actions'),
              render: (_, record) => (
                <Button type="link" onClick={() => setDetailExpense(record)}>
                  {t('ui.common.details')}
                </Button>
              ),
            },
          ]}
        />
      </Modal>

      <ExpenseDetailModal
        open={Boolean(detailExpense)}
        ledgerId={ledgerId}
        expense={detailExpense}
        members={members}
        onClose={() => setDetailExpense(null)}
      />
    </>
  );
}
