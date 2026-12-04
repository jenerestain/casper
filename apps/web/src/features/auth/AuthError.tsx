import { useEffect, useState } from 'react';
import { Spinner } from '../../design-system';
import { kratosErrorView, type ErrorView as ErrorViewModel, type KratosErrorBody } from '../../lib/errorMap';
import { ErrorPage } from '../errors/ErrorScreen';
import { withErrorBoundary } from '../errors/ErrorBoundary';

/** Kratos `/self-service/errors?id=…` rendered with the shared error layout, with a friendly message + the right next action. */
function AuthErrorUnguarded() {
  const [view, setView] = useState<ErrorViewModel | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id');
    if (!id) {
      setView(kratosErrorView(null, null, true));
      return;
    }
    const ctl = new AbortController();
    void fetch(`/.ory/self-service/errors?id=${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' }, signal: ctl.signal })
      .then(async (r) => {
        if (r.status === 404 || r.status === 410) return setView(kratosErrorView(null, id));
        if (!r.ok) return setView(kratosErrorView(null, id, true));
        // the container is either `{id, error:{…}}` or a list of them (older Kratos)
        const j = (await r.json()) as KratosErrorBody | KratosErrorBody[];
        setView(kratosErrorView(Array.isArray(j) ? (j[0] ?? null) : j, id));
      })
      .catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setView(kratosErrorView(null, id, true));
      });
    return () => ctl.abort();
  }, []);
  if (!view)
    return (
      <main className="flex min-h-dvh items-center justify-center" data-testid="auth-error-loading">
        <Spinner size={32} />
      </main>
    );
  return <ErrorPage view={view} />;
}

export default withErrorBoundary('auth-error', AuthErrorUnguarded);
