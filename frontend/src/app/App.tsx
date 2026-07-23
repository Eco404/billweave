import { Result } from 'antd';
import { Navigate, Route, Routes } from 'react-router-dom';

import { useI18n } from '../i18n';
import { AppShell } from '../layouts/AppShell';
import { AccountSettingsPage } from '../pages/AccountSettingsPage';
import { GroupsPage } from '../pages/GroupsPage';
import { LedgerManagePage } from '../pages/LedgerManagePage';
import { LedgersPage } from '../pages/LedgersPage';
import { LedgerViewPage } from '../pages/LedgerViewPage';
import { ModelProvidersPage } from '../pages/ModelProvidersPage';
import { PluginWebUIPage } from '../pages/PluginWebUIPage';
import { UsersPage } from '../pages/UsersPage';
import { SystemSettingsPage } from '../pages/SystemSettingsPage';
import { SessionBootstrap } from './SessionBootstrap';

export default function App() {
  const { t } = useI18n();

  return (
    <SessionBootstrap>
      {({ user, onLogout }) => (
        <Routes>
          <Route element={<AppShell user={user} onLogout={onLogout} />}>
            <Route path="/" element={<Navigate to="/ledgers" replace />} />
            <Route path="/ledgers" element={<LedgersPage user={user} />} />
            <Route path="/ledgers/:ledgerId" element={<Navigate to="view" replace />} />
            <Route path="/ledgers/:ledgerId/view" element={<LedgerViewPage mode="view" currentUserId={user.id} />} />
            <Route path="/ledgers/:ledgerId/entry" element={<LedgerViewPage mode="entry" currentUserId={user.id} />} />
            <Route path="/ledgers/:ledgerId/manage" element={<LedgerManagePage currentUserId={user.id} />} />
            <Route path="/settings" element={<AccountSettingsPage user={user} />} />
            <Route path="/models" element={<ModelProvidersPage />} />
            <Route path="/users" element={<UsersPage user={user} />} />
            <Route path="/groups" element={<GroupsPage user={user} />} />
            <Route path="/system" element={<SystemSettingsPage user={user} />} />
            <Route path="/system/plugins/:pluginId" element={<PluginWebUIPage />} />
            <Route path="*" element={<Result status="404" title={t('ui.app.not_found')} />} />
          </Route>
        </Routes>
      )}
    </SessionBootstrap>
  );
}
