import { devices, expect, test, type Page } from '@playwright/test';
import { shot } from './helpers';
import { closeSeats, startGame, trackErrors } from './game-setup';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
const LANDSCAPE = { width: 667, height: 375 };

/** Everything the landing page asks the network for, so the preview can be shown to be self-contained. */
function watch(page: Page) {
  const requests: string[] = [];
  const sockets: string[] = [];
  page.on('request', (r) => requests.push(new URL(r.url()).pathname));
  page.on('websocket', (w) => sockets.push(w.url()));
  return { requests, sockets };
}

async function landing(page: Page) {
  const errors: string[] = [];
  trackErrors(page, errors, 'landing');
  const net = watch(page);
  await page.goto('/');
  await expect(page.getByTestId('game-preview')).toBeVisible();
  await page.getByTestId('game-preview').scrollIntoViewIfNeeded(); // the 3D board only loads once the preview is near the viewport
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  return { errors, net };
}

const frame = async (page: Page) => Number(await page.getByTestId('game-preview').getAttribute('data-frame'));

for (const [name, opts] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['mobile', { ...iphone }],
  ['landscape', { viewport: LANDSCAPE, isMobile: true, hasTouch: true }],
] as const) {
  test(`landing preview (${name}): live demo, clear CTAs, no console errors, no API/WebSocket calls`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const { errors, net } = await landing(page);
    await expect(page.getByRole('link', { name: 'Create account' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
    // the demo advances by itself
    await expect.poll(() => frame(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId('preview-caption')).not.toBeEmpty();
    // the canvas really painted
    const png = await page.getByTestId('board-canvas').screenshot();
    expect(png.length).toBeGreaterThan(6000); // a blank clear colour compresses to well under 1 KB
    // no horizontal overflow on phones
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // wait for a frame with cards bought and reserved, then take the documentation screenshot
    await expect.poll(() => frame(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(6);
    await page.getByTestId('preview-toggle').click();
    if (name === 'mobile') await page.getByTestId('game-preview').scrollIntoViewIfNeeded();
    else await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `landing-preview-${name}`); // animations disabled: nothing mid-fade
    expect(errors).toEqual([]);
    expect(net.requests.filter((p) => p.startsWith('/api/'))).toEqual([]);
    expect(net.sockets).toEqual([]);
    // the only auth-related call is the session probe the page always made
    expect(net.requests.filter((p) => p.startsWith('/.ory/'))).toEqual(['/.ory/sessions/whoami']);
    await ctx.close();
  });
}

// Sideways scroll: real small viewports *without* the mobile emulation (which hides the overflow).
for (const [w, h] of [[375, 667], [320, 568], [667, 375]] as const) {
  test(`landing has no horizontal scroll at ${w}x${h}`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    await landing(page);
    for (const y of [0, 400, 100000]) {
      await page.evaluate((to) => window.scrollTo(0, to), y);
      const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
      console.log(`scrollWidth ${w}x${h} @${y}: ${m.scrollWidth} <= ${m.clientWidth}`);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
    }
    await expect(page.getByTestId('preview-toggle')).toBeVisible();
    await ctx.close();
  });
}

test('the 3D board only loads once the preview nears the viewport', async ({ browser }) => {
  // short viewport: the preview starts more than 200px below the fold
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 390, height: 360 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByTestId('game-preview')).toBeAttached();
  await page.waitForTimeout(2500);
  expect(await page.getByTestId('board-canvas').count()).toBe(0);
  await page.getByTestId('game-preview').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  await ctx.close();
});

test('the preview board survives a WebGL context loss and restore', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const { errors } = await landing(page);
  // the extension object must be fetched while the context is alive
  const lose = (what: 'loseContext' | 'restoreContext') =>
    page.evaluate((w) => {
      const win = window as unknown as { __lose?: WEBGL_lose_context };
      if (!win.__lose) {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="board-canvas"]')!;
        const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext;
        win.__lose = gl.getExtension('WEBGL_lose_context')!;
      }
      win.__lose[w]();
    }, what);
  await page.getByTestId('board-canvas').evaluate((c) => c.setAttribute('data-first', '1'));
  await lose('loseContext');
  await page.waitForTimeout(300);
  await lose('restoreContext');
  // a fresh canvas replaces the dead one, it paints, and the failure card never shows
  await expect(page.locator('[data-testid="board-canvas"][data-first]')).toHaveCount(0);
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  await expect.poll(async () => (await page.getByTestId('board-canvas').screenshot()).length, { timeout: 10_000 }).toBeGreaterThan(6000);
  await expect(page.getByText('needs WebGL')).toHaveCount(0);
  await page.getByTestId('preview-next').click(); // still drives the scene
  expect(errors.filter((e) => !/WebGL|context/i.test(e))).toEqual([]);
  await ctx.close();
});

test('landing preview respects prefers-reduced-motion (no autoplay, manual stepping works)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const { errors } = await landing(page);
  await page.waitForTimeout(5000);
  expect(await frame(page)).toBe(0);
  await expect(page.getByTestId('preview-toggle')).toHaveText('Play');
  await page.getByTestId('preview-next').click();
  expect(await frame(page)).toBe(1);
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const [name, opts] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['mobile', { ...iphone }],
] as const) {
  test(`How to play on the landing page (${name}): keyboard open, focus trap, scroll, Esc`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await landing(page);
    const button = page.getByTestId('how-to-play-button');
    await button.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'How to play' });
    await expect(dialog).toBeVisible();
    // focus lands inside and Tab never leaves the dialog
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await shot(page, `how-to-play-${name}`); // top of the sheet; animations disabled so the panel is fully opaque
    // the content scrolls and the last section is reachable
    const last = dialog.getByRole('heading', { name: 'Turn limits and leaving' });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    const box = await dialog.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    // second round trip through the Got it button
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('how-to-play-done').click();
    await expect(dialog).toBeHidden();
    await ctx.close();
  });
}

test('How to play on a landscape phone scrolls inside the sheet', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: LANDSCAPE, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await landing(page);
  await page.getByTestId('how-to-play-button').tap();
  const dialog = page.getByRole('dialog', { name: 'How to play' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.height).toBeLessThanOrEqual(LANDSCAPE.height);
  const scroller = dialog.locator('div.overflow-y-auto').first();
  expect(await scroller.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  await dialog.getByRole('heading', { name: 'End of the game' }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('heading', { name: 'End of the game' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await ctx.close();
});

test('How to play opens and closes by keyboard in a live game, on desktop and phone', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const seats = await startGame(browser, [{ width: 1280, height: 800 }, { width: 375, height: 667, mobile: true }], 'htp');
  try {
    for (const s of seats) {
      const button = s.page.getByTestId('how-to-play-button');
      await expect(button).toBeVisible();
      await button.focus();
      await s.page.keyboard.press('Enter');
      const dialog = s.page.getByRole('dialog', { name: 'How to play' });
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
      await dialog.getByRole('heading', { name: 'Reserving with gold' }).scrollIntoViewIfNeeded();
      await s.page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
      // the game underneath is untouched and still interactive
      await expect(s.page.getByTestId('game-screen')).toBeVisible();
    }
    for (const s of seats) expect(s.errors).toEqual([]);
  } finally {
    await closeSeats(seats);
  }
});
