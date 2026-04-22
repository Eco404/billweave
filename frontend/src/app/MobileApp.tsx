import { Result } from 'antd';
import { Navigate, Route, Routes } from 'react-router-dom';

import { useI18n } from '../i18n';
import { MobileShell } from '../mobile/layout/MobileShell';
import { SessionBootstrap } from './SessionBootstrap';

export default function MobileApp() {
  const { t } = useI18n();

  return (
    <SessionBootstrap>
      {({ user, onLogout }) => (
        <Routes>
          <Route path="/" element={<Navigate to="/mobile/ledgers" replace />} />
          <Route path="/mobile" element={<Navigate to="/mobile/ledgers" replace />} />
          <Route path="/mobile/*" element={<MobileShell user={user} onLogout={onLogout} />} />
          <Route path="/m" element={<Navigate to="/mobile/ledgers" replace />} />
          <Route path="/m/*" element={<Navigate to="/mobile/ledgers" replace />} />
          <Route path="*" element={<Result status="404" title={t('ui.app.not_found')} />} />
        </Routes>
      )}
    </SessionBootstrap>
  );
}
