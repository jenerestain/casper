import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Connection } from './connection';
import type { ClientState } from './store';
import type { ConnectionStatus } from './socket';

export function useClientState(conn: Connection): ClientState {
  return useSyncExternalStore(conn.store.subscribe, conn.store.getState, conn.store.getState);
}

export function useConnectionStatus(conn: Connection): ConnectionStatus {
  return useSyncExternalStore(conn.subscribeStatus, conn.getStatus, conn.getStatus);
}

/** Re-render every `ms` while `active` (countdowns). */
export function useTicker(active: boolean, ms = 1000): number {
  const tick = useRef(0);
  const sub = (fn: () => void) => {
    if (!active) return () => {};
    const t = setInterval(() => {
      tick.current += 1;
      fn();
    }, ms);
    return () => clearInterval(t);
  };
  return useSyncExternalStore(sub, () => tick.current, () => 0);
}

export function useEffectOnce(fn: () => void | (() => void)): void {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fn, []);
}

export function useMediaQuery(query: string): boolean {
  const sub = (fn: () => void) => {
    const m = window.matchMedia(query);
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  };
  return useSyncExternalStore(sub, () => window.matchMedia(query).matches, () => false);
}
