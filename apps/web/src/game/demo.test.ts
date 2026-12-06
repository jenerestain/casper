import { describe, expect, it } from 'vitest';
import { GEMS } from '../lib/protocol';
import { DEMO_STEPS, buildDemoFrames, demoGameState, initialDemoView, totalTokens } from './demo';

describe('landing demo script', () => {
  const frames = buildDemoFrames();

  it('has an intro frame plus one frame per step, each with a caption', () => {
    expect(frames).toHaveLength(DEMO_STEPS.length + 1);
    expect(frames.every((f) => f.caption.length > 0)).toBe(true);
    expect(frames.map((f) => f.index)).toEqual(frames.map((_, i) => i));
  });

  it('is deterministic', () => {
    expect(buildDemoFrames()).toEqual(frames);
  });

  it('conserves tokens and never goes negative', () => {
    const start = totalTokens(initialDemoView());
    for (const f of frames) {
      expect(totalTokens(f.view)).toBe(start);
      for (const t of [f.view.bank, ...f.view.players.map((p) => p.tokens)]) for (const g of GEMS) expect(t[g]).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps the board full (4 cards per tier) and the deck counts falling', () => {
    for (const f of frames) f.view.board.forEach((row) => expect(row.filter(Boolean)).toHaveLength(4));
    const last = frames.at(-1)!.view;
    expect(last.deck_counts).toEqual([34, 25, 15]);
  });

  it('shows buying, a gold-assisted purchase and reserving', () => {
    const last = frames.at(-1)!.view;
    expect(last.players[0]!.purchased).toHaveLength(1);
    expect(last.players[1]!.purchased).toHaveLength(1);
    expect(last.players[0]!.reserved[0]?.card?.id).toBe(202);
    expect(last.players[1]!.reserved[0]).toEqual({ tier: 3, card: null });
    const buy = frames.flatMap((f) => f.events).filter((e) => e.type === 'purchased');
    expect(buy.some((e) => (e.payment as { gold: number }).gold === 1)).toBe(true);
  });

  it('every token take follows the take rules (3 different, or 2 from a pile of 4+)', () => {
    for (const f of frames) for (const e of f.events.filter((x) => x.type === 'took_tokens')) {
      const t = e.tokens as Record<string, number>;
      const n = Object.values(t).reduce((a, b) => a + b, 0);
      if (n === 0 || t.gold === 1) continue;
      expect(n === 3 ? Object.values(t).every((v) => v <= 1) : n === 2 && Object.values(t).includes(2)).toBe(true);
    }
  });

  it('maps to a GameState the board canvas can use (viewer is seat 0)', () => {
    const g = demoGameState(frames[2]!);
    expect(g.you_seat).toBe(0);
    expect(g.status).toBe('playing');
    expect(g.view).toBe(frames[2]!.view);
  });
});
