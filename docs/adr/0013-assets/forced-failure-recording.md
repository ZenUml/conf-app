# Forced save-failure recording (ADR-0013 evidence)

How the "Before" recording in ADR-0013 was made, so the "After" recordings in the implementation PRs can reuse the same override.

- **Where:** full-stg, space `SD`, parent page `229492`, robot account (agent-browser saved login `~/.agent-browser/sessions/stg-conf-app.json`, a Playwright storageState file). A new page is created for each run and deleted (draft `DELETE ?draft=true`, 204) at the end.
- **Build:** main `dae5de236` (includes #1432), the staging deploy of that commit, recorded 2026-12-05.
- **Browser:** Playwright's own headless Chromium (`@playwright/test` from this repo). It never attaches to a daily Chrome.

## The override

Forge `requestConfluence` calls leave the browser as `https://api.atlassian.com/ex/confluence/<cloudId>/wiki/api/v2/...`. A context-level route sees them from every frame, including the macro iframe. Only two kinds of request are answered; everything else goes through:

| Request | Mode `create404` | Mode `probe404` (page probe also 404) |
|---|---|---|
| `POST /wiki/api/v2/custom-content` (create) | 404 | 404 |
| `GET /wiki/api/v2/pages/<id>?include-operations=true[&get-draft=true]` (save-failure probe) | real | 404 |

Response for both: HTTP `404`, `application/json`, body `{"errors":[{"status":404,"code":"NOT_FOUND","title":"Not Found"}]}`. That is the Confluence v2 envelope; the app reads `errors[0]` (`ApWrapper2.assertSavedCustomContent`), and `title: "Not Found"` is the bare shape `classifyCreateNotFound` maps to `bare_not_found`. The override is switched on only after the editor is open, so loading the page and the editor is unaffected.

```js
await context.route(/\/api\/v2\/(custom-content|pages\/\d+)(\?|$|\/)/, (route) => {
  const r = route.request(), url = r.url();
  const isCreate = r.method() === 'POST' && /\/api\/v2\/custom-content(\?|$)/.test(url);
  const isProbe = r.method() === 'GET' && /\/api\/v2\/pages\/\d+(\?|$)/.test(url);
  if (forcing && (isCreate || (isProbe && mode === 'probe404')))
    return route.fulfill({ status: 404, contentType: 'application/json',
      body: JSON.stringify({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }] }) });
  return route.continue();
});
```

For an update failure (edit of an existing diagram) add `PUT /wiki/api/v2/custom-content/<id>` to the same route.

## Observed (main `dae5de236`)

| Mode | Requests answered 404 per Publish | What the user sees |
|---|---|---|
| `create404` | 1 create POST | toast "Failed to save. Please try again."; editor stays open; 4 clicks, 4 identical toasts |
| `probe404` | 1 create POST + 2 probe GETs | toast "Failed to save: Confluence could not find this page for your account. If the page is an unpublished draft, publish it first, then try again." each time |

## Full script

Run from the repo root: `node rec.mjs full-stg.atlassian.net SD 229492 <outDir> create404|probe404`. It writes a WebM video (`recordVideo`), stills and `run.log`.

```js
// Record today's save-failure behaviour on a staging site with the production
// failure signature forced by request override.
// Usage: node rec.mjs <site> <spaceKey> <parentPageId> <outDir> [create404|probe404|discover]
//   create404: only the create POST answers 404; probe404: create and page probe GETs answer 404
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.cwd() + '/package.json')('@playwright/test');
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const [site, spaceKey, parentId, outDir, mode = 'force'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => { const l = `[${new Date().toISOString().slice(11, 19)}] ${a.join(' ')}`; console.log(l); fs.appendFileSync(path.join(outDir, 'run.log'), l + '\n'); };

// The production signature: bare 404 envelope.
// Confluence v2 error envelope; the app reads errors[0] (ApWrapper2.assertSavedCustomContent).
const NOT_FOUND = JSON.stringify({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }] });
let forcing = false; // switched on once the editor is open, so page load itself is unaffected
const hits = [];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json'),
  viewport: { width: 1440, height: 900 },
  recordVideo: { dir: outDir, size: { width: 1440, height: 900 } },
});

// Override: every frame, every origin. Only POST custom-content (create) and the
// page-probe GETs (/api/v2/pages/{id}, with or without get-draft) are answered.
await context.route(/\/api\/v2\/(custom-content|pages\/\d+)(\?|$|\/)/, async (route) => {
  const req = route.request();
  const url = req.url();
  const isCreate = req.method() === 'POST' && /\/api\/v2\/custom-content(\?|$)/.test(url);
  const isProbe = req.method() === 'GET' && /\/api\/v2\/pages\/\d+(\?|$)/.test(url);
  if (forcing && mode !== 'discover' && (isCreate || (isProbe && mode === 'probe404'))) {
    hits.push(`${req.method()} ${url}`);
    log('OVERRIDE 404', req.method(), url);
    return route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND });
  }
  if (forcing) log('pass', req.method(), url);
  return route.continue();
});
context.on('request', (r) => { if (forcing && /custom-content|\/pages\/\d+/.test(r.url())) log('req', r.method(), r.url().slice(0, 160)); });

const page = await context.newPage();
const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name + '.png') }); log('shot', name); };

const url = `https://${site}/wiki/create-content/page?spaceKey=${spaceKey}&parentPageId=${parentId}`;
log('open', url);
await page.goto(url, { waitUntil: 'domcontentloaded' });
let draftPageId = '';
await page.waitForSelector('[data-testid="ak-editor-fp-content-area"] .ProseMirror', { timeout: 60000 });
await page.waitForTimeout(2500);
log('page url', page.url());
draftPageId = (page.url().match(/edit-v2\/(\d+)/) || [])[1] || '';

// Title
const title = page.locator('textarea[data-test-id="editor-title"], [data-testid="editor-title"] textarea, textarea[placeholder="Give this page a title"]').first();
if (await title.count()) { await title.click(); await page.keyboard.type('Save failure — before (forced 404)'); }

// Focus page body: last empty paragraph of the "Page editing area" ProseMirror.
const idx = await page.evaluate(() => {
  const area = document.querySelector('[data-testid="ak-editor-fp-content-area"]');
  const pms = [...area.querySelectorAll('.ProseMirror')];
  const body = pms.find(p => (p.getAttribute('aria-label') || '').startsWith('Page editing area')) || pms[pms.length - 1];
  body.setAttribute('data-ab-body', '1');
  const kids = [...body.children];
  const empty = kids.filter(k => k.tagName === 'P' && k.textContent.replace(/​/g, '').trim() === '').pop() || kids[kids.length - 1];
  return kids.indexOf(empty) + 1;
});
await page.click(`[data-ab-body] > :nth-child(${idx})`);
await page.keyboard.type('Checkout flow:');
await page.keyboard.press('Enter');
await page.keyboard.type('/');
await page.getByText('View more').first().click({ timeout: 20000 });
const dlg = page.locator('[role=dialog][aria-label="Browse"]');
const inputs = await dlg.locator('input').evaluateAll(els => els.map(e => `${e.type}|${e.placeholder}|${e.getAttribute('aria-label')}|${e.offsetWidth}`));
log('inputs', JSON.stringify(inputs));
const search = dlg.locator('input:visible').first();
await page.waitForTimeout(3500);
const bb = await search.boundingBox();
await page.mouse.click(bb.x + 100, bb.y + bb.height / 2);
await page.waitForTimeout(500);
await page.keyboard.type('zenuml', { delay: 150 });
await page.waitForTimeout(1500);
log('search value', await search.inputValue());
let opt = '';
for (let t = 0; t < 20; t++) {
await page.waitForTimeout(700);
opt = await page.evaluate(() => {
  const d = document.querySelector('[role=dialog][aria-label="Browse"]');
  const opts = [...d.querySelectorAll('[role=option], [role=gridcell] button')];
  const m = opts.find(o => /diagram/i.test(o.textContent) && /zenuml/i.test(o.textContent));
  if (!m) return 'NONE: ' + opts.map(o => o.textContent.slice(0, 60)).join(' | ');
  m.setAttribute('data-ab-pick', '1'); return m.textContent.slice(0, 80);
});
if (!opt.startsWith('NONE')) break;
}
if (opt.startsWith('NONE')) { await shot('00-browse'); const h = await page.evaluate(() => (document.querySelector('[role=dialog][aria-label="Browse"]')||document.body).innerText.slice(0,1500)); log('dialog text', JSON.stringify(h)); }
log('option', opt);
await page.click('[data-ab-pick]');
await page.waitForTimeout(800);
const insertBtn = page.locator('[role=dialog][aria-label="Browse"] button', { hasText: /^Insert$/ });
if (await insertBtn.count()) await insertBtn.first().click();

// Editor modal iframe
const modal = page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]');
await modal.waitFor({ timeout: 60000 });
const fr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
await fr.locator('text=Publish').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
await shot('01-editor-open');

// Pick a starter template, name it, add one line of code
const gal = fr.locator('[data-testid="template-gallery-backdrop"]');
if (await gal.count()) { await fr.getByRole('button', { name: 'Use this template' }).nth(1).click(); await page.waitForTimeout(1500); }
const titleInput = fr.locator('input[placeholder="Untitled diagram"]').first();
await titleInput.click();
await titleInput.fill('');
await page.keyboard.type('Checkout sequence', { delay: 60 });
await page.waitForTimeout(500);
const codeInfo = await fr.locator('body').evaluate(() => { const e = document.querySelector('.cm-content, .CodeMirror, .monaco-editor, textarea'); return e ? e.className + '|' + e.tagName : 'none'; });
log('code editor', codeInfo);
const code = fr.locator('.cm-content, .CodeMirror-code, .monaco-editor .view-lines').first();
await code.click();
await page.keyboard.press('Meta+End'); await page.keyboard.press('Control+End');
await page.keyboard.type('\n// retry the order if the API times out', { delay: 35 });
await page.waitForTimeout(1500);
await shot('02-editor-typed');

forcing = true;
log('forcing on, mode', mode);
const publish = fr.getByRole('button', { name: /Publish/ }).first();
for (let i = 1; i <= 4; i++) {
  log('click Publish', i);
  await publish.click({ timeout: 30000 }).catch(e => log('click failed', e.message.split('\n')[0]));
  await page.waitForTimeout(i === 1 ? 3500 : 2200);
  await shot(`03-after-publish-${i}`);
  const txt = await fr.locator('body').innerText().catch(() => '');
  const toast = await page.locator('body').innerText().catch(() => '');
  const m = (txt + '\n' + toast).split('\n').filter(l => /fail|could not|couldn't|confluence|retry|try again|draft/i.test(l)).slice(0, 6);
  log('visible text:', JSON.stringify(m));
}
await page.waitForTimeout(3000);
await shot('04-end');
forcing = false;
for (const id of (process.env.STALE_IDS || '').split(/\s+/).filter(Boolean)) {
  const r = await page.evaluate(async (id) => (await fetch('/wiki/api/v2/pages/' + id + '?draft=true', { method: 'DELETE', headers: { 'X-Atlassian-Token': 'no-check' } })).status, id);
  log('cleanup stale draft', id, 'DELETE ->', r);
}
if (draftPageId) {
  const r = await page.evaluate(async (id) => { const x = await fetch('/wiki/api/v2/pages/' + id + '?draft=true', { method: 'DELETE', headers: { 'X-Atlassian-Token': 'no-check' } }); return x.status; }, draftPageId);
  log('cleanup draft page', draftPageId, 'DELETE ->', r);
}
log('override hits', hits.length, JSON.stringify(hits));
await context.close();
await browser.close();
const vids = fs.readdirSync(outDir).filter(f => f.endsWith('.webm'));
log('video', vids.join(','));
```
