import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium, expect } = createRequire(resolve('package.json'))('@playwright/test');
const { newMixpanelIsolatedContext } = await import(pathToFileURL(resolve('tests/mixpanel-isolation.ts')).href);
const output = process.argv[2];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const fixtures = [
  ['conversation-opened', 'we read every comment'],
  ['optional-email', "To also get it by email"],
  ['email-saved', "Got it. We'll reply here and by email."],
  ['invalid-email', 'Enter a valid email address.'],
  ['save-error', 'Could not save. Please try again.'],
  ['reply-preview', 'team replied to your feedback'],
  ['thread-one-message', 'Your feedback to the'],
  ['thread-three-messages', 'Your feedback to the'],
  ['sent', "Sent. We'll reply here."],
  ['thanks', 'This helps us improve'],
];
try {
  for (const [variant, product, port] of [['lite', 'ZenUML', 6066], ['diagramly', 'Diagramly', 6067]]) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1440, height: 800 } });
    await context.route(url => url.hostname.endsWith('.mixpanel.com') && !['api-js.mixpanel.com', 'api.mixpanel.com'].includes(url.hostname), route => route.abort());
    for (const [name, expected] of fixtures) {
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${port}/iframe.html?id=page-banner-csatbanner--${name}&viewMode=story`);
      const bar = page.locator('.pb-bar');
      await expect(bar.getByText(expected, { exact: false })).toBeVisible({ timeout: 15000 });
      if (name === 'reply-preview' || name.startsWith('thread-')) {
        await expect(bar.getByText(new RegExp(`${product} team`)).first()).toBeVisible();
      }
      if (name.startsWith('thread-')) {
        await expect(bar.getByRole('listitem')).toHaveCount(name.includes('three') ? 3 : 1);
      }
      const dims = await bar.evaluate(node => ({ height: node.offsetHeight, width: node.clientWidth, scrollWidth: node.scrollWidth }));
      expect(dims.scrollWidth).toBe(dims.width);
      if (name.startsWith('thread-')) {
        expect(dims.height).toBeGreaterThan(45);
        expect(dims.height).toBeLessThan(300);
      } else expect(dims.height).toBe(name === 'thanks' ? 46 : 45);
      await bar.screenshot({ path: resolve(output, `${variant}-${name}.png`) });
      await page.close();
      console.log(variant, name, dims);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
