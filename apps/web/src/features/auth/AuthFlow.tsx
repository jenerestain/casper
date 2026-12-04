import { useCallback, useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { Badge, Button, Card, Container, Heading, Inline, Spinner, Stack, Text } from '../../design-system';
import { mailEnabled } from '../../lib/config';
import { go } from '../../lib/nav';
import { Logo } from '../Logo';
import { createFlow, FlowError, getFlow, kratosErrorId, safeReturn, submitFlow, type Flow, type FlowKind } from '../../lib/kratos';
import { FlowInputs, FlowMessages, initialValues, nodeLabel, submitNodes, visibleInputs } from './flowUi';
import { withErrorBoundary } from '../errors/ErrorBoundary';

export type AuthKind = Exclude<FlowKind, 'settings'>;

const TITLES: Record<AuthKind, { title: string; sub: string }> = {
  login: { title: 'Log in', sub: 'Welcome back — your table is waiting.' },
  registration: { title: 'Create account', sub: 'Pick a username and password to start playing.' },
  recovery: { title: 'Recover account', sub: "We'll email you a code." },
  verification: { title: 'Verify email', sub: 'Confirm your email address.' },
};

/** Heading text depends on where the flow is (recovery has a second, code-entry state; login can be a re-auth). */
export function titleFor(kind: AuthKind, flow: Flow | null): { title: string; sub: string } {
  if (kind === 'recovery' && flow?.state === 'sent_email') return { title: 'Check your email', sub: 'Enter the 6-digit code we sent you to continue.' };
  if (kind === 'verification' && flow?.state === 'sent_email') return { title: 'Check your email', sub: 'Enter the code we sent you.' };
  if (kind === 'login' && flow?.refresh) return { title: 'Confirm it’s you', sub: 'For your security, log in again to change your account details.' };
  return TITLES[kind];
}

const LINKS: Partial<Record<AuthKind, { text: string; href: string; label: string }[]>> = {
  login: [
    { text: 'New here?', href: '/auth/registration', label: 'Create an account' },
    { text: 'Forgot it?', href: '/auth/recovery', label: 'Recover account' },
  ],
  registration: [{ text: 'Have an account?', href: '/auth/login', label: 'Log in' }],
  recovery: [{ text: 'Remembered it?', href: '/auth/login', label: 'Log in' }],
};

const pathOf = (raw: string | undefined): string | null => {
  if (!raw) return null;
  try {
    const u = new URL(raw, location.href);
    return u.origin === location.origin ? `${u.pathname}${u.search}` : null;
  } catch {
    return null;
  }
};

/** Without server-side mail, recovery/verification would wait for a message that never comes: say so instead. */
function MailUnavailable() {
  return (
    <main>
      <Container size="sm" className="flex min-h-dvh flex-col justify-center py-8">
        <Stack gap={6} align="center">
          <a href="/" aria-label="Casper home">
            <Logo />
          </a>
          <Card className="w-full" padding={5}>
            <Stack gap={4}>
              <Heading level={1} tone="primary">
                Email is not set up
              </Heading>
              <Text tone="muted" data-testid="mail-unavailable">
                This server cannot send email, so account recovery and email verification are unavailable. Ask the person who runs this server to reset your password.
              </Text>
              <a className="text-accent underline" href="/auth/login">
                Back to log in
              </a>
            </Stack>
          </Card>
        </Stack>
      </Container>
    </main>
  );
}

function AuthFlowUnguarded({ kind }: { kind: AuthKind }) {
  if ((kind === 'recovery' || kind === 'verification') && !mailEnabled()) return <MailUnavailable />;
  return <AuthFlowInner kind={kind} />;
}

function AuthFlowInner({ kind }: { kind: AuthKind }) {
  const params = useMemo(() => (typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)), []);
  const returnTo = safeReturn(params.get('return'));
  const wantsReturn = params.get('return') !== null;
  const refresh = kind === 'login' && params.get('refresh') === 'true';
  const [flow, setFlow] = useState<Flow | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);

  const adopt = useCallback((f: Flow) => {
    setFlow(f);
    setValues((old) => ({ ...initialValues(f), ...Object.fromEntries(Object.entries(old).filter(([k]) => k !== 'csrf_token' && k !== 'password' && k !== 'code')) }));
  }, []);

  const start = useCallback(async () => {
    setFatal(null);
    try {
      const id = params.get('flow');
      let f: Flow | null = null;
      if (id) {
        try {
          f = await getFlow(kind, id);
        } catch {
          f = null;
        }
      }
      adopt(f ?? (await createFlow(kind, { returnTo: wantsReturn ? returnTo : undefined, refresh })));
    } catch (e) {
      // already signed in and not re-authenticating: nothing to do here
      if (e instanceof FlowError && kratosErrorId(e.body) === 'session_already_available') {
        go(returnTo);
        return;
      }
      setFatal(e instanceof Error ? e.message : 'Could not load the form');
    }
  }, [kind, params, adopt, returnTo, wantsReturn, refresh]);

  useEffect(() => {
    void start();
  }, [start]);

  const onSubmit = async (e: SyntheticEvent, submitter?: { name: string; value: string }) => {
    e.preventDefault();
    if (!flow || busy) return;
    setBusy(true);
    try {
      const primary = submitNodes(flow)[0];
      // a secondary button such as "Resend code" posts its own field (email=…) but must keep the method
      const method = primary?.attributes.name === 'method' && submitter && submitter.name !== 'method' ? { method: String(primary.attributes.value ?? '') } : {};
      // only fields of the *current* step: a stale `email` from the previous recovery step would make Kratos resend instead of checking the code
      const fields = new Set(flow.ui.nodes.filter((n) => n.type === 'input' && n.attributes.type !== 'submit' && n.attributes.type !== 'button').map((n) => n.attributes.name));
      const current = Object.fromEntries(Object.entries(values).filter(([k]) => fields.has(k)));
      const payload = { ...current, ...method, ...(submitter ? { [submitter.name]: submitter.value } : {}) };
      const r = await submitFlow(flow, payload);
      if (r.kind === 'flow') adopt(r.flow);
      else if (r.kind === 'restart') await start();
      else if (r.kind === 'reauth') go(`/auth/login?refresh=true&return=${encodeURIComponent(returnTo)}`);
      else if (r.kind === 'redirect') {
        // Kratos returns absolute URLs on its public base; only follow same-origin paths.
        go(pathOf(r.to) ?? returnTo);
      } else if (kind === 'login' || kind === 'registration') go(returnTo);
      else await start();
    } catch (err) {
      setFatal(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const inputs = flow ? visibleInputs(flow) : [];
  const submits = flow ? submitNodes(flow) : [];
  const hasPasswordStep = inputs.some((n) => n.attributes.name === 'password');
  // Registration is two-step in Kratos 1.3: profile first, then credentials.
  const primarySubmit = submits[0];
  const t = titleFor(kind, flow);

  return (
    <main>
      <Container size="sm" className="flex min-h-dvh flex-col justify-center py-8">
        <Stack gap={6} align="center">
          <a href="/" aria-label="Casper home">
            <Logo />
          </a>
          <Card className="w-full" padding={5}>
            <Stack gap={5}>
              <Stack gap={2}>
                <Heading level={1} tone="primary">
                  {t.title}
                </Heading>
                <Text tone="muted">{t.sub}</Text>
              </Stack>
              {fatal ? (
                <Stack gap={3}>
                  <Text tone="danger" role="alert">
                    {fatal}
                  </Text>
                  <Button variant="secondary" onClick={() => void start()}>
                    Try again
                  </Button>
                </Stack>
              ) : !flow ? (
                <Inline gap={3}>
                  <Spinner /> <Text tone="muted">Loading…</Text>
                </Inline>
              ) : (
                <form onSubmit={(e) => onSubmit(e, primarySubmit ? { name: primarySubmit.attributes.name ?? 'method', value: String(primarySubmit.attributes.value ?? '') } : undefined)} noValidate={false} data-testid={`${kind}-form`} data-flow-state={flow.state}>
                  <Stack gap={4}>
                    <FlowMessages list={flow.ui.messages} />
                    <FlowInputs nodes={inputs.filter((n) => n.attributes.name !== 'email' || flow.state !== 'sent_email')} values={values} onChange={(name, value) => setValues((v) => ({ ...v, [name]: value }))} disabled={busy} />
                    <Stack gap={3}>
                      {submits.map((n, i) => (
                        <Button
                          key={`${n.attributes.name}-${i}`}
                          type={i === 0 ? 'submit' : 'button'}
                          variant={i === 0 ? 'primary' : 'secondary'}
                          size="lg"
                          block
                          loading={busy && i === 0}
                          onClick={i === 0 ? undefined : (e) => void onSubmit(e as unknown as SyntheticEvent, { name: n.attributes.name ?? 'method', value: String(n.attributes.value ?? '') })}
                        >
                          {kind === 'registration' && !hasPasswordStep && i === 0 ? 'Continue' : nodeLabel(n) || 'Continue'}
                        </Button>
                      ))}
                    </Stack>
                    {flow.ui.nodes.some((n) => n.messages.length > 0 && n.attributes.type === 'hidden') ? <Badge tone="danger">Please reload and try again</Badge> : null}
                  </Stack>
                </form>
              )}
              {LINKS[kind] && !refresh ? (
                <Stack gap={1} align="center">
                  {LINKS[kind]!.filter((l) => l.href !== '/auth/recovery' || mailEnabled()).map((l) => (
                    <Text key={l.href} size="sm" tone="muted">
                      {l.text}{' '}
                      <a className="text-accent underline" href={l.href}>
                        {l.label}
                      </a>
                    </Text>
                  ))}
                </Stack>
              ) : null}
              {refresh ? (
                <Text size="sm" tone="muted" className="text-center">
                  <a className="text-accent underline" href={returnTo}>
                    Cancel
                  </a>
                </Text>
              ) : null}
            </Stack>
          </Card>
        </Stack>
      </Container>
    </main>
  );
}

export default withErrorBoundary('sign-in', AuthFlowUnguarded);
