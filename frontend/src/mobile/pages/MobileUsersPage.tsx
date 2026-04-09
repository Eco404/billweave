import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography } from 'antd';

import { api } from '../../api/client';
import { formatPermissionGroup } from '../../app/format';
import type { CurrentUser, User } from '../../api/types';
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
  const navigate = useMobileNavigate();
  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<User[]>('/users'),
    enabled: canManageUsers,
  });

  return (
    <MobilePage
      title="用户管理"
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
          <Alert type="error" message="仅 superadmin 或 admin 可以访问用户管理。" />
        </MobilePanelCard>
      ) : usersQuery.isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载用户列表...</Typography.Text>
        </MobilePanelCard>
      ) : (usersQuery.data ?? []).length === 0 ? (
        <MobilePanelCard>
          <Empty description="当前没有可管理用户" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <section className="mobile-stack">
          {(usersQuery.data ?? []).map((item) => (
            <section key={item.id} className="mobile-surface-card mobile-panel mobile-user-card">
              <div className="mobile-user-main">
                <div className="mobile-simple-row-title">{item.username}</div>
                <div className="mobile-simple-row-caption">{item.email || '未设置邮箱'}</div>
                <Space size={[6, 6]} wrap>
                  <Tag color={permissionGroupColor(item.permission_group)}>{formatPermissionGroup(item.permission_group)}</Tag>
                  <Tag color={item.is_active ? 'green' : 'default'}>{item.is_active ? '已启用' : '已停用'}</Tag>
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
