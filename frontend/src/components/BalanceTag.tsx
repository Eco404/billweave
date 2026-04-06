import { Tag } from 'antd';

import { formatCents } from '../app/format';

interface BalanceTagProps {
  balanceCents: number;
}

export function BalanceTag({ balanceCents }: BalanceTagProps) {
  return <Tag color={balanceCents >= 0 ? 'green' : 'volcano'}>{formatCents(balanceCents)}</Tag>;
}
