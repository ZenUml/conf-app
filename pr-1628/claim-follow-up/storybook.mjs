import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium, expect } = createRequire(resolve('package.json'))('@playwright/test');
const { newMixpanelIsolatedContext } = await import(pathToFileURL(resolve('tests/mixpanel-isolation.ts')).href);
const output = process.argv[2];
const browser = await chromium.launch({ headless: true });
try {
  for (const [label, port, before] of [['before-lite', 6087, true], ['after-lite', 6088, false], ['after-diagramly', 6089, false]]) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1440, height: 800 } });
    await context.route(url => url.hostname.endsWith('.mixpanel.com') && !['api-js.mixpanel.com', 'api.mixpanel.com'].includes(url.hostname), route => route.abort());
    const page = await context.newPage();
    const open = name => page.goto(`http://127.0.0.1:${port}/iframe.html?id=page-banner-csatbanner--${name}&viewMode=story`);
    const bar = page.locator('.pb-bar');
    await open('comment-conversation-slow');
    await bar.getByRole('radio', { name: /^5 of 5/ }).click({ timeout: 20000 });
    await bar.getByPlaceholder('Add a comment (optional)').fill('The export took several tries.');
    await bar.getByRole('button', { name: 'Send', exact: true }).click();
    if (before) {
      await new Promise(resolve => setTimeout(resolve, 1800));
      await expect(bar.getByPlaceholder('Add a comment (optional)')).toBeVisible();
      await expect(bar.getByText('Thanks!', { exact: true })).toHaveCount(0);
    } else {
      await expect(bar.getByText('Thanks!', { exact: true })).toBeVisible({ timeout: 2200 });
    }
    await bar.screenshot({ path: resolve(output, label + '-slow-post.png') });
    console.log(label, 'slow POST', (await bar.innerText()).replace(/\s+/g, ' '));
    await open('thread-opening-outside-window');
    await bar.getByRole('button', { name: 'View reply' }).click();
    const first = bar.getByRole('listitem').first();
    await expect(first).toContainText('I tried again and still see the error.');
    if (before) await expect(first).toContainText('rated 2/5');
    else await expect(first).not.toContainText('rated');
    await bar.screenshot({ path: resolve(output, label + '-long-thread.png') });
    console.log(label, 'thread', (await first.innerText()).replace(/\s+/g, ' '));
    await context.close();
  }
} finally {
  await browser.close();
}
