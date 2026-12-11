import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const checkout = process.cwd();
const require = createRequire(resolve(checkout, 'package.json'));
const { chromium } = require('@playwright/test');
const { newMixpanelIsolatedContext } = await import(pathToFileURL(resolve(checkout, 'tests/mixpanel-isolation.ts')).href);
const output = process.argv[2];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const stories = [
  ['initial-ask', 'Work email', 45],
  ['email-saved', "Got it. We'll reply to name@example.com.", 45],
  ['return-ask', 'Last time you said', 45],
  ['invalid-email', 'Enter a valid email address.', 45],
  ['save-error', 'Could not save. Please try again.', 45],
  ['thanks', 'This helps us improve', 46],
];

try {
  if (process.env.CSAT_CAPTURE_BASELINE) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1440, height: 800 } });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:6068/iframe.html?id=page-banner-csatbanner--rate&viewMode=story');
    const bar = page.locator('.pb-bar');
    await bar.getByRole('radio', { name: /^2 of 5/ }).click();
    await bar.getByRole('button', { name: 'Send' }).click();
    await bar.getByText('This helps us improve', { exact: false }).waitFor();
    await page.screenshot({ path: resolve(output, 'baseline-lite-low-score.png'), clip: { x: 0, y: 0, width: 1440, height: 70 } });
    console.log('baseline Lite low score renders Thanks');
    await context.close();
  }
  for (const [variant, product, port] of [['lite', 'ZenUML', 6066], ['diagramly', 'Diagramly', 6067]]) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1440, height: 800 } });
    await context.route((url) => url.hostname.endsWith('.mixpanel.com') && !['api-js.mixpanel.com', 'api.mixpanel.com'].includes(url.hostname), route => route.abort());
    for (const [story, expected, height] of stories) {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}/iframe.html?id=page-banner-csatbanner--${story}&viewMode=story`);
      const bar = page.locator('.pb-bar');
      if (expected === 'Work email') await bar.getByPlaceholder(expected).waitFor();
      else await bar.getByText(expected, { exact: false }).waitFor();
      if (story === 'return-ask' && !(await bar.textContent()).includes(`Last time you said ${product}`)) {
        throw new Error(`${variant} has the wrong product copy`);
      }
      const metrics = await bar.evaluate(bar => ({
        height: bar.offsetHeight,
        width: bar.clientWidth,
        content: bar.scrollWidth,
        input: bar.querySelector('input')?.getBoundingClientRect().width,
      }));
      if (metrics.height !== height || metrics.content > metrics.width || (metrics.input !== undefined && metrics.input < 120)) {
        throw new Error(`${variant} ${story} layout mismatch ${JSON.stringify(metrics)}`);
      }
      if (errors.length) throw new Error(errors.join('\n'));
      await page.screenshot({ path: resolve(output, `${variant}-${story}.png`), clip: { x: 0, y: 0, width: 1440, height: 70 } });
      console.log(`${variant} ${story} visible`, metrics);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
