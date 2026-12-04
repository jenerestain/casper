import { useCallback, useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { Button, Card, Container, Field, Heading, Input, Inline, Spinner, Stack, Text, Badge } from '../../design-system';
import { Logo } from '../Logo';
import { createFlow, getFlow, safeReturn, submitFlow, type Flow, type FlowKind, type UiNode, type UiText } from '../../lib/kratos';

const TITLES: Record<FlowKind, { title: string; sub: string }> = {
  login: { title: 'Log in', sub: 'Welcome back — your table is waiting.' },
  registration: { title: 'Create account', sub: 'Pick a username and password to start playing.' },
  recovery: { title: 'Recover account', sub: "We'll email you a code." },
  verification: { title: 'Verify email', sub: 'Confirm your email address.' },
  settings: { title: 'Settings', sub: 'Update your profile or password.' },
};

const LINKS: Partial<Record<FlowKind, { text: string; href: string; label: string }[]>> = {
  login: [
    { text: 'New here?', href: '/auth/registration', label: 'Create an account' },
    { text: 'Forgot it?', href: '/auth/recovery', label: 'Recover account' },
  ],
  registration: [{ text: 'Have an account?', href: '/auth/login', label: 'Log in' }],
  recovery: [{ text: 'Remembered it?', href: '/auth/login', label: 'Log in' }],
};

function label(node: UiNode): string {
  return node.meta.label?.text ?? node.attributes.name ?? '';
}

function messages(list: UiText[] | undefined) {
  return (list ?? []).map((m) => (
    <Text key={m.id + m.text} size="sm" tone={m.type === 'error' ? 'danger' : m.type === 'success' ? 'success' : 'muted'} role={m.type === 'error' ? 'alert' : undefined}>
      {m.text}
    </Text>
  ));
}

function initialValues(flow: Flow): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const n of flow.ui.nodes) {
    const a = n.attributes;
    if (n.type === 'input' && a.name && a.type !== 'submit' && a.type !== 'button' && a.value !== undefined && a.value !== null) v[a.name] = a.value;
  }
  return v;
}

export default function AuthFlow({ kind }: { kind: FlowKind }) {
  const params = useMemo(() => (typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)), []);
  const returnTo = safeReturn(params.get('return'));
  const [flow, setFlow] = useState<Flow | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);

  const adopt = useCallback((f: Flow) => {
    setFlow(f);
    setValues((old) => ({ ...initialValues(f), ...Object.fromEntries(Object.entries(old).filter(([k]) => k !== 'csrf_token' && k !== 'password')) }));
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
      adopt(f ?? (await createFlow(kind)));
    } catch (e) {
      // settings requires a session: bounce to login
      if (kind === 'settings') {
        location.assign(`/auth/login?return=${encodeURIComponent('/auth/settings')}`);
        return;
      }
      setFatal(e instanceof Error ? e.message : 'Could not load the form');
    }
  }, [kind, params, adopt]);

  useEffect(() => {
    void start();
  }, [start]);

  const onSubmit = async (e: SyntheticEvent, submitter?: { name: string; value: string }) => {
    e.preventDefault();
    if (!flow || busy) return;
    setBusy(true);
    try {
      const payload = { ...values, ...(submitter ? { [submitter.name]: submitter.value } : {}) };
      const r = await submitFlow(flow, payload);
      if (r.kind === 'flow') adopt(r.flow);
      else if (r.kind === 'restart') await start();
      else if (r.kind === 'redirect') {
        // Kratos returns absolute URLs on its public base; only follow same-origin paths.
        const u = new URL(r.to, location.href);
        location.assign(u.origin === location.origin ? `${u.pathname}${u.search}` : returnTo);
      } else if (kind === 'login' || kind === 'registration') location.assign(returnTo);
      else if (kind === 'settings') await start();
      else if (kind === 'recovery' || kind === 'verification') await start();
    } catch (err) {
      setFatal(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const inputs = (flow?.ui.nodes ?? []).filter((n) => n.type === 'input' && n.attributes.type !== 'hidden' && n.attributes.type !== 'submit' && n.attributes.type !== 'button');
  const submits = (flow?.ui.nodes ?? []).filter((n) => n.type === 'input' && (n.attributes.type === 'submit' || n.attributes.type === 'button'));
  const hasPasswordStep = inputs.some((n) => n.attributes.name === 'password');
  // Registration is two-step in Kratos 1.3: profile first, then credentials.
  const primarySubmit = submits[0];
  const t = TITLES[kind];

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
                <form onSubmit={(e) => onSubmit(e, primarySubmit ? { name: primarySubmit.attributes.name ?? 'method', value: String(primarySubmit.attributes.value ?? '') } : undefined)} noValidate={false} data-testid={`${kind}-form`}>
                  <Stack gap={4}>
                    {messages(flow.ui.messages)}
                    {inputs.map((n) => {
                      const a = n.attributes;
                      const name = a.name!;
                      return (
                        <Field key={name} label={label(n)} error={n.messages.find((m) => m.type === 'error')?.text} hint={n.messages.find((m) => m.type !== 'error')?.text}>
                          {({ id, describedBy, invalid }) => (
                            <Input
                              id={id}
                              name={name}
                              type={a.type ?? 'text'}
                              required={a.required}
                              disabled={a.disabled || busy}
                              pattern={a.pattern}
                              maxLength={a.maxlength}
                              autoComplete={a.autocomplete}
                              autoCapitalize="none"
                              autoCorrect="off"
                              spellCheck={false}
                              invalid={invalid}
                              aria-describedby={describedBy}
                              value={String(values[name] ?? '')}
                              onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
                            />
                          )}
                        </Field>
                      );
                    })}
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
                          {kind === 'registration' && !hasPasswordStep && i === 0 ? 'Continue' : label(n) || 'Continue'}
                        </Button>
                      ))}
                    </Stack>
                    {flow.ui.nodes.some((n) => n.messages.length > 0 && n.attributes.type === 'hidden') ? (
                      <Badge tone="danger">Please reload and try again</Badge>
                    ) : null}
                  </Stack>
                </form>
              )}
              {LINKS[kind] ? (
                <Stack gap={1} align="center">
                  {LINKS[kind]!.map((l) => (
                    <Text key={l.href} size="sm" tone="muted">
                      {l.text}{' '}
                      <a className="text-accent underline" href={l.href}>
                        {l.label}
                      </a>
                    </Text>
                  ))}
                </Stack>
              ) : null}
            </Stack>
          </Card>
        </Stack>
      </Container>
    </main>
  );
}
