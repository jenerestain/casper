import { describe, expect, it } from 'vitest';
import { backoffDelay } from './backoff';

describe('backoffDelay', () => {
  it('grows exponentially from 0.5s and caps at 10s (no jitter at random=1)', () => {
    const d = [0, 1, 2, 3, 4, 5, 6, 20].map((n) => backoffDelay(n, () => 1));
    expect(d).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  });
  it('applies jitter within [50%, 100%] of the step', () => {
    expect(backoffDelay(2, () => 0)).toBe(1000);
    expect(backoffDelay(2, () => 0.5)).toBe(1500);
    for (let i = 0; i < 50; i++) {
      const v = backoffDelay(3);
      expect(v).toBeGreaterThanOrEqual(2000);
      expect(v).toBeLessThanOrEqual(4000);
    }
  });
});
