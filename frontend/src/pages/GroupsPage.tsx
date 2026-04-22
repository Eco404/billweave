import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Collapse, Modal, Result, Table, Tag, Typography } from 'antd';

import { api } from '../api/client';
import { formatPermissionGroup } from '../app/format';
import { UserEditModal } from '../components/UserEditModal';
import { useI18n } from '../i18n';
import type { CurrentUser, PermissionGroup, PermissionGroupSummary, User } from '../api/types';

interface GroupsPageProps {
  user: CurrentUser;
}

function permissionGroupColor(permissionGroup: PermissionGroup) {
  if (permissionGroup === 'superadmin') {
    return 'gold';
  }
  if (permissionGroup === 'admin') {
    return 'blue';
  }
  return 'default';
}

export function GroupsPage({ user }: GroupsPageProps) {
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const { t, translateMessage } = useI18n();

  const groupsQuery = useQuery({
    queryKey: ['permission-groups'],
    queryFn: () => api.get<PermissionGroupSummary[]>('/user-groups'),
    enabled: user.permission_group === 'superadmin',
  });

  const collapseItems = useMemo(
    () =>
      (groupsQuery.data ?? []).map((group) => ({
        key: group.code,
        label: (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Tag color={permissionGroupColor(group.code)}>{formatPermissionGroup(group.code)}</Tag>
            <Typography.Text type="secondary">
              {group.description ? translateMessage(group.description) : t('ui.common.none')}
            </Typography.Text>
            <Typography.Text type="secondary">{t('ui.common.member_count', { count: group.members.length })}</Typography.Text>
          </div>
        ),
        forceRender: true,
        children:
          group.members.length > 0 ? (
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={group.members}
              columns={[
                {
                  title: t('ui.groups.username'),
                  dataIndex: 'username',
                },
                {
                  title: t('ui.groups.email'),
                  render: (_, record: PermissionGroupSummary['members'][number]) => record.email || t('ui.common.none'),
                },
                {
                  title: t('ui.groups.status'),
                  render: (_, record: PermissionGroupSummary['members'][number]) =>
                    record.is_active ? t('ui.common.status_active') : t('ui.common.status_inactive'),
                },
                {
                  title: t('ui.groups.actions'),
                  render: (_, record: PermissionGroupSummary['members'][number]) =>
                    record.permission_group === 'superadmin' ? null : (
                      <Button
                        size="small"
                        onClick={() =>
                          setEditingUser({
                            ...record,
                            created_at: '',
                            updated_at: '',
                            last_login_at: null,
                          })
                        }
                      >
                        {t('ui.groups.edit_user')}
                      </Button>
                    ),
                },
              ]}
            />
          ) : (
            <Typography.Text type="secondary">{t('ui.groups.no_members')}</Typography.Text>
          ),
      })),
    [groupsQuery.data, t, translateMessage],
  );

  if (user.permission_group !== 'superadmin') {
    return <Result status="403" title={t('ui.groups.forbidden')} />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('ui.groups.title')}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          {t('ui.groups.description')}
        </Typography.Paragraph>
      </Card>

      <Card className="page-card" title={t('ui.groups.list_title')}>
        <Collapse items={collapseItems} />
      </Card>

      <Modal
        open={Boolean(editingUser)}
        title={t('ui.groups.edit_user')}
        footer={null}
        onCancel={() => setEditingUser(null)}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <UserEditModal user={editingUser} canAssignAdmin onClose={() => setEditingUser(null)} />
      </Modal>
    </div>
  );
}
