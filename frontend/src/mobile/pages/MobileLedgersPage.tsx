import {
  DeleteOutlined,
  InboxOutlined,
  PlusOutlined,
  PushpinOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Empty, Input, Space, Tag, Typography } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import type { CurrentUser, Ledger } from '../../api/types';
import { MobilePanelCard, MobileSectionCard } from '../components/MobileCard';
import { MobileFab } from '../components/MobileFab';
import { MobilePage } from '../components/MobilePage';
import { SwipeRow } from '../components/SwipeRow';
import { useMobileNavigate } from '../navigation';
import { getPreferredQuickEntryLedgerId, setPreferredQuickEntryLedgerId } from '../preferences';
import { canWriteLedger } from '../presentation';

interface MobileLedgersPageProps {
  user: CurrentUser;
}

function sortLedgers(ledgers: Ledger[]) {
  return [...ledgers].sort((left, right) => {
    if (left.is_pinned !== right.is_pinned) {
      return left.is_pinned ? -1 : 1;
    }
    return left.name.localeCompare(right.name, 'zh-CN');
  });
}

export function MobileLedgersPage({ user }: MobileLedgersPageProps) {
  const navigate = useMobileNavigate();
  const queryClient = useQueryClient();
  const [searchOpen, setSearchOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [quickPickerOpen, setQuickPickerOpen] = useState(false);
  const pressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const ledgersQuery = useQuery({
    queryKey: ['ledgers'],
    queryFn: () => api.get<Ledger[]>('/ledgers'),
  });

  const preferenceMutation = useMutation({
    mutationFn: ({
      ledgerId,
      payload,
    }: {
      ledgerId: number;
      payload: { is_pinned?: boolean; is_archived?: boolean };
    }) => api.patch<Ledger>(`/ledgers/${ledgerId}/preferences`, payload),
    onMutate: async ({ ledgerId, payload }) => {
      await queryClient.cancelQueries({ queryKey: ['ledgers'] });
      const previousLedgers = queryClient.getQueryData<Ledger[]>(['ledgers']);

      queryClient.setQueryData<Ledger[]>(['ledgers'], (current) =>
        (current ?? []).map((ledger) => (ledger.id === ledgerId ? { ...ledger, ...payload } : ledger)),
      );

      if (payload.is_archived === true) {
        setArchivedExpanded(true);
      }

      return { previousLedgers };
    },
    onError: (_error, _variables, context) => {
      if (context?.previousLedgers) {
        queryClient.setQueryData(['ledgers'], context.previousLedgers);
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
    },
  });

  const normalizedKeyword = keyword.trim().toLowerCase();
  const filteredLedgers = sortLedgers(
    (ledgersQuery.data ?? []).filter((ledger) => {
      if (!normalizedKeyword) {
        return true;
      }
      return (
        ledger.name.toLowerCase().includes(normalizedKeyword) ||
        ledger.currency.toLowerCase().includes(normalizedKeyword)
      );
    }),
  );
  const visibleLedgers = filteredLedgers.filter((ledger) => !ledger.is_archived);
  const archivedLedgers = filteredLedgers.filter((ledger) => ledger.is_archived);
  const writableLedgers = visibleLedgers.filter((ledger) => canWriteLedger(ledger.current_user_role));
  const preferredQuickEntryLedgerId = getPreferredQuickEntryLedgerId();

  const openQuickEntry = () => {
    if (writableLedgers.length === 0) {
      return;
    }
    const preferredLedger =
      writableLedgers.find((ledger) => ledger.id === preferredQuickEntryLedgerId) ?? writableLedgers[0];
    navigate(`/mobile/ledgers/${preferredLedger.id}/expenses/new`);
  };

  const handleSearchToggle = () => {
    if (searchOpen) {
      setSearchOpen(false);
      setKeyword('');
      return;
    }
    setSearchOpen(true);
  };

  const handleQuickButtonPressStart = () => {
    longPressTriggeredRef.current = false;
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
    }
    pressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setQuickPickerOpen(true);
    }, 520);
  };

  const handleQuickButtonPressEnd = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('mobile-overlay-open', quickPickerOpen);
    document.body.classList.toggle('mobile-overlay-open', quickPickerOpen);

    return () => {
      document.documentElement.classList.remove('mobile-overlay-open');
      document.body.classList.remove('mobile-overlay-open');
    };
  }, [quickPickerOpen]);

  const renderLedgerRow = (ledger: Ledger, archived = false) => (
    <div className={archived ? 'mobile-archived-ledger-card' : 'mobile-surface-card'}>
      <div className={`mobile-ledger-item${archived ? ' archived' : ''}`} onClick={() => navigate(`/mobile/ledgers/${ledger.id}`)}>
        <div className="mobile-ledger-main">
          <div className="mobile-ledger-title-row">
            <Typography.Text className="mobile-ledger-title">{ledger.name}</Typography.Text>
            {ledger.is_pinned ? <Tag color="gold">置顶</Tag> : null}
          </div>
          <Space size={[6, 6]} wrap>
            <Tag>{ledger.currency}</Tag>
            <Tag color="blue">{ledger.current_user_role}</Tag>
            {!archived ? (
              ledger.settlement_mode === 'scheduled' ? (
                <Tag color="purple">{ledger.settlement_cycle === 'weekly' ? '每周结算' : '每月结算'}</Tag>
              ) : (
                <Tag>手动结算</Tag>
              )
            ) : null}
          </Space>
        </div>
      </div>
    </div>
  );

  return (
    <MobilePage
      title="账本"
      floatingAction={
        <MobileFab
          draggable={false}
          disabled={writableLedgers.length === 0}
          onPointerDown={handleQuickButtonPressStart}
          onPointerUp={handleQuickButtonPressEnd}
          onPointerLeave={handleQuickButtonPressEnd}
          onContextMenu={(event) => {
            event.preventDefault();
            handleQuickButtonPressEnd();
            setQuickPickerOpen(true);
          }}
          onClick={() => {
            if (longPressTriggeredRef.current) {
              longPressTriggeredRef.current = false;
              return;
            }
            openQuickEntry();
          }}
        >
          <PlusOutlined />
        </MobileFab>
      }
      rightActions={
        <div className="mobile-toolbar-group">
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<SearchOutlined />}
            onClick={handleSearchToggle}
          />
          <Button
            className="mobile-icon-button"
            shape="circle"
            icon={<PlusOutlined />}
            onClick={() => navigate('/mobile/ledgers/new')}
          />
        </div>
      }
    >
      {searchOpen ? (
        <MobilePanelCard>
          <Input allowClear size="large" placeholder="搜索账本" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
        </MobilePanelCard>
      ) : null}

      <section className="mobile-stack">
        {ledgersQuery.isLoading ? (
          <MobilePanelCard>
            <Typography.Text type="secondary">正在加载账本...</Typography.Text>
          </MobilePanelCard>
        ) : visibleLedgers.length === 0 ? (
          <MobilePanelCard>
            <Empty description="当前没有可用账本" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </MobilePanelCard>
        ) : (
          visibleLedgers.map((ledger) => (
            <SwipeRow
              key={ledger.id}
              actions={[
                {
                  key: 'pin',
                  icon: <PushpinOutlined />,
                  label: ledger.is_pinned ? '取消置顶' : '置顶',
                  onClick: () =>
                    preferenceMutation.mutate({
                      ledgerId: ledger.id,
                      payload: { is_pinned: !ledger.is_pinned },
                    }),
                },
                {
                  key: 'archive',
                  icon: <InboxOutlined />,
                  label: '归档',
                  tone: 'warning',
                  onClick: () =>
                    preferenceMutation.mutate({
                      ledgerId: ledger.id,
                      payload: { is_archived: true },
                    }),
                },
                ...(ledger.created_by_user_id === user.id
                  ? [
                      {
                        key: 'delete',
                        icon: <DeleteOutlined />,
                        label: '删除',
                        tone: 'danger' as const,
                        onClick: () => navigate(`/mobile/ledgers/${ledger.id}/delete`),
                      },
                    ]
                  : []),
              ]}
            >
              {renderLedgerRow(ledger)}
            </SwipeRow>
          ))
        )}
      </section>

      {archivedLedgers.length > 0 ? (
        <MobileSectionCard
          title="已归档账本"
          count={<Typography.Text type="secondary">{`${archivedLedgers.length} 个`}</Typography.Text>}
          expanded={archivedExpanded}
          onToggle={() => setArchivedExpanded((value) => !value)}
          bodyClassName="mobile-archived-list"
        >
          {archivedLedgers.map((ledger) => (
            <SwipeRow
              key={ledger.id}
              actions={[
                {
                  key: 'unarchive',
                  icon: <InboxOutlined />,
                  label: '取消归档',
                  tone: 'warning',
                  onClick: () =>
                    preferenceMutation.mutate({
                      ledgerId: ledger.id,
                      payload: { is_archived: false },
                    }),
                },
                ...(ledger.created_by_user_id === user.id
                  ? [
                      {
                        key: 'delete',
                        icon: <DeleteOutlined />,
                        label: '删除',
                        tone: 'danger' as const,
                        onClick: () => navigate(`/mobile/ledgers/${ledger.id}/delete`),
                      },
                    ]
                  : []),
              ]}
            >
              {renderLedgerRow(ledger, true)}
            </SwipeRow>
          ))}
        </MobileSectionCard>
      ) : null}

      <Drawer
        open={quickPickerOpen}
        onClose={() => setQuickPickerOpen(false)}
        placement="bottom"
        height="auto"
        closable={false}
        destroyOnHidden
        rootClassName="mobile-drawer"
      >
        <div className="mobile-stack">
          <Typography.Title level={5} style={{ margin: 0 }}>
            选择快捷记账默认账本
          </Typography.Title>
          {writableLedgers.length > 0 ? (
            writableLedgers.map((ledger) => {
              const active = preferredQuickEntryLedgerId === ledger.id;
              return (
                <button
                  key={ledger.id}
                  type="button"
                  className="mobile-sheet-option"
                  onClick={() => {
                    setPreferredQuickEntryLedgerId(ledger.id);
                    setQuickPickerOpen(false);
                  }}
                >
                  <span>{ledger.name}</span>
                  {active ? <Tag color="blue">当前默认</Tag> : null}
                </button>
              );
            })
          ) : (
            <Typography.Text type="secondary">当前没有可直接记账的账本。</Typography.Text>
          )}
        </div>
      </Drawer>
    </MobilePage>
  );
}
