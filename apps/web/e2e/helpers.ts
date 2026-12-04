import { expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export const SHOTS = resolve(process.cwd(), '../../docs/screenshots');
mkdirSync(SHOTS, { recursive: true });

export const PASSWORD = 'correct-horse-Battery-9';

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(900); // let stepped 3D animations settle
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled' });
}

/** Register through the real Kratos flow rendered by the app (two steps in Kratos 1.3). */
export async function register(page: Page, username: string) {
  await page.goto('/auth/registration');
  await page.getByLabel('E-mail').fill(`${username}@example.test`);
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: /continue|sign up/i }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign up|continue|create/i }).click();
  await page.waitForURL('**/lobby', { timeout: 30_000 });
  await expect(page.getByTestId('me-name')).toBeVisible();
}

export async function login(page: Page, username: string) {
  await page.goto('/auth/login');
  await page.getByLabel(/ID|e-?mail|username/i).first().fill(username);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL('**/lobby');
}

export async function createRoom(page: Page, name: string, maxPlayers = 2): Promise<{ code: string; id: string }> {
  await page.getByTestId('room-name').fill(name);
  await page.getByTestId('max-players').selectOption(String(maxPlayers));
  await page.getByTestId('create-room').click();
  await page.waitForURL('**/room?id=*');
  const code = (await page.getByTestId('room-code').innerText()).trim();
  return { code, id: new URL(page.url()).searchParams.get('id')! };
}

export async function joinByCode(page: Page, code: string) {
  await page.getByTestId('join-code').fill(code);
  await page.getByTestId('join-by-code').click();
  await page.waitForURL('**/room?id=*');
}

export const isMyTurn = async (page: Page) => (await page.getByTestId('turn-indicator').getAttribute('data-my-turn').catch(() => null)) === 'true';

/** Wait until it is `page`'s turn. */
export async function waitMyTurn(page: Page) {
  await expect(page.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'true', { timeout: 30_000 });
}

export async function takeThree(page: Page) {
  await waitMyTurn(page);
  const picked: string[] = [];
  for (const c of ['white', 'blue', 'green', 'red', 'black']) {
    if (picked.length === 3) break;
    const b = page.getByTestId(`gem-${c}`);
    if (await b.isEnabled()) {
      await b.click();
      picked.push(c);
    }
  }
  await page.getByTestId('confirm-gems').click();
  await expect(page.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'false', { timeout: 20_000 });
}

export async function takeTwo(page: Page, color: string) {
  await waitMyTurn(page);
  const b = page.getByTestId(`gem-${color}`);
  await b.click();
  await b.click();
  await page.getByTestId('confirm-gems').click();
  await expect(page.getByTestId('turn-indicator')).toHaveAttribute('data-my-turn', 'false', { timeout: 20_000 });
}

export async function closeContexts(...c: BrowserContext[]) {
  await Promise.all(c.map((x) => x.close()));
}
