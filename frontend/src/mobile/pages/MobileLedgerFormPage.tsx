import { useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, InputNumber, Select, Switch, Tag, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';

import { api } from '../../api/client';
import type {
  AccessRole,
  Expense,
  Ledger,
  LedgerBalanceRow,
  LedgerMember,
  SettlementBatch,
  UserOption,
} from '../../api/types';
import { formatDateTime, formatUserLabel } from '../../app/format';
import { MobileBalancesCard } from '../components/MobileFinanceCards';
import { MobilePage } from '../components/MobilePage';
import { useMobileBack, useMobileNavigate } from '../navigation';
import { getBatchExpenseRangeText, getBatchSortTime } from '../presentation';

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

  const ledger = ledgerQuery.data ?? null;
  const ownerUserId = ledger?.created_by_user_id ?? currentUserId;
  const isLedgerOwner = !ledger || ledger.created_by_user_id === currentUserId;
  const canAssignManagerRole = !ledger || isLedgerOwner;
  const canManageMembers = ledger?.current_user_role === 'manager';
  const settlementMode = Form.useWatch('settlement_mode', form);
  const settlementCycle = Form.useWatch('settlement_cycle', form);

  useEffect(() => {
    if (mode !== 'settings') {
      return;
    }
    form.setFieldsValue(normalizeInitialValues(currentUserId, ledger));
  }, [currentUserId, form, ledger, mode]);

  useEffect(() => {
    if (mode !== 'settings') {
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
  }, [form, mode, settlementMode]);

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

      if (ledger) {
        await api.patch<Ledger>(`/ledgers/${ledger.id}`, {
          name: payload.name,
          currency: payload.currency,
          settlement_mode: payload.settlement_mode,
          settlement_cycle: payload.settlement_cycle,
          settlement_day: payload.settlement_day,
          draft_auto_cleanup_enabled: payload.draft_auto_cleanup_enabled,
          draft_expiry_hours: payload.draft_expiry_hours,
        });
        return api.put<Ledger>(`/ledgers/${ledger.id}/access`, {
          visible_users: payload.visible_users,
        });
      }

      return api.post<Ledger>('/ledgers', payload);
    },
    onSuccess: async () => {
      message.success(ledger ? '账本已更新' : '账本已创建');
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
      if (ledgerId) {
        await queryClient.invalidateQueries({ queryKey: ['ledger', ledgerId] });
      }
      goBackAfterSave();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '保存账本失败');
    },
  });

  const visibleBatches = useMemo(
    () =>
      [...((batchesQuery.data as SettlementBatch[] | undefined) ?? [])]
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

  const expenseMap = useMemo(
    () => new Map(((expensesQuery.data as Expense[] | undefined) ?? []).map((expense) => [expense.id, expense])),
    [expensesQuery.data],
  );

  const settlementCycleOptions =
    settlementMode === 'scheduled'
      ? [
          { value: 'weekly', label: '每周' },
          { value: 'monthly', label: '每月' },
        ]
      : [{ value: 'manual', label: '手动' }];

  if (mode === 'manage') {
    return (
      <MobilePage
        title="账本管理"
        subtitle={ledger?.name ?? ''}
        leftMode="back"
        backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      >
        {ledgerQuery.isLoading || membersQuery.isLoading || balancesQuery.isLoading || expensesQuery.isLoading || batchesQuery.isLoading ? (
          <div className="mobile-stack">
            <section className="mobile-surface-card mobile-panel">
              <Typography.Text type="secondary">正在加载账本管理信息...</Typography.Text>
            </section>
          </div>
        ) : ledgerQuery.isError ? (
          <div className="mobile-stack">
            <section className="mobile-surface-card mobile-panel">
              <Alert type="error" message={ledgerQuery.error instanceof Error ? ledgerQuery.error.message : '加载账本失败'} />
            </section>
          </div>
        ) : (
          <div className="mobile-stack">
            {canManageMembers ? (
              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-section-header">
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
                                  userOptionsQuery.data?.find((option) => option.id === member.linked_user_id)?.username ??
                                    `用户 ${member.linked_user_id}`,
                                  userOptionsQuery.data?.find((option) => option.id === member.linked_user_id)?.email ?? null,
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

            {(balancesQuery.data ?? []).length > 0 ? (
              <MobileBalancesCard
                title="当前余额"
                balances={balancesQuery.data ?? []}
                onRowClick={(balance) =>
                  navigate(`/mobile/ledgers/${ledgerId}/related-expenses`, {
                    state: {
                      expenseIds: ((expensesQuery.data as Expense[] | undefined) ?? []).map((expense) => expense.id),
                      memberId: balance.member_id,
                      memberName: balance.member_name,
                      backFallback: `/mobile/ledgers/${ledgerId}/manage`,
                    },
                  })
                }
              />
            ) : (
              <section className="mobile-surface-card mobile-panel mobile-stack compact">
                <div className="mobile-card-title">当前余额</div>
                <Typography.Text type="secondary">暂无余额数据。</Typography.Text>
              </section>
            )}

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
                    </div>
                  ))}
                </div>
              ) : (
                <Typography.Text type="secondary">还没有结算记录。</Typography.Text>
              )}
            </section>
          </div>
        )}
      </MobilePage>
    );
  }

  return (
    <MobilePage
      title={ledger ? '账本设置' : '创建账本'}
      subtitle={ledger?.name ?? ''}
      leftMode="back"
      backFallback={ledgerId ? `/mobile/ledgers/${ledgerId}` : '/mobile/ledgers'}
      stickyFooter={
        <Button type="primary" block loading={saveMutation.isPending} onClick={() => form.submit()}>
          保存设置
        </Button>
      }
    >
      {ledgerQuery.isLoading && isEditing ? (
        <div className="mobile-stack">
          <section className="mobile-surface-card mobile-panel">
            <Typography.Text type="secondary">正在加载账本设置...</Typography.Text>
          </section>
        </div>
      ) : ledgerQuery.isError ? (
        <div className="mobile-stack">
          <section className="mobile-surface-card mobile-panel">
            <Alert type="error" message={ledgerQuery.error instanceof Error ? ledgerQuery.error.message : '加载账本失败'} />
          </section>
        </div>
      ) : (
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
          <div className="mobile-stack">
            <section className="mobile-surface-card mobile-panel mobile-stack compact">
              <Form.Item label="账本名称" name="name" rules={[{ required: true, message: '请输入账本名称' }]}>
                <Input size="large" />
              </Form.Item>
              <Form.Item label="币种" name="currency" rules={[{ required: true, message: '请输入币种' }]}>
                <Input size="large" placeholder="例如 CNY / USD / EUR" />
              </Form.Item>
              <Form.Item label="结算模式" name="settlement_mode" rules={[{ required: true, message: '请选择结算模式' }]}>
                <Select
                  size="large"
                  options={[
                    { value: 'manual', label: '手动' },
                    { value: 'scheduled', label: '定时' },
                  ]}
                />
              </Form.Item>
              <Form.Item label="结算周期" name="settlement_cycle" rules={[{ required: true, message: '请选择结算周期' }]}>
                <Select size="large" disabled={settlementMode === 'manual'} options={settlementCycleOptions} />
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
                  size="large"
                />
              </Form.Item>
            </section>

            <section className="mobile-surface-card mobile-panel mobile-stack compact">
              <div className="mobile-card-title">草稿自动清理</div>
              <Form.Item label="启用自动删除草稿" name="draft_auto_cleanup_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
              <Form.Item
                label="过期时长（小时）"
                name="draft_expiry_hours"
                rules={[{ required: true, message: '请填写草稿过期时长' }]}
              >
                <InputNumber min={1} max={24 * 30} style={{ width: '100%' }} size="large" />
              </Form.Item>
            </section>

            <section className="mobile-surface-card mobile-panel mobile-stack compact">
              <div className="mobile-section-header">
                <div className="mobile-card-title">可见用户</div>
                <Button onClick={() => form.setFieldValue('visible_users', [...(form.getFieldValue('visible_users') ?? []), { user_id: undefined, access_role: 'viewer' }])}>
                  添加用户
                </Button>
              </div>

              <Form.List name="visible_users">
                {(fields, { remove }) => (
                  <div className="mobile-stack compact">
                    {fields.map((field) => {
                      const rowUserId = form.getFieldValue(['visible_users', field.name, 'user_id']) as number | undefined;
                      const rowAccessRole = form.getFieldValue(['visible_users', field.name, 'access_role']) as
                        | AccessRole
                        | undefined;
                      const isOwnerRow = rowUserId === ownerUserId;
                      const isCurrentUserRow = rowUserId === currentUserId;
                      const isProtectedManagerRow =
                        Boolean(ledger) && !isLedgerOwner && (isCurrentUserRow || rowAccessRole === 'manager');
                      const isLockedRow = isOwnerRow || isProtectedManagerRow;
                      const selectedUserIds = (form.getFieldValue('visible_users') ?? [])
                        .map((item: { user_id?: number }) => item.user_id)
                        .filter((userId: number | undefined): userId is number => typeof userId === 'number');
                      const selectableUsers = (userOptionsQuery.data ?? [])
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
                        <div key={field.key} className="mobile-subcard mobile-stack compact">
                          <Form.Item
                            label="用户"
                            name={[field.name, 'user_id']}
                            rules={[{ required: true, message: '请选择用户' }]}
                          >
                            <Select size="large" disabled={isLockedRow} options={selectableUsers} />
                          </Form.Item>
                          <Form.Item
                            label="权限"
                            name={[field.name, 'access_role']}
                            rules={[{ required: true, message: '请选择权限' }]}
                          >
                            <Select
                              size="large"
                              disabled={isLockedRow}
                              options={[
                                { value: 'viewer', label: 'viewer' },
                                { value: 'editor', label: 'editor' },
                                ...(canAssignManagerRole || rowAccessRole === 'manager'
                                  ? [{ value: 'manager', label: 'manager' }]
                                  : []),
                              ]}
                            />
                          </Form.Item>
                          {isOwnerRow ? (
                            <Tag color="blue">创建者</Tag>
                          ) : isProtectedManagerRow ? (
                            <Tag>当前角色不可编辑此用户</Tag>
                          ) : (
                            <Button danger onClick={() => remove(field.name)}>
                              移除用户
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Form.List>
            </section>
          </div>
        </Form>
      )}
    </MobilePage>
  );
}
