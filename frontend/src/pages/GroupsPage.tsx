import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Modal, Result, Select, Space, Table, Typography, message } from 'antd';

import { api } from '../api/client';
import { formatUserLabel } from '../app/format';
import type { CurrentUser, UserGroup, UserOption } from '../api/types';

interface GroupsPageProps {
  user: CurrentUser;
}

interface GroupFormValues {
  name: string;
  description?: string;
}

interface GroupMemberFormValues {
  groupId: number;
  userId: number;
}

export function GroupsPage({ user }: GroupsPageProps) {
  const queryClient = useQueryClient();
  const [groupForm] = Form.useForm<GroupFormValues>();
  const [memberForm] = Form.useForm<GroupMemberFormValues>();
  const [createOpen, setCreateOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);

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

  const createGroup = useMutation({
    mutationFn: (payload: GroupFormValues) =>
      api.post<UserGroup>('/user-groups', {
        name: payload.name.trim(),
        description: payload.description?.trim() || null,
      }),
    onSuccess: async () => {
      message.success('用户组已创建');
      groupForm.resetFields();
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['groups'] });
    },
  });

  const addMember = useMutation({
    mutationFn: ({ groupId, userId }: GroupMemberFormValues) =>
      api.post<UserGroup>(`/user-groups/${groupId}/members`, { user_id: userId }),
    onSuccess: async () => {
      message.success('成员已加入用户组');
      memberForm.resetFields();
      setAddMemberOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['groups'] });
    },
  });

  if (!user.is_superadmin) {
    return <Result status="403" title="仅超级管理员可访问用户组管理" />;
  }

  const userNameMap = new Map((usersQuery.data ?? []).map((item) => [item.id, formatUserLabel(item.username, item.email)]));

  return (
    <div className="stack">
      <Card className="page-card">
        <Space wrap>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建用户组
          </Button>
          <Button onClick={() => setAddMemberOpen(true)}>添加成员到用户组</Button>
        </Space>
      </Card>

      <Card className="page-card" title="用户组列表">
        <Table<UserGroup>
          rowKey="id"
          loading={groupsQuery.isLoading}
          dataSource={groupsQuery.data ?? []}
          pagination={false}
          columns={[
            { title: '名称', dataIndex: 'name' },
            {
              title: '说明',
              render: (_, record) => record.description || '-',
            },
            {
              title: '成员',
              render: (_, record) =>
                record.member_user_ids.length > 0 ? (
                  <Space wrap>
                    {record.member_user_ids.map((memberId) => (
                      <Typography.Text key={memberId}>{userNameMap.get(memberId) ?? memberId}</Typography.Text>
                    ))}
                  </Space>
                ) : (
                  '-'
                ),
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建用户组"
        footer={null}
        onCancel={() => setCreateOpen(false)}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <Form form={groupForm} layout="vertical" onFinish={(values) => createGroup.mutate(values)}>
          <Form.Item label="名称" name="name" rules={[{ required: true, message: '请输入用户组名称' }]}>
            <Input />
          </Form.Item>
          <Form.Item label="说明" name="description">
            <Input />
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit" loading={createGroup.isPending}>
              创建
            </Button>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
          </Space>
        </Form>
      </Modal>

      <Modal
        open={addMemberOpen}
        title="添加成员到用户组"
        footer={null}
        onCancel={() => setAddMemberOpen(false)}
        wrapClassName="billweave-modal"
        destroyOnHidden
      >
        <Form form={memberForm} layout="vertical" onFinish={(values) => addMember.mutate(values)}>
          <Form.Item label="用户组" name="groupId" rules={[{ required: true, message: '请选择用户组' }]}>
            <Select
              options={(groupsQuery.data ?? []).map((group) => ({
                value: group.id,
                label: group.name,
              }))}
            />
          </Form.Item>
          <Form.Item label="用户" name="userId" rules={[{ required: true, message: '请选择用户' }]}>
            <Select
              options={(usersQuery.data ?? []).map((userOption) => ({
                value: userOption.id,
                label: formatUserLabel(userOption.username, userOption.email),
              }))}
            />
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit" loading={addMember.isPending}>
              添加
            </Button>
            <Button onClick={() => setAddMemberOpen(false)}>取消</Button>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
