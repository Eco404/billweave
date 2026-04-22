import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Select, Switch, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { LedgerMember, UserOption } from '../../api/types';
import { formatUserLabel } from '../../app/format';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';
import { useMobileBack } from '../navigation';

interface MemberFormValues {
  name: string;
  linked_user_id?: number;
  is_active: boolean;
}

export function MobileMemberFormPage() {
  const { t } = useI18n();
  const { ledgerId, memberId } = useParams();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<MemberFormValues>();
  const isEditing = Boolean(memberId);
  const goBackToManage = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}/manage` : '/mobile/ledgers');
  const [deleteArmed, setDeleteArmed] = useState(false);

  const userOptionsQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
  });

  const memberQuery = useQuery({
    queryKey: ['member', ledgerId, memberId],
    queryFn: async () => {
      const members = await api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`);
      return members.find((member) => String(member.id) === memberId) ?? null;
    },
    enabled: Boolean(ledgerId && memberId),
  });

  useEffect(() => {
    form.setFieldsValue({
      name: memberQuery.data?.name ?? '',
      linked_user_id: memberQuery.data?.linked_user_id ?? undefined,
      is_active: memberQuery.data?.is_active ?? true,
    });
  }, [form, memberQuery.data]);

  useEffect(() => {
    setDeleteArmed(false);
  }, [memberId, memberQuery.data?.id]);

  const saveMutation = useMutation({
    mutationFn: (values: MemberFormValues) => {
      const payload = {
        name: values.name.trim(),
        linked_user_id: values.linked_user_id ?? null,
        is_active: values.is_active,
      };
      if (memberQuery.data) {
        return api.patch<LedgerMember>(`/ledgers/${ledgerId}/members/${memberQuery.data.id}`, payload);
      }
      return api.post<LedgerMember>(`/ledgers/${ledgerId}/members`, payload);
    },
    onSuccess: async () => {
      message.success(isEditing ? t('ui.members.update_success') : t('ui.members.create_success'));
      await queryClient.invalidateQueries({ queryKey: ['members', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      goBackToManage();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.mobile_member_form.save_failed'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/ledgers/${ledgerId}/members/${memberId}`),
    onSuccess: async () => {
      message.success(t('message.ledger.member.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['members', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
      goBackToManage();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.members.delete_failed'));
      setDeleteArmed(false);
    },
  });

  return (
    <MobilePage
      title={isEditing ? t('ui.members.edit_title') : t('ui.members.create_title')}
      leftMode="back"
      stickyFooter={
        isEditing ? (
          <div className="mobile-footer-actions">
            <Button
              danger
              type={deleteArmed ? 'primary' : 'default'}
              block
              loading={deleteMutation.isPending}
              onClick={() => {
                if (deleteArmed) {
                  deleteMutation.mutate();
                  return;
                }
                setDeleteArmed(true);
              }}
            >
              {deleteArmed ? t('ui.mobile_member_form.confirm_delete_twice') : t('ui.mobile_member_form.delete_action')}
            </Button>
            {deleteArmed ? (
              <Button block onClick={() => setDeleteArmed(false)}>
                {t('ui.common.cancel')}
              </Button>
            ) : (
              <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
                {t('ui.common.save_changes')}
              </Button>
            )}
          </div>
        ) : (
          <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
            {t('ui.members.add')}
          </Button>
        )
      }
    >
      {userOptionsQuery.isLoading || (isEditing && memberQuery.isLoading) ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">{t('ui.mobile_member_form.loading')}</Typography.Text>
        </div>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          <section className="mobile-surface-card mobile-panel mobile-stack compact">
            <div className="mobile-card-title">{t('ui.mobile_member_form.info_title')}</div>
            <Form.Item
              label={t('ui.members.name')}
              name="name"
              rules={[{ required: true, message: t('ui.members.name_required') }]}
              style={{ marginBottom: 0 }}
            >
              <Input size="large" />
            </Form.Item>
            <Form.Item label={t('ui.members.linked_user')} name="linked_user_id" style={{ marginBottom: 0 }}>
              <Select
                allowClear
                options={(userOptionsQuery.data ?? []).map((user) => ({
                  value: user.id,
                  label: formatUserLabel(user.username, user.email),
                }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.members.enabled')} name="is_active" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Switch />
            </Form.Item>
          </section>
        </Form>
      )}
    </MobilePage>
  );
}
