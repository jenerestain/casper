import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from './cx';
import { Box } from './layout';
import { Inline } from './layout';

export interface ToggleTileProps extends Omit<ComponentPropsWithoutRef<'button'>, 'aria-pressed'> {
  pressed: boolean;
  /** small count bubble on the corner (e.g. how many of this gem are selected) */
  badge?: number;
  children?: ReactNode;
}

/** A ≥44px pressable tile with a selected state (gem bank buttons, option pickers). */
export function ToggleTile({ pressed, badge, className, children, type = 'button', ...rest }: ToggleTileProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={cx(
        'relative flex min-h-12 min-w-11 flex-col items-center justify-center rounded-md border-2 px-1 py-1 active:translate-y-0.5 disabled:opacity-40',
        pressed ? 'border-accent bg-surface-3' : 'border-line bg-surface-2',
        className,
      )}
      {...rest}
    >
      {children}
      {badge ? <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-accent px-1 text-center text-2xs font-bold leading-5 text-on-primary">{badge}</span> : null}
    </button>
  );
}

export interface PlayerCardProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  /** highlights the player whose turn it is */
  active?: boolean;
  /** greyed out (e.g. a forfeited player) */
  dimmed?: boolean;
  /** drop the minimum width so the card can shrink inside a grid (the preview strip) */
  compact?: boolean;
}

/** Compact framed panel for one player in the table strip. */
export function PlayerCard({ active, dimmed, compact, className, children, ...rest }: PlayerCardProps) {
  return (
    <Box p={2} className={cx(compact ? 'min-w-0' : 'min-w-42', 'flex-1 rounded-md border-2 bg-surface-2 max-sm:p-1.5', active ? 'border-accent' : 'border-line', dimmed && 'opacity-60 grayscale', className)} {...rest}>
      {children}
    </Box>
  );
}

/** Disabled / informational sibling of ToggleTile (e.g. the gold pile). */
export function StaticTile({ className, children, ...rest }: ComponentPropsWithoutRef<'div'>) {
  return (
    <Inline gap={0} className={cx('min-h-12 min-w-11 flex-col justify-center rounded-md border-2 border-line/60 px-1 py-1 opacity-70', className)} {...rest}>
      {children}
    </Inline>
  );
}
