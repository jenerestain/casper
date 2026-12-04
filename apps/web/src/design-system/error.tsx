import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ghostRects, GHOST_VIEWBOX } from '../lib/ghostArt';
import type { ErrorTone, GhostMood } from '../lib/errorCatalog';
import { buttonClass } from './Button';
import { cx } from './cx';
import { Card } from './surfaces';
import { Stack } from './layout';
import { Heading, Text } from './typography';

/** The Casper ghost, drawn as pixel-art SVG rects (no assets). Decorative: the text carries the meaning. */
export function PixelGhost({ mood = 'lost', size = 160, className, float = true }: { mood?: GhostMood; size?: number; className?: string; float?: boolean }) {
  return (
    <svg
      data-testid="error-ghost"
      data-mood={mood}
      viewBox={GHOST_VIEWBOX}
      width={size}
      height={Math.round((size * 16) / 21)}
      shapeRendering="crispEdges"
      aria-hidden
      focusable="false"
      className={cx(float && 'anim-float', className)}
    >
      {ghostRects(mood).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
    </svg>
  );
}

export interface ErrorAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface ErrorStateProps {
  /** big status label, e.g. "404" */
  code: string;
  title: string;
  message: ReactNode;
  mood?: GhostMood;
  tone?: ErrorTone;
  primary?: ErrorAction;
  secondary?: ErrorAction;
  /** collapsed "Details": technical text, kept out of the way */
  details?: string;
  /** support reference (request / Kratos error id) shown inside Details */
  reference?: string;
  /** seconds until `onAutoRetry` fires; shows a live countdown */
  autoRetry?: number;
  onAutoRetry?: () => void;
  /** inline (inside an app screen) instead of a full-page hero */
  compact?: boolean;
  /** move focus to the heading on mount (route-level errors) */
  focusHeading?: boolean;
  headingLevel?: 1 | 2;
  className?: string;
}

const CODE_TONE: Record<ErrorTone, string> = { danger: 'text-danger', warning: 'text-warning', info: 'text-info' };

function ActionButton({ action, variant }: { action: ErrorAction; variant: 'primary' | 'secondary' }) {
  const cls = buttonClass({ variant, size: 'lg', block: true, className: 'sm:w-auto sm:min-w-44' });
  return action.href ? (
    <a href={action.href} className={cls} data-testid={`error-${variant}`}>
      {action.label}
    </a>
  ) : (
    <button type="button" onClick={action.onClick} className={cls} data-testid={`error-${variant}`}>
      {action.label}
    </button>
  );
}

/**
 * The one error presentation: ghost + status code + friendly title + short explanation + actions + collapsed details.
 * Used for static pages, Kratos errors, error boundaries and in-app fatal states.
 */
export function ErrorState({ code, title, message, mood = 'lost', tone = 'info', primary, secondary, details, reference, autoRetry, onAutoRetry, compact, focusHeading, headingLevel = 1, className }: ErrorStateProps) {
  const titleId = useId();
  const headingRef = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(autoRetry ?? 0);
  const [stopped, setStopped] = useState(false);
  const retryRef = useRef(onAutoRetry);
  retryRef.current = onAutoRetry;

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus({ preventScroll: true });
  }, [focusHeading]);

  useEffect(() => {
    if (!autoRetry || stopped) return;
    setLeft(autoRetry);
    const t = setInterval(() => {
      setLeft((n) => {
        if (n <= 1) {
          clearInterval(t);
          retryRef.current?.();
          return 0;
        }
        return n - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [autoRetry, stopped]);

  const hasDetails = !!(details || reference);
  return (
    <section data-testid="error-state" data-code={code} aria-labelledby={titleId} className={cx('flex w-full flex-col items-center text-center', compact ? 'gap-4 py-6' : 'gap-5 py-8 md:gap-6', className)}>
      <PixelGhost mood={mood} size={compact ? 112 : 168} className="max-w-[60vw]" />
      <Stack gap={3} align="center">
        <p data-testid="error-code" className={cx('m-0 font-pixel text-2xl md:text-3xl', CODE_TONE[tone])}>
          {code}
        </p>
        <div ref={headingRef} tabIndex={-1} className="outline-none focus-visible:shadow-none">
          <Heading level={headingLevel} id={titleId} tone="default">
            {title}
          </Heading>
        </div>
        <Text size="base" tone="muted" className="max-w-prose" data-testid="error-message">
          {message}
        </Text>
      </Stack>
      {autoRetry ? (
        <div className="flex flex-col items-center gap-1">
          {/* Announced once (screen readers); the ticking text is visual only so it does not chatter every second. */}
          <p className="sr-only" role="status" aria-live="polite" data-testid="error-countdown-announce">
            {stopped ? 'Automatic retry stopped.' : `Casper will try again automatically in ${autoRetry} seconds.`}
          </p>
          {stopped ? (
            <Text size="sm" tone="muted" data-testid="error-countdown">Automatic retry stopped.</Text>
          ) : (
            <>
              <Text size="sm" tone="muted" aria-hidden data-testid="error-countdown">
                {left > 0 ? `Trying again in ${left}s…` : 'Trying again…'}
              </Text>
              <button type="button" onClick={() => setStopped(true)} className="min-h-11 cursor-pointer px-3 text-xs text-muted underline" data-testid="error-stop-retry">
                Stop retrying
              </button>
            </>
          )}
        </div>
      ) : null}
      {primary || secondary ? (
        <div className="flex w-full max-w-sm flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center">
          {primary ? <ActionButton action={primary} variant="primary" /> : null}
          {secondary ? <ActionButton action={secondary} variant="secondary" /> : null}
        </div>
      ) : null}
      {hasDetails ? (
        <details className="w-full max-w-md text-left" data-testid="error-details">
          <summary className="min-h-11 cursor-pointer py-2 text-center text-xs text-muted">Details</summary>
          <Card tone="sunken" padding={3}>
            <Stack gap={2}>
              {details ? <Text as="pre" size="xs" tone="muted" className="whitespace-pre-wrap break-words font-mono">{details}</Text> : null}
              {reference ? (
                <Text size="xs" tone="faint">
                  Reference: <span className="font-mono text-muted" data-testid="error-reference">{reference}</span>
                </Text>
              ) : null}
            </Stack>
          </Card>
        </details>
      ) : null}
    </section>
  );
}
