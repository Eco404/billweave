import { PlusOutlined, UsergroupAddOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography } from 'antd';
import { useMemo } from 'react';

import { api } from '../../api/client';
import type { CurrentUser, UserGroup, UserOption } from '../../api/types';
import { formatUserLabel } from '../../app/format';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileGroupsPageProps {
  user: CurrentUser;
}

export function MobileGroupsPage({ user }: MobileGroupsPageProps) {
  const navigate = useMobileNavigate();

  const groupsQuery = useQuery({
    queryKey: ['groups'],
    queryFn: () => api.get<UserGroup[]>('/user-groups'),
    enabled: user.is_superadmin,
  });

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
    enabled: user.is_superadmin,
  });

  const userNameMap = useMemo(
    () => new Map((usersQuery.data ?? []).map((item) => [item.id, formatUserLabel(item.username, item.email)])),
    [usersQuery.data],
  );

  return (
    <MobilePage
      title="用户组"
      leftMode="back"
      backFallback="/mobile/ledgers"
      rightActions={
        user.is_superadmin ? (
          <div className="mobile-toolbar-group">
            <Button
              className="mobile-icon-button"
              shape="circle"
              icon={<UsergroupAddOutlined />}
              onClick={() => navigate('/mobile/groups/members/new')}
            />
            <Button
              className="mobile-icon-button"
              shape="circle"
              icon={<PlusOutlined />}
              onClick={() => navigate('/mobile/groups/new')}
            />
          </div>
        ) : null
      }
    >
      {!user.is_superadmin ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅超级管理员可访问用户组管理。" />
        </section>
      ) : groupsQuery.isLoading || usersQuery.isLoading ? (
        <section className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载用户组...</Typography.Text>
        </section>
      ) : (groupsQuery.data ?? []).length === 0 ? (
        <section className="mobile-surface-card mobile-panel">
          <Empty description="当前没有用户组" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </section>
      ) : (
        <section className="mobile-stack">
          {(groupsQuery.data ?? []).map((group) => (
            <section key={group.id} className="mobile-surface-card mobile-panel mobile-stack compact">
              <div className="mobile-simple-row-title">{group.name}</div>
              <div className="mobile-simple-row-caption">{group.description || '无说明'}</div>
              {group.member_user_ids.length > 0 ? (
                <Space size={[6, 6]} wrap>
                  {group.member_user_ids.map((memberId) => (
                    <Tag key={memberId}>{userNameMap.get(memberId) ?? memberId}</Tag>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">当前没有成员。</Typography.Text>
              )}
            </section>
          ))}
        </section>
      )}
    </MobilePage>
  );
}
