import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Collapse, Modal, Result, Table, Tag, Typography } from 'antd';

import { api } from '../api/client';
import { formatPermissionGroup } from '../app/format';
import { UserEditModal } from '../components/UserEditModal';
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
            <Typography.Text type="secondary">{group.description || '-'}</Typography.Text>
            <Typography.Text type="secondary">{group.members.length} 人</Typography.Text>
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
                  title: '用户名',
                  dataIndex: 'username',
                },
                {
                  title: '邮箱',
                  render: (_, record: PermissionGroupSummary['members'][number]) => record.email || '-',
                },
                {
                  title: '状态',
                  render: (_, record: PermissionGroupSummary['members'][number]) =>
                    record.is_active ? '已启用' : '已停用',
                },
                {
                  title: '操作',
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
                        编辑
                      </Button>
                    ),
                },
              ]}
            />
          ) : (
            <Typography.Text type="secondary">当前没有成员</Typography.Text>
          ),
      })),
    [groupsQuery.data],
  );

  if (user.permission_group !== 'superadmin') {
    return <Result status="403" title="仅 superadmin 可访问权限组管理" />;
  }

  return (
    <div className="stack">
      <Card className="page-card">
        <Typography.Title level={3} style={{ margin: 0 }}>
          权限组
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          平台权限组固定为 superadmin、admin、user。点击展开后可查看成员列表，并复用用户管理中的编辑功能。
        </Typography.Paragraph>
      </Card>

      <Card className="page-card" title="权限组列表">
        <Collapse items={collapseItems} />
      </Card>

      <Modal
        open={Boolean(editingUser)}
        title="编辑用户"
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
