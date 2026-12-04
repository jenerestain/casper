import { devices, expect, test, type Page } from '@playwright/test';
import { closeContexts, createRoom, joinByCode, register, shot, takeThree, takeTwo, waitMyTurn } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];

test('two players on separate devices: register, room, chat, turns, offline → resume', async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const aliceName = `alice_${stamp}`;
  const bobName = `bob_${stamp}`;
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const phone = await browser.newContext({ ...iphone });
  const alice = await desk.newPage();
  const bob = await phone.newPage();
  const errors: string[] = [];
  for (const [n, p] of [['alice', alice], ['bob', bob]] as const) {
    p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  }

  // --- landing + design system pages render
  await alice.goto('/');
  await expect(alice.getByRole('link', { name: /create account/i })).toBeVisible();
  await shot(alice, 'desktop-landing');

  // --- registration (real Kratos flows) on both devices
  await register(alice, aliceName);
  await register(bob, bobName);
  await shot(alice, 'desktop-lobby');
  await shot(bob, 'mobile-lobby');

  // --- room: alice creates, bob joins by code from his phone
  const { code } = await createRoom(alice, 'E2E table');
  await expect(alice.getByTestId('member-list')).toContainText(aliceName);
  await joinByCode(bob, code);
  await expect(bob.getByTestId('member-list')).toContainText(aliceName);
  await expect(alice.getByTestId('member-list')).toContainText(bobName); // live room.updated
  await shot(bob, 'mobile-waiting-room');
  await alice.getByTestId('start-game').click();
  await expect(alice.getByTestId('game-screen')).toBeVisible();
  await expect(bob.getByTestId('game-screen')).toBeVisible();
  await expect(alice.getByTestId('board-canvas')).toBeVisible();

  // --- chat (desktop sidebar ↔ mobile sheet)
  await alice.getByTestId('chat-input').fill('hello from desktop');
  await alice.getByTestId('chat-send').click();
  await expect(bob.getByTestId('chat-toggle')).toBeVisible();
  await bob.getByTestId('chat-toggle').click();
  await expect(bob.getByTestId('chat-message').filter({ hasText: 'hello from desktop' })).toBeVisible();
  await shot(bob, 'mobile-chat');
  await bob.getByTestId('chat-input').fill('hi from the phone');
  await bob.getByTestId('chat-send').click();
  await expect(alice.getByTestId('chat-message').filter({ hasText: 'hi from the phone' })).toBeVisible();
  await bob.getByRole('button', { name: 'Close' }).click();

  // --- turns: whoever moves first
  const aliceFirst = (await alice.getByTestId('turn-indicator').getAttribute('data-my-turn')) === 'true';
  const [first, second]: [Page, Page] = aliceFirst ? [alice, bob] : [bob, alice];
  await takeThree(first);
  await takeThree(second);
  await takeTwo(first, 'red');
  await expect(alice.getByTestId('turn-indicator')).toBeVisible();
  await shot(alice, 'desktop-game');
  await shot(bob, 'mobile-game');

  // --- bob goes offline while alice moves; bob resumes and sees what he missed
  if (second === bob) await takeThree(bob); // make it alice's turn so she moves while bob is away
  await waitMyTurn(alice);
  const bobRow = alice.locator('[data-testid^="player-"]').filter({ hasText: bobName });
  const aliceTokensBefore = await bob.getByTestId('players-strip').locator('[data-testid^="player-"]', { hasText: aliceName }).innerText();
  await phone.setOffline(true);
  await expect(bob.getByTestId('connection-banner')).toHaveAttribute('data-state', /offline|reconnecting/, { timeout: 20_000 });
  await shot(bob, 'mobile-reconnect-banner');
  await expect(bobRow.locator('[data-presence-label]')).toContainText(/reconnecting|away/, { timeout: 30_000 });
  await shot(alice, 'desktop-opponent-away');
  await takeThree(alice); // happens while bob is offline
  await phone.setOffline(false);
  // banner flashes "Back online" once the socket has resumed
  await expect(bob.getByTestId('connection-banner')).toHaveAttribute('data-state', 'connected', { timeout: 20_000 });
  await shot(bob, 'mobile-back-online');
  await expect(bobRow.locator('[data-presence-label]')).toContainText('online', { timeout: 30_000 });
  // bob's resumed state includes alice's move (snapshot applied) => it is his turn and her token count changed
  await waitMyTurn(bob);
  await expect(bob.getByTestId('players-strip').locator('[data-testid^="player-"]', { hasText: aliceName })).not.toHaveText(aliceTokensBefore);
  await expect(bob.getByTestId('guidance')).toContainText('Your move');
  await takeTwo(bob, 'black');

  // --- page reload restores the right room
  await bob.reload();
  await expect(bob.getByTestId('game-screen')).toBeVisible();
  await bob.goto('/lobby');
  await bob.waitForURL('**/room?id=*');
  await expect(bob.getByTestId('game-screen')).toBeVisible();

  expect(errors).toEqual([]);
  await closeContexts(desk, phone);
});
