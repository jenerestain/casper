import { useState } from 'react';
import { Badge, Button, Card, Heading, Icon, IconButton, Inline, Stack, Text } from '../../design-system';
import { avatarSrc } from '../../lib/avatar';
import type { ClientState } from '../../lib/store';
import { PlayerBadge } from '../game/parts';

export function LobbyRoom({ state, isHost, canStart, busy, onStart, onLeave, onKick }: { state: ClientState; isHost: boolean; canStart: boolean; busy: boolean; onStart: () => void; onLeave: () => void; onKick?: (userId: string) => void }) {
  const room = state.room!;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable on insecure origins; the code is visible anyway */
    }
  };
  const [linkCopied, setLinkCopied] = useState(false);
  const copyInvite = async () => {
    const url = `${location.origin}/room?id=${encodeURIComponent(room.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Copy this invite link', url);
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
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
                    <IconButton icon="close" label={`Kick ${m.display_name}`} variant="danger" onClick={() => onKick(m.user_id)} data-testid="kick-member" />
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
    </div>
  );
}
