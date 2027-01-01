import type { Browser, Page } from '@playwright/test';
import { expect, test } from '../fixtures/mixpanel-test.js';
import { serveModuleRetry } from './module-retry/server.js';

// A module that fails to load can stay failed: a cut-off copy in the HTTP cache
// answers the same URL again, and browsers remember a failed import until the
// page is gone. These run the app's own renderMermaid and loadMermaid.
// Playwright's own context fixture routes requests, which turns the HTTP cache
// off, so each case opens a plain context; the page loads only the local server.
const MODULES = [
  // loaded with the Mermaid entry
  ['static chunk', 'chunk-VHEAKMU3.mjs', 923],
  // loaded only while drawing
  ['lazy chunk', 'chunk-H3Y7VZGV.mjs', 15735],
] as const;

const drawApp = (page: Page, source?: string) => page.evaluate(
  (s) => (window as unknown as { draw(source?: string): Promise<string> }).draw(s), source);

const ready = (page: Page) => page.waitForFunction(() => 'draw' in window);

async function withApp(
  browser: Browser,
  options: Parameters<typeof serveModuleRetry>[0],
  run: (page: Page, app: Awaited<ReturnType<typeof serveModuleRetry>>) => Promise<void>,
) {
  const app = await serveModuleRetry(options);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(app.origin);
    await ready(page);
    await run(page, app);
  } finally {
    await context.close();
    app.close();
  }
}

const secondCopy = (requests: Map<string, number>) => [...requests.keys()].filter((k) => k.startsWith('retry/'));

for (const [part, victim, bytes] of MODULES) {
  test(`a cached cut-off ${part} draws on this page and the next`, async ({ browser }) => {
    await withApp(browser, { victim, bytes }, async (page, app) => {
      expect(await drawApp(page)).toBe('drawn');
      await page.reload();
      await ready(page);
      expect(await drawApp(page)).toBe('drawn');
      expect(app.victimRequests()).toBe(2);
    });
  });

  test(`a ${part} that answers 503 once draws on the same page`, async ({ browser }) => {
    await withApp(browser, { victim, fail: '503' }, async (page, app) => {
      expect(await drawApp(page)).toBe('drawn');
      expect(app.victimRequests()).toBe(2);
    });
  });

  test(`a ${part} that stays cut off is tried once per copy`, async ({ browser }) => {
    await withApp(browser, { victim, bytes, cut: 'always' }, async (page, app) => {
      for (let i = 0; i < 3; i++) {
        const result = await drawApp(page);
        expect(result).not.toBe('drawn');
        expect(result).not.toMatch(/Parse error/);
      }
      expect(app.victimRequests()).toBe(2);
    });
  });
}

test('complete modules and a syntax error never load the second copy', async ({ browser }) => {
  await withApp(browser, {}, async (page, app) => {
    expect(await drawApp(page)).toBe('drawn');
    expect(await drawApp(page, 'flowchart TD\n  A -->')).toMatch(/Parse error/);
    expect(secondCopy(app.requests)).toEqual([]);
    expect([...app.requests.values()].filter((n) => n > 1)).toEqual([]);
  });
});
