import { Badge, GemIcon, Icon, Inline, PlayerCard, Stack } from '../../design-system';
import { memberAvatar } from '../../lib/avatar';
import type { GameState } from '../../lib/protocol';
import type { ClientState } from '../../lib/store';
import { bonuses, tokenTotal } from '../../game/hints';
import { BonusCounts, GemCounts, MiniCard, PlayerBadge } from './parts';

export function OpponentStrip({ game, state, nameOfSeat }: { game: GameState; state: ClientState; nameOfSeat: (s: number) => string }) {
  const view = game.view;
  return (
    <div className="shrink-0 border-b-2 border-line bg-surface/80" data-testid="players-strip">
      <Inline gap={2} p={2} className="m-0 overflow-x-auto max-sm:p-1.5" role="list" align="stretch">
        {view.players.map((p, seat) => {
          const uid = game.seats[seat] ?? '';
          const you = seat === game.you_seat;
          const turn = game.turn_seat === seat;
          const live = state.presence[uid];
          const member = state.room?.members.find((m) => m.user_id === uid);
          const presence = live ?? (member?.presence === 'forfeited' ? 'forfeited' : member?.presence === 'away' ? 'away' : undefined);
          const forfeited = presence === 'forfeited';
          const win = (game.winners ?? []).includes(uid);
          return (
            <PlayerCard key={seat} role="listitem" data-testid={`player-${seat}`} data-turn={turn} data-forfeited={forfeited} active={turn && !forfeited} dimmed={forfeited}>
              <Stack gap={1} className="max-sm:gap-0.5">
                <PlayerBadge name={nameOfSeat(seat)} avatar={memberAvatar(state.room?.members, uid)} presence={presence} you={you} turn={turn && game.status === 'playing'} />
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
                {!you ? (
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
                ) : null}
              </Stack>
            </PlayerCard>
          );
        })}
      </Inline>
    </div>
  );
}
