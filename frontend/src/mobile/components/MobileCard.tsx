import type { ReactNode } from 'react';

import { translate } from '../../i18n';

interface MobileCardProps {
  children: ReactNode;
  className?: string;
}

interface MobilePanelCardProps extends MobileCardProps {
  compact?: boolean;
}

interface MobileSectionCardProps extends MobileCardProps {
  title: ReactNode;
  count?: ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
  headerExtra?: ReactNode;
  bodyClassName?: string;
}

function joinClassNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function MobileCard({ children, className }: MobileCardProps) {
  return <section className={joinClassNames('mobile-surface-card', className)}>{children}</section>;
}

export function MobilePanelCard({ children, className, compact = false }: MobilePanelCardProps) {
  return (
    <MobileCard className={joinClassNames('mobile-panel', compact && 'mobile-stack compact', className)}>
      {children}
    </MobileCard>
  );
}

export function MobileCardTitle({ children }: { children: ReactNode }) {
  return <div className="mobile-card-title">{children}</div>;
}

export function MobileSectionCard({
  title,
  count,
  expanded,
  onToggle,
  headerExtra,
  bodyClassName,
  children,
  className,
}: MobileSectionCardProps) {
  return (
    <MobileCard className={className}>
      <div className="mobile-section-header">
        <div className="mobile-section-title">
          <strong>{title}</strong>
          {count}
        </div>
        {headerExtra ??
          (onToggle ? (
            <button type="button" className="mobile-section-toggle" onClick={onToggle}>
              {expanded ? translate('ui.common.collapse') : translate('ui.common.expand')}
            </button>
          ) : null)}
      </div>

      {expanded !== false ? <div className={joinClassNames('mobile-section-body', bodyClassName)}>{children}</div> : null}
    </MobileCard>
  );
}
