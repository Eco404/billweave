import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Tag, Typography } from 'antd';
import { EditOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';

import { api } from '../../api/client';
import { formatPermissionGroup } from '../../app/format';
import type { CurrentUser, PermissionGroupSummary } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { MobilePanelCard, MobileSectionCard } from '../components/MobileCard';

interface MobileGroupsPageProps {
  user: CurrentUser;
}

function permissionGroupColor(code: PermissionGroupSummary['code']) {
  if (code === 'superadmin') {
    return 'gold';
  }
  if (code === 'admin') {
    return 'blue';
  }
  return 'default';
}

export function MobileGroupsPage({ user }: MobileGroupsPageProps) {
  const navigate = useNavigate();
  const [expandedCodes, setExpandedCodes] = useState<string[]>([]);

  const groupsQuery = useQuery({
    queryKey: ['permission-groups'],
    queryFn: () => api.get<PermissionGroupSummary[]>('/user-groups'),
    enabled: user.permission_group === 'superadmin',
  });

  const toggleExpanded = (code: string) => {
    setExpandedCodes((current) => (current.includes(code) ? current.filter((item) => item !== code) : [...current, code]));
  };

  return (
    <MobilePage title="权限组" leftMode="back" backFallback="/mobile/ledgers">
      {user.permission_group !== 'superadmin' ? (
        <MobilePanelCard>
          <Alert type="error" message="仅 superadmin 可以访问权限组管理。" />
        </MobilePanelCard>
      ) : groupsQuery.isLoading ? (
        <MobilePanelCard>
          <Typography.Text type="secondary">正在加载权限组...</Typography.Text>
        </MobilePanelCard>
      ) : (groupsQuery.data ?? []).length === 0 ? (
        <MobilePanelCard>
          <Empty description="当前没有权限组" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </MobilePanelCard>
      ) : (
        <section className="mobile-stack">
          {(groupsQuery.data ?? []).map((group) => {
            const expanded = expandedCodes.includes(group.code);
            return (
              <MobileSectionCard
                key={group.code}
                title={formatPermissionGroup(group.code)}
                count={<Tag color={permissionGroupColor(group.code)}>{group.members.length} 人</Tag>}
                expanded={expanded}
                onToggle={() => toggleExpanded(group.code)}
              >
                <div className="mobile-stack compact">
                  {group.description ? (
                    <div className="mobile-groups-copy">
                      <Typography.Text type="secondary">{group.description}</Typography.Text>
                    </div>
                  ) : null}
                  {group.members.length > 0 ? (
                    group.members.map((member) => (
                      <div key={member.id} className="mobile-subcard">
                        <div className="mobile-user-card">
                          <div className="mobile-user-main">
                            <div className="mobile-simple-row-title">{member.username}</div>
                            <div className="mobile-simple-row-caption">{member.email || '未设置邮箱'}</div>
                            <div className="mobile-inline-tags">
                              <Tag color={member.is_active ? 'green' : 'default'}>
                                {member.is_active ? '已启用' : '已停用'}
                              </Tag>
                            </div>
                          </div>
                          {member.permission_group !== 'superadmin' ? (
                            <Button
                              className="mobile-icon-button"
                              icon={<EditOutlined />}
                              onClick={() => navigate(`/mobile/users/${member.id}/edit`)}
                            />
                          ) : null}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="mobile-groups-copy">
                      <Typography.Text type="secondary">当前没有成员</Typography.Text>
                    </div>
                  )}
                </div>
              </MobileSectionCard>
            );
          })}
        </section>
      )}
    </MobilePage>
  );
}
