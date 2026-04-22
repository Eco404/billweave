import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Select, Space, Switch, message } from 'antd';

import { api } from '../api/client';
import { formatUserLabel } from '../app/format';
import type { LedgerMember, UserOption } from '../api/types';
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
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
      message.success(initialMember ? t('ui.members.update_success') : t('ui.members.create_success'));
      await onSaved();
      onClose();
    },
  });

  return (
    <Modal
      open={open}
      title={initialMember ? t('ui.members.edit_title') : t('ui.members.create_title')}
      onCancel={onClose}
      footer={null}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
        <Form.Item
          label={t('ui.members.name')}
          name="name"
          rules={[{ required: true, message: t('ui.members.name_required') }]}
        >
          <Input />
        </Form.Item>
        <Form.Item label={t('ui.members.linked_user')} name="linked_user_id">
          <Select
            allowClear
            options={userOptions.map((user) => ({
              value: user.id,
              label: formatUserLabel(user.username, user.email),
            }))}
          />
        </Form.Item>
        <Form.Item label={t('ui.members.enabled')} name="is_active" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Space className="modal-actions">
          <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
            {initialMember ? t('ui.common.save_changes') : t('ui.members.add')}
          </Button>
          <Button onClick={onClose}>{t('ui.common.cancel')}</Button>
        </Space>
      </Form>
    </Modal>
  );
}
