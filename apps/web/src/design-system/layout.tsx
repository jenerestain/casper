import type { ComponentPropsWithoutRef, ElementType, HTMLAttributes, ReactNode } from 'react';
import { cx, GAP, P, PX, PY, type Space } from './cx';

type HtmlProps = Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'>;

export interface BoxOwnProps {
  as?: ElementType;
  p?: Space;
  px?: Space;
  py?: Space;
  className?: string;
  children?: ReactNode;
}

/** Generic block with token-based padding. All layout primitives are built on it. */
export function Box({ as, p, px, py, className, ...rest }: BoxOwnProps & HtmlProps) {
  const C: ElementType = as ?? 'div';
  return <C className={cx(p !== undefined && P[p], px !== undefined && PX[px], py !== undefined && PY[py], className)} {...rest} />;
}

type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type Justify = 'start' | 'center' | 'end' | 'between' | 'around';
const ALIGN: Record<Align, string> = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' };
const JUSTIFY: Record<Justify, string> = { start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between', around: 'justify-around' };

export interface FlexProps extends BoxOwnProps {
  gap?: Space;
  align?: Align;
  justify?: Justify;
  wrap?: boolean;
}

/** Vertical flex stack with a token gap. */
export function Stack({ gap = 3, align, justify, wrap, className, ...rest }: FlexProps & HtmlProps) {
  return <Box className={cx('flex flex-col', GAP[gap], align && ALIGN[align], justify && JUSTIFY[justify], wrap && 'flex-wrap', className)} {...rest} />;
}

/** Horizontal flex row with a token gap. */
export function Inline({ gap = 2, align = 'center', justify, wrap, className, ...rest }: FlexProps & HtmlProps) {
  return <Box className={cx('flex flex-row', GAP[gap], ALIGN[align], justify && JUSTIFY[justify], wrap && 'flex-wrap', className)} {...rest} />;
}

const COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' };
const COLS_MD: Record<number, string> = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 5: 'md:grid-cols-5', 6: 'md:grid-cols-6' };

export function Grid({ cols = 2, mdCols, gap = 3, p, px, py, className, children, ...rest }: BoxOwnProps & { cols?: 1 | 2 | 3 | 4 | 5 | 6; mdCols?: 1 | 2 | 3 | 4 | 5 | 6; gap?: Space } & HtmlProps) {
  return (
    <Box p={p} px={px} py={py} className={cx('grid', COLS[cols], mdCols && COLS_MD[mdCols], GAP[gap], className)} {...rest}>
      {children}
    </Box>
  );
}

/** Centered page container with consistent horizontal gutters. */
export function Container({ size = 'lg', className, children, ...rest }: { size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string; children?: ReactNode } & Omit<ComponentPropsWithoutRef<'div'>, 'className' | 'children'>) {
  const max = { sm: 'max-w-md', md: 'max-w-2xl', lg: 'max-w-5xl', xl: 'max-w-7xl' }[size];
  return (
    <div className={cx('mx-auto w-full px-4 md:px-6', max, className)} {...rest}>
      {children}
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx('m-0 h-0.5 w-full border-0 bg-line', className)} />;
}

export function VisuallyHidden({ children, as: C = 'span' }: { children?: ReactNode; as?: ElementType }) {
  return <C className="sr-only">{children}</C>;
}

export function Spacer() {
  return <div className="flex-1" aria-hidden />;
}
