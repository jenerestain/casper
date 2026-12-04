import { devices, expect, test, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { register, shot } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
const compose = (args: string) => execSync(`docker compose ${args}`, { cwd: '../..', stdio: 'pipe', timeout: 120_000 }).toString();

/** Console errors/page errors, ignoring the browser's own "Failed to load resource" for deliberate 4xx/5xx. */
function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test('unknown route -> real 404 status + branded page (desktop + mobile)', async ({ browser }) => {
  for (const [name, opts] of [['desktop', { viewport: { width: 1280, height: 800 } }], ['mobile', { ...iphone }]] as const) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = watchConsole(page);
    const res = await page.goto('/definitely/not-a-page');
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Lost in the haunt' })).toBeVisible();
    await expect(page.getByTestId('error-code')).toHaveText('404');
    await expect(page.getByRole('link', { name: 'Back to lobby' })).toBeVisible();
    await expect(page.getByTestId('error-ghost')).toBeVisible();
    // no horizontal scroll on a phone
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, `error-404-${name}`);
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test('static info pages exist for every status', async ({ request }) => {
  for (const c of ['401', '403', '404', '429', '500', '502', '503', '504', 'offline', 'maintenance']) {
    const r = await request.get(`/error/${c}`);
    expect(r.status(), c).toBe(200);
    expect(await r.text()).toContain('Casper');
  }
});

test('Kratos error page: friendly message + action by error id', async ({ page }) => {
  const errors = watchConsole(page);
  await page.route('**/.ory/self-service/errors**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'fake-1', error: { id: 'security_csrf_violation', code: 403, status: 'Forbidden', reason: 'The anti-CSRF cookie was not found.', message: 'forbidden' } }) }),
  );
  await page.goto('/auth/error?id=fake-1');
  await expect(page.getByRole('heading', { level: 1, name: 'Security check failed' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start over' })).toHaveAttribute('href', '/auth/login');
  await page.getByText('Details').click();
  await expect(page.getByTestId('error-details')).toContainText('security_csrf_violation');
  await expect(page.getByTestId('error-reference')).toHaveText('fake-1');
  await shot(page, 'auth-error');
  expect(errors).toEqual([]);
});

test('Kratos error page: unknown id (real Kratos) and missing id degrade gracefully', async ({ page }) => {
  await page.goto('/auth/error?id=00000000-0000-0000-0000-000000000000');
  await expect(page.getByRole('heading', { level: 1, name: 'This link has expired' })).toBeVisible();
  await page.goto('/auth/error');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start over' })).toBeVisible();
});

test('unknown room -> in-app error state, no console errors', async ({ page, browser }) => {
  const errors = watchConsole(page);
  const u = `err_${Date.now().toString(36)}`;
  await register(page, u);
  await page.goto('/room?id=00000000-0000-4000-8000-000000000000');
  const box = page.getByTestId('room-error');
  await expect(box).toBeVisible();
  await expect(box.getByRole('heading', { level: 1, name: 'Table not found' })).toBeVisible();
  await expect(box.getByRole('link', { name: 'Back to lobby' })).toHaveAttribute('href', '/lobby');
  await shot(page, 'error-in-app');
  await box.getByRole('link', { name: 'Back to lobby' }).click();
  await page.waitForURL('**/lobby');
  expect(errors).toEqual([]);
  void browser;
});

test('rate limits: /api -> JSON envelope 429, page route -> HTML 429 page', async ({ request, browser }) => {
  const burst = await Promise.all(Array.from({ length: 400 }, () => request.get('/api/health', { failOnStatusCode: false })));
  const limited = burst.find((r) => r.status() === 429);
  expect(limited, 'expected at least one 429').toBeTruthy();
  expect(limited!.headers()['content-type']).toContain('application/json');
  expect((await limited!.json()).error.code).toBe('rate_limited');
  const pages = await Promise.all(Array.from({ length: 500 }, () => request.get('/lobby', { failOnStatusCode: false })));
  const page429 = pages.find((r) => r.status() === 429);
  expect(page429, 'expected a 429 page').toBeTruthy();
  expect(page429!.headers()['content-type']).toContain('text/html');
  expect(await page429!.text()).toContain('Slow down a little');
  await new Promise((r) => setTimeout(r, 4000));
  void browser;
});

test.describe('stack outages', () => {
  test.afterAll(() => {
    compose('up -d');
  });

  test('api down -> /api/* JSON 502, pages still load; web down -> HTML 502 page that recovers by itself', async ({ page, request }) => {
    test.setTimeout(240_000);
    const errors = watchConsole(page);
    // --- api down: API clients get JSON, never HTML
    compose('stop api');
    const health = await request.get('/api/health', { failOnStatusCode: false });
    expect([502, 503]).toContain(health.status());
    expect(health.headers()['content-type']).toContain('application/json');
    expect((await health.json()).error.code).toBeTruthy();
    compose('start api');

    // --- web down: the *edge* nginx serves the self-contained page with the right status
    compose('stop web');
    const res = await page.goto('/lobby');
    expect([502, 503]).toContain(res?.status());
    await expect(page.getByRole('heading', { level: 1, name: 'Casper is restarting' })).toBeVisible();
    await expect(page.getByTestId('error-code')).toHaveText(/50[23]/);
    await expect(page.locator('#countdown')).toContainText('Trying again in');
    expect(res?.headers()['retry-after']).toBeTruthy();
    // the same page, mobile viewport: no horizontal overflow
    await page.setViewportSize({ width: 375, height: 667 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot(page, 'error-502');
    // /api health through the edge is still JSON while web is down
    const api = await request.get('/api/health', { failOnStatusCode: false });
    expect(api.headers()['content-type']).toContain('application/json');
    // "we'll reconnect you": bring web back, the open page retries by itself
    compose('start web');
    await page.waitForURL(/\/auth\/login/, { timeout: 90_000 });
    await expect(page.getByRole('button', { name: /sign in|log in/i })).toBeVisible();
    expect(errors.filter((e) => !/net::|WebSocket/.test(e))).toEqual([]);
  });
});
