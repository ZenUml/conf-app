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
  viewport: { width: 1440, height: Number(process.env.VH || 900) },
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

await context.addInitScript(() => { try { localStorage.setItem('zenuml.localFirstSync', 'on'); } catch {} });
const t0 = Date.now();
const decodeBody = (r) => {
  let d = r.postData() || '';
  try {
    if (d.startsWith('data=')) d = decodeURIComponent(d.slice(5).replace(/\+/g, ' '));
    let j; try { j = JSON.parse(d); } catch { j = JSON.parse(Buffer.from(d, 'base64').toString()); }
    const arr = Array.isArray(j) ? j : [j];
    return arr.map(e => e.event + (e.event === 'macro_save_failed' || e.event === 'macro_authoring_ended' ? JSON.stringify({ had_input: e.properties?.had_input, failure_reason: e.properties?.failure_reason, operation_mode: e.properties?.operation_mode, app_version: e.properties?.app_version }) : ''));
  } catch (e) { return ['undecoded:' + d.slice(0, 80)]; }
};
context.on('request', (r) => {
  if (/mixpanel|\/track\/?(\?|$)/.test(r.url()) && r.method() === 'POST') {
    log('MP', '+' + ((Date.now() - t0) / 1000).toFixed(1) + 's', r.resourceType(), r.url().slice(0, 70), JSON.stringify(decodeBody(r)));
  }
});
const page = await context.newPage();
page.on('console', (m) => { if (/OPTS |analytics|macro_save_failed|save failed/i.test(m.text())) log('console', m.type(), m.text().slice(0, 200)); });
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
if (await title.count()) { await title.click(); await page.keyboard.type(process.env.TITLE || 'macro_save_failed capture'); }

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
if (process.env.BODY_XY) { const [x, y] = process.env.BODY_XY.split(',').map(Number); await page.mouse.click(x, y); } else { await page.click(`[data-ab-body] > :nth-child(${idx})`); }
if (!process.env.SKIP_TEXT) await page.keyboard.type('Checkout flow:');
if (!process.env.SKIP_TEXT) await page.keyboard.press('Enter'); else await page.keyboard.press('Escape');
await page.keyboard.type('/');
if (process.env.SLASH_QUERY) {
  await page.keyboard.type(process.env.SLASH_QUERY, { delay: 80 });
  await page.waitForTimeout(2500);
  await shot('00-slash');
  const picked = await page.evaluate((re) => {
    const items = [...document.querySelectorAll('[role=option], [role=menuitem], [data-testid*="typeahead"] [role]')];
    const texts = items.map(i => i.textContent.slice(0, 90));
    const m = items.find(i => new RegExp(re, 'i').test(i.textContent));
    if (m) m.setAttribute('data-ab-slash', '1');
    return { texts, found: !!m };
  }, process.env.OPT_RE || process.env.SLASH_QUERY);
  log('slash items', JSON.stringify(picked));
  if (!picked.found) throw new Error('slash item not found');
  await page.click('[data-ab-slash]');
} else {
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
opt = await page.evaluate((re) => {
  const d = document.querySelector('[role=dialog][aria-label="Browse"]');
  const opts = [...d.querySelectorAll('[role=option], [role=gridcell] button')];
  console.log('OPTS ' + opts.map(o => o.textContent.slice(0, 70)).join(' | '));
  const m = opts.find(o => /diagram/i.test(o.textContent) && /zenuml/i.test(o.textContent) && (!re || new RegExp(re, 'i').test(o.textContent)));
  if (!m) return 'NONE: ' + opts.map(o => o.textContent.slice(0, 60)).join(' | ');
  m.setAttribute('data-ab-pick', '1'); return m.textContent.slice(0, 80);
}, process.env.OPT_RE || '');
if (!opt.startsWith('NONE')) break;
}
if (opt.startsWith('NONE')) { await shot('00-browse'); const h = await page.evaluate(() => (document.querySelector('[role=dialog][aria-label="Browse"]')||document.body).innerText.slice(0,1500)); log('dialog text', JSON.stringify(h)); }
log('option', opt);
await page.click('[data-ab-pick]');
await page.waitForTimeout(800);
const insertBtn = page.locator('[role=dialog][aria-label="Browse"] button', { hasText: /^Insert$/ });
if (await insertBtn.count()) await insertBtn.first().click();

}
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
log('click Publish');
await publish.click({ timeout: 30000 });
await modal.waitFor({ state: 'detached', timeout: 90000 }).then(() => log('editor closed')).catch(e => log('editor still open', e.message.slice(0,120)));
await page.waitForTimeout(8000);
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
