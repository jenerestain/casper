import { devices, expect, test } from '@playwright/test';
import { register, shot } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];

test('private room: unlisted for others, joined by invite link; host kicks a player who cannot rejoin; non-host cannot kick', async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const [host, guest, other] = [`host_${stamp}`, `guest_${stamp}`, `other_${stamp}`];
  const ctxH = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxG = await browser.newContext({ ...iphone });
  const ctxO = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const [h, g, o] = [await ctxH.newPage(), await ctxG.newPage(), await ctxO.newPage()];
  await register(h, host);
  await register(g, guest);
  await register(o, other);

  // host creates a private table
  await h.getByTestId('room-name').fill('Secret table');
  await h.getByTestId('max-players').selectOption('3');
  await h.getByTestId('room-private').check();
  await shot(h, 'private-room-create');
  await h.getByTestId('create-room').click();
  await h.waitForURL('**/room?id=*');
  await expect(h.getByTestId('private-badge')).toBeVisible();
  const code = (await h.getByTestId('room-code').innerText()).trim();
  expect(code).toHaveLength(10);
  const inviteUrl = h.url();

  // the second user (already in the lobby, live socket) never sees it, even after a refresh
  await expect(g.getByTestId('room-row').filter({ hasText: 'Secret table' })).toHaveCount(0);
  await g.reload();
  await expect(g.getByTestId('me-name')).toBeVisible();
  await expect(g.getByTestId('room-row').filter({ hasText: 'Secret table' })).toHaveCount(0);

  // joins via the invite link
  await g.goto(inviteUrl);
  await expect(g.getByTestId('member-list')).toContainText(host);
  await expect(h.getByTestId('member-list')).toContainText(guest);
  await shot(h, 'private-room');

  // a non-host cannot kick: no button, and the API refuses
  await expect(g.getByTestId('kick-member')).toHaveCount(0);
  const roomId = new URL(inviteUrl).searchParams.get('id')!;
  const res = await g.evaluate(async (id) => {
    const headers = { 'X-Api-Key': (window as unknown as { __CASPER__: { apiKey: string } }).__CASPER__.apiKey };
    const me = await (await fetch('/api/rooms/' + id, { credentials: 'include', headers })).json();
    const hostMember = me.room.host_id as string;
    const r = await fetch(`/api/rooms/${id}/members/${hostMember}`, { method: 'DELETE', credentials: 'include', headers });
    return { status: r.status, body: await r.json() };
  }, roomId);
  expect(res.status).toBe(403);
  expect(res.body.error.code).toBe('not_host');

  // host kicks the guest
  await expect(h.getByTestId('kick-member')).toHaveCount(1);
  await h.getByRole('button', { name: new RegExp(`Kick`) }).click();
  await expect(g.getByTestId('kicked-notice')).toBeVisible();
  await expect(g.getByRole('heading', { name: 'Removed from the table' })).toBeVisible();
  await shot(g, 'kick');
  await expect(h.getByTestId('member-list')).not.toContainText(guest); // seat freed, live
  await expect(h.getByTestId('member-row')).toHaveCount(1);

  // cannot rejoin: invite link and code both refuse
  await g.goto(inviteUrl);
  await expect(g.getByTestId('room-error')).toBeVisible();
  await expect(g.getByRole('heading', { name: 'Removed from the table' })).toBeVisible();
  await g.goto('/lobby');
  await g.getByTestId('join-code').fill(code);
  await g.getByTestId('join-by-code').click();
  await expect(g.getByTestId('join-by-code')).toBeVisible();
  await expect(g.getByText(/removed you/i).first()).toBeVisible();
  await expect(g).toHaveURL(/\/lobby/);

  // another player with the code can still take the freed seat
  await o.getByTestId('join-code').fill(code);
  await o.getByTestId('join-by-code').click();
  await o.waitForURL('**/room?id=*');
  await expect(h.getByTestId('member-list')).toContainText(other);
  await ctxH.close();
  await ctxG.close();
  await ctxO.close();
});
