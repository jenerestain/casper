import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx, type Space } from './cx';
import { Box } from './layout';
import { Heading, Text } from './typography';
import { Inline, Stack } from './layout';

export type SurfaceTone = 'surface' | 'raised' | 'sunken' | 'transparent';
const SURFACE: Record<SurfaceTone, string> = {
  surface: 'bg-surface',
  raised: 'bg-surface-2',
  sunken: 'bg-bg',
  transparent: 'bg-transparent',
};

export interface CardProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  tone?: SurfaceTone;
  padding?: Space;
  frame?: boolean;
}

/** The basic pixel-framed surface. `Panel` adds a title bar. */
export function Card({ tone = 'surface', padding = 4, frame = true, className, children, ...rest }: CardProps) {
  return (
    <Box p={padding} className={cx('rounded-lg', SURFACE[tone], frame && 'px-frame', className)} {...rest}>
      {children}
    </Box>
  );
}

export function Panel({ title, actions, children, tone, padding = 4, className, ...rest }: { title?: ReactNode; actions?: ReactNode } & CardProps) {
  return (
    <Card tone={tone} padding={0} className={className} {...rest}>
      {title || actions ? (
        <Inline justify="between" px={padding} py={3} className="border-b-2 border-line">
          {typeof title === 'string' ? (
            <Heading level={3} tone="primary">
              {title}
            </Heading>
          ) : (
            title
          )}
          {actions}
        </Inline>
      ) : null}
      <Stack p={padding} gap={3}>
        {children}
      </Stack>
    </Card>
  );
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <Stack align="center" gap={2} py={6} className="text-center">
      {icon}
      <Heading level={3} tone="muted">
        {title}
      </Heading>
      {children ? (
        <Text size="sm" tone="muted">
          {children}
        </Text>
      ) : null}
    </Stack>
  );
}

/** A titled block of reading content (rules, help). Renders a labelled `<section>`. */
export function HelpSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Stack as="section" gap={2} aria-labelledby={id}>
      <Heading level={4} size={3} tone="primary" id={id}>
        {title}
      </Heading>
      {children}
    </Stack>
  );
}

/** An unbulleted list (`<ul>`) with design-system spacing. */
export function PlainList({ gap = 1, className, ...rest }: { gap?: 0 | 1 | 2 | 3 | 4 } & ComponentPropsWithoutRef<'ul'>) {
  return <Stack as="ul" gap={gap} className={cx('m-0 list-none p-0', className)} {...rest} />;
}

/** A small framed illustration with a caption — "what this looks like" inside explanatory text. */
export function ExampleBox({ caption, children, className, ...rest }: { caption?: ReactNode } & ComponentPropsWithoutRef<'figure'>) {
  return (
    <figure className={cx('m-0 flex flex-col gap-2 rounded-md border-2 border-line bg-bg p-3', className)} {...rest}>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {caption ? <figcaption className="text-xs text-muted">{caption}</figcaption> : null}
    </figure>
  );
}
