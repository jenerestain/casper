import type { ReactNode } from 'react';
import { Avatar, Badge, GemIcon, Icon, Inline, Stack, Text, cx, gemLabel, type PresenceDot } from '../../design-system';
import { COLORS, GEMS, type Card, type Color, type Gem, type Noble, type Tokens } from '../../lib/protocol';

/** A row of gem-count chips, e.g. a player's tokens or the bank. */
export function GemCounts({ tokens, size = 16, hideZero, gold = true }: { tokens: Tokens; size?: 16 | 20 | 24; hideZero?: boolean; gold?: boolean }) {
  return (
    <Inline gap={2} wrap>
      {GEMS.filter((g) => gold || g !== 'gold')
        .filter((g) => !hideZero || tokens[g] > 0)
        .map((g) => (
          <span key={g} className="inline-flex items-center gap-1" data-testid={`gem-count-${g}`} title={`${gemLabel(g)}: ${tokens[g]}`}>
            <GemIcon gem={g} size={size} label={false} />
            <span className="font-pixel text-2xs tabular-nums">{tokens[g]}</span>
          </span>
        ))}
    </Inline>
  );
}

/** Permanent discounts (purchased cards by colour). */
export function BonusCounts({ bonuses }: { bonuses: Record<Color, number> }) {
  return (
    <Inline gap={2} wrap>
      {COLORS.map((c) => (
        <span key={c} className="inline-flex items-center gap-1" title={`${gemLabel(c)} discount: ${bonuses[c]}`}>
          <span className="inline-flex size-5 items-center justify-center rounded-sm border-2 border-bg text-2xs font-bold leading-none text-on-primary max-sm:size-4" style={{ background: `var(--color-gem-${c})`, color: c === 'black' ? 'var(--color-text)' : undefined }}>
            {bonuses[c]}
          </span>
        </span>
      ))}
    </Inline>
  );
}

/** `remaining` = what is still to pay per colour after discounts (defaults to the printed cost). */
export function CostPips({ cost, remaining }: { cost: readonly number[]; remaining?: readonly number[] }) {
  return (
    <Inline gap={1} wrap>
      {COLORS.map((c, i) => {
        const raw = cost[i] ?? 0;
        if (raw === 0) return null;
        const left = remaining ? (remaining[i] ?? raw) : raw;
        return (
          <span key={c} className={cx('inline-flex items-center gap-0.5 rounded-sm border-2 border-bg px-1 text-2xs font-bold', c === 'white' ? 'text-on-primary' : 'text-text', left === 0 && 'opacity-50')} style={{ background: `var(--color-gem-${c})` }} title={remaining && left !== raw ? `${gemLabel(c)}: ${left} of ${raw} still to pay (discounts cover ${raw - left})` : `${gemLabel(c)}: ${raw}`}>
            {left}
          </span>
        );
      })}
    </Inline>
  );
}

/** DOM rendition of a development card (reserved cards, inspect panel). */
export function MiniCard({ card, hidden, tier, selected, onClick, discount, label, className, disabled, size = 'md' }: { size?: 'sm' | 'md'; card?: Card | null; hidden?: boolean; tier?: number; selected?: boolean; onClick?: () => void; discount?: readonly number[]; label?: string; className?: string; disabled?: boolean }) {
  const body = (
    <Stack gap={1} className="h-full justify-between">
      {hidden || !card ? (
        <>
          <span className="font-pixel text-2xs text-muted">T{tier ?? '?'}</span>
          <Icon name="user" size={size === 'sm' ? 16 : 24} className="self-center text-faint" />
          {size === 'sm' ? null : <span className="text-2xs text-faint">hidden</span>}
        </>
      ) : (
        <>
          <Inline justify="between" gap={1}>
            <span className="font-pixel text-sm text-text text-outlined">{card.points || ''}</span>
            <GemIcon gem={card.bonus} size={size === 'sm' ? 16 : 20} />
          </Inline>
          <CostPips cost={card.cost} remaining={discount} />
        </>
      )}
    </Stack>
  );
  const cls = cx(
    'relative block shrink-0 rounded-md border-2 text-left',
    size === 'sm' ? 'h-16 w-12 p-1' : 'h-22 w-16 p-1.5',
    hidden || !card ? 'border-line bg-surface-3' : 'border-bg bg-surface-2',
    selected && 'outline-2 outline-offset-2 outline-accent',
    className,
  );
  if (onClick)
    return (
      <button type="button" onClick={onClick} disabled={disabled} aria-pressed={selected} aria-label={label ?? (card ? `${gemLabel(card.bonus)} card, ${card.points} points` : 'Hidden reserved card')} className={cx(cls, 'min-h-11 min-w-11 active:translate-y-0.5')}>
        {body}
      </button>
    );
  return (
    <div className={cls} role={label ? 'img' : undefined} aria-label={label}>
      {body}
    </div>
  );
}

export function NobleChip({ noble, selected, onClick }: { noble: Noble; selected?: boolean; onClick?: () => void }) {
  const inner = (
    <Stack gap={1} align="center">
      <Inline gap={1}>
        <Icon name="crown" size={16} className="text-warning" />
        <span className="font-pixel text-2xs">{noble.points}</span>
      </Inline>
      <CostPips cost={noble.requirement} />
      <span className="max-w-24 truncate text-2xs text-muted">{noble.name}</span>
    </Stack>
  );
  const cls = cx('rounded-md border-2 bg-surface-2 p-2', selected ? 'border-accent' : 'border-line');
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(cls, 'min-h-11 min-w-11')} aria-label={`Noble ${noble.name}`}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function presenceDot(p: string | undefined): PresenceDot {
  if (p === 'connected') return 'online';
  if (p === 'disconnected' || p === 'away') return 'away';
  if (p === 'forfeited') return 'offline';
  return undefined;
}

export function presenceLabel(p: string | undefined): { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  switch (p) {
    case 'connected':
      return { text: 'online', tone: 'success' };
    case 'disconnected':
      return { text: 'reconnecting…', tone: 'warning' };
    case 'away':
      return { text: 'away (auto-play)', tone: 'warning' };
    case 'forfeited':
      return { text: 'left', tone: 'danger' };
    default:
      return { text: 'offline', tone: 'neutral' };
  }
}

export function PlayerBadge({ name, avatar, presence, you, turn, host }: { name: string; /** picture URL; initials when absent */ avatar?: string; presence?: string; you?: boolean; turn?: boolean; host?: boolean }) {
  const pl = presenceLabel(presence);
  return (
    <Inline gap={2} className="min-w-0">
      <Avatar name={name} src={avatar} size="sm" presence={presenceDot(presence)} />
      <Stack gap={0} className="min-w-0">
        <Inline gap={1} className="min-w-0">
          <Text size="sm" weight="bold" truncate>
            {name}
          </Text>
          {you ? <Badge tone="primary">you</Badge> : null}
          {host ? <Icon name="crown" size={16} className="text-warning" /> : null}
          {turn ? <Badge tone="success">turn</Badge> : null}
        </Inline>
        <Text size="2xs" tone={pl.tone === 'neutral' ? 'faint' : pl.tone} data-presence-label>
          {pl.text}
        </Text>
      </Stack>
    </Inline>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <Inline gap={2} wrap>{children}</Inline>;
}

export function isGem(x: string): x is Gem {
  return (GEMS as readonly string[]).includes(x);
}
