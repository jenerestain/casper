import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HowToPlayButton, HowToPlayContent, TARGET_SCORE, formatSpan } from './HowToPlay';
import { HAND_LIMIT, RESERVE_LIMIT } from '../../game/hints';
import { GamePreview } from '../preview/GamePreview';
import { buildDemoFrames } from '../../game/demo';

// The WebGL board is covered by e2e; here it is replaced by a probe that records what it was given.
const seen: { version: number; animate: boolean }[] = [];
vi.mock('../game/BoardCanvas', () => ({
  BoardCanvas: ({ game, animate }: { game: { version: number }; animate: boolean }) => {
    seen.push({ version: game.version, animate });
    return <div data-testid="board-probe" />;
  },
}));

describe('How to play', () => {
  it('opens from the button, traps focus, closes with Esc and returns focus', () => {
    render(<HowToPlayButton />);
    const open = screen.getByTestId('how-to-play-button');
    open.focus();
    fireEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: 'How to play' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Tab from the last control wraps to the first
    const done = screen.getByTestId('how-to-play-done');
    done.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it('closes with the Got it button', () => {
    render(<HowToPlayButton variant="icon" />);
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    fireEvent.click(screen.getByTestId('how-to-play-done'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('covers every rule topic and agrees with docs/rules.md numbers', () => {
    render(<HowToPlayContent />);
    for (const t of ['The goal', 'Your turn: one action', 'Taking gems', 'Buying cards', 'Reserving with gold', 'Nobles (patrons)', 'End of the game', 'Turn limits and leaving'])
      expect(screen.getByRole('heading', { name: t })).toBeInTheDocument();
    // the numbers come from docs/rules.md, not from this file
    const rules = readFileSync(resolve(process.cwd(), '../../docs/rules.md'), 'utf8');
    expect(Number(/reaches (\d+) prestige/.exec(rules)![1])).toBe(TARGET_SCORE);
    expect(Number(/more than (\d+) tokens/.exec(rules)![1])).toBe(HAND_LIMIT);
    expect(Number(/\(max \*\*(\d+)\*\*\)/.exec(rules)![1])).toBe(RESERVE_LIMIT);
    const text = screen.getByTestId('how-to-play-content').textContent!;
    expect(text).toMatch(/15 prestige points/);
    expect(text).toMatch(/at least 4 gems/);
    expect(text).toMatch(/10 gems/);
    expect(text).toMatch(/3 points/);
    expect(text).toMatch(/Gold can't be taken directly/);
    expect(text).toMatch(/one or two/);
    expect(text).toMatch(/at least as many/);
    expect(text).not.toMatch(/some tables|struck-through/i);
  });

  it('states the away/forfeit times from the server, or stays vague without them', () => {
    const { rerender } = render(<HowToPlayContent limits={{ reconnectGraceMs: 180_000, abandonAfterMs: 900_000 }} />);
    expect(screen.getByTestId('how-to-play-content').textContent).toMatch(/about 3 minutes.*about 15 minutes/);
    rerender(<HowToPlayContent limits={{ reconnectGraceMs: 60_000, abandonAfterMs: 120_000 }} />);
    expect(screen.getByTestId('how-to-play-content').textContent).toMatch(/about 60 seconds.*about 2 minutes/);
    rerender(<HowToPlayContent />);
    expect(screen.getByTestId('how-to-play-content').textContent).not.toMatch(/\d+ (minutes?|seconds?)/);
    expect(formatSpan(90_000)).toBe('2 minutes');
  });
});

describe('GamePreview', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    seen.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  const mm = (reduced: boolean) =>
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

  it('loops through the scripted moves and wraps back to the fresh table', async () => {
    mm(false);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(<GamePreview />);
    const n = buildDemoFrames().length;
    await act(async () => void (await Promise.resolve()));
    const root = screen.getByTestId('game-preview');
    expect(root).toHaveAttribute('data-frame', '0');
    for (let i = 1; i < n; i++) {
      await act(async () => void (await vi.advanceTimersByTimeAsync(3300)));
      expect(root).toHaveAttribute('data-frame', String(i));
    }
    await act(async () => void (await vi.advanceTimersByTimeAsync(3300)));
    expect(root).toHaveAttribute('data-frame', '0'); // reset: not animated
    expect(seen.at(-1)!.animate).toBe(false);
    expect(seen.some((s) => s.animate)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('pauses on request and steps manually', async () => {
    mm(false);
    render(<GamePreview />);
    await act(async () => void (await Promise.resolve()));
    fireEvent.click(screen.getByTestId('preview-toggle'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(screen.getByTestId('game-preview')).toHaveAttribute('data-frame', '0');
    fireEvent.click(screen.getByTestId('preview-next'));
    expect(screen.getByTestId('game-preview')).toHaveAttribute('data-frame', '1');
    expect(screen.getByTestId('preview-caption')).toHaveTextContent('You grab three different gems');
    vi.unstubAllGlobals();
  });

  it('with prefers-reduced-motion it does not autoplay and never animates', async () => {
    mm(true);
    render(<GamePreview />);
    await act(async () => void (await Promise.resolve()));
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(screen.getByTestId('game-preview')).toHaveAttribute('data-frame', '0');
    fireEvent.click(screen.getByTestId('preview-next'));
    expect(screen.getByTestId('game-preview')).toHaveAttribute('data-frame', '1');
    expect(seen.every((s) => !s.animate)).toBe(true);
    vi.unstubAllGlobals();
  });
});
