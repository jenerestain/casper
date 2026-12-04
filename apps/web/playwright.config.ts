import { defineConfig } from '@playwright/test';

// E2E runs against the *running compose stack* (nginx on 127.0.0.1:8088 by default).
// Note: use "localhost" (the Kratos public URL host) so cookies and redirects match.
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.CASPER_URL ?? 'http://localhost:8088',
    trace: 'retain-on-failure',
    actionTimeout: 8_000,
    navigationTimeout: 30_000,
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle'] },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
