import { useEffect } from 'react';
import { Container, ErrorState, type ErrorAction } from '../../design-system';
import { errorSpec, type ErrorActionSpec, type ErrorKey } from '../../lib/errorCatalog';
import type { ErrorView } from '../../lib/errorMap';
import { safeReturn } from '../../lib/kratos';
import { Logo } from '../Logo';

function bind(a: ErrorActionSpec | undefined, retry: () => void): ErrorAction | undefined {
  if (!a) return undefined;
  return a.retry ? { label: a.label, onClick: retry } : { label: a.label, href: a.href };
}

/** The error view bound to real actions. `compact` = inside an app screen; otherwise a full-page hero. */
export function ErrorView({ view, onRetry, compact, className }: { view: ErrorView; onRetry?: () => void; compact?: boolean; className?: string }) {
  const retry = onRetry ?? (() => location.reload());
  useEffect(() => {
    if (view.key !== 'offline') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.key]);
  return (
    <ErrorState
      code={view.code}
      title={view.title}
      message={view.message}
      mood={view.mood}
      tone={view.tone}
      primary={bind(view.primary, retry)}
      secondary={bind(view.secondary, retry)}
      details={view.details}
      reference={view.reference}
      autoRetry={view.autoRetry}
      onAutoRetry={retry}
      compact={compact}
      focusHeading={!compact}
      headingLevel={compact ? 2 : 1}
      className={className}
    />
  );
}

/** Full-page error: logo + the error state, centred. Used by every static error route and the boundary. */
export function ErrorPage({ view, errorKey, onRetry }: { view?: ErrorView; errorKey?: ErrorKey | string; onRetry?: () => void }) {
  const v = view ?? errorSpec(errorKey);
  // Static /error/<code> pages are not the page that failed: "try again" goes back to where the user was.
  const staticRetry = () => {
    const back = safeReturn(new URLSearchParams(location.search).get('return'), '');
    if (back) location.assign(back);
    else if (location.pathname.startsWith('/error/')) location.assign('/');
    else location.reload();
  };
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center py-6 safe-top safe-bottom" data-testid="error-page">
      <Container size="sm" className="flex flex-col items-center gap-2">
        <a href="/" aria-label="Casper home" className="rounded-md">
          <Logo />
        </a>
        <ErrorView view={v} onRetry={onRetry ?? staticRetry} />
      </Container>
    </main>
  );
}

/** Static route entry (hydrated from the Astro pages): picks the spec by key. */
export default function ErrorRoute({ code }: { code: string }) {
  // /error/<code> is an info page, not a failed request: it never retries or navigates on its own.
  return <ErrorPage view={{ ...errorSpec(code), autoRetry: undefined }} />;
}
