import { COLORS, type Card as CardT, type PublicGameState } from '../../lib/protocol';
import type { PickTarget } from '../../three/BoardScene';
import { bonuses } from '../../game/hints';
import type { GameCtl } from './useGameController';

/**
 * Keyboard / screen-reader / test access to everything on the 3D table. The list is visually hidden, so focus is mirrored
 * on the table instead: `onFocusChange` highlights the matching 3D card or deck and shows a caption (see GameScreen).
 */
export function MarketList({ ctl, view, onFocusChange }: { ctl: GameCtl; view: PublicGameState; onFocusChange?: (f: { target: PickTarget; label: string } | null) => void }) {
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
              <button type="button" data-testid={`market-card-${c.id}`} data-affordable={ctl.affordable.has(c.id)} data-points={c.points} data-bonus={c.bonus} data-missing={missing(c)} onFocus={() => onFocusChange?.({ target: { kind: 'card', id: c.id, tier: (ti + 1) as 1 | 2 | 3 }, label: `Tier ${c.tier} card · ${c.bonus} bonus · ${c.points} pts · costs ${cost(c)}` })} onBlur={() => onFocusChange?.(null)} onClick={() => ctl.pick({ kind: 'card', id: c.id, tier: (ti + 1) as 1 | 2 | 3 })}>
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
          <button type="button" data-testid={`market-deck-${t}`} onFocus={() => onFocusChange?.({ target: { kind: 'deck', tier: t }, label: `Tier ${t} deck · ${view.deck_counts[t - 1]} cards left · Enter to reserve the top card` })} onBlur={() => onFocusChange?.(null)} onClick={() => ctl.pick({ kind: 'deck', tier: t })}>
            Tier {t} deck, {view.deck_counts[t - 1]} cards left
          </button>
        </li>
      ))}
    </ul>
  );
}
