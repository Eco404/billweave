import { useState } from 'react';
import { Button, Modal, Table, Typography } from 'antd';

import type { Expense, LedgerMember } from '../api/types';
import { formatCents, formatDateTime } from '../app/format';
import { ExpenseDetailModal } from './ExpenseDetailModal';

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
    return memberNameMap.get(expense.payer_member_id) ?? `成员 ${expense.payer_member_id}`;
  }

  return expense.payers
    .map((payer) => `${memberNameMap.get(payer.member_id) ?? `成员 ${payer.member_id}`} ${formatCents(payer.amount_cents)}`)
    .join(' / ');
}

function detailText(expense: Expense, memberNameMap: Map<number, string>) {
  return expense.shares
    .map((share) => `${memberNameMap.get(share.member_id) ?? `成员 ${share.member_id}`} ${formatCents(share.amount_cents)}`)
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
            <div>相关账单</div>
            <Typography.Text type="secondary">{memberName}</Typography.Text>
          </div>
        }
      >
        <Table<Expense>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={expenses}
          locale={{ emptyText: '当前没有相关账单' }}
          columns={[
            {
              title: '金额',
              render: (_, record) => `${formatCents(record.total_amount_cents)} ${record.currency}`,
            },
            {
              title: '日期',
              render: (_, record) => formatDateTime(record.expense_date),
            },
            {
              title: '付款人',
              render: (_, record) => payerText(record, memberNameMap),
            },
            {
              title: '明细',
              render: (_, record) => detailText(record, memberNameMap),
            },
            {
              title: '备注',
              render: (_, record) => record.note || '-',
            },
            {
              title: '操作',
              render: (_, record) => (
                <Button type="link" onClick={() => setDetailExpense(record)}>
                  明细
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
