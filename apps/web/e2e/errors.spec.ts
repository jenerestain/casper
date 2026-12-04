import { devices, expect, test, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { register, shot } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
const DESTRUCTIVE = process.env.CASPER_E2E_DESTRUCTIVE === '1';
const maintenance = (mode: 'on' | 'off') => execSync(`infra/scripts/maintenance.sh ${mode}`, { cwd: '../..', stdio: 'pipe' });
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

test('unknown API route -> JSON 404', async ({ request }) => {
  const response = await request.get('/api/nope');
  expect(response.status()).toBe(404);
  expect(response.headers()['content-type']).toContain('application/json');
  expect((await response.json()).error.code).toBe('route_not_found');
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
  await expect(box.getByRole('heading', { level: 2, name: 'Table not found' })).toBeVisible();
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
  expect(page429!.headers()['retry-after']).toBe(limited!.headers()['retry-after']);
  expect(limited!.headers()['retry-after']).toBe('1');
  expect(limited!.headers()['cache-control']).toContain('no-store');
  expect(await page429!.text()).toContain('Slow down a little');
  await new Promise((r) => setTimeout(r, 4000));
  void browser;
});

test('return= open-redirect bypasses stay on this origin', async ({ page }) => {
  for (const ret of ['/\t/evil.test/', '/\n/evil.test/', '/\\evil.test/', '//evil.test/', 'https://evil.test/']) {
    await page.goto(`/auth/login?return=${encodeURIComponent(ret)}`);
    await expect(page.getByRole('button', { name: /sign in|log in/i })).toBeVisible();
    expect(new URL(page.url()).origin).toBe(new URL(test.info().project.use.baseURL ?? 'http://localhost:8088').origin);
  }
  // static info pages never navigate by themselves, even with a hostile ?return=
  await page.goto(`/error/503?return=${encodeURIComponent('/\t/evil.test/')}`);
  await expect(page.getByTestId('error-countdown')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(new URL(page.url()).hostname).not.toBe('evil.test');
});

test.describe('maintenance mode (flag file, nginx is not restarted)', () => {
  test.afterEach(() => void maintenance('off'));
  test('every route answers 503; /api and /.ory JSON; /.ory HTML; healthz stays up', async ({ request }) => {
    maintenance('on');
    const page = await request.get('/lobby', { failOnStatusCode: false });
    expect(page.status()).toBe(503);
    expect(page.headers()['retry-after']).toBe('10');
    expect(await page.text()).toContain('Back soon');
    const ory = await request.get('/.ory/sessions/whoami', { headers: { Accept: 'text/html' }, failOnStatusCode: false });
    expect(ory.status()).toBe(503);
    expect(ory.headers()['content-type']).toContain('text/html');
    expect(await ory.text()).toContain('Back soon');
    const oryJson = await request.get('/.ory/sessions/whoami', { headers: { Accept: 'application/json' }, failOnStatusCode: false });
    expect(oryJson.status()).toBe(503);
    expect(oryJson.headers()['content-type']).toContain('application/json');
    expect(oryJson.headers()['vary']).toContain('Accept');
    expect(oryJson.headers()['retry-after']).toBe('10');
    expect((await oryJson.json()).error.code).toBe('service_unavailable');
    const api = await request.get('/api/health', { failOnStatusCode: false });
    expect(api.status()).toBe(503);
    expect(api.headers()['content-type']).toContain('application/json');
    expect((await request.get('/healthz')).status()).toBe(200);
    maintenance('off');
    expect((await request.get('/lobby', { failOnStatusCode: false })).status()).toBe(200);
  });
});

test.describe('stack outages (destructive: stops containers)', () => {
  test.skip(!DESTRUCTIVE, 'set CASPER_E2E_DESTRUCTIVE=1 to stop/start compose services');
  test.afterAll(() => {
    if (DESTRUCTIVE) compose('up -d');
  });

  test('kratos down -> /.ory HTML gets the branded page, JSON clients get JSON', async ({ request }) => {
    test.setTimeout(120_000);
    compose('stop kratos');
    try {
      const html = await request.get('/.ory/sessions/whoami', { headers: { Accept: 'text/html' }, failOnStatusCode: false, timeout: 30_000 });
      expect(html.status()).toBe(503);
      expect(html.headers()['content-type']).toContain('text/html');
      expect(html.headers()['cache-control']).toBe('no-store, no-transform');
      expect(await html.text()).toContain('Casper is restarting');
      const json = await request.get('/.ory/sessions/whoami', { headers: { Accept: 'application/json' }, failOnStatusCode: false, timeout: 30_000 });
      // 502 (name gone) or 504 (still resolving to the dead address: connect timeout); JSON either way
      expect([502, 504]).toContain(json.status());
      expect(json.headers()['content-type']).toContain('application/json');
      expect(json.headers()['retry-after']).toBe('10');
      expect(json.headers()['cache-control']).toBe('no-store');
      expect(['upstream_unavailable', 'upstream_timeout']).toContain((await json.json()).error.code);
    } finally {
      compose('start kratos');
    }
  });

  test('api down -> /api/* JSON 502, pages still load; web down -> HTML 502 page that recovers by itself', async ({ page, request }) => {
    test.setTimeout(240_000);
    const errors = watchConsole(page);
    // --- api down: API clients get JSON, never HTML
    compose('stop api');
    const health = await request.get('/api/health', { failOnStatusCode: false });
    expect(health.status()).toBe(502);
    expect(health.headers()['content-type']).toContain('application/json');
    expect((await health.json()).error.code).toBeTruthy();
    compose('start api');

    // --- web down: the *edge* nginx serves the self-contained page with the right status
    compose('stop web');
    const res = await page.goto('/lobby');
    // page routes map 502/504 to 503 (a CDN would replace an origin 502/504 body); /api keeps the real code (above)
    expect(res?.status()).toBe(503);
    await expect(page.getByRole('heading', { level: 1, name: 'Casper is restarting' })).toBeVisible();
    await expect(page.getByTestId('error-code')).toHaveText('503');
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
