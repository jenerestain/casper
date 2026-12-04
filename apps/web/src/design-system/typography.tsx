import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

type TextSize = '2xs' | 'xs' | 'sm' | 'base' | 'lg';
type Tone = 'default' | 'muted' | 'faint' | 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const SIZE: Record<TextSize, string> = { '2xs': 'text-2xs', xs: 'text-xs', sm: 'text-sm', base: 'text-base', lg: 'text-lg' };
export const TONE: Record<Tone, string> = {
  default: 'text-text',
  muted: 'text-muted',
  faint: 'text-faint',
  primary: 'text-primary',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
};

export interface TextProps extends Omit<HTMLAttributes<HTMLElement>, 'className' | 'children' | 'title' | 'id'> {
  as?: ElementType;
  size?: TextSize;
  tone?: Tone;
  weight?: 'normal' | 'medium' | 'bold';
  pixel?: boolean;
  truncate?: boolean;
  className?: string;
  children?: ReactNode;
  id?: string;
  title?: string;
}

export function Text({ as: C = 'p', size = 'sm', tone = 'default', weight = 'normal', pixel, truncate, className, ...rest }: TextProps) {
  return (
    <C
      className={cx('m-0', SIZE[size], TONE[tone], weight === 'bold' && 'font-bold', weight === 'medium' && 'font-medium', pixel && 'font-pixel', truncate && 'truncate', className)}
      {...rest}
    />
  );
}

type HeadingLevel = 1 | 2 | 3 | 4;
const H_SIZE: Record<HeadingLevel, string> = { 1: 'text-xl md:text-2xl', 2: 'text-base md:text-lg', 3: 'text-xs md:text-sm', 4: 'text-2xs md:text-xs' };

/** Pixel-font headings. `level` sets the semantic tag; `size` can override the visual step. */
export function Heading({ level = 2, size, tone = 'default', className, children, id }: { level?: HeadingLevel; size?: HeadingLevel; tone?: Tone; className?: string; children?: ReactNode; id?: string }) {
  const C = `h${level}` as ElementType;
  return (
    <C id={id} className={cx('m-0 font-pixel font-normal leading-snug', H_SIZE[size ?? level], TONE[tone], className)}>
      {children}
    </C>
  );
}
