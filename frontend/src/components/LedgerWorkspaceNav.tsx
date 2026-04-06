import { Button, Space } from 'antd';
import { Link } from 'react-router-dom';

interface LedgerWorkspaceNavProps {
  ledgerId: string;
  activeKey: 'view' | 'entry' | 'manage';
  onEdit: () => void;
  canEditLedger: boolean;
  canEnterEntry: boolean;
}

export function LedgerWorkspaceNav({
  ledgerId,
  activeKey,
  onEdit,
  canEditLedger,
}: LedgerWorkspaceNavProps) {
  return (
    <Space wrap className="workspace-actions">
      <Link to={`/ledgers/${ledgerId}/view`}>
        <Button type={activeKey === 'view' || activeKey === 'entry' ? 'primary' : 'default'}>账单</Button>
      </Link>
      <Link to={`/ledgers/${ledgerId}/manage`}>
        <Button type={activeKey === 'manage' ? 'primary' : 'default'}>管理</Button>
      </Link>
      <Button onClick={onEdit} disabled={!canEditLedger}>
        设置
      </Button>
    </Space>
  );
}
