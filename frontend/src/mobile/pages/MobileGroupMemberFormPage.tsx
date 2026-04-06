import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Select, Typography, message } from 'antd';

import { api } from '../../api/client';
import { formatUserLabel } from '../../app/format';
import type { CurrentUser, UserGroup, UserOption } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileGroupMemberFormPageProps {
  user: CurrentUser;
}

interface GroupMemberFormValues {
  groupId: number;
  userId: number;
}

export function MobileGroupMemberFormPage({ user }: MobileGroupMemberFormPageProps) {
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<GroupMemberFormValues>();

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

  const selectedGroupId = Form.useWatch('groupId', form);
  const selectedGroup = useMemo(
    () => (groupsQuery.data ?? []).find((group) => group.id === selectedGroupId) ?? null,
    [groupsQuery.data, selectedGroupId],
  );

  const availableUsers = useMemo(() => {
    const existingIds = new Set(selectedGroup?.member_user_ids ?? []);
    return (usersQuery.data ?? []).filter((item) => !existingIds.has(item.id));
  }, [selectedGroup, usersQuery.data]);

  const addMemberMutation = useMutation({
    mutationFn: (values: GroupMemberFormValues) =>
      api.post<UserGroup>(`/user-groups/${values.groupId}/members`, { user_id: values.userId }),
    onSuccess: async () => {
      message.success('成员已加入用户组');
      await queryClient.invalidateQueries({ queryKey: ['groups'] });
      navigate('/mobile/groups', { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '添加成员失败');
    },
  });

  return (
    <MobilePage
      title="添加成员"
      leftMode="back"
      stickyFooter={
        user.is_superadmin ? (
          <Button type="primary" block loading={addMemberMutation.isPending} onClick={() => form.submit()}>
            添加到用户组
          </Button>
        ) : null
      }
    >
      {!user.is_superadmin ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅超级管理员可管理用户组成员。" />
        </section>
      ) : groupsQuery.isLoading || usersQuery.isLoading ? (
        <section className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载用户组数据...</Typography.Text>
        </section>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => addMemberMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">选择目标</div>
            <Form.Item label="用户组" name="groupId" rules={[{ required: true, message: '请选择用户组' }]} style={{ marginBottom: 0 }}>
              <Select
                options={(groupsQuery.data ?? []).map((group) => ({
                  value: group.id,
                  label: group.name,
                }))}
              />
            </Form.Item>
            <Form.Item label="用户" name="userId" rules={[{ required: true, message: '请选择用户' }]} style={{ marginBottom: 0 }}>
              <Select
                disabled={!selectedGroup}
                options={availableUsers.map((item) => ({
                  value: item.id,
                  label: formatUserLabel(item.username, item.email),
                }))}
              />
            </Form.Item>
            {selectedGroup && availableUsers.length === 0 ? (
              <Typography.Text type="secondary">该用户组已包含全部可选用户。</Typography.Text>
            ) : null}
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
