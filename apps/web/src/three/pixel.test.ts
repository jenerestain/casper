import { describe, expect, it } from 'vitest';
import { fitDistance, cardPos, deckPos, nobleXs, gemX, seatAnchor } from './layout';
import { glyph, shade, snap, stepped, textWidth } from './pixel';

describe('snapping', () => {
  it('snaps to the 1/8 grid', () => {
    expect(snap(0.06)).toBe(0);
    expect(snap(0.07)).toBe(0.125);
    expect(snap(-1.3)).toBe(-1.25);
    expect(snap(2.51, 0.5)).toBe(2.5);
  });
  it('stepped progress only takes discrete values', () => {
    const seen = new Set<number>();
    for (let i = 0; i <= 100; i++) seen.add(stepped(i / 100, 4));
    expect([...seen].sort()).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe('bitmap font', () => {
  it('has 3x5 digit glyphs', () => {
    for (const d of '0123456789') {
      const g = glyph(d);
      expect(g).toHaveLength(5);
      expect(g.every((r) => r.length === 3)).toBe(true);
    }
    expect(textWidth('12')).toBe(7);
  });
  it('shade lightens/darkens', () => {
    expect(shade('#808080', -0.5)).toBe('#404040');
    expect(shade('#000000', 0.5)).toBe('#808080');
  });
});

describe('layout', () => {
  it('puts tier 3 at the back and tier 1 nearest the camera, on the grid', () => {
    expect(deckPos(3).z).toBeLessThan(deckPos(2).z);
    expect(deckPos(2).z).toBeLessThan(deckPos(1).z);
    for (const t of [1, 2, 3] as const)
      for (let s = 0; s < 4; s++) {
        const p = cardPos(t, s);
        expect(p.x * 8).toBeCloseTo(Math.round(p.x * 8), 6);
        expect(p.z * 8).toBeCloseTo(Math.round(p.z * 8), 6);
      }
    expect(cardPos(1, 0).x).toBeGreaterThan(deckPos(1).x);
  });
  it('centres nobles and gems', () => {
    expect(nobleXs(3)).toEqual([-1.125, 0, 1.125]);
    expect(gemX(0)).toBe(-gemX(5));
  });
  it('a narrower aspect needs the camera further away', () => {
    expect(fitDistance(0.5, 35, 60)).toBeGreaterThan(fitDistance(1.5, 35, 60));
  });
  it('me sits at the bottom, opponents on top', () => {
    expect(seatAnchor(0, 0, 3).z).toBeGreaterThan(0);
    expect(seatAnchor(1, 0, 3).z).toBeLessThan(0);
    expect(seatAnchor(1, 0, 3).x).not.toBe(seatAnchor(2, 0, 3).x);
  });
});
