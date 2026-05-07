import { LogoutOutlined, SettingOutlined, TeamOutlined, UserOutlined, WalletOutlined } from '@ant-design/icons';
import { Button, Drawer, Typography } from 'antd';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Location } from 'react-router-dom';
import { Link, useLocation, useNavigationType } from 'react-router-dom';

import { useI18n } from '../../i18n';
import type { CurrentUser } from '../../api/types';
import { consumePendingNavigationDirection, useMobileNavigate } from '../navigation';
import { MobileShellRoutes } from './MobileShellRoutes';

interface MobileShellProps {
  user: CurrentUser;
  onLogout: () => Promise<void>;
}

interface MobileShellContextValue {
  openDrawer: () => void;
  activeLocationKey: string;
  transitionDirection: 'forward' | 'back' | 'replace' | null;
  transitionToken: number;
}

const MobileShellContext = createContext<MobileShellContextValue | null>(null);
const MAX_STACK_PAGES = 24;
const MOBILE_VIEWPORT_HEIGHT_VAR = '--mobile-visual-viewport-height';

function useCurrentLedgerId(pathname: string) {
  const match = pathname.match(/^\/mobile\/ledgers\/(\d+)/);
  return match?.[1] ?? null;
}

interface MobileShellStackEntry {
  historyIndex: number;
  key: string;
  location: Location;
}

function getHistoryIndex() {
  if (typeof window === 'undefined') {
    return 0;
  }

  return typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
}

function buildStackEntry(location: Location): MobileShellStackEntry {
  return {
    historyIndex: getHistoryIndex(),
    key: location.key,
    location,
  };
}

function syncStack(
  currentStack: MobileShellStackEntry[],
  currentLocation: Location,
  navigationType: ReturnType<typeof useNavigationType>,
) {
  const nextEntry = buildStackEntry(currentLocation);
  const existingKeyIndex = currentStack.findIndex((entry) => entry.key === nextEntry.key);

  if (existingKeyIndex >= 0) {
    return currentStack.map((entry, index) => (index === existingKeyIndex ? nextEntry : entry)).slice(0, existingKeyIndex + 1);
  }

  const existingHistoryIndex = currentStack.findIndex((entry) => entry.historyIndex === nextEntry.historyIndex);
  if (existingHistoryIndex >= 0) {
    return [...currentStack.slice(0, existingHistoryIndex), nextEntry];
  }

  if (navigationType === 'REPLACE') {
    return currentStack.length > 0 ? [...currentStack.slice(0, -1), nextEntry] : [nextEntry];
  }

  if (navigationType === 'POP') {
    return [nextEntry];
  }

  const nextStack = [...currentStack, nextEntry];
  return nextStack.length > MAX_STACK_PAGES ? nextStack.slice(nextStack.length - MAX_STACK_PAGES) : nextStack;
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
  const navigationType = useNavigationType();
  const navigate = useMobileNavigate();
  const { t } = useI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pageStack, setPageStack] = useState<MobileShellStackEntry[]>(() => [buildStackEntry(location)]);
  const [transitionDirection, setTransitionDirection] = useState<'forward' | 'back' | 'replace' | null>(null);
  const [transitionToken, setTransitionToken] = useState(0);
  const currentLedgerId = useCurrentLedgerId(location.pathname);
  const hasSeenFirstLocationRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    let animationFrameId = 0;

    const applyViewportHeight = () => {
      animationFrameId = 0;
      const nextHeight = Math.max(window.visualViewport?.height ?? window.innerHeight, 0);
      document.documentElement.style.setProperty(MOBILE_VIEWPORT_HEIGHT_VAR, `${nextHeight}px`);
    };

    const scheduleViewportHeightUpdate = () => {
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
      }
      animationFrameId = window.requestAnimationFrame(applyViewportHeight);
    };

    scheduleViewportHeightUpdate();

    window.addEventListener('resize', scheduleViewportHeightUpdate);
    window.addEventListener('orientationchange', scheduleViewportHeightUpdate);
    window.visualViewport?.addEventListener('resize', scheduleViewportHeightUpdate);
    window.visualViewport?.addEventListener('scroll', scheduleViewportHeightUpdate);

    return () => {
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
      }
      window.removeEventListener('resize', scheduleViewportHeightUpdate);
      window.removeEventListener('orientationchange', scheduleViewportHeightUpdate);
      window.visualViewport?.removeEventListener('resize', scheduleViewportHeightUpdate);
      window.visualViewport?.removeEventListener('scroll', scheduleViewportHeightUpdate);
      document.documentElement.style.removeProperty(MOBILE_VIEWPORT_HEIGHT_VAR);
    };
  }, []);

  useEffect(() => {
    setPageStack((currentStack) => syncStack(currentStack, location, navigationType));
  }, [location.hash, location.key, location.pathname, location.search, navigationType]);

  useEffect(() => {
    if (!hasSeenFirstLocationRef.current) {
      hasSeenFirstLocationRef.current = true;
      return;
    }

    const pendingDirection = consumePendingNavigationDirection();
    const nextDirection =
      pendingDirection ?? (navigationType === 'POP' ? 'back' : navigationType === 'REPLACE' ? 'replace' : 'forward');

    setTransitionDirection(nextDirection);
    setTransitionToken((value) => value + 1);
  }, [location.key, navigationType]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.key]);

  const canManageUsers = user.permission_group === 'superadmin' || user.permission_group === 'admin';
  const canManagePermissionGroups = user.permission_group === 'superadmin';

  const menuItems = useMemo(
    () => [
      { key: '/mobile/ledgers', icon: <WalletOutlined />, label: t('ui.shell.ledgers'), to: '/mobile/ledgers' },
      { key: '/mobile/settings', icon: <SettingOutlined />, label: t('ui.shell.settings'), to: '/mobile/settings' },
      ...(currentLedgerId
        ? [
            {
              key: `/mobile/ledgers/${currentLedgerId}`,
              icon: <WalletOutlined />,
              label: t('ui.shell.ledger'),
              to: `/mobile/ledgers/${currentLedgerId}`,
            },
            {
              key: `/mobile/ledgers/${currentLedgerId}/edit`,
              icon: <SettingOutlined />,
              label: t('ui.shell.ledger_settings'),
              to: `/mobile/ledgers/${currentLedgerId}/edit`,
            },
          ]
        : []),
      ...(canManageUsers
        ? [{ key: '/mobile/users', icon: <UserOutlined />, label: t('ui.shell.users'), to: '/mobile/users' }]
        : []),
      ...(canManagePermissionGroups
        ? [{ key: '/mobile/groups', icon: <TeamOutlined />, label: t('ui.shell.groups'), to: '/mobile/groups' }]
        : []),
    ],
    [canManagePermissionGroups, canManageUsers, currentLedgerId, t],
  );

  return (
    <MobileShellContext.Provider
      value={{
        openDrawer: () => setDrawerOpen(true),
        activeLocationKey: location.key,
        transitionDirection,
        transitionToken,
      }}
    >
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
              {t('ui.shell.logout')}
            </Button>
          </div>
        </Drawer>

        <div className="mobile-shell-stage">
          {pageStack.map((entry, index) => {
            const active = index === pageStack.length - 1;
            return (
              <div
                key={entry.key}
                className={`mobile-shell-layer${active ? ' active' : ' inactive'}`}
                aria-hidden={!active}
              >
                <MobileShellRoutes location={entry.location} user={user} />
              </div>
            );
          })}
        </div>
      </div>
    </MobileShellContext.Provider>
  );
}
