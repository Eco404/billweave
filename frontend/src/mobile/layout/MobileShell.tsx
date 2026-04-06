import { LogoutOutlined, SettingOutlined, TeamOutlined, UserOutlined, WalletOutlined } from '@ant-design/icons';
import { Button, Drawer, Typography } from 'antd';
import { createContext, useContext, useMemo, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import type { CurrentUser } from '../../api/types';
import { useMobileNavigate } from '../navigation';

interface MobileShellProps {
  user: CurrentUser;
  onLogout: () => Promise<void>;
}

interface MobileShellContextValue {
  openDrawer: () => void;
}

const MobileShellContext = createContext<MobileShellContextValue | null>(null);

function useCurrentLedgerId(pathname: string) {
  const match = pathname.match(/^\/mobile\/ledgers\/(\d+)/);
  return match?.[1] ?? null;
}

export function useMobileShell() {
  const context = useContext(MobileShellContext);
  if (!context) {
    throw new Error('useMobileShell must be used inside MobileShell');
  }
  return context;
}

export function MobileShell({ user, onLogout }: MobileShellProps) {
  const location = useLocation();
  const navigate = useMobileNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const currentLedgerId = useCurrentLedgerId(location.pathname);

  const menuItems = useMemo(
    () => [
      { key: '/mobile/ledgers', icon: <WalletOutlined />, label: '账本', to: '/mobile/ledgers' },
      { key: '/mobile/settings', icon: <SettingOutlined />, label: '账号设置', to: '/mobile/settings' },
      ...(currentLedgerId
        ? [
            {
              key: `/mobile/ledgers/${currentLedgerId}`,
              icon: <WalletOutlined />,
              label: '账单',
              to: `/mobile/ledgers/${currentLedgerId}`,
            },
            {
              key: `/mobile/ledgers/${currentLedgerId}/edit`,
              icon: <SettingOutlined />,
              label: '账本设置',
              to: `/mobile/ledgers/${currentLedgerId}/edit`,
            },
          ]
        : []),
      ...(user.is_superadmin
        ? [
            { key: '/mobile/users', icon: <UserOutlined />, label: '用户管理', to: '/mobile/users' },
            { key: '/mobile/groups', icon: <TeamOutlined />, label: '用户组', to: '/mobile/groups' },
          ]
        : []),
    ],
    [currentLedgerId, user.is_superadmin],
  );

  return (
    <MobileShellContext.Provider value={{ openDrawer: () => setDrawerOpen(true) }}>
      <div className="mobile-shell">
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          placement="left"
          width={284}
          closable={false}
          rootClassName="mobile-drawer"
        >
          <div className="mobile-drawer-content">
            <div className="mobile-drawer-header">
              <div>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  BillWeave
                </Typography.Title>
                <Typography.Text>{user.username}</Typography.Text>
                {user.email ? <Typography.Text type="secondary">{user.email}</Typography.Text> : null}
              </div>
            </div>

            <div className="mobile-drawer-menu">
              {menuItems.map((item) => {
                const active = location.pathname === item.key || location.pathname.startsWith(`${item.key}/`);
                return (
                  <Link
                    key={item.key}
                    to={item.to}
                    className={`mobile-drawer-link${active ? ' active' : ''}`}
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span className="mobile-drawer-link-icon">{item.icon}</span>
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>

            <Button
              className="mobile-drawer-logout"
              icon={<LogoutOutlined />}
              onClick={async () => {
                await onLogout();
                setDrawerOpen(false);
                navigate('/mobile');
              }}
            >
              退出登录
            </Button>
          </div>
        </Drawer>

        <Outlet />
      </div>
    </MobileShellContext.Provider>
  );
}
