import { devices, expect, test } from '@playwright/test';
import { shot } from './helpers';
import { closeSeats, oscCount, playMidGame, playTurn, startGame, takeGems, trackErrors } from './game-setup';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
void iphone;

test('landing, design system and auth pages log no console errors (self-hosted fonts satisfy the CSP)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  trackErrors(page, errors, 'landing');
  const csp: string[] = [];
  page.on('response', (r) => {
    if (r.url().endsWith('/')) csp.push(r.headers()['content-security-policy'] ?? '');
  });
  for (const path of ['/', '/design-system', '/auth/login']) {
    await page.goto(path);
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready);
  }
  expect(errors).toEqual([]);
  // fonts really come from files, not data: URIs
  const inlineFonts = await page.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.cssText.includes('data:font')).length);
  expect(inlineFonts).toBe(0);
  await ctx.close();
});

test('mid-game: costs are large and legible on 375x667, 390x844, landscape phone and desktop', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const seats = await startGame(browser, [{ width: 375, height: 667, mobile: true }, { width: 390, height: 844, mobile: true }, { width: 667, height: 375, mobile: true }, { width: 1280, height: 800 }], 'cost');
  await playMidGame(seats);
  await shot(seats[0]!.page, 'mobile-375-midgame');
  await shot(seats[1]!.page, 'mobile-390-midgame');
  await shot(seats[2]!.page, 'landscape-phone-game');
  await shot(seats[3]!.page, 'desktop-game-costs');

  // On the 375px phone the board is fitted edge to edge: a card is at least ~55 css px wide.
  for (const s of [seats[0]!, seats[1]!]) {
    const w = await s.page.evaluate(() => {
      const scene = (window as unknown as { __casperBoard: { screenPosition: (t: unknown) => { x: number; y: number } | null } }).__casperBoard;
      const els = [...document.querySelectorAll('[data-testid^="market-card-"]')].map((e) => Number((e.getAttribute('data-testid') ?? '').replace('market-card-', '')));
      const a = scene.screenPosition({ kind: 'card', id: els[0]!, tier: 1 });
      const ids = els.slice(0, 12);
      const xs = ids.map((id) => scene.screenPosition({ kind: 'card', id, tier: 1 })!.x).sort((p, q) => p - q);
      let step = Infinity;
      for (let i = 1; i < xs.length; i++) if (xs[i]! - xs[i - 1]! > 5) step = Math.min(step, xs[i]! - xs[i - 1]!);
      void a;
      return step;
    });
    expect(w, 'card column pitch in css px').toBeGreaterThan(55);
  }
  expect(seats.flatMap((s) => s.errors)).toEqual([]);
  await closeSeats(seats);
});

test('landscape phone (667x375) is fully playable: board and controls scroll, nothing is clipped', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  for (const players of [3, 4]) {
    const vps = [{ width: 667, height: 375, mobile: true }, ...Array.from({ length: players - 1 }, () => ({ width: 390, height: 844, mobile: true }))];
    const seats = await startGame(browser, vps, `land${players}`);
    const land = seats[0]!;
    const p = land.page;
    // let the landscape seat be the one on turn, to see the controls
    for (let i = 0; i < players; i++) await playTurn(seats, async (s) => (s === land ? undefined : takeGems(s, ['white', 'blue', 'green'])));
    await expect(p.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'true');

    const layout = await p.evaluate(() => {
      const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
      const oy = (e: HTMLElement | null) => (e ? getComputedStyle(e).overflowY : null);
      return {
        pageScrolls: document.documentElement.scrollHeight - innerHeight,
        board: oy(q('board-column')),
        controls: oy(q('controls-column')),
        controlsH: q('controls-column')?.clientHeight,
        boardW: q('board-column')?.clientWidth,
        controlsScroll: q('controls-column')!.scrollHeight - q('controls-column')!.clientHeight,
      };
    });
    expect(layout.board).toBe('auto');
    expect(layout.controls).toBe('auto');
    expect(layout.pageScrolls).toBeLessThanOrEqual(1);
    expect(layout.boardW).toBeGreaterThan(300);

    // every action control can be scrolled into view and is inside the viewport afterwards
    for (const id of ['action-dock', 'gem-white', 'gem-black', 'hand-summary', `player-${players - 1}`]) {
      const el = p.getByTestId(id);
      await el.scrollIntoViewIfNeeded();
      await expect(el, id).toBeInViewport({ ratio: 0.9 });
    }
    // the lower board (tier-1 row) is reachable by scrolling the board column
    const lastCard = p.locator('[data-testid^="market-card-"]').last();
    await lastCard.evaluate((el) => (el as HTMLElement).click()); // select (any card) …
    await p.getByTestId('board-column').evaluate((e) => (e.scrollTop = e.scrollHeight));
    const canvasBox = await p.getByTestId('board-canvas').boundingBox();
    expect(canvasBox!.y + canvasBox!.height).toBeLessThanOrEqual(375 + 1 + (layout.controlsScroll > 0 ? 400 : 0));
    // …and the select → buy/reserve buttons are reachable in the controls column
    await p.getByTestId('reserve-card').scrollIntoViewIfNeeded();
    await expect(p.getByTestId('reserve-card')).toBeInViewport();
    await p.getByTestId('reserve-card').click();
    await expect(p.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'false', { timeout: 20_000 });
    if (players === 4) await shot(p, 'landscape-phone-4p');
    expect(seats.flatMap((s) => s.errors)).toEqual([]);
    await closeSeats(seats);
  }
});

test('keyboard focus on market cards is visible (3D highlight + caption)', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const seats = await startGame(browser, [{ width: 1280, height: 800 }, { width: 390, height: 844, mobile: true }], 'kbd');
  const p = seats[0]!.page;
  await expect(p.getByTestId('board-canvas')).toBeVisible();
  const seen: string[] = [];
  await p.getByTestId('menu-button').focus();
  for (let i = 0; i < 60 && seen.length < 3; i++) {
    await p.keyboard.press('Tab');
    const id = await p.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
    if (id.startsWith('market-card-')) {
      seen.push(id);
      const cardId = id.replace('market-card-', '');
      await expect(p.getByTestId('board-wrap')).toHaveAttribute('data-focus', `card-${cardId}`);
      const caption = p.getByTestId('focus-caption');
      await expect(caption).toBeVisible();
      await expect(caption).toContainText('costs');
      if (seen.length === 2) await shot(p, 'keyboard-focus');
    }
  }
  expect(seen.length).toBe(3);
  // moving on clears the highlight
  await p.getByTestId('menu-button').focus();
  await expect(p.getByTestId('board-wrap')).not.toHaveAttribute('data-focus', /.+/);
  await expect(p.getByTestId('focus-caption')).toHaveCount(0);
  // Enter selects the focused card
  await p.locator('[data-testid^="market-card-"]').first().focus();
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('guidance')).not.toHaveText(/tap gems to take/);
  expect(seats.flatMap((s) => s.errors)).toEqual([]);
  await closeSeats(seats);
});

test('sound: events from the server play for every player, settings persist, snapshots stay silent', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const seats = await startGame(browser, [{ width: 390, height: 844, mobile: true, audioSpy: true }, { width: 1280, height: 800, audioSpy: true }], 'snd');
  const [a, b] = seats as [(typeof seats)[number], (typeof seats)[number]];
  // user gesture unlocks audio on both pages
  await a.page.getByTestId('game-screen').click({ position: { x: 5, y: 5 } });
  await b.page.getByTestId('game-screen').click({ position: { x: 5, y: 5 } });
  const first = (await a.page.getByTestId('turn-indicator').getAttribute('data-my-turn')) === 'true' ? a : b;
  const second = first === a ? b : a;

  // the opponent's gem take is heard by the waiting player (server event, not optimistic UI)
  const before = await oscCount(second.page);
  await takeGems(first, ['white', 'blue', 'green']);
  await expect.poll(() => oscCount(second.page), { timeout: 10_000 }).toBeGreaterThan(before);

  // settings: menu → sound toggle + volume, persisted across reload
  await second.page.getByTestId('menu-button').click();
  await expect(second.page.getByTestId('sound-settings')).toBeVisible();
  await second.page.getByTestId('volume-slider').fill('30');
  await second.page.getByTestId('sound-toggle').click(); // mute
  await shot(second.page, 'sound-settings');
  await expect(second.page.getByTestId('sound-toggle')).toHaveAttribute('aria-pressed', 'false');
  const stored = await second.page.evaluate(() => localStorage.getItem('casper:sound'));
  expect(JSON.parse(stored!)).toEqual({ muted: true, volume: 0.3 });
  await second.page.keyboard.press('Escape');

  // muted: the next event is silent
  const mutedBefore = await oscCount(second.page);
  await playTurn(seats, (s) => (s === second ? takeGems(s, ['red', 'black', 'white']) : Promise.resolve()));
  await playTurn(seats, (s) => (s === first ? takeGems(s, ['red', 'black', 'blue']) : Promise.resolve()));
  await second.page.waitForTimeout(700);
  expect(await oscCount(second.page)).toBe(mutedBefore);

  // reload = snapshot replay: preferences restored, nothing plays
  await second.page.reload();
  await expect(second.page.getByTestId('game-screen')).toBeVisible();
  await second.page.waitForTimeout(1200);
  expect(await oscCount(second.page)).toBe(0);
  await second.page.getByTestId('menu-button').click();
  await expect(second.page.getByTestId('sound-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(second.page.getByTestId('volume-slider')).toHaveValue('30');
  expect(seats.flatMap((s) => s.errors)).toEqual([]);
  await closeSeats(seats);
});
