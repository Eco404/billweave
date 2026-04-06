import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { NavigateOptions, To } from 'react-router-dom';
import { useLocation, useNavigate } from 'react-router-dom';

type MobileNavigationDirection = 'forward' | 'back' | 'replace';

type MobileNavigate = {
  (to: To, options?: NavigateOptions): void;
  (delta: number): void;
};

const PENDING_NAVIGATION_DIRECTION_KEY = 'billweave.mobile.pending-nav-direction';
const ROUTE_STATE_PREFIX = 'billweave.mobile.route-state';

function getHistoryIndex() {
  if (typeof window === 'undefined') {
    return 0;
  }
  return typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
}

function arraysEqual(left: number[], right: number[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function persistPendingNavigationDirection(direction: MobileNavigationDirection) {
  try {
    sessionStorage.setItem(PENDING_NAVIGATION_DIRECTION_KEY, direction);
  } catch {
    // Ignore storage failures on limited environments.
  }
}

export function consumePendingNavigationDirection(): MobileNavigationDirection | null {
  try {
    const direction = sessionStorage.getItem(PENDING_NAVIGATION_DIRECTION_KEY) as MobileNavigationDirection | null;
    sessionStorage.removeItem(PENDING_NAVIGATION_DIRECTION_KEY);
    return direction;
  } catch {
    return null;
  }
}

function readSessionState<T>(key: string, fallback: T) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeSessionState(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage failures on limited environments.
  }
}

function getRouteStateStorageKey(scope: string, locationKey: string) {
  return `${ROUTE_STATE_PREFIX}:${scope}:${locationKey}`;
}

export function useMobileNavigate(): MobileNavigate {
  const navigate = useNavigate();

  return useCallback(
    ((to: To | number, options?: NavigateOptions) => {
      if (typeof to === 'number') {
        persistPendingNavigationDirection(to < 0 ? 'back' : 'forward');
        navigate(to);
        return;
      }

      persistPendingNavigationDirection(options?.replace ? 'replace' : 'forward');
      navigate(to, options);
    }) as MobileNavigate,
    [navigate],
  );
}

export function useMobileBack(fallback?: To) {
  const navigate = useMobileNavigate();

  return useCallback(() => {
    if (getHistoryIndex() > 0) {
      navigate(-1);
      return;
    }

    if (fallback) {
      navigate(fallback, { replace: true });
    }
  }, [fallback, navigate]);
}

export function useMobileRouteState<T>(scope: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const location = useLocation();
  const storageKey = useMemo(() => getRouteStateStorageKey(scope, location.key), [location.key, scope]);
  const [state, setState] = useState<T>(() => readSessionState(storageKey, initialValue));

  useEffect(() => {
    writeSessionState(storageKey, state);
  }, [state, storageKey]);

  return [state, setState];
}

export function normalizeExpenseIds(ids: number[]) {
  return [...ids].sort((left, right) => left - right);
}

export function sameExpenseIds(left: number[], right: number[]) {
  return arraysEqual(normalizeExpenseIds(left), normalizeExpenseIds(right));
}
