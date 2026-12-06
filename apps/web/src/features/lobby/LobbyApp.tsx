import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { Avatar, Badge, Button, Card, Checkbox, Container, EmptyState, Field, Heading, IconButton, Inline, Input, Panel, Select, Spinner, Stack, Text, ToastProvider, useToast } from '../../design-system';
import { api, ApiError } from '../../lib/api';
import { avatarSrc } from '../../lib/avatar';
import { Connection } from '../../lib/connection';
import { describeError } from '../../lib/errors';
import { useClientState } from '../../lib/hooks';
import { loginUrl, logout } from '../../lib/kratos';
import { recallRoom, rememberRoom } from '../../lib/storage';
import { viewForError, type ErrorView as ErrorViewModel } from '../../lib/errorMap';
import { ErrorView } from '../errors/ErrorScreen';
import { ConnectionStatusBanner } from '../ConnectionStatusBanner';
import { Logo } from '../Logo';
import { withErrorBoundary } from '../errors/ErrorBoundary';

function LobbyAppUnguarded() {
  return (
    <ToastProvider>
      <LobbyInner />
    </ToastProvider>
  );
}

const openRoom = (id: string) => location.assign(`/room?id=${encodeURIComponent(id)}`);

function LobbyInner() {
  const conn = useMemo(() => new Connection(), []);
  const state = useClientState(conn);
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<ErrorViewModel | null>(null);
  const [name, setName] = useState('');
  const [max, setMax] = useState('4');
  const [isPrivate, setIsPrivate] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        await conn.start({ kind: 'lobby' });
        // restore the room the player was in (page reload / returning from the table)
        const remembered = recallRoom();
        if (remembered) {
          try {
            const r = await api.getRoom(remembered);
            if (r.status === 'lobby' || r.status === 'playing') return openRoom(r.id);
          } catch {
            /* not a member any more */
          }
          rememberRoom(null);
        }
        conn.store.dispatch({ kind: 'local/me', me: await api.me() });
        const rooms = await api.listRooms('lobby');
        // seed the list; the socket keeps it live afterwards
        if (!conn.store.getState().lobby) conn.store.dispatch({ kind: 'local/lobby', rooms });
        setReady(true);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) location.assign(loginUrl('/lobby'));
        else setBootError(viewForError(e));
      }
    })();
    return () => conn.stop();
  }, [conn, toast]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'already_in_room' && typeof e.details?.room_id === 'string') {
        toast.show('You are already in a room — taking you there.', 'info');
        openRoom(e.details.room_id);
        return;
      }
      toast.error(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const create = (e: SyntheticEvent) => {
    e.preventDefault();
    void run('create', async () => {
      const room = await api.createRoom(name.trim() || `${state.me?.display_name ?? 'My'}'s table`, Number(max), isPrivate);
      openRoom(room.id);
    });
  };
  const joinCode = (e: SyntheticEvent) => {
    e.preventDefault();
    if (![6, 10].includes(code.trim().length)) return;
    void run('code', async () => openRoom((await api.joinByCode(code.trim().toUpperCase())).id));
  };
  const join = (id: string) => run(id, async () => openRoom((await api.joinRoom(id)).id));
  const refresh = () => run('refresh', async () => conn.store.dispatch({ kind: 'local/lobby', rooms: await api.listRooms('lobby') }));

  const rooms = state.lobby ?? [];

  return (
    <div className="flex min-h-dvh flex-col">
      <ConnectionStatusBanner conn={conn} />
      <header className="border-b-2 border-line bg-surface">
        <Container size="lg" className="flex min-h-14 items-center justify-between gap-3 py-2">
          <a href="/" aria-label="Casper home"><Logo size="sm" /></a>
          <Inline gap={3}>
            {state.me ? (
              <a href="/settings" aria-label="Account settings" data-testid="open-settings" className="min-w-0">
                <Inline gap={2} className="max-w-[40vw]">
                  <Avatar name={state.me.display_name} src={avatarSrc(state.me.id, state.me.avatar_v)} size="sm" presence="online" />
                  <Text size="sm" weight="bold" truncate data-testid="me-name">{state.me.display_name}</Text>
                </Inline>
              </a>
            ) : null}
            <IconButton icon="logout" label="Log out" variant="ghost" onClick={() => void logout()} data-testid="logout" />
          </Inline>
        </Container>
      </header>
      <main className="flex-1 py-6">
        <Container size="lg">
          {bootError ? (
            <div data-testid="lobby-error">
              <ErrorView view={bootError} compact />
            </div>
          ) : !ready ? (
            <Stack align="center" gap={3} py={12}>
              <Spinner size={32} />
              <Text tone="muted">Loading lobby…</Text>
            </Stack>
          ) : (
            <div className="grid gap-6 md:grid-cols-[22rem_1fr]">
              <Stack gap={4}>
                <Panel title="Create a table">
                  <form onSubmit={create}>
                    <Stack gap={3}>
                      <Field label="Room name">{({ id }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={`${state.me?.display_name ?? 'My'}'s table`} data-testid="room-name" />}</Field>
                      <Field label="Players">
                        {({ id }) => (
                          <Select id={id} value={max} onChange={(e) => setMax(e.target.value)} data-testid="max-players">
                            <option value="2">2 players</option>
                            <option value="3">3 players</option>
                            <option value="4">4 players</option>
                          </Select>
                        )}
                      </Field>
                      <Checkbox label="Private table" hint="Hidden from the open tables list. Share the invite link or code." checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} data-testid="room-private" />
                      <Button type="submit" size="lg" block loading={busy === 'create'} data-testid="create-room">Create room</Button>
                    </Stack>
                  </form>
                </Panel>
                <Panel title="Join with a code">
                  <form onSubmit={joinCode}>
                    <Stack gap={3}>
                      <Field label="Room code" hint="6 characters for open tables, 10 for private ones.">{({ id }) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={10} autoCapitalize="characters" autoComplete="off" placeholder="ABC123" className="font-pixel tracking-widest" data-testid="join-code" />}</Field>
                      <Button type="submit" variant="secondary" size="lg" block disabled={![6, 10].includes(code.trim().length)} loading={busy === 'code'} data-testid="join-by-code">Join</Button>
                    </Stack>
                  </form>
                </Panel>
              </Stack>
              <Panel
                title="Open tables"
                actions={<IconButton icon="bolt" label="Refresh" variant="ghost" onClick={() => void refresh()} />}
                className="self-start"
              >
                {rooms.length === 0 ? (
                  <EmptyState title="No open tables">Create one and share the code with a friend.</EmptyState>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="room-list">
                    {rooms.map((r) => (
                      <li key={r.id}>
                        <Card tone="raised" padding={3} frame={false} data-testid="room-row">
                          <Inline justify="between" gap={3}>
                            <Stack gap={1} className="min-w-0">
                              <Text weight="bold" truncate>{r.name}</Text>
                              <Inline gap={2}>
                                <Text size="2xs" tone="muted">host {r.host_name}</Text>
                                <Badge tone={r.player_count >= r.max_players ? 'warning' : 'success'}>{r.player_count}/{r.max_players}</Badge>
                              </Inline>
                            </Stack>
                            <Button size="md" variant="secondary" disabled={r.player_count >= r.max_players} loading={busy === r.id} onClick={() => void join(r.id)} data-testid="join-room">
                              Join
                            </Button>
                          </Inline>
                        </Card>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          )}
        </Container>
      </main>
      <Heading level={4} className="sr-only">Lobby</Heading>
    </div>
  );
}

export default withErrorBoundary('lobby', LobbyAppUnguarded);
