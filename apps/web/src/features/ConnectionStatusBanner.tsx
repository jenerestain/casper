import { useEffect, useRef, useState } from 'react';
import { ConnectionBanner, type ConnectionBannerState } from '../design-system';
import type { Connection } from '../lib/connection';
import { useConnectionStatus, useTicker } from '../lib/hooks';
import { loginUrl } from '../lib/kratos';

/** Binds the socket's connection status to the design-system banner (with a short "back online" flash). */
export function ConnectionStatusBanner({ conn }: { conn: Connection }) {
  const status = useConnectionStatus(conn);
  const [flash, setFlash] = useState(false);
  const prev = useRef(status.phase);
  const down = useRef(false);

  useEffect(() => {
    const p = status.phase;
    if (p === 'reconnecting' || p === 'offline') down.current = true;
    if (p === 'connected' && down.current) {
      down.current = false;
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 2500);
      prev.current = p;
      return () => clearTimeout(t);
    }
    prev.current = p;
  }, [status.phase]);

  useTicker(status.phase === 'reconnecting');
  const state: ConnectionBannerState = status.phase === 'connected' || status.phase === 'idle' ? 'connected' : status.phase === 'syncing' ? (status.everConnected ? 'reconnecting' : 'connecting') : status.phase;
  const retryIn = status.retryAt ? Math.max(0, Math.ceil((status.retryAt - Date.now()) / 1000)) : null;
  return (
    <ConnectionBanner
      state={state}
      attempt={status.attempt}
      retryInSec={retryIn}
      justRecovered={flash}
      onRetry={() => conn.socket.reconnectNow()}
      onLogin={() => location.assign(loginUrl(location.pathname + location.search))}
    />
  );
}
