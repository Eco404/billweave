import { Result } from 'antd';
import { Navigate, Route, Routes } from 'react-router-dom';

import { MobileShell } from '../mobile/layout/MobileShell';
import { MobileAccountSettingsPage } from '../mobile/pages/MobileAccountSettingsPage';
import { MobileDeleteExpensePage } from '../mobile/pages/MobileDeleteExpensePage';
import { MobileDeleteLedgerPage } from '../mobile/pages/MobileDeleteLedgerPage';
import { MobileExpenseDetailPage } from '../mobile/pages/MobileExpenseDetailPage';
import { MobileExpenseFormPage } from '../mobile/pages/MobileExpenseFormPage';
import { MobileGroupFormPage } from '../mobile/pages/MobileGroupFormPage';
import { MobileGroupMemberFormPage } from '../mobile/pages/MobileGroupMemberFormPage';
import { MobileGroupsPage } from '../mobile/pages/MobileGroupsPage';
import { MobileLedgerFormPage } from '../mobile/pages/MobileLedgerFormPage';
import { MobileLedgersPage } from '../mobile/pages/MobileLedgersPage';
import { MobileLedgerViewPage } from '../mobile/pages/MobileLedgerViewPage';
import { MobileMemberFormPage } from '../mobile/pages/MobileMemberFormPage';
import { MobileSettlementBatchDetailPage } from '../mobile/pages/MobileSettlementBatchDetailPage';
import { MobileSettlementPreviewPage } from '../mobile/pages/MobileSettlementPreviewPage';
import { MobileUserFormPage } from '../mobile/pages/MobileUserFormPage';
import { MobileUsersPage } from '../mobile/pages/MobileUsersPage';
import { SessionBootstrap } from './SessionBootstrap';

export default function MobileApp() {
  return (
    <SessionBootstrap>
      {({ user, onLogout }) => (
        <Routes>
          <Route path="/" element={<Navigate to="/mobile" replace />} />
          <Route path="/mobile" element={<MobileShell user={user} onLogout={onLogout} />}>
            <Route index element={<Navigate to="/mobile/ledgers" replace />} />
            <Route path="ledgers" element={<MobileLedgersPage user={user} />} />
            <Route path="settings" element={<MobileAccountSettingsPage user={user} />} />
            <Route path="ledgers/new" element={<MobileLedgerFormPage currentUserId={user.id} />} />
            <Route path="ledgers/:ledgerId" element={<MobileLedgerViewPage />} />
            <Route
              path="ledgers/:ledgerId/edit"
              element={<MobileLedgerFormPage currentUserId={user.id} mode="settings" />}
            />
            <Route
              path="ledgers/:ledgerId/manage"
              element={<MobileLedgerFormPage currentUserId={user.id} mode="manage" />}
            />
            <Route path="ledgers/:ledgerId/delete" element={<MobileDeleteLedgerPage />} />
            <Route path="ledgers/:ledgerId/members/new" element={<MobileMemberFormPage />} />
            <Route path="ledgers/:ledgerId/members/:memberId/edit" element={<MobileMemberFormPage />} />
            <Route path="ledgers/:ledgerId/settlements/preview" element={<MobileSettlementPreviewPage />} />
            <Route path="ledgers/:ledgerId/settlement-batches/:batchId" element={<MobileSettlementBatchDetailPage />} />
            <Route path="ledgers/:ledgerId/expenses/new" element={<MobileExpenseFormPage />} />
            <Route path="ledgers/:ledgerId/expenses/:expenseId" element={<MobileExpenseDetailPage />} />
            <Route path="ledgers/:ledgerId/expenses/:expenseId/edit" element={<MobileExpenseFormPage />} />
            <Route path="ledgers/:ledgerId/expenses/:expenseId/delete" element={<MobileDeleteExpensePage />} />
            <Route path="users" element={<MobileUsersPage user={user} />} />
            <Route path="users/new" element={<MobileUserFormPage user={user} />} />
            <Route path="users/:userId/edit" element={<MobileUserFormPage user={user} />} />
            <Route path="groups" element={<MobileGroupsPage user={user} />} />
            <Route path="groups/new" element={<MobileGroupFormPage user={user} />} />
            <Route path="groups/members/new" element={<MobileGroupMemberFormPage user={user} />} />
          </Route>
          <Route path="/m" element={<Navigate to="/mobile" replace />} />
          <Route path="/m/*" element={<Navigate to="/mobile" replace />} />
          <Route path="*" element={<Result status="404" title="页面不存在" />} />
        </Routes>
      )}
    </SessionBootstrap>
  );
}
