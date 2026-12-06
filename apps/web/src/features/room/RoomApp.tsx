import { useEffect, useMemo, useRef, useState } from 'react';
import { Spinner, Stack, Text, ToastProvider, useToast } from '../../design-system';
import { api, ApiError } from '../../lib/api';
import { Connection } from '../../lib/connection';
import { describeError } from '../../lib/errors';
import { viewForError, type ErrorView as ErrorViewModel } from '../../lib/errorMap';
import { useClientState } from '../../lib/hooks';
import { errorSpec } from '../../lib/errorCatalog';
import { loginUrl } from '../../lib/kratos';
import { recallRoom, rememberRoom } from '../../lib/storage';
import { ErrorView } from '../errors/ErrorScreen';
import { ConnectionStatusBanner } from '../ConnectionStatusBanner';
import { GameScreen } from '../game/GameScreen';
import { LobbyRoom } from './LobbyRoom';
import { withErrorBoundary } from '../errors/ErrorBoundary';

function RoomAppUnguarded() {
  return (
    <ToastProvider>
      <RoomInner />
    </ToastProvider>
  );
}

function leaveToLobby() {
  rememberRoom(null);
  location.assign('/lobby');
}

function RoomInner() {
  const conn = useMemo(() => new Connection(), []);
  const state = useClientState(conn);
  const toast = useToast();
  const [boot, setBoot] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<ErrorViewModel | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    // Invite links carry the room code (`/room?code=...`): private rooms are joined with the code only.
    const inviteCode = params.get('code');
    const id = params.get('id') ?? (inviteCode ? null : recallRoom());
    if (!id && !inviteCode) {
      location.assign('/lobby');
      return;
    }
    void (async () => {
      try {
        await conn.start({ kind: 'none' });
        let room;
        if (!id && inviteCode) {
          room = await api.joinByCode(inviteCode.trim().toUpperCase());
          // keep the code out of the address bar / history from here on; reloads use the id
          history.replaceState(null, '', `/room?id=${encodeURIComponent(room.id)}`);
        } else {
          try {
            room = await api.getRoom(id!);
          } catch (e) {
            // opened a room link while not a member: try to join it (public rooms only)
            if (e instanceof ApiError && e.code === 'not_a_member') room = await api.joinRoom(id!);
            else throw e;
          }
        }
        if (room.status === 'closed') throw new ApiError(404, 'room_not_found', 'This room was closed.');
        conn.watchRoom(room);
        setBoot('ready');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          location.assign(loginUrl(location.pathname + location.search));
          return;
        }
        if (e instanceof ApiError && (e.status === 404 || e.status === 403 || e.status === 409)) rememberRoom(null);
        setError(viewForError(e));
        setBoot('error');
      }
    })();
    return () => conn.stop();
  }, [conn]);

  // the host kicked us: show the notice (no auto-redirect) and stop talking to the room
  const kicked = state.ended === 'kicked';
  useEffect(() => {
    if (!kicked) return;
    rememberRoom(null);
    conn.stop();
  }, [kicked, conn]);

  // the server removed us / closed the room
  useEffect(() => {
    if (state.ended && state.ended !== 'kicked') {
      toast.show(state.ended === 'closed' ? 'The room was closed.' : 'You are no longer in this room.', 'warning');
      const t = setTimeout(leaveToLobby, 1200);
      return () => clearTimeout(t);
    }
  }, [state.ended, toast]);

  // finished games: forget the room so a reload lands in the lobby
  const status = state.room?.status;
  useEffect(() => {
    if (status === 'finished' || status === 'closed') rememberRoom(null);
  }, [status]);

  const room = state.room;
  const isHost = !!room && room.host_id === state.me?.id;

  const onStart = async () => {
    if (!room) return;
    setBusy(true);
    try {
      conn.store.dispatch({ kind: 'local/room', room: await api.startRoom(room.id) });
    } catch (e) {
      toast.error(describeError(e));
    } finally {
      setBusy(false);
    }
  };
  const onLeave = async () => {
    if (room && room.status === 'lobby') {
      try {
        await api.leaveRoom(room.id);
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'room_not_found')) {
          toast.error(describeError(e));
          return;
        }
      }
    }
    leaveToLobby();
  };
  const onKick = async (userId: string) => {
    if (!room) return;
    try {
      conn.store.dispatch({ kind: 'local/room', room: await api.kickMember(room.id, userId) });
    } catch (e) {
      toast.error(describeError(e));
    }
  };
  const onResign = async () => {
    if (!room) return;
    try {
      await api.resign(room.id);
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  // Leaving via the error screen's "Back to lobby" link must not bounce straight back into this room.
  useEffect(() => {
    if (boot === 'error') rememberRoom(null);
  }, [boot]);

  let body;
  if (kicked)
    body = (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4" data-testid="kicked-notice">
        <div className="w-full max-w-md">
          <ErrorView view={{ ...errorSpec('kicked'), reference: 'kicked_by_host' }} compact />
        </div>
      </div>
    );
  else if (boot === 'error')
    body = (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4" data-testid="room-error">
        <div className="w-full max-w-md">
          <ErrorView view={error ?? viewForError(null)} onRetry={() => location.reload()} compact />
        </div>
      </div>
    );
  else if (!room || !state.synced)
    body = (
      <Stack align="center" justify="center" gap={3} className="min-h-0 flex-1" data-testid="room-loading">
        <Spinner size={32} />
        <Text tone="muted">Joining table…</Text>
      </Stack>
    );
  else if (room.status === 'lobby' || !state.game)
    body = <LobbyRoom state={state} isHost={isHost} canStart={room.members.length >= 2} busy={busy} onStart={onStart} onLeave={onLeave} onKick={onKick} />;
  else body = <GameScreen conn={conn} state={state} roomName={room.name} onLeave={leaveToLobby} onResign={onResign} />;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <ConnectionStatusBanner conn={conn} />
      {body}
    </div>
  );
}

export default withErrorBoundary('table', RoomAppUnguarded);
