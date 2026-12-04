import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { createRoom, joinByCode, login, PASSWORD, register, SHOTS } from './helpers';

// Account settings against the real stack: avatar (visible to the other player), password, email,
// username, re-authentication, and account recovery through a throwaway SMTP catcher.
// Recovery needs `infra/scripts/mail-catcher.sh up` (make e2e does it); everything else does not.
const MAIL_API = process.env.CASPER_MAIL_API ?? 'http://127.0.0.1:4437/mail';
const FIXTURE = resolve(process.cwd(), 'e2e/fixtures/avatar.png');
const NEW_PASSWORD = 'Brand-new-Pass-4242';
const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];

async function myId(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const c = (window as unknown as { __CASPER__: { apiKey: string } }).__CASPER__;
    const r = await fetch('/api/me', { headers: { 'X-Api-Key': c.apiKey } });
    return ((await r.json()) as { profile: { id: string } }).profile.id;
  });
}

async function openSettings(page: Page) {
  await page.goto('/settings');
  await expect(page.getByTestId('settings-profile-form')).toBeVisible();
}

async function mailsFor(email: string): Promise<{ subject: string; body: string }[]> {
  const res = await fetch(MAIL_API);
  const all = (await res.json()) as { to: string[]; subject: string; body: string }[];
  return all.filter((m) => m.to.some((t) => t.toLowerCase() === email.toLowerCase()));
}

async function twoPlayersInRoom(browser: import('@playwright/test').Browser) {
  const ca = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const cb = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const [a, b] = [await ca.newPage(), await cb.newPage()];
  const ua = `av_a_${uniq()}`;
  const ub = `av_b_${uniq()}`;
  await register(a, ua);
  await register(b, ub);
  const { code } = await createRoom(a, `Avatars ${uniq()}`);
  await joinByCode(b, code);
  return { ca, cb, a, b, ua, ub };
}

test('profile picture: upload is pixelated server-side and shows up for the other player live', async ({ browser }) => {
  const { ca, cb, a, b, ua } = await twoPlayersInRoom(browser);
  const idA = await myId(a);
  // before: initials for player A at B's table
  await expect(b.getByTestId('member-list').locator('[data-avatar="initials"]')).toHaveCount(2);

  // A changes the picture in a second tab of the same session; A's room tab and B's tab stay open
  const settings = await ca.newPage();
  await openSettings(settings);
  await settings.getByTestId('avatar-file').setInputFiles(FIXTURE);
  await expect(settings.getByText('Picture updated')).toBeVisible();
  const src = await settings.locator('[data-testid="settings-avatar"] [data-avatar="image"] img').getAttribute('src');
  expect(src).toContain(`/api/avatars/${idA}?v=`);

  // the served image is a 64x64 PNG (not the 320x200 original), cached immutably with an ETag
  const meta = await settings.evaluate(async (url) => {
    const r = await fetch(url);
    const bmp = await createImageBitmap(await r.blob());
    return { type: r.headers.get('content-type'), etag: r.headers.get('etag'), cache: r.headers.get('cache-control'), w: bmp.width, h: bmp.height };
  }, src!);
  expect(meta).toMatchObject({ type: 'image/png', w: 64, h: 64 });
  expect(meta.etag).toBeTruthy();
  expect(meta.cache).toContain('immutable');

  // B sees it appear without reloading (room.updated broadcast); so does A's own room tab
  await expect(b.getByTestId('member-list').locator(`img[src*="/api/avatars/${idA}"]`)).toHaveCount(1, { timeout: 15_000 });
  await expect(a.getByTestId('member-list').locator(`img[src*="/api/avatars/${idA}"]`)).toHaveCount(1, { timeout: 15_000 });
  await expect(b.getByTestId('member-list').locator('[data-avatar="initials"]')).toHaveCount(1);
  await b.screenshot({ path: `${SHOTS}/desktop-avatar-waiting-room.png` });

  // A removes it again: B is back to initials
  await settings.getByTestId('avatar-remove').click();
  await expect(settings.getByText('Picture removed')).toBeVisible();
  await expect(b.getByTestId('member-list').locator('[data-avatar="initials"]')).toHaveCount(2, { timeout: 15_000 });

  // presets are selectable too
  await settings.getByTestId('avatar-preset-4').click();
  await expect(settings.locator('[data-testid="settings-avatar"] [data-avatar="image"]')).toBeVisible();
  await expect(b.getByTestId('member-list').locator(`img[src*="/api/avatars/${idA}"]`)).toHaveCount(1, { timeout: 15_000 });
  expect(ua).toBeTruthy();
  await ca.close();
  await cb.close();
});

test('profile picture: wrong type and oversized files are refused with a clear message', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await register(page, `av_bad_${uniq()}`);
  await openSettings(page);
  // claims to be a PNG but is a GIF: the browser-side check passes, the server's magic-byte check refuses
  await page.getByTestId('avatar-file').setInputFiles({ name: 'sneaky.png', mimeType: 'image/png', buffer: Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1') });
  await expect(page.getByTestId('avatar-error')).toContainText('PNG, JPEG or WebP');
  // too big: refused locally before any upload
  await page.getByTestId('avatar-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 10) });
  await expect(page.getByTestId('avatar-error')).toContainText('2 MB');
  // the API refuses an oversized body by itself as well (nginx lets up to 2.5 MB through to it)
  const status = await page.evaluate(async () => {
    const c = (window as unknown as { __CASPER__: { apiKey: string } }).__CASPER__;
    const body = new Uint8Array(2 * 1024 * 1024 + 10);
    body.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const r = await fetch('/api/me/avatar', { method: 'PUT', headers: { 'X-Api-Key': c.apiKey, 'Content-Type': 'image/png' }, body });
    return { status: r.status, code: ((await r.json()) as { error: { code: string } }).error.code };
  });
  expect(status).toEqual({ status: 413, code: 'avatar_too_large' });
  await ctx.close();
});

test('password: change it in settings, then log in with the new one', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const user = `pw_${uniq()}`;
  await register(page, user);
  await openSettings(page);
  // a too-short password is refused with Kratos' message and nothing changes
  await page.getByLabel('New password').fill('short');
  await page.getByTestId('settings-password-form-submit').click();
  await expect(page.getByText(/at least 8 characters/i)).toBeVisible();
  await page.getByLabel('New password').fill(NEW_PASSWORD);
  await page.getByTestId('settings-password-form-submit').click();
  await expect(page.getByText('Password changed')).toBeVisible();
  await page.getByTestId('logout').click();
  await page.waitForURL('**/auth/login**');
  // old password no longer works
  await page.getByLabel(/ID|e-?mail|username/i).first().fill(user);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page.getByText(/incorrect|invalid|credentials/i).first()).toBeVisible();
  // new one does
  await page.getByLabel('Password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL('**/lobby');
  await expect(page.getByTestId('me-name')).toHaveText(user);
  await ctx.close();
});

test('email and username: change both, log in with the new email, name follows in the lobby', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const user = `em_${uniq()}`;
  await register(page, user);
  await openSettings(page);
  const newUser = `${user}_x`;
  const newEmail = `${newUser}@example.test`;
  await page.getByLabel('E-mail').fill(newEmail);
  await page.getByLabel('Username').fill(newUser);
  await page.getByTestId('settings-profile-form-submit').click();
  await expect(page.getByText('Account details saved')).toBeVisible();
  // the form was reloaded with the new values and the app profile follows Kratos
  await expect(page.getByLabel('E-mail')).toHaveValue(newEmail);
  await expect(page.getByTestId('me-name')).toHaveText(newUser);
  await page.goto('/lobby');
  await expect(page.getByTestId('me-name')).toHaveText(newUser);
  await page.getByTestId('logout').click();
  await page.waitForURL('**/auth/login**');
  await page.getByLabel(/ID|e-?mail|username/i).first().fill(newEmail);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL('**/lobby');
  await expect(page.getByTestId('me-name')).toHaveText(newUser);
  // display name is separate and survives later renames
  await page.goto('/settings');
  await page.getByTestId('display-name-input').fill('Captain Ghost');
  await page.getByTestId('display-name-save').click();
  await expect(page.getByText('Display name saved')).toBeVisible();
  await page.goto('/lobby');
  await expect(page.getByTestId('me-name')).toHaveText('Captain Ghost');
  await ctx.close();
});

test('an invalid email or taken username is rejected by Kratos and shown on the field', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const first = `tk_${uniq()}`;
  await register(page, first);
  await page.getByTestId('logout').click();
  await page.waitForURL('**/auth/login**');
  await register(page, `tk2_${uniq()}`);
  await openSettings(page);
  await page.getByLabel('Username').fill(first);
  await page.getByTestId('settings-profile-form-submit').click();
  await expect(page.getByText(/already|exists|taken/i).first()).toBeVisible();
  await page.getByLabel('Username').fill('no spaces!');
  await page.getByTestId('settings-profile-form-submit').click();
  await expect(page.getByText(/does not match|pattern|invalid/i).first()).toBeVisible();
  await ctx.close();
});

test('stale login: settings sends the user through re-login and back', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const user = `ra_${uniq()}`;
  await register(page, user);
  await openSettings(page);
  // Kratos only demands this after privileged_session_max_age (15 min); simulate that exact answer once
  let armed = true;
  await page.route('**/.ory/self-service/settings?flow=*', async (route) => {
    if (armed && route.request().method() === 'POST') {
      armed = false;
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { id: 'session_refresh_required', code: 403 } }) });
    } else await route.continue();
  });
  await page.getByLabel('New password').fill(NEW_PASSWORD);
  await page.getByTestId('settings-password-form-submit').click();
  await expect(page.getByTestId('reauth-modal')).toBeVisible();
  await page.getByTestId('reauth-continue').click();
  await page.waitForURL('**/auth/login?refresh=true**');
  await expect(page.getByRole('heading', { name: /Confirm it/ })).toBeVisible();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL('**/settings');
  await expect(page.getByTestId('settings-password-form')).toBeVisible();
  // and now the change goes through
  await page.getByLabel('New password').fill(NEW_PASSWORD);
  await page.getByTestId('settings-password-form-submit').click();
  await expect(page.getByText('Password changed')).toBeVisible();
  await ctx.close();
});

test('recovery: email → code → new password → log in (mail via the throwaway SMTP catcher)', async ({ browser }) => {
  const reachable = await fetch(MAIL_API).then((r) => r.ok).catch(() => false);
  test.skip(!reachable, 'start the catcher first: infra/scripts/mail-catcher.sh up (make e2e does this)');
  const user = `rc_${uniq()}`;
  const email = `${user}@example.test`;
  const reg = await browser.newContext();
  const regPage = await reg.newPage();
  await register(regPage, user);
  await reg.close();

  const ctx: BrowserContext = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/auth/recovery');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: /submit|send|continue/i }).click();
  // the returned flow is rendered: code entry, not a fresh email form (QA bug)
  await expect(page.getByTestId('recovery-form')).toHaveAttribute('data-flow-state', 'sent_email');
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const codeField = page.getByLabel(/code/i).first();
  await expect(codeField).toBeVisible();

  // read the code from the catcher
  let code = '';
  await expect
    .poll(async () => {
      const m = (await mailsFor(email)).filter((x) => /recover/i.test(x.subject)).at(-1);
      code = m?.body.match(/\b(\d{6})\b/)?.[1] ?? '';
      return code;
    }, { timeout: 30_000 })
    .toMatch(/^\d{6}$/);

  // a wrong code is refused on the same page
  await codeField.fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: /submit|continue/i }).first().click();
  await expect(page.getByText(/invalid|expired|not valid/i).first()).toBeVisible();
  await page.getByLabel(/code/i).first().fill(code);
  await page.getByRole('button', { name: /submit|continue/i }).first().click();

  // recovered session lands on settings: set a new password there
  await page.waitForURL('**/settings**');
  await expect(page.getByTestId('settings-password-form')).toBeVisible();
  await page.getByLabel('New password').fill(NEW_PASSWORD);
  await page.getByTestId('settings-password-form-submit').click();
  await expect(page.getByText('Password changed')).toBeVisible();
  await page.getByTestId('logout').click();
  await page.waitForURL('**/auth/login**');
  await page.getByLabel(/ID|e-?mail|username/i).first().fill(email);
  await page.getByLabel('Password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL('**/lobby');
  await ctx.close();
});

test('profile picture is shown on the game table for both players (desktop + phone)', async ({ browser }) => {
  const ca = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cb = await browser.newContext({ ...iphone });
  const [a, b] = [await ca.newPage(), await cb.newPage()];
  await register(a, `gm_a_${uniq()}`);
  await register(b, `gm_b_${uniq()}`);
  const idA = await myId(a);
  const idB = await myId(b);
  // each picks a picture on the settings page
  const sa = await ca.newPage();
  await openSettings(sa);
  await sa.getByTestId('avatar-file').setInputFiles(FIXTURE);
  await expect(sa.getByText('Picture updated')).toBeVisible();
  await sa.close();
  await b.goto('/settings');
  await expect(b.getByTestId('settings-profile-form')).toBeVisible();
  await b.getByTestId('avatar-preset-5').click();
  await expect(b.getByText('Picture updated')).toBeVisible();
  await b.goto('/lobby');
  const { code } = await createRoom(a, `Table ${uniq()}`);
  await joinByCode(b, code);
  await a.getByTestId('start-game').click();
  for (const page of [a, b]) {
    await expect(page.getByTestId('players-strip')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('players-strip').locator(`img[src*="/api/avatars/${idA}"]`)).toHaveCount(1);
    await expect(page.getByTestId('players-strip').locator(`img[src*="/api/avatars/${idB}"]`)).toHaveCount(1);
  }
  await a.waitForTimeout(1200);
  await a.screenshot({ path: `${SHOTS}/desktop-avatar-in-game.png` });
  await b.screenshot({ path: `${SHOTS}/mobile-avatar-in-game.png` });
  await ca.close();
  await cb.close();
});

test('screenshots: settings on desktop and phone', async ({ browser }) => {
  for (const [name, opts] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['mobile', { ...iphone }]] as const) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const u = `shot_${uniq()}`;
    await register(page, u);
    await openSettings(page);
    await page.getByTestId('avatar-file').setInputFiles(FIXTURE);
    await expect(page.getByText('Picture updated')).toBeVisible();
    await page.waitForTimeout(4500); // let the toast go
    await page.screenshot({ path: `${SHOTS}/${name}-settings.png`, fullPage: true });
    if (name === 'mobile') {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'no horizontal scroll on phones').toBeLessThanOrEqual(0);
    }
    await ctx.close();
  }
  void login;
});
