import { Button, Space } from 'antd';
import { Link } from 'react-router-dom';

import { useI18n } from '../i18n';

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
  canEnterEntry,
}: LedgerWorkspaceNavProps) {
  const { t } = useI18n();

  return (
    <Space wrap className="workspace-actions">
      <Link to={`/ledgers/${ledgerId}/view`}>
        <Button type={activeKey === 'view' || activeKey === 'entry' ? 'primary' : 'default'}>
          {canEnterEntry ? t('ui.shell.ledger') : t('ui.common.view')}
        </Button>
      </Link>
      <Link to={`/ledgers/${ledgerId}/manage`}>
        <Button type={activeKey === 'manage' ? 'primary' : 'default'}>{t('ui.common.manage')}</Button>
      </Link>
      {canEditLedger ? <Button onClick={onEdit}>{t('ui.common.settings')}</Button> : null}
    </Space>
  );
}
