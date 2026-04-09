import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, InputNumber, Select, Switch, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type { AccessRole, Expense, Ledger, LedgerBalanceRow, LedgerMember, SettlementBatch, UserOption } from '../../api/types';
import { formatCents, formatDateTime, formatUserLabel } from '../../app/format';
import { BalanceTag } from '../../components/BalanceTag';
import { MobilePage } from '../components/MobilePage';
import { useMobileBack, useMobileNavigate } from '../navigation';
import { canManageLedger, getBatchExpenseRangeText, getBatchSortTime } from '../presentation';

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

interface MobileLedgerFormPageProps {
  currentUserId: number;
  mode?: 'settings' | 'manage';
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
      settlement_cycle: initialLedger.settlement_cycle === 'custom' ? 'manual' : initialLedger.settlement_cycle,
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

export function MobileLedgerFormPage({ currentUserId, mode = 'settings' }: MobileLedgerFormPageProps) {
  const { ledgerId } = useParams();
  const navigate = useMobileNavigate();
  const goBackAfterSave = useMobileBack(ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers');
  const queryClient = useQueryClient();
  const [form] = Form.useForm<LedgerFormValues>();
  const [armedCancelBatchId, setArmedCancelBatchId] = useState<number | null>(null);
  const isEditing = Boolean(ledgerId);

  const ledgerQuery = useQuery({
    queryKey: ['ledger', ledgerId],
    queryFn: () => api.get<Ledger>(`/ledgers/${ledgerId}`),
    enabled: Boolean(ledgerId),
  });

  const userOptionsQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => api.get<UserOption[]>('/users/options'),
  });

  const membersQuery = useQuery({
    queryKey: ['members', ledgerId],
    queryFn: () => api.get<LedgerMember[]>(`/ledgers/${ledgerId}/members`),
    enabled: Boolean(ledgerId),
  });

  const balancesQuery = useQuery({
    queryKey: ['balances', ledgerId],
    queryFn: () => api.get<LedgerBalanceRow[]>(`/ledgers/${ledgerId}/balances`),
    enabled: Boolean(ledgerId),
  });

  const expensesQuery = useQuery({
    queryKey: ['expenses', ledgerId],
    queryFn: () => api.get<Expense[]>(`/ledgers/${ledgerId}/expenses`),
    enabled: Boolean(ledgerId),
  });

  const batchesQuery = useQuery({
    queryKey: ['settlement-batches', ledgerId],
    queryFn: () => api.get<SettlementBatch[]>(`/ledgers/${ledgerId}/settlement-batches`),
    enabled: Boolean(ledgerId),
  });

  const initialLedger = ledgerQuery.data ?? null;
  const ownerUserId = initialLedger?.created_by_user_id ?? currentUserId;
  const isLedgerOwner = !initialLedger || initialLedger.created_by_user_id === currentUserId;
  const canAssignManagerRole = !initialLedger || isLedgerOwner;
  const settlementMode = Form.useWatch('settlement_mode', form);
  const settlementCycle = Form.useWatch('settlement_cycle', form);
  const userOptions = userOptionsQuery.data ?? [];
  const canEditLedger = initialLedger ? canManageLedger(initialLedger.current_user_role) : true;
  const canManageMembers = initialLedger ? canManageLedger(initialLedger.current_user_role) : true;
  const canCancelSettlement = initialLedger ? canManageLedger(initialLedger.current_user_role) : false;
  const showSettingsSections = !isEditing || mode === 'settings';
  const showManagementSections = isEditing && mode === 'manage';

  useEffect(() => {
    form.setFieldsValue(normalizeInitialValues(currentUserId, initialLedger));
  }, [currentUserId, form, initialLedger]);

  useEffect(() => {
    if (settlementMode === 'manual') {
      form.setFieldValue('settlement_cycle', 'manual');
      form.setFieldValue('settlement_day', undefined);
      return;
    }
    if (form.getFieldValue('settlement_cycle') === 'manual') {
      form.setFieldValue('settlement_cycle', 'weekly');
    }
  }, [form, settlementMode]);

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
        await api.put<Ledger>(`/ledgers/${initialLedger.id}/access`, {
          visible_users: payload.visible_users,
        });
        return initialLedger;
      }

      return api.post<Ledger>('/ledgers', payload);
    },
    onSuccess: async (ledger) => {
      message.success(initialLedger ? '账本已更新' : '账本已创建');
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
      if (ledgerId) {
        await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId] });
      }
      if (initialLedger) {
        goBackAfterSave();
      } else {
        navigate(`/mobile/ledgers/${ledger.id}`, { replace: true });
      }
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '保存账本失败');
    },
  });

  const cancelBatchMutation = useMutation({
    mutationFn: (batchId: number) => api.post<SettlementBatch>(`/ledgers/${ledgerId}/settlement-batches/${batchId}/cancel`),
    onSuccess: async () => {
      message.success('结算已撤销');
      setArmedCancelBatchId(null);
      await queryClient.invalidateQueries({ queryKey: ['settlement-batches', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['expenses-page', ledgerId] });
      await queryClient.invalidateQueries({ queryKey: ['balances', ledgerId] });
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '撤销结算失败');
    },
  });

  const expenseMap = useMemo(
    () => new Map((expensesQuery.data ?? []).map((expense) => [expense.id, expense])),
    [expensesQuery.data],
  );
  const visibleBatches = useMemo(
    () =>
      [...(batchesQuery.data ?? [])]
        .filter((batch) => batch.status !== 'cancelled')
        .sort((left, right) => {
          const timeDiff = getBatchSortTime(right) - getBatchSortTime(left);
          if (timeDiff !== 0) {
            return timeDiff;
          }
          return right.id - left.id;
        }),
    [batchesQuery.data],
  );

  const settlementCycleOptions =
    settlementMode === 'scheduled'
      ? [
          { value: 'weekly', label: '每周' },
          { value: 'monthly', label: '每月' },
        ]
      : [{ value: 'manual', label: '手动' }];

  return (
    <MobilePage
      title={isEditing ? (mode === 'manage' ? '账本管理' : '账本设置') : '新增账本'}
      subtitle={isEditing ? initialLedger?.name ?? '' : undefined}
      leftMode="back"
      backFallback={isEditing && ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        showSettingsSections ? (
          <Button type="primary" block disabled={!canEditLedger} loading={saveMutation.isPending} onClick={() => form.submit()}>
            {isEditing ? '保存设置' : '创建账本'}
          </Button>
        ) : null
      }
    >
      {(userOptionsQuery.isLoading || (isEditing && ledgerQuery.isLoading)) ? (
        <div className="mobile-surface-card mobile-panel">
          <Typography.Text type="secondary">正在加载账本信息...</Typography.Text>
        </div>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)} className="mobile-stack">
          {showSettingsSections && !canEditLedger ? <Alert type="warning" message="当前权限不可编辑账本设置。" /> : null}

          {showSettingsSections ? (
            <>
              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">账本信息</div>
                <Form.Item label="账本名称" name="name" rules={[{ required: true, message: '请输入账本名称' }]} style={{ marginBottom: 0 }}>
                  <Input size="large" />
                </Form.Item>
                <Form.Item label="币种" name="currency" rules={[{ required: true, message: '请输入币种' }]} style={{ marginBottom: 0 }}>
                  <Input size="large" placeholder="例如 CNY / EUR" />
                </Form.Item>
                <Form.Item
                  label="结算模式"
                  name="settlement_mode"
                  rules={[{ required: true, message: '请选择结算模式' }]}
                  style={{ marginBottom: 0 }}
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
                  style={{ marginBottom: 0 }}
                >
                  <Select disabled={settlementMode === 'manual'} options={settlementCycleOptions} />
                </Form.Item>
                <Form.Item
                  label={settlementCycle === 'weekly' ? '每周第几天' : '每月第几天'}
                  name="settlement_day"
                  rules={settlementMode === 'scheduled' ? [{ required: true, message: '请填写结算日' }] : []}
                  style={{ marginBottom: 0 }}
                >
                  <InputNumber
                    min={1}
                    max={settlementCycle === 'weekly' ? 7 : 28}
                    disabled={settlementMode === 'manual'}
                    style={{ width: '100%' }}
                  />
                </Form.Item>
              </section>

              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">草稿自动清理</div>
                <Form.Item label="启用自动删除草稿" name="draft_auto_cleanup_enabled" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Switch />
                </Form.Item>
                <Form.Item
                  label="过期时长（小时）"
                  name="draft_expiry_hours"
                  rules={[{ required: true, message: '请填写草稿过期时长' }]}
                  style={{ marginBottom: 0 }}
                >
                  <InputNumber min={1} max={24 * 30} style={{ width: '100%' }} />
                </Form.Item>
              </section>

              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">账本对以下用户可见</div>
                <Form.List name="visible_users">
                  {(fields, { add, remove }) => (
                    <div className="mobile-stack compact">
                      {fields.map((field) => {
                        const rowUserId = form.getFieldValue(['visible_users', field.name, 'user_id']) as number | undefined;
                        const rowAccessRole = form.getFieldValue(['visible_users', field.name, 'access_role']) as AccessRole | undefined;
                        const isOwnerRow = rowUserId === ownerUserId;
                        const isCurrentUserRow = rowUserId === currentUserId;
                        const isProtectedManagerRow =
                          Boolean(initialLedger) && !isLedgerOwner && (isCurrentUserRow || rowAccessRole === 'manager');
                        const isLockedRow = isOwnerRow || isProtectedManagerRow;
                        const selectedUserIds = (form.getFieldValue('visible_users') ?? [])
                          .map((item: { user_id?: number }) => item.user_id)
                          .filter((userId: number | undefined): userId is number => typeof userId === 'number');

                        const selectableUsers = userOptions
                          .filter((option) => {
                            if (isLockedRow) {
                              return option.id === rowUserId;
                            }
                            if (option.id === ownerUserId) {
                              return false;
                            }
                            return option.id === rowUserId || !selectedUserIds.includes(option.id);
                          })
                          .map((option) => ({
                            value: option.id,
                            label: formatUserLabel(option.username, option.email),
                          }));

                        return (
                          <div key={field.key} className="mobile-subcard">
                            <div className="mobile-stack compact">
                              <Form.Item
                                label="用户"
                                name={[field.name, 'user_id']}
                                rules={[{ required: true, message: '请选择用户' }]}
                                style={{ marginBottom: 0 }}
                              >
                                <Select disabled={isLockedRow} options={selectableUsers} />
                              </Form.Item>
                              <Form.Item
                                label="权限"
                                name={[field.name, 'access_role']}
                                rules={[{ required: true, message: '请选择权限' }]}
                                style={{ marginBottom: 0 }}
                              >
                                <Select
                                  disabled={isLockedRow}
                                  options={[
                                    { value: 'viewer', label: 'viewer' },
                                    { value: 'editor', label: 'editor' },
                                    ...(canAssignManagerRole ? [{ value: 'manager', label: 'manager' }] : []),
                                  ]}
                                />
                              </Form.Item>
                              {isOwnerRow ? (
                                <Tag color="blue">创建者固定为 manager</Tag>
                              ) : isProtectedManagerRow ? (
                                <Tag color="blue">manager 不能编辑自己或其他 manager</Tag>
                              ) : (
                                <Button onClick={() => remove(field.name)}>移除</Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      <Button disabled={!canEditLedger} onClick={() => add({ access_role: 'viewer' })}>
                        添加可见用户
                      </Button>
                    </div>
                  )}
                </Form.List>
              </section>
            </>
          ) : null}

          {showManagementSections ? (
            <>
              {canManageMembers ? (
                <section className="mobile-surface-card mobile-panel mobile-stack compact">
                  <div className="mobile-section-heading">
                    <div className="mobile-card-title">成员</div>
                    <Button type="primary" onClick={() => navigate(`/mobile/ledgers/${ledgerId}/members/new`)}>
                      添加成员
                    </Button>
                  </div>
                  {(membersQuery.data ?? []).length > 0 ? (
                    <div className="mobile-stack compact">
                      {(membersQuery.data ?? []).map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          className="mobile-simple-row"
                          onClick={() => navigate(`/mobile/ledgers/${ledgerId}/members/${member.id}/edit`)}
                        >
                          <div className="mobile-simple-row-main">
                            <div className="mobile-simple-row-title">{member.name}</div>
                            <div className="mobile-simple-row-caption">
                              {member.linked_user_id
                                ? formatUserLabel(
                                    userOptions.find((option) => option.id === member.linked_user_id)?.username ??
                                      `用户 ${member.linked_user_id}`,
                                    userOptions.find((option) => option.id === member.linked_user_id)?.email ?? null,
                                  )
                                : '未关联系统用户'}
                            </div>
                          </div>
                          <Tag color={member.is_active ? 'green' : 'default'}>{member.is_active ? '启用' : '停用'}</Tag>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Typography.Text type="secondary">当前还没有成员。</Typography.Text>
                  )}
                </section>
              ) : null}

              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">当前余额</div>
                {(balancesQuery.data ?? []).length > 0 ? (
                  <div className="mobile-kv-list">
                    {(balancesQuery.data ?? []).map((balance) => (
                      <div key={balance.member_id} className="mobile-kv-row">
                        <div>
                          <div className="mobile-kv-title">{balance.member_name}</div>
                          <div className="mobile-kv-caption">
                            已付 {formatCents(balance.paid_total_cents)} / 应承担 {formatCents(balance.owed_total_cents)}
                          </div>
                        </div>
                        <BalanceTag balanceCents={balance.balance_cents} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">暂无余额数据。</Typography.Text>
                )}
              </section>

              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">结算历史</div>
                {visibleBatches.length > 0 ? (
                  <div className="mobile-stack compact">
                    {visibleBatches.map((batch) => (
                      <div key={batch.id} className="mobile-subcard">
                        <button
                          type="button"
                          className="mobile-simple-row"
                          onClick={() => navigate(`/mobile/ledgers/${ledgerId}/settlement-batches/${batch.id}`)}
                        >
                          <div className="mobile-simple-row-main">
                            <div className="mobile-simple-row-title">{formatDateTime(batch.confirmed_at ?? batch.created_at)}</div>
                            <div className="mobile-simple-row-caption">{getBatchExpenseRangeText(batch, expenseMap)}</div>
                            <div className="mobile-simple-row-caption">{`${batch.expense_ids.length} 笔账单`}</div>
                          </div>
                          <Tag color="green">{batch.status}</Tag>
                        </button>
                        {canCancelSettlement ? (
                          armedCancelBatchId === batch.id ? (
                            <div className="mobile-inline-actions">
                              <Button size="small" onClick={() => setArmedCancelBatchId(null)}>
                                取消
                              </Button>
                              <Button
                                size="small"
                                danger
                                type="primary"
                                loading={cancelBatchMutation.isPending && cancelBatchMutation.variables === batch.id}
                                onClick={() => cancelBatchMutation.mutate(batch.id)}
                              >
                                再次确认撤销
                              </Button>
                            </div>
                          ) : (
                            <Button danger size="small" onClick={() => setArmedCancelBatchId(batch.id)}>
                              撤销结算
                            </Button>
                          )
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">还没有结算记录。</Typography.Text>
                )}
              </section>
            </>
          ) : null}
        </Form>
      )}
    </MobilePage>
  );
}
