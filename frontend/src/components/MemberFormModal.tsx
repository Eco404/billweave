import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Select, Space, Switch, message } from 'antd';

import { api } from '../api/client';
import { formatUserLabel } from '../app/format';
import type { LedgerMember, UserOption } from '../api/types';

interface MemberFormValues {
  name: string;
  linked_user_id?: number;
  is_active: boolean;
}

interface MemberFormModalProps {
  open: boolean;
  ledgerId: string;
  userOptions: UserOption[];
  initialMember?: LedgerMember | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function MemberFormModal({
  open,
  ledgerId,
  userOptions,
  initialMember,
  onClose,
  onSaved,
}: MemberFormModalProps) {
  const [form] = Form.useForm<MemberFormValues>();

  useEffect(() => {
    if (!open) {
      return;
    }
    form.setFieldsValue({
      name: initialMember?.name ?? '',
      linked_user_id: initialMember?.linked_user_id ?? undefined,
      is_active: initialMember?.is_active ?? true,
    });
  }, [form, initialMember, open]);

  const saveMutation = useMutation({
    mutationFn: (values: MemberFormValues) => {
      const payload = {
        name: values.name.trim(),
        linked_user_id: values.linked_user_id ?? null,
        is_active: values.is_active,
      };
      if (initialMember) {
        return api.patch<LedgerMember>(`/ledgers/${ledgerId}/members/${initialMember.id}`, payload);
      }
      return api.post<LedgerMember>(`/ledgers/${ledgerId}/members`, payload);
    },
    onSuccess: async () => {
      message.success(initialMember ? '成员已更新' : '成员已创建');
      await onSaved();
      onClose();
    },
  });

  return (
    <Modal
      open={open}
      title={initialMember ? '编辑成员' : '新增成员'}
      onCancel={onClose}
      footer={null}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
        <Form.Item label="成员名称" name="name" rules={[{ required: true, message: '请输入成员名称' }]}>
          <Input />
        </Form.Item>
        <Form.Item label="关联系统用户" name="linked_user_id">
          <Select
            allowClear
            options={userOptions.map((user) => ({
              value: user.id,
              label: formatUserLabel(user.username, user.email),
            }))}
          />
        </Form.Item>
        <Form.Item label="启用" name="is_active" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Space className="modal-actions">
          <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
            {initialMember ? '保存修改' : '创建成员'}
          </Button>
          <Button onClick={onClose}>取消</Button>
        </Space>
      </Form>
    </Modal>
  );
}
