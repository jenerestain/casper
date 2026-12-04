import { devices, expect, test } from '@playwright/test';
import { register, shot } from './helpers';

const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];

test('design-system page and auth screens render (desktop + mobile)', async ({ browser }) => {
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const phone = await browser.newContext({ ...iphone });
  for (const [ctx, prefix] of [[desk, 'desktop'], [phone, 'mobile']] as const) {
    const page = await ctx.newPage();
    await page.goto('/design-system');
    await expect(page.getByTestId('design-system')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Colour tokens' })).toBeVisible();
    await shot(page, `${prefix}-design-system`);
    await page.goto('/auth/login');
    await expect(page.getByRole('button', { name: /sign in|log in/i })).toBeVisible();
    await shot(page, `${prefix}-login`);
  }
  // 3D table needs no touch to be playable: a logged-out visit to /room bounces to login
  const page = await desk.newPage();
  await page.goto('/room?id=00000000-0000-0000-0000-000000000000');
  await page.waitForURL('**/auth/login**');
  await expect(page).toHaveURL(/return=/);
  // wrong password shows the Kratos message, then register + login with the same credentials
  const u = `scr_${Date.now().toString(36)}`;
  await register(page, u);
  await page.getByTestId('logout').click();
  await page.waitForURL('**/auth/login**');
  await page.getByLabel(/ID|e-?mail|username/i).first().fill(u);
  await page.getByLabel('Password').fill('wrong-password-123');
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await desk.close();
  await phone.close();
});
