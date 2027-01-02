import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

const port = Number(process.env.MERMAID_ENGINES_PORT ?? 6232);
const baseURL = `http://127.0.0.1:${port}`;

// Mermaid sizes a diagram from the browser's own text measurements, so a
// diagram can render in Chromium and fail in Safari. This suite draws the same
// sources in both engines, through the real component and Mermaid builds.
export default defineConfig({
  testDir: './mermaid-engines',
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL, headless: true, serviceWorkers: 'block' },
  projects: [
    { name: 'webkit', testIgnore: /incomplete-module/, use: { ...devices['Desktop Safari'] } },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // incomplete-module: only Firefox accepts a cut-off compressed module as an empty one.
    { name: 'firefox', testMatch: /(incomplete-module|module-retry)\.spec\.ts$/, use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    cwd: resolve(__dirname, '../..'),
    command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    env: { PRODUCT_TYPE: 'lite' },
    url: `${baseURL}/tests/e2e-tests/mermaid-engines/host.html`,
    // Vite repeats every browser console error; the tests report the ones that matter.
    stderr: 'ignore',
    reuseExistingServer: !process.env.CI,
  },
});
