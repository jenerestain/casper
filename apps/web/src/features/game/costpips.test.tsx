import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MiniCard } from './parts';
import { bonuses, discountedCost } from '../../game/hints';
import type { Card } from '../../lib/protocol';

const card = { id: 1, tier: 3, bonus: 'red', points: 4, cost: [0, 0, 3, 6, 3] } as unknown as Card;
const owned = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 100 + i, tier: 1, bonus: 'red', points: 0, cost: [0, 0, 0, 0, 0] })) as unknown as Card[];

describe('reserved card cost', () => {
  it('shows only what is still owed, never "remaining + original" side by side', () => {
    // after a few rounds the player owns 4 red cards: red 6 -> 2 still owed
    const b = bonuses({ purchased: owned(4) });
    const { container } = render(<MiniCard card={card} discount={discountedCost(card, b)} />);
    const pips = [...container.querySelectorAll('span[title]')];
    const red = pips.find((p) => p.getAttribute('title')?.startsWith('Red'))!;
    expect(red.textContent).toBe('2');
    expect(red.getAttribute('title')).toMatch(/2 of 6/);
    // no struck-through original number inside the pip
    expect(container.querySelector('s')).toBeNull();
  });
});
