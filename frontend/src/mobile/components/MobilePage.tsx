import { ArrowLeftOutlined, MenuOutlined } from '@ant-design/icons';
import { Button, Space } from 'antd';
import type { ReactNode } from 'react';
import { useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useMobileBack } from '../navigation';
import { useMobileShell } from '../layout/MobileShell';

const MOBILE_PAGE_TRANSITIONS_ENABLED = true;
const MOBILE_PAGE_TRANSITION_DURATION_MS = 320;

interface MobilePageProps {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  floatingAction?: ReactNode;
  leftActions?: ReactNode;
  rightActions?: ReactNode;
  leftMode?: 'menu' | 'back';
  onBack?: () => void;
  backFallback?: string;
  stickyFooter?: ReactNode;
  fullBleed?: boolean;
  bodyClassName?: string;
}

export function MobilePage({
  title,
  subtitle,
  children,
  floatingAction,
  leftActions,
  rightActions,
  leftMode = 'menu',
  onBack,
  backFallback,
  stickyFooter,
  fullBleed = false,
  bodyClassName,
}: MobilePageProps) {
  const { openDrawer, activeLocationKey, transitionDirection, transitionToken } = useMobileShell();
  const handleBack = useMobileBack(backFallback);
  const location = useLocation();
  const [transitionClass, setTransitionClass] = useState('');
  const hasStickyFooterSlot = stickyFooter !== undefined;
  const hasFloatingActionSlot = floatingAction !== undefined;
  const isActive = activeLocationKey === location.key;

  useLayoutEffect(() => {
    if (!MOBILE_PAGE_TRANSITIONS_ENABLED || !isActive || !transitionDirection || transitionDirection === 'replace') {
      setTransitionClass('');
      return;
    }

    const nextClass =
      transitionDirection === 'back' ? 'mobile-page-transition-back' : 'mobile-page-transition-forward';

    setTransitionClass(nextClass);
    const timer = window.setTimeout(() => {
      setTransitionClass('');
    }, MOBILE_PAGE_TRANSITION_DURATION_MS + 20);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isActive, transitionDirection, transitionToken]);

  return (
    <div className={`mobile-page${transitionClass ? ` ${transitionClass}` : ''}`}>
      <header className="mobile-page-header">
        <div className="mobile-page-header-inner">
          <div className="mobile-page-side mobile-page-left">
            <Button
              className="mobile-icon-button"
              shape="circle"
              icon={leftMode === 'back' ? <ArrowLeftOutlined /> : <MenuOutlined />}
              onClick={leftMode === 'back' ? (onBack ?? handleBack) : openDrawer}
            />
            {leftActions}
          </div>

          <div className="mobile-page-title-wrap">
            <div className="mobile-page-title">{title}</div>
            {subtitle ? <div className="mobile-page-subtitle">{subtitle}</div> : null}
          </div>

          <Space size={8} className="mobile-page-side mobile-page-right">
            {rightActions}
          </Space>
        </div>
      </header>

      <div className="mobile-page-scroll">
        <main
          className={`mobile-page-body${fullBleed ? ' full-bleed' : ''}${bodyClassName ? ` ${bodyClassName}` : ''}`}
        >
          {children}
        </main>
      </div>

      {hasStickyFooterSlot || hasFloatingActionSlot ? (
        <div className="mobile-page-overlay-scene">
          {hasStickyFooterSlot ? (
            <div className={`mobile-sticky-footer${stickyFooter ? '' : ' mobile-sticky-footer-empty'}`}>{stickyFooter}</div>
          ) : null}
          {hasFloatingActionSlot ? <div className="mobile-floating-action-layer">{floatingAction}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
