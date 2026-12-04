import { COLORS, type Card as CardT, type PublicGameState } from '../../lib/protocol';
import { bonuses } from '../../game/hints';
import type { GameCtl } from './useGameController';

/** Screen-reader / keyboard / test access to everything on the 3D table. */
export function MarketList({ ctl, view }: { ctl: GameCtl; view: PublicGameState }) {
  const bonus = ctl.me ? bonuses(ctl.me) : null;
  // colours (comma separated) the viewer still lacks for this card, one entry per missing gem — exposed for tests / assistive tech
  const missing = (c: CardT) =>
    !ctl.me || !bonus
      ? ''
      : COLORS.flatMap((col, i) => Array<string>(Math.max(0, (c.cost[i] ?? 0) - bonus[col] - ctl.me!.tokens[col])).fill(col)).join(',');
  const cost = (c: CardT) => COLORS.map((col, i) => (c.cost[i] ? `${c.cost[i]} ${col}` : null)).filter(Boolean).join(', ');
  return (
    <ul className="sr-only" aria-label="Cards on the table">
      {view.board.flatMap((row, ti) =>
        row.map((c, slot) =>
          c ? (
            <li key={c.id}>
              <button type="button" data-testid={`market-card-${c.id}`} data-affordable={ctl.affordable.has(c.id)} data-points={c.points} data-bonus={c.bonus} data-missing={missing(c)} onClick={() => ctl.pick({ kind: 'card', id: c.id, tier: (ti + 1) as 1 | 2 | 3 })}>
                Tier {c.tier} card, {c.bonus} bonus, {c.points} points, costs {cost(c)}
              </button>
            </li>
          ) : (
            <li key={`empty-${ti}-${slot}`}>Tier {ti + 1} slot {slot + 1} is empty</li>
          ),
        ),
      )}
      {([1, 2, 3] as const).map((t) => (
        <li key={t}>
          <button type="button" data-testid={`market-deck-${t}`} onClick={() => ctl.pick({ kind: 'deck', tier: t })}>
            Tier {t} deck, {view.deck_counts[t - 1]} cards left
          </button>
        </li>
      ))}
    </ul>
  );
}
