import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Avatar, Button, Container, Field, Grid, IconButton, Inline, Input, Modal, Panel, Spinner, Stack, Text, ToastProvider, useToast } from '../../design-system';
import { api, ApiError } from '../../lib/api';
import { avatarSrc } from '../../lib/avatar';
import { mailEnabled } from '../../lib/config';
import { describeError } from '../../lib/errors';
import { createFlow, getFlow, loginUrl, logout, reauthUrl, type Flow } from '../../lib/kratos';
import type { Profile } from '../../lib/protocol';
import { go } from '../../lib/nav';
import { Logo } from '../Logo';
import { AvatarSection } from './AvatarSection';
import { FlowSection } from './FlowSection';
import { hasSection, type Outcome, type SectionName } from './settingsFlow';
import { withErrorBoundary } from '../errors/ErrorBoundary';

function SettingsAppUnguarded() {
  return (
    <ToastProvider>
      <SettingsInner />
    </ToastProvider>
  );
}

const SETTINGS_PATH = '/settings';

function SettingsInner() {
  const toast = useToast();
  const [me, setMe] = useState<Profile | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);
  const started = useRef(false);

  const newFlow = useCallback(async () => setFlow(await createFlow('settings', { returnTo: SETTINGS_PATH })), []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        setMe(await api.me());
        const id = new URLSearchParams(location.search).get('flow');
        let f: Flow | null = null;
        if (id) f = await getFlow('settings', id).catch(() => null);
        // a flow in `success` state (Kratos redirect after a change) is shown as a toast, then replaced with a fresh form
        if (f?.state === 'success') {
          toast.success('Your changes have been saved');
          f = null;
        }
        if (f) setFlow(f);
        else await newFlow();
        if (id) history.replaceState(null, '', SETTINGS_PATH);
      } catch (e) {
        if ((e instanceof ApiError && e.status === 401) || (e instanceof Error && 'status' in e && (e as { status: number }).status === 401)) go(loginUrl(SETTINGS_PATH));
        else setFatal(describeError(e));
      }
    })();
  }, [newFlow, toast]);

  const onOutcome = useCallback(
    async (o: Outcome, section: SectionName) => {
      try {
        if (o.kind === 'invalid') setFlow(o.flow);
        else if (o.kind === 'saved') {
          toast.success(section === 'password' ? 'Password changed' : 'Account details saved');
          // the API mirrors Kratos traits on the next authenticated request: fetch the profile to pick up a new username/email
          setMe(await api.me());
          await newFlow();
        } else if (o.kind === 'reauth') setReauth(true);
        else if (o.kind === 'restart') await newFlow();
        else go(o.to);
      } catch (e) {
        toast.error(describeError(e));
      }
    },
    [newFlow, toast],
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b-2 border-line bg-surface">
        <Container size="lg" className="flex min-h-14 items-center justify-between gap-3 py-2">
          <a href="/lobby" aria-label="Back to lobby">
            <Logo size="sm" />
          </a>
          <Inline gap={3}>
            {me ? (
              <Inline gap={2} className="max-w-[40vw]">
                <Avatar name={me.display_name} src={avatarSrc(me.id, me.avatar_v)} size="sm" />
                <Text size="sm" weight="bold" truncate data-testid="me-name">
                  {me.display_name}
                </Text>
              </Inline>
            ) : null}
            <IconButton icon="logout" label="Log out" variant="ghost" onClick={() => void logout()} data-testid="logout" />
          </Inline>
        </Container>
      </header>
      <main className="flex-1 py-6">
        <Container size="lg">
          <Stack gap={4}>
            <Inline justify="between" gap={3} wrap>
              <Text as="h1" size="lg" weight="bold" className="font-pixel text-primary">
                Settings
              </Text>
              <a className="text-sm text-accent underline" href="/lobby">
                ← Back to lobby
              </a>
            </Inline>
            {fatal ? (
              <Stack gap={3}>
                <Text tone="danger" role="alert">
                  {fatal}
                </Text>
                <Button variant="secondary" onClick={() => location.reload()}>
                  Reload
                </Button>
              </Stack>
            ) : !me || !flow ? (
              <Stack align="center" gap={3} py={12}>
                <Spinner size={32} />
                <Text tone="muted">Loading settings…</Text>
              </Stack>
            ) : (
              <Grid cols={1} mdCols={2} gap={4} className="items-start">
                <Stack gap={4}>
                  <Panel title="Profile picture">
                    <AvatarSection me={me} onProfile={setMe} />
                  </Panel>
                  <Panel title="Display name">
                    <DisplayName me={me} onProfile={setMe} />
                  </Panel>
                </Stack>
                <Stack gap={4}>
                  {hasSection(flow, 'profile') ? (
                    <Panel title="Username & email">
                      <FlowSection flow={flow} section="profile" onOutcome={(o, s) => void onOutcome(o, s)} testId="settings-profile-form" hint={`Your username and email are what you log in with.${mailEnabled() ? ' A new email address has to be verified.' : ''}`} />
                    </Panel>
                  ) : null}
                  {hasSection(flow, 'password') ? (
                    <Panel title="Password">
                      <FlowSection flow={flow} section="password" onOutcome={(o, s) => void onOutcome(o, s)} testId="settings-password-form" />
                    </Panel>
                  ) : null}
                </Stack>
              </Grid>
            )}
          </Stack>
        </Container>
      </main>
      <Modal
        open={reauth}
        onClose={() => setReauth(false)}
        title="Confirm it’s you"
        testId="reauth-modal"
        footer={
          <Inline gap={2} justify="end">
            <Button variant="ghost" onClick={() => setReauth(false)}>
              Not now
            </Button>
            <Button onClick={() => go(reauthUrl(SETTINGS_PATH))} data-testid="reauth-continue">
              Log in again
            </Button>
          </Inline>
        }
      >
        <Text tone="muted">You logged in a while ago. To change your email, username or password, please log in again — you will come straight back here.</Text>
      </Modal>
    </div>
  );
}

function DisplayName({ me, onProfile }: { me: Profile; onProfile: (p: Profile) => void }) {
  const toast = useToast();
  const [name, setName] = useState(me.display_name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => setName(me.display_name), [me.display_name]);

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onProfile(await api.updateMe(name.trim()));
      toast.success('Display name saved');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} data-testid="settings-display-form">
      <Stack gap={4}>
        <Field label="Display name" hint="Shown at the table, in the lobby and in chat." error={error}>
          {({ id, describedBy, invalid }) => <Input id={id} value={name} maxLength={32} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setName(e.target.value)} data-testid="display-name-input" />}
        </Field>
        <Button type="submit" size="lg" block loading={busy} disabled={!name.trim() || name.trim() === me.display_name} data-testid="display-name-save">
          Save display name
        </Button>
      </Stack>
    </form>
  );
}

export default withErrorBoundary('settings', SettingsAppUnguarded);
