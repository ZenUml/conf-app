import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from '../fixtures/mixpanel-test.js';
import { mermaidIntegrity } from '../../../scripts/build/mermaid-integrity.mjs';
import { serveModuleRetry } from './module-retry/server.js';

// Firefox accepts a compressed HTTP/1.1 response that was cut off before its
// first content byte as a complete, empty file. As a module it then links with
// no exports, so Mermaid fails with "doesn't provide an export named" or
// "O.render is not a function", and the browser never requests the file again
// in that iframe. Chromium reports a failed load for the same response.
// The import map that the build puts in index.html makes both reject it.

const DIST = resolve(__dirname, '../../../node_modules/mermaid/dist');
const ENTRY = 'mermaid.esm.min.mjs';
const ACCEPTED_AS_EMPTY = /provide an export named|is not a function|has no initialize/;

async function indexHtml(): Promise<string> {
  const tags: { attrs: Record<string, string>; children: string }[] =
    await mermaidIntegrity(DIST).transformIndexHtml.handler('', { path: '/index.html' });
  const head = tags.map((t) => `<script type="${t.attrs.type}">${t.children}</script>`).join('');
  return `<!doctype html><head>${head}</head><body></body>`;
}

/** Serves Mermaid over HTTP/1.1 with gzip and cuts off the first response for `victim`. */
async function serve(victim: string): Promise<{ server: Server; origin: string; requests: () => number }> {
  const html = await indexHtml();
  let requests = 0;
  const server = createServer((req, res) => {
    const file = req.url!.replace('/vendor/mermaid/', '');
    if (!file.endsWith('.mjs')) return void res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    const body = gzipSync(readFileSync(join(DIST, file)));
    res.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip', 'content-length': body.length });
    if (file.includes(victim) && ++requests === 1) {
      res.flushHeaders();
      setTimeout(() => res.destroy(), 30);
      return;
    }
    res.end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests: () => requests };
}

/** Loads Mermaid, draws a flowchart, and returns the first error message, or 'drawn'. */
const draw = (page: Page) => page.evaluate(async (entry) => {
  try {
    const mermaid = (await import(`${location.origin}/vendor/mermaid/${entry}`)).default;
    if (!mermaid) return 'mermaid module has no initialize()';
    mermaid.initialize({ startOnLoad: false, layout: 'dagre' });
    await mermaid.render('m1', 'flowchart TD\n  A --> B');
    return 'drawn';
  } catch (error) {
    return String((error as Error).message);
  }
}, ENTRY);

for (const [part, victim] of [['entry', ENTRY], ['shared chunk', 'chunk-N6HA57SN'], ['layout chunk', '/dagre-']]) {
  test(`a cut-off ${part} is a failed load, not an empty module`, async ({ page }) => {
    const { server, origin, requests } = await serve(victim);
    try {
      await page.goto(origin);
      const message = await draw(page);
      expect(requests()).toBeGreaterThan(0);
      expect(message).not.toMatch(ACCEPTED_AS_EMPTY);
      expect(message).toMatch(/dynamically imported module/);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}

test('a complete download still draws', async ({ page }) => {
  const { server, origin } = await serve('no-such-file');
  try {
    await page.goto(origin);
    expect(await draw(page)).toBe('drawn');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

// A cut-off copy that reached the HTTP cache answers every later import of the
// same URL. These run the app's own renderMermaid and loadMermaid. Playwright's
// own context fixture routes requests, which turns the HTTP cache off, so each
// case opens a plain context; the page loads nothing but the local server.
const MODULES = [
  // loaded with the Mermaid entry
  ['static chunk', 'chunk-VHEAKMU3.mjs', 923],
  // loaded only while drawing
  ['lazy chunk', 'chunk-H3Y7VZGV.mjs', 15735],
] as const;

const drawApp = (page: Page, source?: string) => page.evaluate(
  (s) => (window as unknown as { draw(source?: string): Promise<string> }).draw(s), source);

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
    await page.waitForFunction(() => 'draw' in window);
    await run(page, app);
  } finally {
    await context.close();
    app.close();
  }
}

const reload = async (page: Page) => {
  await page.reload();
  await page.waitForFunction(() => 'draw' in window);
};

// Firefox only: Chromium's message names the importing module, not the cut-off
// one, so the app cannot tell which file to download again there.
const FIREFOX_ONLY = 'the load failure names the broken module only in Firefox';

for (const [part, victim, bytes] of MODULES) {
  test(`a cached cut-off ${part} is downloaded again`, async ({ browser, browserName }) => {
    test.skip(browserName !== 'firefox', FIREFOX_ONLY);
    await withApp(browser, { victim, bytes }, async (page, app) => {
      // Firefox 148 (Playwright's build) remembers the failed import until the
      // page is gone; 161 and 162 draw on this first call. Both draw after it.
      await drawApp(page);
      await reload(page);
      expect(await drawApp(page)).toBe('drawn');
      expect(app.victimRequests()).toBe(2);
    });
  });

  test(`a ${part} that stays cut off is downloaded again only once per page`, async ({ browser, browserName }) => {
    test.skip(browserName !== 'firefox', FIREFOX_ONLY);
    await withApp(browser, { victim, bytes, cut: 'always' }, async (page, app) => {
      for (let i = 0; i < 3; i++) {
        expect(await drawApp(page)).toMatch(/dynamically imported module/);
      }
      expect(app.victimRequests()).toBe(2);
    });
  });
}

test('complete modules and a syntax error are never downloaded twice', async ({ browser }) => {
  await withApp(browser, {}, async (page, app) => {
    expect(await drawApp(page)).toBe('drawn');
    expect(await drawApp(page, 'flowchart TD\n  A -->')).toMatch(/Parse error/);
    expect([...app.requests.values()].filter((n) => n > 1)).toEqual([]);
  });
});
