import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, Field, Heading, Icon, IconButton, Inline, Input, Modal, Stack, Text } from '../../design-system';
import { avatarSrc } from '../../lib/avatar';
import type { ClientState } from '../../lib/store';
import { PlayerBadge } from '../game/parts';

type CopyResult = 'shared' | 'copied' | 'cancelled' | 'failed';

/** Phones: the native share sheet first; everywhere else the clipboard. Never reports success it did not get. */
export async function shareOrCopy(text: string, share?: { title: string; url: string }): Promise<CopyResult> {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (share && coarse && typeof navigator.share === 'function') {
    try {
      await navigator.share(share);
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // share failed for another reason: fall through to the clipboard
    }
  }
  try {
    if (!navigator.clipboard?.writeText) return 'failed';
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export function LobbyRoom({ state, isHost, canStart, busy, onStart, onLeave, onKick }: { state: ClientState; isHost: boolean; canStart: boolean; busy: boolean; onStart: () => void; onLeave: () => void; onKick?: (userId: string) => void }) {
  const room = state.room!;
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const [kickTarget, setKickTarget] = useState<{ id: string; name: string } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };
  const flash = (set: (v: boolean) => void, message: string) => {
    set(true);
    setAnnounce(message);
    later(() => {
      set(false);
      setAnnounce('');
    }, 1500);
  };
  const copy = async () => {
    const r = await shareOrCopy(room.code);
    if (r === 'copied') flash(setCopied, 'Room code copied');
    else if (r === 'failed') setAnnounce('Could not copy. The room code is shown on screen.');
  };
  const inviteUrl = `${location.origin}/room?code=${encodeURIComponent(room.code)}`;
  const copyInvite = async () => {
    const r = await shareOrCopy(inviteUrl, { title: `Join ${room.name} on Casper`, url: inviteUrl });
    if (r === 'copied') {
      setManualUrl(null);
      flash(setLinkCopied, 'Invite link copied');
    } else if (r === 'shared') {
      setManualUrl(null);
      setAnnounce('Invite link shared');
    } else if (r === 'failed') {
      setManualUrl(inviteUrl);
      setAnnounce('Could not copy automatically. Select the invite link below and copy it.');
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 p-4" data-testid="room-lobby">
      <Card padding={5}>
        <Stack gap={4}>
          <Stack gap={1}>
            <Inline gap={2}>
              <Text size="2xs" tone="faint">Waiting room</Text>
              {room.is_private ? <span data-testid="private-badge"><Badge tone="warning">Private</Badge></span> : null}
            </Inline>
            <Heading level={1} tone="primary" id="room-name">{room.name}</Heading>
          </Stack>
          <Stack gap={1} className="rounded-md border-2 border-dashed border-line bg-bg p-3" align="center">
            <Text size="2xs" tone="muted">Share this code</Text>
            <button type="button" onClick={copy} className="flex min-h-11 items-center gap-3 font-pixel text-2xl tracking-widest text-accent" aria-label={`Room code ${room.code}. Tap to copy`} data-testid="room-code">
              {room.code}
              <Icon name={copied ? 'check' : 'copy'} size={20} />
            </button>
            <Button size="md" variant="secondary" onClick={copyInvite} data-testid="copy-invite">
              {linkCopied ? 'Invite link copied' : 'Copy invite link'}
            </Button>
            {manualUrl ? (
              <Field label="Invite link (select and copy)">
                {({ id }) => <Input id={id} readOnly value={manualUrl} autoFocus onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" />}
              </Field>
            ) : null}
            <span role="status" aria-live="polite" className="sr-only" data-testid="copy-status">{announce}</span>
            {room.is_private ? <Text size="2xs" tone="faint" className="text-center">Private: only people with the link or code can join.</Text> : null}
          </Stack>
          <Stack gap={2}>
            <Inline justify="between">
              <Heading level={4} tone="muted">Players</Heading>
              <Badge>{room.members.length}/{room.max_players}</Badge>
            </Inline>
            <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="member-list">
              {room.members.map((m) => (
                <li key={m.user_id} className="flex items-center justify-between gap-2 rounded-md bg-surface-2 p-2" data-testid="member-row">
                  <PlayerBadge name={m.display_name} avatar={avatarSrc(m.user_id, m.avatar_v)} presence={state.presence[m.user_id]} you={m.user_id === state.me?.id} host={m.user_id === room.host_id} />
                  {isHost && onKick && m.user_id !== state.me?.id ? (
                    <IconButton icon="close" label={`Kick ${m.display_name}`} variant="danger" onClick={() => setKickTarget({ id: m.user_id, name: m.display_name })} data-testid="kick-member" />
                  ) : null}
                </li>
              ))}
            </ul>
          </Stack>
          <Stack gap={2}>
            {isHost ? (
              <Button size="lg" block disabled={!canStart} loading={busy} onClick={onStart} data-testid="start-game">
                Start game
              </Button>
            ) : (
              <Text tone="muted" size="sm" className="text-center" data-testid="waiting-host">
                Waiting for the host to start…
              </Text>
            )}
            {isHost && !canStart ? <Text size="xs" tone="faint" className="text-center">Need at least 2 players to start.</Text> : null}
            <Button variant="ghost" block onClick={onLeave} data-testid="leave-room">Leave room</Button>
          </Stack>
        </Stack>
      </Card>
      <Modal
        open={kickTarget !== null}
        onClose={() => setKickTarget(null)}
        title={`Kick ${kickTarget?.name ?? ''}?`}
        testId="kick-confirm"
        footer={
          <Inline gap={3} justify="end">
            <Button variant="secondary" data-autofocus onClick={() => setKickTarget(null)} data-testid="kick-cancel">Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                const t = kickTarget;
                setKickTarget(null);
                if (t) onKick?.(t.id);
              }}
              data-testid="kick-confirm-button"
            >
              Kick {kickTarget?.name}
            </Button>
          </Inline>
        }
      >
        <Text>Kick <b className="text-text">{kickTarget?.name}</b>? They can't rejoin this table.</Text>
      </Modal>
    </div>
  );
}
