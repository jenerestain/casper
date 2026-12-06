import { describe, expect, it } from 'vitest';
import { GEMS } from '../lib/protocol';
import { HAND_LIMIT, RESERVE_LIMIT } from './hints';
import { DEMO_CAPTIONS, buildDemoFrames, demoGameState, totalTokens } from './demo';

describe('landing demo recording', () => {
  const frames = buildDemoFrames();

  it('has an intro frame plus one captioned frame per recorded move', () => {
    expect(frames).toHaveLength(DEMO_CAPTIONS.length + 1);
    expect(frames.every((f) => f.caption.length > 0)).toBe(true);
    expect(frames.map((f) => f.index)).toEqual(frames.map((_, i) => i));
    expect(frames.map((f) => f.actor)).toEqual([null, 0, 1, 0, 1, 0, 1, 0]);
  });

  it('conserves tokens, respects the hand and reserve limits', () => {
    const start = totalTokens(frames[0]!.view);
    for (const f of frames) {
      expect(totalTokens(f.view)).toBe(start);
      for (const t of [f.view.bank, ...f.view.players.map((p) => p.tokens)]) for (const g of GEMS) expect(t[g]).toBeGreaterThanOrEqual(0);
      for (const p of f.view.players) {
        expect(GEMS.reduce((n, g) => n + p.tokens[g], 0)).toBeLessThanOrEqual(HAND_LIMIT);
        expect(p.reserved.length).toBeLessThanOrEqual(RESERVE_LIMIT);
      }
    }
  });

  it('keeps the board full and the deck counts falling', () => {
    for (const f of frames) f.view.board.forEach((row) => expect(row.filter(Boolean)).toHaveLength(4));
    expect(frames.at(-1)!.view.deck_counts).toEqual([34, 25, 15]);
  });

  it('events have the shapes the server sends (redacted deck reserve, reveals, turn starts)', () => {
    const ev = (i: number) => frames[i]!.events.map((e) => e.type);
    expect(ev(1)).toEqual(['took_tokens', 'turn_started']);
    expect(ev(4)).toEqual(['reserved', 'turn_started']);
    expect(frames[4]!.events[0]).toMatchObject({ type: 'reserved', player: 1, tier: 3, card: null, from_deck: true, gold_gained: true });
    expect(ev(7)).toEqual(['card_revealed', 'reserved', 'turn_started']);
    expect(frames[7]!.events[1]).toMatchObject({ card: 202, from_deck: false, gold_gained: true });
    expect(frames[6]!.events.find((e) => e.type === 'purchased')).toMatchObject({ from_reserve: false, payment: { gold: 1 } });
    expect(frames.flatMap((f) => f.events).some((e) => e.type === 'took_tokens' && (e.tokens as { gold: number }).gold > 0)).toBe(false);
  });

  it('shows buying, a gold-assisted purchase and reserving', () => {
    const last = frames.at(-1)!.view;
    expect(last.players[0]!.purchased).toHaveLength(1);
    expect(last.players[1]!.purchased).toHaveLength(1);
    expect(last.players[0]!.reserved[0]?.card?.id).toBe(202);
    expect(last.players[1]!.reserved[0]).toEqual({ tier: 3, card: null });
  });

  it('maps to a GameState the board canvas can use (viewer is seat 0)', () => {
    const g = demoGameState(frames[2]!);
    expect(g.you_seat).toBe(0);
    expect(g.status).toBe('playing');
    expect(g.actor_seat).toBe(1);
    expect(g.view).toBe(frames[2]!.view);
  });
});
