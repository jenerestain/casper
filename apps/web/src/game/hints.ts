// Client-side rule hints (guidance only; the server is authoritative).
import { COLORS, emptyTokens, type Action, type Card, type Color, type Gem, type PublicGameState, type PublicPlayer, type Tokens } from '../lib/protocol';

export const HAND_LIMIT = 10;
export const RESERVE_LIMIT = 3;

export function tokenTotal(t: Tokens): number {
  return t.white + t.blue + t.green + t.red + t.black + t.gold;
}

export function bonuses(p: Pick<PublicPlayer, 'purchased'>): Record<Color, number> {
  const b: Record<Color, number> = { white: 0, blue: 0, green: 0, red: 0, black: 0 };
  for (const c of p.purchased) b[c.bonus] += 1;
  return b;
}

export interface Affordability {
  affordable: boolean;
  /** gems you would pay (incl. gold); only meaningful if affordable */
  payment: Tokens;
  goldUsed: number;
  /** remaining shortfall in gems if not affordable */
  missing: number;
}

/** Cost after permanent bonuses, then paid with colour tokens first and gold for the rest. */
export function affordability(card: Card, tokens: Tokens, bonus: Record<Color, number>): Affordability {
  const payment = emptyTokens();
  let gold = tokens.gold;
  let missing = 0;
  COLORS.forEach((c, i) => {
    const need = Math.max(0, (card.cost[i] ?? 0) - bonus[c]);
    const use = Math.min(need, tokens[c]);
    payment[c] = use;
    const short = need - use;
    if (short > 0) {
      const g = Math.min(short, gold);
      gold -= g;
      payment.gold += g;
      missing += short - g;
    }
  });
  return { affordable: missing === 0, payment, goldUsed: payment.gold, missing };
}

export function discountedCost(card: Card, bonus: Record<Color, number>): number[] {
  return COLORS.map((c, i) => Math.max(0, (card.cost[i] ?? 0) - bonus[c]));
}

export function availableColors(bank: Tokens): Color[] {
  return COLORS.filter((c) => bank[c] > 0);
}

/** How many different gems the player must take: three, unless fewer colours remain. */
export function requiredTakeCount(bank: Tokens): number {
  return Math.min(3, availableColors(bank).length);
}

/** Allowed distinct-colour counts: exactly 3, or 1..available when fewer than 3 colours remain (matches the server). */
export function validTakeCount(n: number, bank: Tokens): boolean {
  const avail = availableColors(bank).length;
  return avail >= 3 ? n === 3 : n >= 1 && n <= avail;
}

export type GemPick = Color[];

/**
 * Tap-to-select gem logic. Returns the new selection:
 * - tap a new colour: add (max 3 distinct); picking a 2nd colour after a double clears the double
 * - tap a selected single colour while alone: becomes "take two" if the pile has ≥ 4
 * - tap a doubled colour: deselect
 */
export function toggleGem(sel: GemPick, color: Color, bank: Tokens): GemPick {
  if (bank[color] <= 0) return sel;
  const count = sel.filter((c) => c === color).length;
  if (count === 2) return sel.filter((c) => c !== color);
  if (count === 1) {
    if (sel.length === 1 && bank[color] >= 4) return [color, color];
    return sel.filter((c) => c !== color);
  }
  const distinct = sel.length === 2 && sel[0] === sel[1] ? [] : sel;
  if (distinct.length >= 3) return distinct;
  return [...distinct, color];
}

/** Convert the gem selection to a wire action, or null when it is incomplete. */
export function gemsToAction(sel: GemPick, bank: Tokens): Action | null {
  if (sel.length === 2 && sel[0] === sel[1]) return bank[sel[0]!] >= 4 ? { type: 'take_two_same', color: sel[0]! } : null;
  if (sel.length === 0 || new Set(sel).size !== sel.length || !validTakeCount(sel.length, bank)) return null;
  return { type: 'take_three_different', colors: [...sel] };
}

export function gemSelectionHint(sel: GemPick, bank: Tokens): string {
  const need = requiredTakeCount(bank);
  if (need === 0) return 'The bank has no gems left to take.';
  if (sel.length === 2 && sel[0] === sel[1]) return `Taking two ${sel[0]} gems.`;
  if (sel.length === 0) return need === 3 ? 'Pick 3 different gems — or tap one gem twice to take 2 of the same (pile of 4+).' : `Only ${need} colour${need === 1 ? '' : 's'} left — take ${need === 1 ? 'it' : 'them all'}.`;
  if (!validTakeCount(sel.length, bank)) return `Pick ${need - sel.length} more different gem${need - sel.length === 1 ? '' : 's'}.`;
  return 'Ready — confirm to take these gems.';
}

/** Whether the viewer is allowed to pass (no other main action possible). */
export function mustPass(view: PublicGameState, me: PublicPlayer): boolean {
  if (availableColors(view.bank).length > 0) return false;
  const bonus = bonuses(me);
  const canBuy = [...view.board.flat().filter((c): c is Card => !!c), ...me.reserved.flatMap((r) => (r.card ? [r.card] : []))].some((c) => affordability(c, me.tokens, bonus).affordable);
  if (canBuy) return false;
  if (me.reserved.length < RESERVE_LIMIT && (view.board.flat().some(Boolean) || view.deck_counts.some((n) => n > 0))) return false;
  return true;
}

export function discardNeeded(tokens: Tokens): number {
  return Math.max(0, tokenTotal(tokens) - HAND_LIMIT);
}

export function gemLabelOf(g: Gem): string {
  return g[0]!.toUpperCase() + g.slice(1);
}

export function describeEvent(e: { type: string; [k: string]: unknown }, names: (seat: number) => string): string | null {
  const who = (k: string) => names(Number(e[k]));
  switch (e.type) {
    case 'took_tokens':
      return `${who('player')} took gems`;
    case 'reserved':
      return `${who('player')} reserved a card`;
    case 'purchased':
      return `${who('player')} bought a card`;
    case 'discarded':
      return `${who('player')} discarded gems`;
    case 'noble_visited':
      return `${who('player')} was visited by a noble`;
    case 'passed':
      return `${who('player')} passed`;
    case 'skipped':
      return `${who('player')} was skipped`;
    case 'forfeited':
      return `${who('player')} forfeited`;
    case 'final_round_triggered':
      return `${who('player')} reached the target — final round!`;
    default:
      return null;
  }
}
