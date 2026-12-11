import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium, expect } = createRequire(resolve('package.json'))('@playwright/test');
const { newMixpanelIsolatedContext } = await import(pathToFileURL(resolve('tests/mixpanel-isolation.ts')).href);
const output = process.argv[2];
const browser = await chromium.launch({ headless: true });
const candidates = [
  ['before-lite', 6087, 5, false],
  ['after-lite', 6088, 5, true],
  ['after-diagramly', 6089, 5, true],
  ['after-lite-low-score', 6088, 2, false],
];
try {
  for (const [name, port, score, thanks] of candidates) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1440, height: 800 } });
    await context.route(url => url.hostname.endsWith('.mixpanel.com') && !['api-js.mixpanel.com', 'api.mixpanel.com'].includes(url.hostname), route => route.abort());
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/iframe.html?id=page-banner-csatbanner--comment-conversation-unavailable&viewMode=story`);
    const bar = page.locator('.pb-bar');
    await bar.getByRole('radio', { name: new RegExp(`^${score} of 5`) }).click({ timeout: 20000 });
    const comment = bar.getByPlaceholder('Add a comment (optional)');
    await comment.fill('The export took several tries.');
    await bar.getByRole('button', { name: 'Send', exact: true }).click();
    if (thanks) {
      await expect(bar.getByText('Thanks!', { exact: true })).toBeVisible();
      await expect(bar.getByRole('alert')).toHaveCount(0);
    } else {
      await expect(bar.getByRole('alert')).toHaveText('Could not save. Please try again.');
      await expect(comment).toHaveValue('The export took several tries.');
    }
    await bar.screenshot({ path: resolve(output, name + '.png') });
    console.log(name, score, (await bar.innerText()).replace(/\s+/g, ' '));
    await context.close();
  }
} finally {
  await browser.close();
}
