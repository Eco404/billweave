import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography } from 'antd';

import { api } from '../../api/client';
import { formatPermissionGroup } from '../../app/format';
import type { CurrentUser, User } from '../../api/types';
import { useI18n } from '../../i18n';
import { MobilePanelCard } from '../components/MobileCard';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileUsersPageProps {
  user: CurrentUser;
}

function permissionGroupColor(permissionGroup: User['permission_group']) {
  if (permissionGroup === 'admin') {
    return 'blue';
  }
  if (permissionGroup === 'superadmin') {
    return 'gold';
  }
  return 'default';
}

export function MobileUsersPage({ user }: MobileUsersPageProps) {
  const { t } = useI18n();
  const navigate = useMobileNavigate();
  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<User[]>('/users'),
    enabled: canManageUsers,
  });

  return (
    <MobilePage
      title={t('ui.shell.users')}
      leftMode="back"
      backFallback="/mobile/ledgers"
      rightActions={
        canManageUsers ? (
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<PlusOutlined />}
            onClick={() => navigate('/mobile/users/new')}
          />
        ) : null
      }
    >
      {!canManageUsers ? (
        <MobilePanelCard>
          <Alert type="error" message={t('ui.users.forbidden')} />
        </MobilePanelCard>
      ) : usersQuery.isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">{t('ui.mobile_users.loading')}</Typography.Text>
        </MobilePanelCard>
      ) : (usersQuery.data ?? []).length === 0 ? (
        <MobilePanelCard>
          <Empty description={t('ui.mobile_users.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <section className="mobile-stack">
          {(usersQuery.data ?? []).map((item) => (
            <section key={item.id} className="mobile-surface-card mobile-panel mobile-user-card">
              <div className="mobile-user-main">
                <div className="mobile-simple-row-title">{item.username}</div>
                <div className="mobile-simple-row-caption">{item.email || t('ui.mobile_users.no_email')}</div>
                <Space size={[6, 6]} wrap>
                  <Tag color={permissionGroupColor(item.permission_group)}>{formatPermissionGroup(item.permission_group)}</Tag>
                  <Tag color={item.is_active ? 'green' : 'default'}>
                    {item.is_active ? t('ui.common.status_active') : t('ui.common.status_inactive')}
                  </Tag>
                </Space>
              </div>
              <div className="mobile-user-side">
                <Button
                  className="mobile-icon-button"
                  shape="circle"
                  icon={<EditOutlined />}
                  onClick={() => navigate(`/mobile/users/${item.id}/edit`)}
                />
              </div>
            </section>
          ))}
        </section>
      )}
    </MobilePage>
  );
}
