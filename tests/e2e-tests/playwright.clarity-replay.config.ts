import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

const port = Number(process.env.CLARITY_TEST_PORT ?? 6231);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './clarity-replay',
  workers: 1,
  use: {
    baseURL,
    channel: process.env.CLARITY_TEST_CHROME === '1' ? 'chrome' : undefined,
    headless: true,
    serviceWorkers: 'block',
  },
  webServer: {
    cwd: resolve(__dirname, '../..'),
    command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    env: { PRODUCT_TYPE: 'lite', VITE_MIXPANEL_TOKEN: 'clarity-browser-fixture' },
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
});
