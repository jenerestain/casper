import { devices, expect, test, type Page } from '@playwright/test';
import { createRoom, joinByCode, register, shot } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
const COLORS = ['white', 'blue', 'green', 'red', 'black'];

/** Heuristic bot that drives the real UI (DOM controls) — proves a whole game can be played to the end. */
async function marketState(page: Page) {
  return page.$$eval('[data-testid^="market-card-"]', (els) =>
    els.map((e) => ({
      id: (e.getAttribute('data-testid') ?? '').replace('market-card-', ''),
      affordable: e.getAttribute('data-affordable') === 'true',
      points: Number(e.getAttribute('data-points')),
      missing: (e.getAttribute('data-missing') ?? '').split(',').filter(Boolean),
    })),
  );
}

async function wanted(page: Page): Promise<Set<string>> {
  const cards = (await marketState(page)).filter((c) => !c.affordable).sort((a, b) => a.missing.length - b.missing.length);
  return new Set(cards[0]?.missing ?? []);
}

async function act(page: Page): Promise<boolean> {
  if (await page.getByTestId('discard-modal').isVisible()) {
    const want = await wanted(page);
    const order = [...COLORS.filter((c) => !want.has(c)), ...COLORS.filter((c) => want.has(c)), 'gold'];
    const confirm = page.getByRole('button', { name: /^Discard \d+$/ });
    for (const g of order) {
      const plus = page.getByRole('button', { name: `More ${g}`, exact: true });
      while ((await confirm.isDisabled()) && (await plus.count()) > 0 && (await plus.isEnabled())) await plus.click();
      if (await confirm.isEnabled()) break;
    }
    await confirm.click();
    return true;
  }
  if (await page.getByTestId('noble-modal').isVisible()) {
    await page.locator('[data-testid^="choose-noble-"]').first().click();
    return true;
  }
  const cards = await marketState(page);
  const buyable = cards.filter((c) => c.affordable).sort((a, b) => b.points - a.points)[0];
  if (buyable) {
    await page.getByTestId(`market-card-${buyable.id}`).evaluate((el) => (el as HTMLElement).click());
    await page.getByTestId('buy-card').click();
    return true;
  }
  const target = cards.filter((c) => !c.affordable).sort((a, b) => a.missing.length - b.missing.length)[0];
  const enabled: string[] = [];
  for (const c of COLORS) if (await page.getByTestId(`gem-${c}`).isEnabled()) enabled.push(c);
  if (enabled.length === 0) {
    // No gem can be taken (bank empty / at the token limit): reserve a card while a slot is free, else pass.
    if (target) {
      await page.getByTestId(`market-card-${target.id}`).evaluate((el) => (el as HTMLElement).click());
      const reserve = page.getByTestId('reserve-card');
      if (await reserve.isEnabled().catch(() => false)) {
        await reserve.click();
        return true;
      }
    }
    const pass = page.getByTestId('pass-button');
    if (await pass.isVisible()) {
      await pass.click();
      return true;
    }
    return false;
  }
  const want = [...new Set(target?.missing ?? [])].filter((c) => enabled.includes(c));
  const picks = [...want, ...enabled.filter((c) => !want.includes(c))].slice(0, Math.min(3, enabled.length));
  for (const c of picks) await page.getByTestId(`gem-${c}`).click();
  await page.getByTestId('confirm-gems').click();
  return true;
}

test('a full game is played to the end through the UI (desktop vs phone), results shown', async ({ browser }) => {
  test.setTimeout(9 * 60_000);
  const stamp = Date.now().toString(36);
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const phone = await browser.newContext({ ...iphone });
  const alice = await desk.newPage();
  const bob = await phone.newPage();
  const errors: string[] = [];
  alice.on('pageerror', (e) => errors.push(`alice: ${e.message}`));
  bob.on('pageerror', (e) => errors.push(`bob: ${e.message}`));

  await register(alice, `ann_${stamp}`);
  await register(bob, `ben_${stamp}`);
  const { code } = await createRoom(alice, 'Full game');
  await joinByCode(bob, code);
  await expect(alice.getByTestId('member-list')).toContainText(`ben_${stamp}`);
  await alice.getByTestId('start-game').click();
  await expect(bob.getByTestId('game-screen')).toBeVisible();

  let moves = 0;
  let shotMid = false;
  const deadline = Date.now() + 8 * 60_000;
  const pages = [alice, bob];
  const over = async () => (await alice.getByTestId('results-modal').isVisible()) || (await bob.getByTestId('results-modal').isVisible());
  while (!(await over()) && Date.now() < deadline) {
    let acted = false;
    for (const p of pages) {
      if ((await p.getByTestId('turn-indicator').getAttribute('data-my-turn').catch(() => 'false')) === 'true' || (await p.getByTestId('discard-modal').isVisible()) || (await p.getByTestId('noble-modal').isVisible())) {
        try {
          acted = (await act(p)) || acted;
          moves++;
        } catch (e) {
          // state moved on underneath us (e.g. turn ended) — re-evaluate
          console.log('act failed:', String((e as Error).message).split('\n').slice(0, 3).join(' | '));
        }
      }
    }
    if (!shotMid && moves > 24) {
      shotMid = true;
      await shot(alice, 'desktop-game-midgame');
      await shot(bob, 'mobile-game-midgame');
    }
    if (!acted) await alice.waitForTimeout(250);
  }
  console.log(`game finished after ~${moves} UI actions`);
  expect(await over(), 'game should reach its end').toBe(true);
  await expect(alice.getByTestId('results-modal')).toBeVisible();
  await expect(bob.getByTestId('results-modal')).toBeVisible();
  await expect(alice.getByTestId('results-table')).toContainText('pts');
  await shot(alice, 'desktop-results');
  await shot(bob, 'mobile-results');
  expect(errors).toEqual([]);
  await desk.close();
  await phone.close();
});
