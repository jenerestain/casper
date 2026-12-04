import { useState } from 'react';
import { Avatar, Badge, GemIcon, Icon, Inline, Modal, PlayerCard, Stack, Text } from '../../design-system';
import { memberAvatar } from '../../lib/avatar';
import type { GameState, PublicPlayer } from '../../lib/protocol';
import type { ClientState } from '../../lib/store';
import { bonuses, tokenTotal } from '../../game/hints';
import { BonusCounts, GemCounts, MiniCard, PlayerBadge, presenceDot } from './parts';

interface SeatInfo {
  seat: number;
  p: PublicPlayer;
  name: string;
  you: boolean;
  turn: boolean;
  presence: string | undefined;
  avatar: string | undefined;
  forfeited: boolean;
  win: boolean;
}

function Stats({ p, win, forfeited, seat }: { p: PublicPlayer; win: boolean; forfeited: boolean; seat: number }) {
  return (
    <Inline gap={3} justify="between">
      <Inline gap={1} title="Prestige">
        <Icon name="star" size={16} className="text-warning" />
        <span className="font-pixel text-xs" data-testid={`prestige-${seat}`}>{p.prestige}</span>
        {win ? <Badge tone="success">win</Badge> : null}
        {forfeited ? <Badge tone="danger">forfeited</Badge> : null}
      </Inline>
      <Inline gap={1} title="Gems held">
        <GemIcon gem="white" size={16} label={false} />
        <span className="font-pixel text-2xs">{tokenTotal(p.tokens)}</span>
      </Inline>
      <Inline gap={1} title="Reserved cards">
        <Icon name="hand" size={16} className="text-muted" />
        <span className="font-pixel text-2xs">{p.reserved.length}</span>
      </Inline>
      <Inline gap={1} title="Nobles">
        <Icon name="crown" size={16} className="text-warning" />
        <span className="font-pixel text-2xs">{p.nobles.length}</span>
      </Inline>
    </Inline>
  );
}

function Holdings({ p, seat }: { p: PublicPlayer; seat: number }) {
  return (
    <>
      <div data-testid={`tokens-${seat}`}>
        <GemCounts tokens={p.tokens} size={16} hideZero />
      </div>
      <BonusCounts bonuses={bonuses(p)} />
      {p.reserved.length > 0 ? (
        <Inline gap={1} data-testid={`reserved-${seat}`} aria-label="Reserved cards">
          {p.reserved.map((r, i) => (
            <MiniCard key={r.card?.id ?? `h${i}`} size="sm" card={r.card} tier={r.tier} hidden={!r.card} label={r.card ? undefined : `Hidden tier ${r.tier} reserved card`} />
          ))}
        </Inline>
      ) : null}
    </>
  );
}

/**
 * One card per player. Desktop / tablet: everything inline. Phones (`compact`): a one-line summary per player so the 3D table keeps
 * the screen; tapping a player opens their full holdings (gems, discounts, reserved cards) in a dialog.
 */
export function OpponentStrip({ game, state, nameOfSeat, compact = false, vertical = false }: { game: GameState; state: ClientState; nameOfSeat: (s: number) => string; compact?: boolean; vertical?: boolean }) {
  const view = game.view;
  const [openSeat, setOpenSeat] = useState<number | null>(null);
  const seats: SeatInfo[] = view.players.map((p, seat) => {
    const uid = game.seats[seat] ?? '';
    const live = state.presence[uid];
    const member = state.room?.members.find((m) => m.user_id === uid);
    const presence = live ?? (member?.presence === 'forfeited' ? 'forfeited' : member?.presence === 'away' ? 'away' : undefined);
    return {
      seat,
      p,
      name: nameOfSeat(seat),
      you: seat === game.you_seat,
      turn: game.turn_seat === seat && game.status === 'playing',
      presence,
      avatar: memberAvatar(state.room?.members, uid),
      forfeited: presence === 'forfeited',
      win: (game.winners ?? []).includes(uid),
    };
  });
  const open = seats.find((s) => s.seat === openSeat);
  const Wrap = vertical ? Stack : Inline;

  return (
    <div className={vertical ? 'border-b-2 border-line bg-surface/80' : 'shrink-0 border-b-2 border-line bg-surface/80'} data-testid="players-strip">
      <Wrap gap={2} p={2} className={vertical ? 'max-sm:p-1.5' : 'overflow-x-auto max-sm:p-1.5'} role="list" align="stretch">
        {seats.map((s) =>
          compact ? (
            <PlayerCard key={s.seat} role="listitem" data-testid={`player-${s.seat}`} data-turn={s.turn} data-forfeited={s.forfeited} active={s.turn && !s.forfeited} dimmed={s.forfeited} className="!p-0">
              <button type="button" onClick={() => setOpenSeat(s.seat)} aria-label={`${s.name}: show details`} className="block min-h-11 w-full px-2 py-1 text-left">
                <Inline gap={2} className="min-w-0">
                  <Avatar name={s.name} src={s.avatar} size="sm" presence={presenceDot(s.presence)} />
                  <Stack gap={0} className="min-w-0 flex-1">
                    <Inline gap={1} className="min-w-0">
                      <Text size="xs" weight="bold" truncate>
                        {s.name}
                      </Text>
                      {s.you ? <Badge tone="primary">you</Badge> : null}
                    </Inline>
                    <Stats p={s.p} win={s.win} forfeited={s.forfeited} seat={s.seat} />
                  </Stack>
                </Inline>
              </button>
            </PlayerCard>
          ) : (
            <PlayerCard key={s.seat} role="listitem" data-testid={`player-${s.seat}`} data-turn={s.turn} data-forfeited={s.forfeited} active={s.turn && !s.forfeited} dimmed={s.forfeited}>
              <Stack gap={1} className="max-sm:gap-0.5">
                <PlayerBadge name={s.name} avatar={s.avatar} presence={s.presence} you={s.you} turn={s.turn} />
                <Stats p={s.p} win={s.win} forfeited={s.forfeited} seat={s.seat} />
                {!s.you ? <Holdings p={s.p} seat={s.seat} /> : null}
              </Stack>
            </PlayerCard>
          ),
        )}
      </Wrap>
      <Modal open={compact && !!open} onClose={() => setOpenSeat(null)} title={open?.name ?? 'Player'} testId="opponent-modal">
        {open ? (
          <Stack gap={3}>
            <PlayerBadge name={open.name} avatar={open.avatar} presence={open.presence} you={open.you} turn={open.turn} />
            <Stats p={open.p} win={open.win} forfeited={open.forfeited} seat={open.seat + 100} />
            {!open.you ? <Holdings p={open.p} seat={open.seat} /> : <Text size="xs" tone="faint">Your own gems, discounts and reserved cards are under “Your hand”.</Text>}
          </Stack>
        ) : null}
      </Modal>
    </div>
  );
}
