import { useEffect, useState, type ReactNode } from 'react';
import { cx } from './cx';
import { Icon } from './icons';
import { Inline } from './layout';
import { Text } from './typography';

export function Spinner({ size = 24, className, label = 'Loading' }: { size?: 16 | 20 | 24 | 32; className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={cx('inline-block shrink-0', className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 8 8" width={size} height={size} shapeRendering="crispEdges" className="anim-spin" fill="currentColor">
        <rect x="3" y="0" width="2" height="2" />
        <rect x="6" y="3" width="2" height="2" opacity="0.8" />
        <rect x="3" y="6" width="2" height="2" opacity="0.6" />
        <rect x="0" y="3" width="2" height="2" opacity="0.4" />
      </svg>
    </span>
  );
}

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';
const BADGE: Record<BadgeTone, string> = {
  neutral: 'bg-surface-3 text-text border-line',
  primary: 'bg-primary/20 text-primary border-primary/60',
  success: 'bg-success/15 text-success border-success/60',
  warning: 'bg-warning/15 text-warning border-warning/60',
  danger: 'bg-danger/15 text-danger border-danger/60',
  info: 'bg-info/15 text-info border-info/60',
};

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: BadgeTone; children?: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border-2 px-2 py-0.5 text-2xs font-bold leading-4', BADGE[tone], className)}>
      {dot ? <span className="size-2 bg-current" aria-hidden /> : null}
      {children}
    </span>
  );
}

const AVATAR_COLORS = ['bg-gem-blue', 'bg-gem-green', 'bg-gem-red', 'bg-primary-strong', 'bg-warning', 'bg-accent'];
export function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export type PresenceDot = 'online' | 'away' | 'offline' | undefined;

/** Square pixel avatar with initials and an optional presence dot. */
export function Avatar({ name, size = 'md', presence, src, className }: { name: string; size?: 'sm' | 'md' | 'lg' | 'xl'; presence?: PresenceDot; /** picture URL; initials are shown when absent or while it fails to load */ src?: string; className?: string }) {
  const dim = { sm: 'size-8 text-2xs', md: 'size-10 text-xs', lg: 'size-14 text-base', xl: 'size-24 text-xl' }[size];
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const showImg = !!src && !failed;
  const dot = { online: 'bg-success', away: 'bg-warning', offline: 'bg-faint' };
  return (
    <span className={cx('relative inline-flex shrink-0 items-center justify-center rounded-md border-2 border-bg font-pixel text-on-primary shadow-pixel-sm', dim, showImg ? 'bg-surface-3' : avatarColor(name), className)} data-avatar={showImg ? 'image' : 'initials'} aria-hidden>
      {showImg ? <img src={src} alt="" width={64} height={64} onError={() => setFailed(true)} className="pixelated size-full rounded-sm object-cover" /> : name.trim().slice(0, 2).toUpperCase() || '?'}
      {presence ? <span data-presence={presence} className={cx('absolute -bottom-1 -right-1 size-3 border-2 border-bg', dot[presence])} /> : null}
    </span>
  );
}

export function Progress({ value, max = 100, tone = 'primary', label }: { value: number; max?: number; tone?: 'primary' | 'accent' | 'warning' | 'danger'; label?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const color = { primary: 'bg-primary', accent: 'bg-accent', warning: 'bg-warning', danger: 'bg-danger' }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-3 w-full border-2 border-line bg-bg">
      <div className={cx('h-full', color)} style={{ width: `${Math.round(pct / 5) * 5}%` }} />
    </div>
  );
}

export type ConnectionBannerState = 'connected' | 'connecting' | 'reconnecting' | 'offline' | 'fatal';

export interface ConnectionBannerProps {
  state: ConnectionBannerState;
  /** attempt counter and retry countdown (seconds) for the reconnecting state */
  attempt?: number;
  retryInSec?: number | null;
  onRetry?: () => void;
  onLogin?: () => void;
  /** shown briefly after a recovery */
  justRecovered?: boolean;
}

const BANNER: Record<Exclude<ConnectionBannerState, 'connected'>, { tone: string; icon: 'wifi' | 'wifioff' | 'warn'; text: string }> = {
  connecting: { tone: 'bg-info text-on-primary', icon: 'wifi', text: 'Connecting…' },
  reconnecting: { tone: 'bg-warning text-on-primary', icon: 'wifioff', text: 'Connection lost — reconnecting' },
  offline: { tone: 'bg-danger text-on-primary', icon: 'wifioff', text: 'You are offline — waiting for network' },
  fatal: { tone: 'bg-danger text-on-primary', icon: 'warn', text: 'Session expired — please log in again' },
};

/** Sticky strip that tells the player whether the live connection is healthy. */
export function ConnectionBanner({ state, attempt, retryInSec, onRetry, onLogin, justRecovered }: ConnectionBannerProps) {
  if (state === 'connected') {
    if (!justRecovered) return null;
    return (
      <div role="status" data-testid="connection-banner" data-state="connected" className="z-banner flex min-h-9 items-center justify-center gap-2 bg-success px-4 py-1 text-xs font-bold text-on-primary anim-pop">
        <Icon name="check" size={16} /> Back online
      </div>
    );
  }
  const b = BANNER[state];
  return (
    <div role="status" aria-live="polite" data-testid="connection-banner" data-state={state} className={cx('z-banner flex min-h-9 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1 text-xs font-bold', b.tone)}>
      <Inline gap={2}>
        <Icon name={b.icon} size={16} className={state === 'reconnecting' || state === 'connecting' ? 'anim-blink' : undefined} />
        <span>{b.text}</span>
      </Inline>
      {state === 'reconnecting' && attempt ? (
        <Text as="span" size="2xs" className="text-on-primary opacity-80">
          attempt {attempt}
          {retryInSec ? ` · retry in ${retryInSec}s` : ''}
        </Text>
      ) : null}
      {(state === 'reconnecting' || state === 'offline') && onRetry ? (
        <button type="button" onClick={onRetry} className="min-h-7 rounded-sm border-2 border-on-primary/50 px-2 text-2xs font-bold underline">
          Retry now
        </button>
      ) : null}
      {state === 'fatal' && onLogin ? (
        <button type="button" onClick={onLogin} className="min-h-7 rounded-sm border-2 border-on-primary/50 px-2 text-2xs font-bold underline">
          Log in
        </button>
      ) : null}
    </div>
  );
}
