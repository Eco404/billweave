import { Result } from 'antd';
import type { Location } from 'react-router-dom';
import { Navigate, Route, Routes } from 'react-router-dom';

import type { CurrentUser } from '../../api/types';
import { MobileAccountSettingsPage } from '../pages/MobileAccountSettingsPage';
import { MobileDeleteExpensePage } from '../pages/MobileDeleteExpensePage';
import { MobileDeleteLedgerPage } from '../pages/MobileDeleteLedgerPage';
import { MobileExpenseDetailPage } from '../pages/MobileExpenseDetailPage';
import { MobileExpenseFormPage } from '../pages/MobileExpenseFormPage';
import { MobileGroupFormPage } from '../pages/MobileGroupFormPage';
import { MobileGroupMemberFormPage } from '../pages/MobileGroupMemberFormPage';
import { MobileGroupsPage } from '../pages/MobileGroupsPage';
import { MobileLedgerFormPage } from '../pages/MobileLedgerFormPage';
import { MobileLedgersPage } from '../pages/MobileLedgersPage';
import { MobileLedgerViewPage } from '../pages/MobileLedgerViewPage';
import { MobileMemberFormPage } from '../pages/MobileMemberFormPage';
import { MobileParsedReceiptViewPage } from '../pages/MobileParsedReceiptViewPage';
import { MobileReceiptParsePage } from '../pages/MobileReceiptParsePage';
import { MobileSettlementBatchDetailPage } from '../pages/MobileSettlementBatchDetailPage';
import { MobileSettlementPreviewPage } from '../pages/MobileSettlementPreviewPage';
import { MobileUserFormPage } from '../pages/MobileUserFormPage';
import { MobileUsersPage } from '../pages/MobileUsersPage';

interface MobileShellRoutesProps {
  location: Location;
  user: CurrentUser;
}

export function MobileShellRoutes({ location, user }: MobileShellRoutesProps) {
  return (
    <Routes location={location}>
      <Route path="/" element={<Navigate to="/mobile/ledgers" replace />} />
      <Route path="/mobile" element={<Navigate to="/mobile/ledgers" replace />} />
      <Route path="ledgers" element={<MobileLedgersPage user={user} />} />
      <Route path="settings" element={<MobileAccountSettingsPage user={user} />} />
      <Route path="ledgers/new" element={<MobileLedgerFormPage currentUserId={user.id} />} />
      <Route path="ledgers/:ledgerId" element={<MobileLedgerViewPage />} />
      <Route path="ledgers/:ledgerId/edit" element={<MobileLedgerFormPage currentUserId={user.id} mode="settings" />} />
      <Route path="ledgers/:ledgerId/manage" element={<MobileLedgerFormPage currentUserId={user.id} mode="manage" />} />
      <Route path="ledgers/:ledgerId/delete" element={<MobileDeleteLedgerPage />} />
      <Route path="ledgers/:ledgerId/members/new" element={<MobileMemberFormPage />} />
      <Route path="ledgers/:ledgerId/members/:memberId/edit" element={<MobileMemberFormPage />} />
      <Route path="ledgers/:ledgerId/settlements/preview" element={<MobileSettlementPreviewPage />} />
      <Route path="ledgers/:ledgerId/settlement-batches/:batchId" element={<MobileSettlementBatchDetailPage />} />
      <Route path="ledgers/:ledgerId/expenses/new" element={<MobileExpenseFormPage />} />
      <Route path="ledgers/:ledgerId/expenses/:expenseId" element={<MobileExpenseDetailPage />} />
      <Route path="ledgers/:ledgerId/expenses/:expenseId/edit" element={<MobileExpenseFormPage />} />
      <Route path="ledgers/:ledgerId/expenses/:expenseId/delete" element={<MobileDeleteExpensePage />} />
      <Route path="ledgers/:ledgerId/attachments/:attachmentId/parse" element={<MobileReceiptParsePage />} />
      <Route path="ledgers/:ledgerId/attachments/:attachmentId/parsed" element={<MobileParsedReceiptViewPage />} />
      <Route path="users" element={<MobileUsersPage user={user} />} />
      <Route path="users/new" element={<MobileUserFormPage user={user} />} />
      <Route path="users/:userId/edit" element={<MobileUserFormPage user={user} />} />
      <Route path="groups" element={<MobileGroupsPage user={user} />} />
      <Route path="groups/new" element={<MobileGroupFormPage user={user} />} />
      <Route path="groups/members/new" element={<MobileGroupMemberFormPage user={user} />} />
      <Route path="*" element={<Result status="404" title="页面不存在" />} />
    </Routes>
  );
}
