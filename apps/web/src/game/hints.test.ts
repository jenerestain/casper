import { describe, expect, it } from 'vitest';
import { affordability, bonuses, discardNeeded, gemsToAction, mustPass, requiredTakeCount, toggleGem } from './hints';
import { emptyTokens, type Card, type PublicGameState, type PublicPlayer, type Tokens } from '../lib/protocol';

const T = (o: Partial<Tokens> = {}): Tokens => ({ ...emptyTokens(), ...o });
const card = (cost: Card['cost'], bonus: Card['bonus'] = 'red'): Card => ({ id: 1, tier: 1, bonus, points: 0, cost });

describe('affordability', () => {
  it('applies permanent bonuses before tokens', () => {
    const b = bonuses({ purchased: [card([0, 0, 0, 0, 0], 'blue'), card([0, 0, 0, 0, 0], 'blue')] });
    expect(affordability(card([0, 3, 0, 0, 0]), T({ blue: 1 }), b)).toMatchObject({ affordable: true, payment: T({ blue: 1 }) });
  });
  it('uses gold for the shortfall', () => {
    const r = affordability(card([2, 0, 0, 2, 0]), T({ white: 1, gold: 2 }), bonuses({ purchased: [] }));
    expect(r.affordable).toBe(false);
    const r2 = affordability(card([2, 0, 0, 0, 0]), T({ white: 1, gold: 1 }), bonuses({ purchased: [] }));
    expect(r2).toMatchObject({ affordable: true, goldUsed: 1, payment: T({ white: 1, gold: 1 }) });
  });
  it('reports the missing amount', () => {
    expect(affordability(card([3, 0, 0, 0, 0]), T({ white: 1 }), bonuses({ purchased: [] })).missing).toBe(2);
  });
});

describe('gem selection', () => {
  const bank = T({ white: 4, blue: 4, green: 4, red: 4, black: 4, gold: 5 });
  it('toggles up to three distinct colours', () => {
    let s = toggleGem([], 'white', bank);
    s = toggleGem(s, 'blue', bank);
    s = toggleGem(s, 'green', bank);
    expect(s).toEqual(['white', 'blue', 'green']);
    expect(toggleGem(s, 'red', bank)).toEqual(s);
    expect(toggleGem(s, 'blue', bank)).toEqual(['white', 'green']);
  });
  it('tapping the only selected gem again selects a double if the pile has 4+', () => {
    expect(toggleGem(['red'], 'red', bank)).toEqual(['red', 'red']);
    expect(toggleGem(['red'], 'red', T({ red: 3 }))).toEqual([]);
    expect(toggleGem(['red', 'red'], 'red', bank)).toEqual([]);
    expect(toggleGem(['red', 'red'], 'blue', bank)).toEqual(['blue']);
  });
  it('ignores empty piles', () => {
    expect(toggleGem([], 'red', T({ red: 0 }))).toEqual([]);
  });
  it('builds the right action', () => {
    expect(gemsToAction(['red', 'red'], bank)).toEqual({ type: 'take_two_same', color: 'red' });
    expect(gemsToAction(['red', 'blue'], bank)).toBeNull();
    expect(gemsToAction(['red', 'blue', 'green'], bank)).toEqual({ type: 'take_three_different', colors: ['red', 'blue', 'green'] });
    expect(requiredTakeCount(T({ red: 2, blue: 1 }))).toBe(2);
    expect(gemsToAction(['red', 'blue'], T({ red: 2, blue: 1 }))).toEqual({ type: 'take_three_different', colors: ['red', 'blue'] });
  });
});

describe('misc', () => {
  it('computes discard need', () => {
    expect(discardNeeded(T({ white: 5, blue: 4, gold: 3 }))).toBe(2);
    expect(discardNeeded(T({ white: 1 }))).toBe(0);
  });
  it('mustPass only when nothing at all is possible', () => {
    const me = { id: 0, tokens: T(), purchased: [], reserved: [], nobles: [], prestige: 0 } as PublicPlayer;
    const view = { bank: T({ gold: 1 }), board: [[], [], []], deck_counts: [0, 0, 0] } as unknown as PublicGameState;
    expect(mustPass(view, me)).toBe(true);
    expect(mustPass({ ...view, bank: T({ red: 1 }) }, me)).toBe(false);
  });
});
