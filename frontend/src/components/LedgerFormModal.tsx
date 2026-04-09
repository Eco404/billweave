import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Tag, message } from 'antd';

import { api } from '../api/client';
import { formatUserLabel } from '../app/format';
import type { AccessRole, Ledger, UserOption } from '../api/types';

interface LedgerFormValues {
  name: string;
  currency: string;
  settlement_mode: 'manual' | 'scheduled';
  settlement_cycle: 'manual' | 'weekly' | 'monthly';
  settlement_day?: number;
  draft_auto_cleanup_enabled: boolean;
  draft_expiry_hours: number;
  visible_users: Array<{ user_id: number; access_role: AccessRole }>;
}

interface LedgerFormModalProps {
  open: boolean;
  currentUserId: number;
  userOptions: UserOption[];
  initialLedger?: Ledger | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

function normalizeVisibleUsers(
  ownerUserId: number,
  initialVisibleUsers?: Array<{ user_id: number; access_role: AccessRole }>,
): Array<{ user_id: number; access_role: AccessRole }> {
  const byUserId = new Map<number, { user_id: number; access_role: AccessRole }>();
  (initialVisibleUsers ?? []).forEach((item) => {
    byUserId.set(item.user_id, { user_id: item.user_id, access_role: item.access_role });
  });
  byUserId.set(ownerUserId, { user_id: ownerUserId, access_role: 'manager' });

  return [
    { user_id: ownerUserId, access_role: 'manager' },
    ...Array.from(byUserId.values())
      .filter((item) => item.user_id !== ownerUserId)
      .sort((left, right) => left.user_id - right.user_id),
  ];
}

function normalizeInitialValues(currentUserId: number, initialLedger?: Ledger | null): LedgerFormValues {
  const ownerUserId = initialLedger?.created_by_user_id ?? currentUserId;
  if (initialLedger) {
    return {
      name: initialLedger.name,
      currency: initialLedger.currency,
      settlement_mode: initialLedger.settlement_mode,
      settlement_cycle:
        initialLedger.settlement_cycle === 'custom' ? 'manual' : initialLedger.settlement_cycle,
      settlement_day: initialLedger.settlement_day ?? undefined,
      draft_auto_cleanup_enabled: initialLedger.draft_auto_cleanup_enabled,
      draft_expiry_hours: initialLedger.draft_expiry_hours,
      visible_users: normalizeVisibleUsers(ownerUserId, initialLedger.visible_users),
    };
  }

  return {
    name: '',
    currency: 'CNY',
    settlement_mode: 'manual',
    settlement_cycle: 'manual',
    settlement_day: undefined,
    draft_auto_cleanup_enabled: true,
    draft_expiry_hours: 24,
    visible_users: normalizeVisibleUsers(ownerUserId),
  };
}

export function LedgerFormModal({
  open,
  currentUserId,
  userOptions,
  initialLedger,
  onClose,
  onSaved,
}: LedgerFormModalProps) {
  const [form] = Form.useForm<LedgerFormValues>();
  const settlementMode = Form.useWatch('settlement_mode', form);
  const settlementCycle = Form.useWatch('settlement_cycle', form);
  const ownerUserId = initialLedger?.created_by_user_id ?? currentUserId;
  const isLedgerOwner = !initialLedger || initialLedger.created_by_user_id === currentUserId;
  const canAssignManagerRole = !initialLedger || isLedgerOwner;

  useEffect(() => {
    if (!open) {
      return;
    }
    form.setFieldsValue(normalizeInitialValues(currentUserId, initialLedger));
  }, [currentUserId, form, initialLedger, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (settlementMode === 'manual') {
      form.setFieldValue('settlement_cycle', 'manual');
      form.setFieldValue('settlement_day', undefined);
      return;
    }
    if (form.getFieldValue('settlement_cycle') === 'manual') {
      form.setFieldValue('settlement_cycle', 'weekly');
    }
  }, [form, open, settlementMode]);

  const saveMutation = useMutation({
    mutationFn: async (values: LedgerFormValues) => {
      const visibleUsers = normalizeVisibleUsers(ownerUserId, values.visible_users);
      const payload = {
        name: values.name.trim(),
        currency: values.currency.trim().toUpperCase(),
        settlement_mode: values.settlement_mode,
        settlement_cycle: values.settlement_mode === 'manual' ? 'manual' : values.settlement_cycle,
        settlement_day: values.settlement_mode === 'manual' ? null : values.settlement_day ?? null,
        draft_auto_cleanup_enabled: values.draft_auto_cleanup_enabled,
        draft_expiry_hours: values.draft_expiry_hours,
        visible_users: visibleUsers,
      };

      if (initialLedger) {
        await api.patch<Ledger>(`/ledgers/${initialLedger.id}`, {
          name: payload.name,
          currency: payload.currency,
          settlement_mode: payload.settlement_mode,
          settlement_cycle: payload.settlement_cycle,
          settlement_day: payload.settlement_day,
          draft_auto_cleanup_enabled: payload.draft_auto_cleanup_enabled,
          draft_expiry_hours: payload.draft_expiry_hours,
        });
        return api.put<Ledger>(`/ledgers/${initialLedger.id}/access`, {
          visible_users: payload.visible_users,
        });
      }

      return api.post<Ledger>('/ledgers', payload);
    },
    onSuccess: async () => {
      message.success(initialLedger ? '账本已更新' : '账本已创建');
      await onSaved();
      onClose();
    },
  });

  const settlementCycleOptions =
    settlementMode === 'scheduled'
      ? [
          { value: 'weekly', label: '每周' },
          { value: 'monthly', label: '每月' },
        ]
      : [{ value: 'manual', label: '手动' }];

  return (
    <Modal
      open={open}
      title={initialLedger ? '账本设置' : '创建账本'}
      onCancel={onClose}
      footer={null}
      width={760}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
        <div className="grid-two">
          <Form.Item label="账本名称" name="name" rules={[{ required: true, message: '请输入账本名称' }]}>
            <Input />
          </Form.Item>
          <Form.Item label="币种" name="currency" rules={[{ required: true, message: '请输入币种' }]}>
            <Input placeholder="例如 CNY / USD" />
          </Form.Item>
          <Form.Item
            label="结算模式"
            name="settlement_mode"
            rules={[{ required: true, message: '请选择结算模式' }]}
          >
            <Select
              options={[
                { value: 'manual', label: '手动' },
                { value: 'scheduled', label: '定时' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="结算周期"
            name="settlement_cycle"
            rules={[{ required: true, message: '请选择结算周期' }]}
          >
            <Select disabled={settlementMode === 'manual'} options={settlementCycleOptions} />
          </Form.Item>
          <Form.Item
            label={settlementCycle === 'weekly' ? '每周第几天' : '每月第几天'}
            name="settlement_day"
            rules={settlementMode === 'scheduled' ? [{ required: true, message: '请填写结算日' }] : []}
          >
            <InputNumber
              min={1}
              max={settlementCycle === 'weekly' ? 7 : 28}
              disabled={settlementMode === 'manual'}
              style={{ width: '100%' }}
            />
          </Form.Item>
        </div>

        <div className="grid-two">
          <Form.Item label="自动删除草稿" name="draft_auto_cleanup_enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            label="草稿过期时长（小时）"
            name="draft_expiry_hours"
            rules={[{ required: true, message: '请填写草稿过期时长' }]}
          >
            <InputNumber min={1} max={24 * 30} style={{ width: '100%' }} />
          </Form.Item>
        </div>

        <Form.List name="visible_users">
          {(fields, { add, remove }) => (
            <div className="stack">
              {fields.map((field) => {
                const rowUserId = form.getFieldValue(['visible_users', field.name, 'user_id']) as number | undefined;
                const rowAccessRole = form.getFieldValue([
                  'visible_users',
                  field.name,
                  'access_role',
                ]) as AccessRole | undefined;
                const isOwnerRow = rowUserId === ownerUserId;
                const isCurrentUserRow = rowUserId === currentUserId;
                const isProtectedManagerRow =
                  Boolean(initialLedger) && !isLedgerOwner && (isCurrentUserRow || rowAccessRole === 'manager');
                const isLockedRow = isOwnerRow || isProtectedManagerRow;
                const selectedUserIds = (form.getFieldValue('visible_users') ?? [])
                  .map((item: { user_id?: number }) => item.user_id)
                  .filter((userId: number | undefined): userId is number => typeof userId === 'number');

                const selectableUsers = userOptions
                  .filter((user) => {
                    if (isLockedRow) {
                      return user.id === rowUserId;
                    }
                    if (user.id === ownerUserId) {
                      return false;
                    }
                    return user.id === rowUserId || !selectedUserIds.includes(user.id);
                  })
                  .map((option) => ({
                    value: option.id,
                    label: formatUserLabel(option.username, option.email),
                  }));

                return (
                  <div key={field.key} className="inline-form-row">
                    <Form.Item
                      label="用户"
                      name={[field.name, 'user_id']}
                      rules={[{ required: true, message: '请选择用户' }]}
                    >
                      <Select disabled={isLockedRow} style={{ width: 280 }} options={selectableUsers} />
                    </Form.Item>
                    <Form.Item
                      label="权限"
                      name={[field.name, 'access_role']}
                      rules={[{ required: true, message: '请选择权限' }]}
                    >
                      <Select
                        disabled={isLockedRow}
                        style={{ width: 140 }}
                        options={[
                          { value: 'viewer', label: 'viewer' },
                          { value: 'editor', label: 'editor' },
                          ...(canAssignManagerRole ? [{ value: 'manager', label: 'manager' }] : []),
                        ]}
                      />
                    </Form.Item>
                    {isOwnerRow ? (
                      <div className="fixed-access-note">
                        <Tag color="blue">创建者固定为 manager</Tag>
                      </div>
                    ) : isProtectedManagerRow ? (
                      <div className="fixed-access-note">
                        <Tag color="blue">manager 不能编辑自己或其他 manager</Tag>
                      </div>
                    ) : (
                      <Button className="inline-row-button" onClick={() => remove(field.name)}>
                        移除
                      </Button>
                    )}
                  </div>
                );
              })}
              <Button onClick={() => add({ access_role: 'viewer' })}>添加可见用户</Button>
            </div>
          )}
        </Form.List>

        <Space className="modal-actions">
          <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
            {initialLedger ? '保存修改' : '创建账本'}
          </Button>
          <Button onClick={onClose}>取消</Button>
        </Space>
      </Form>
    </Modal>
  );
}
