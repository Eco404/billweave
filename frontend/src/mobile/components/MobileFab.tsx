import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface MobileFabProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
}

export function MobileFab({ children, className, ...props }: MobileFabProps) {
  return (
    <div className="mobile-fab-wrap">
      <button type="button" className={`mobile-fab${className ? ` ${className}` : ''}`} {...props}>
        {children}
      </button>
    </div>
  );
}
