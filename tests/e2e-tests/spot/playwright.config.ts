// Cloud spot checks (the spot-check skill). Its own config, so that nothing in
// spot/ is collected by the smoke suite or by PR E2E.
// Run by .github/workflows/spot-check-cloud.yml through ./run.mjs.
import 'dotenv/config';
import { defineConfig, devices } from '@playwright/test';
import { AUTH_STATE_PATH } from '../config/auth-state.js';

export default defineConfig({
  testDir: '..',
  outputDir: '../test-results/spot',
  timeout: 300000,
  // A retry would repeat the writes and can hide an intermittent defect.
  retries: 0,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [
    ['list'],
    ['json', { outputFile: '../test-results/spot-results.json' }],
    ['html', { outputFolder: '../playwright-report', open: 'never' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    storageState: AUTH_STATE_PATH,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 60000,
    navigationTimeout: 60000,
    launchOptions: { args: ['--disable-blink-features=AutomationControlled'] },
  },
  projects: [
    { name: 'auth', testMatch: 'tests/setup/auth.setup.ts', use: { storageState: { cookies: [], origins: [] } } },
    // The version gate: when it fails, Playwright runs no check.
    { name: 'version', testMatch: 'spot/version.setup.ts', dependencies: ['auth'] },
    { name: 'spot', testMatch: 'spot/**/*.spec.ts', dependencies: ['version'] },
  ],
});
