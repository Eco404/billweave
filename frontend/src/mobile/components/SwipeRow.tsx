import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

interface SwipeAction {
  key: string;
  icon: ReactNode;
  label: string;
  tone?: 'default' | 'warning' | 'danger';
  onClick: () => void;
}

interface SwipeRowProps {
  children: ReactNode;
  actions: SwipeAction[];
  disabled?: boolean;
}

// Keep these in sync with mobile.css:
// 36px button width + 6px inter-button spacing = 42px per action slot,
// plus an extra leading gap so the opened card doesn't touch the first button.
const ACTION_WIDTH = 42;
const ACTION_LEADING_GAP = 10;

export function SwipeRow({ children, actions, disabled = false }: SwipeRowProps) {
  const rowId = useId();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState(0);
  const [transitionEnabled, setTransitionEnabled] = useState(true);
  const dragRef = useRef({
    active: false,
    startX: 0,
    startOffset: 0,
    moved: false,
  });
  const suppressClickRef = useRef(false);

  if (disabled || actions.length === 0) {
    return <div className="mobile-swipe-disabled">{children}</div>;
  }

  const maxOffset = actions.length * ACTION_WIDTH + ACTION_LEADING_GAP;
  useEffect(() => {
    if (offset === 0) {
      return;
    }

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (!rowRef.current?.contains(event.target as Node)) {
        setTransitionEnabled(true);
        setOffset(0);
      }
    };

    const handleRowOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ rowId: string }>).detail;
      if (detail.rowId !== rowId) {
        setTransitionEnabled(true);
        setOffset(0);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('mobile-swipe-open', handleRowOpen as EventListener);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('mobile-swipe-open', handleRowOpen as EventListener);
    };
  }, [offset, rowId]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragRef.current = {
      active: true,
      startX: event.clientX,
      startOffset: offset,
      moved: false,
    };
    suppressClickRef.current = false;
    setTransitionEnabled(false);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) {
      return;
    }

    const deltaX = event.clientX - dragRef.current.startX;
    const nextOffset = Math.max(-maxOffset, Math.min(0, dragRef.current.startOffset + deltaX));

    if (Math.abs(deltaX) > 8) {
      dragRef.current.moved = true;
      suppressClickRef.current = true;
    }

    setOffset(nextOffset);
  };

  const finishSwipe = () => {
    if (!dragRef.current.active) {
      return;
    }

    dragRef.current.active = false;
    setTransitionEnabled(true);
    const nextOffset = offset <= -maxOffset / 3 ? -maxOffset : 0;
    setOffset(nextOffset);

    if (nextOffset < 0) {
      window.dispatchEvent(new CustomEvent('mobile-swipe-open', { detail: { rowId } }));
    }
  };

  return (
    <div ref={rowRef} className="mobile-swipe-row">
      <div className="mobile-swipe-actions" style={{ width: maxOffset }}>
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            className={`mobile-swipe-action ${action.tone ?? 'default'}`}
            aria-label={action.label}
            title={action.label}
            onClick={() => {
              setOffset(0);
              action.onClick();
            }}
          >
            <span className="mobile-swipe-action-icon">{action.icon}</span>
          </button>
        ))}
      </div>

      <div
        className="mobile-swipe-content"
        style={{
          transform: `translateX(${offset}px)`,
          transition: transitionEnabled ? 'transform 0.22s ease' : 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishSwipe}
        onPointerCancel={finishSwipe}
        onClickCapture={(event) => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
