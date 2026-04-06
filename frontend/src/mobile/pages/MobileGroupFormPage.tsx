import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, message } from 'antd';

import { api } from '../../api/client';
import type { CurrentUser, UserGroup } from '../../api/types';
import { MobilePage } from '../components/MobilePage';
import { useMobileNavigate } from '../navigation';

interface MobileGroupFormPageProps {
  user: CurrentUser;
}

interface GroupFormValues {
  name: string;
  description?: string;
}

export function MobileGroupFormPage({ user }: MobileGroupFormPageProps) {
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<GroupFormValues>();

  const createMutation = useMutation({
    mutationFn: (values: GroupFormValues) =>
      api.post<UserGroup>('/user-groups', {
        name: values.name.trim(),
        description: values.description?.trim() || null,
      }),
    onSuccess: async () => {
      message.success('用户组已创建');
      await queryClient.invalidateQueries({ queryKey: ['groups'] });
      navigate('/mobile/groups', { replace: true });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '创建用户组失败');
    },
  });

  return (
    <MobilePage
      title="创建用户组"
      leftMode="back"
      stickyFooter={
        user.is_superadmin ? (
          <Button type="primary" block loading={createMutation.isPending} onClick={() => form.submit()}>
            创建用户组
          </Button>
        ) : null
      }
    >
      {!user.is_superadmin ? (
        <section className="mobile-surface-card mobile-panel">
          <Alert type="error" message="仅超级管理员可创建用户组。" />
        </section>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => createMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">用户组信息</div>
            <Form.Item label="名称" name="name" rules={[{ required: true, message: '请输入用户组名称' }]} style={{ marginBottom: 0 }}>
              <Input size="large" />
            </Form.Item>
            <Form.Item label="说明" name="description" style={{ marginBottom: 0 }}>
              <Input.TextArea rows={3} />
            </Form.Item>
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
