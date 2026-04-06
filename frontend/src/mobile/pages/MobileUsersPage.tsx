import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Tag, Typography } from 'antd';

import { api } from '../../api/client';
import type { CurrentUser, User } from '../../api/types';
import { formatDateTime } from '../../app/format';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileUsersPageProps {
  user: CurrentUser;
}

export function MobileUsersPage({ user }: MobileUsersPageProps) {
  const navigate = useMobileNavigate();

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<User[]>('/users'),
    enabled: user.is_superadmin,
  });

  return (
    <MobilePage
      title="用户管理"
      leftMode="back"
      backFallback="/mobile/ledgers"
      rightActions={
        user.is_superadmin ? (
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<PlusOutlined />}
            onClick={() => navigate('/mobile/users/new')}
          />
        ) : null
      }
    >
      {!user.is_superadmin ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅超级管理员可访问用户管理。" />
        </section>
      ) : usersQuery.isLoading ? (
        <section className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载用户列表...</Typography.Text>
        </section>
      ) : (usersQuery.data ?? []).length === 0 ? (
        <section className="mobile-surface-card mobile-panel">
          <Empty description="当前没有用户" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </section>
      ) : (
        <section className="mobile-stack">
          {(usersQuery.data ?? []).map((item) => (
            <section key={item.id} className="mobile-surface-card mobile-panel mobile-user-card">
              <div className="mobile-user-main">
                <div className="mobile-simple-row-title">{item.username}</div>
                <div className="mobile-simple-row-caption">{item.email || '未设置邮箱'}</div>
                <Space size={[6, 6]} wrap>
                  <Tag color={item.is_superadmin ? 'gold' : 'default'}>
                    {item.is_superadmin ? 'superadmin' : 'normal'}
                  </Tag>
                  <Tag color={item.is_active ? 'green' : 'default'}>{item.is_active ? '已启用' : '已停用'}</Tag>
                </Space>
                <div className="mobile-simple-row-caption">{`最近登录：${formatDateTime(item.last_login_at)}`}</div>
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
