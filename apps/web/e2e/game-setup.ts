import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createRoom, isMyTurn, joinByCode, register } from './helpers';

export interface Seat {
  name: string;
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

export interface Viewport {
  width: number;
  height: number;
  mobile?: boolean;
  /** count WebAudio oscillators (window.__osc) so tests can tell when a sound effect was played */
  audioSpy?: boolean;
}

/** Console errors / page errors / failed requests that must not appear on landing or in a game. */
export function trackErrors(page: Page, sink: string[], label: string) {
  page.on('pageerror', (e) => sink.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    // Kratos answers the intermediate registration step with HTTP 400 by design (auth screens, not landing/game).
    // A logged-out visitor's session probe (whoami) is a deliberate 401 that browsers print as a console error.
    const expected = m.location().url.includes('/.ory/self-service/registration') || (m.location().url.endsWith('/.ory/sessions/whoami') && m.text().includes('401'));
    if (m.type() === 'error' && !expected) sink.push(`${label} console.error: ${m.text()} @ ${m.location().url}`);
  });
}

/** Start an N-player game; each seat gets its own browser context with the given viewport. */
export async function startGame(browser: Browser, viewports: Viewport[], tag: string): Promise<Seat[]> {
  const stamp = Date.now().toString(36);
  const seats: Seat[] = [];
  for (const [i, vp] of viewports.entries()) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.mobile ? 3 : 1,
      isMobile: vp.mobile ?? false,
      hasTouch: vp.mobile ?? false,
    });
    if (vp.audioSpy)
      await ctx.addInitScript(() => {
        const w = window as unknown as { __osc: number; AudioContext: typeof AudioContext };
        w.__osc = 0;
        const orig = w.AudioContext.prototype.createOscillator;
        w.AudioContext.prototype.createOscillator = function (this: AudioContext) {
          w.__osc++;
          return orig.call(this);
        };
      });
    const page = await ctx.newPage();
    const errors: string[] = [];
    trackErrors(page, errors, `seat${i}`);
    const name = `${tag}${i}_${stamp}`;
    await register(page, name);
    seats.push({ name, ctx, page, errors });
  }
  const { code } = await createRoom(seats[0]!.page, `${tag} table`, viewports.length);
  for (const s of seats.slice(1)) await joinByCode(s.page, code);
  await expect(seats[0]!.page.getByTestId('member-list')).toContainText(seats[seats.length - 1]!.name);
  await seats[0]!.page.getByTestId('start-game').click();
  for (const s of seats) await expect(s.page.getByTestId('game-screen')).toBeVisible();
  return seats;
}

/** Find whose turn it is and let `act` play it. */
export async function playTurn(seats: Seat[], act: (s: Seat) => Promise<void>): Promise<Seat> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const s of seats) {
      if (await isMyTurn(s.page)) {
        await act(s);
        return s;
      }
    }
    await seats[0]!.page.waitForTimeout(150);
  }
  throw new Error('nobody had the turn');
}

export async function takeGems(s: Seat, colors: string[]) {
  for (const c of colors) await s.page.getByTestId(`gem-${c}`).click();
  await s.page.getByTestId('confirm-gems').click();
  await expect(s.page.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'false', { timeout: 20_000 });
}

/** Take gems for `rounds` rounds, then every seat reserves one card — a recognisable mid-game state. */
export async function playMidGame(seats: Seat[]) {
  const sets = [['white', 'blue', 'green'], ['red', 'black', 'white'], ['blue', 'green', 'red']];
  for (let r = 0; r < 2; r++) for (let i = 0; i < seats.length; i++) await playTurn(seats, (s) => takeGems(s, sets[(r + i) % 3]!));
  for (let i = 0; i < seats.length; i++)
    await playTurn(seats, async (s) => {
      const card = s.page.locator('[data-testid^="market-card-"]').nth(i);
      await card.evaluate((el) => (el as HTMLElement).click());
      await s.page.getByTestId('reserve-card').click();
      await expect(s.page.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'false', { timeout: 20_000 });
    });
}

export async function closeSeats(seats: Seat[]) {
  await Promise.all(seats.map((s) => s.ctx.close()));
}

export const oscCount = (page: Page) => page.evaluate(() => (window as unknown as { __osc?: number }).__osc ?? 0);
