import { ApiOutlined, AppstoreOutlined, ControlOutlined, LogoutOutlined, SettingOutlined, TeamOutlined, UserOutlined, WalletOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Layout, Menu, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { useI18n } from '../i18n';
import { api } from '../api/client';
import type { CurrentUser, InstalledPlugin } from '../api/types';

const { Header, Content, Sider } = Layout;

interface AppShellProps {
  user: CurrentUser;
  onLogout: () => Promise<void>;
}

export function AppShell({ user, onLogout }: AppShellProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();

  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';
  const canManagePermissionGroups = user.permission_group === 'superadmin';
  const pluginsQuery = useQuery({
    queryKey: ['system-plugins'],
    queryFn: () => api.get<InstalledPlugin[]>('/system/plugins'),
    enabled: canManagePermissionGroups,
  });
  const webuiPlugins = canManagePermissionGroups
    ? (pluginsQuery.data ?? []).filter(
        (plugin) => plugin.has_webui && plugin.runtime_state === 'enabled',
      )
    : [];
  const pluginPageItems = webuiPlugins.map((plugin) => ({
    key: `/system/plugins/${plugin.plugin_id}`,
    label: <Link to={`/system/plugins/${plugin.plugin_id}`}>{plugin.name}</Link>,
  }));

  const menuItems: MenuProps['items'] = [
    { key: '/ledgers', icon: <WalletOutlined />, label: <Link to="/ledgers">{t('ui.shell.ledgers')}</Link> },
    { key: '/settings', icon: <SettingOutlined />, label: <Link to="/settings">{t('ui.shell.settings')}</Link> },
    { key: '/models', icon: <ApiOutlined />, label: <Link to="/models">{t('ui.shell.models')}</Link> },
    ...(canManageUsers ? [{ key: '/users', icon: <UserOutlined />, label: <Link to="/users">{t('ui.shell.users')}</Link> }] : []),
    ...(canManagePermissionGroups
      ? [{ key: '/groups', icon: <TeamOutlined />, label: <Link to="/groups">{t('ui.shell.groups')}</Link> }]
      : []),
    ...(canManagePermissionGroups
      ? [{ key: '/system', icon: <ControlOutlined />, label: <Link to="/system">{t('ui.shell.system')}</Link> }]
      : []),
    ...(pluginPageItems.length > 0
      ? [{ key: 'plugin-pages', icon: <AppstoreOutlined />, label: t('ui.system.plugin_pages'), children: pluginPageItems }]
      : []),
  ];

  const pluginPageKey = pluginPageItems.find((item) => location.pathname === item.key)?.key;
  const selectedKey = pluginPageKey
    ?? menuItems.find((item) => typeof item?.key === 'string' && location.pathname.startsWith(item.key))?.key
    ?? '/ledgers';
  const [openMenuKeys, setOpenMenuKeys] = useState<string[]>([]);

  useEffect(() => {
    if (pluginPageKey) {
      setOpenMenuKeys((current) => (current.includes('plugin-pages') ? current : [...current, 'plugin-pages']));
    }
  }, [pluginPageKey]);

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider className="app-sidebar" breakpoint="lg" collapsedWidth="0" theme="light">
        <div className="logo">BillWeave</div>
        <Menu
          mode="inline"
          selectedKeys={[String(selectedKey)]}
          openKeys={openMenuKeys}
          onOpenChange={setOpenMenuKeys}
          items={menuItems}
        />
      </Sider>
      <Layout>
        <Header className="app-header">
          <div className="user-summary">
            <Typography.Text className="user-summary-name">{user.username}</Typography.Text>
            {user.email ? (
              <Typography.Text className="user-summary-email" type="secondary">
                {user.email}
              </Typography.Text>
            ) : null}
          </div>
          <Button
            icon={<LogoutOutlined />}
            onClick={async () => {
              await onLogout();
              navigate('/');
            }}
          >
            {t('ui.shell.logout')}
          </Button>
        </Header>
        <Content className="app-content">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
