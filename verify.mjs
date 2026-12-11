// Headless check: which Mixpanel events a Lite build sends while a user
// creates, edits and views a diagram. Usage:
//   node verify.mjs <site> <spaceKey> <match> <exclude|-> <outDir>
// Every Mixpanel request from every frame (Forge iframes included) is decoded
// and written to <outDir>/mixpanel.jsonl; screenshots go to <outDir>.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [site, spaceKey, match, exclude, outDir, term = 'zenuml'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const state = JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.agent-browser/sessions/stg-conf-app.json'), 'utf8'));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await chromium.launch({ headless: true });
// Cookies only: no localStorage, so per-browser-per-day sampling starts fresh.
const context = await browser.newContext({ storageState: { cookies: state.cookies, origins: [] }, viewport: { width: 1600, height: 1000 } });
// Same bias in BEFORE and AFTER: draws stay random but below 0.05, so names
// sampled at 10% are kept and a missing request means the build stopped it.
await context.addInitScript(() => { const r = Math.random.bind(Math); Math.random = () => r() * 0.05; });
const out = fs.createWriteStream(path.join(outDir, 'mixpanel.jsonl'));
let step = 'start';

function decode(body) {
  if (!body) return [];
  const m = body.match(/(?:^|&)data=([^&]*)/);
  if (!m) return [];
  let raw = decodeURIComponent(m[1].replace(/\+/g, ' '));
  try { return [JSON.parse(raw)].flat(); } catch {}
  try { return [JSON.parse(Buffer.from(raw, 'base64').toString('utf8'))].flat(); } catch {}
  return [{ event: '(undecoded)', properties: {} }];
}
context.on('request', (req) => {
  const url = req.url();
  if (!/mixpanel\.com\/(track|engage|import|record)/.test(url)) return;
  const kind = url.match(/mixpanel\.com\/(\w+)/)[1];
  for (const e of decode(req.postData())) {
    const p = e.properties || {};
    const rec = { step, kind, event: e.event ?? (kind === 'engage' ? '(engage)' : '(none)'), app_version: p.app_version, event_category: p.event_category, client_domain: p.client_domain, url: url.split('?')[0] };
    out.write(JSON.stringify(rec) + '\n');
    log('MIXPANEL', kind, rec.event, rec.app_version ?? '');
  }
});

const page = await context.newPage();
const shot = (n) => page.screenshot({ path: path.join(outDir, `${n}.png`) });

// 1. Create a throwaway page in the given space.
step = 'create-page';
await page.goto(`https://${site}/wiki/spaces/${encodeURIComponent(spaceKey)}/overview`);
const title = `mixpanel preview check ${new Date().toISOString()}`;
const created = await page.evaluate(async ({ spaceKey, title }) => {
  const r = await fetch('/wiki/rest/api/content', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
    body: JSON.stringify({ type: 'page', title, space: { key: spaceKey }, body: { storage: { value: '<p>check</p><p></p>', representation: 'storage' } } }),
  });
  return r.json();
}, { spaceKey, title });
const pageId = created.id;
log('page', pageId, title);
fs.writeFileSync(path.join(outDir, 'page.json'), JSON.stringify({ site, pageId, title }));

// 2. Insert the macro through the slash menu.
step = 'insert';
await page.goto(`https://${site}/wiki/spaces/${encodeURIComponent(spaceKey)}/pages/edit-v2/${pageId}`);
const body = page.locator('[data-testid="ak-editor-fp-content-area"] .ProseMirror[aria-label^="Page editing area"]').first();
await body.waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
await body.locator('p').last().click();
await page.keyboard.press('End');
await page.keyboard.press('Enter');
await page.keyboard.type('/' + term, { delay: 150 });
for (let i = 0; i < 20 && !(await page.locator('[role=option], [role=menuitem]').allTextContents()).some((t) => t.includes(match)); i++) await page.waitForTimeout(500);
await shot('00-slash');
const options = page.locator('[role=option], [role=menuitem]');
const texts = await options.allTextContents();
const idx = texts.findIndex((t) => t.includes(match) && (exclude === '-' || !t.includes(exclude)));
if (idx < 0) { log('NO MATCH', texts); process.exit(2); }
log('pick', texts[idx].slice(0, 120));
await options.nth(idx).click();

// 3. The macro editor (Forge modal iframe) opens: wait, then save.
step = 'editor';
await page.waitForTimeout(15000);
await shot('01-editor');
const frames = () => page.frames().filter((f) => f !== page.mainFrame());
let saved = false;
const ef = () => frames().find((f) => /cdn\.prod\.atlassian-dev\.net|atlassian-dev/.test(f.url()) && f.url().includes('editor')) ;
async function clickIn(name, opts = {}) {
  for (const f of frames()) {
    const b = f.getByRole('button', { name });
    if (await b.count().catch(() => 0)) { await b.first().click({ timeout: 5000 }).catch((e) => log('click failed', String(name), e.message.split('\n')[0])); log('clicked', String(name)); return true; }
  }
  return false;
}
async function clickText(text) {
  for (const f of frames()) {
    const t = f.getByText(text, { exact: true });
    if (await t.count().catch(() => 0)) { await t.first().click({ timeout: 5000 }).catch(() => {}); log('clicked text', text); return true; }
  }
  return false;
}
await clickIn(/^Use this template$/);
await page.waitForTimeout(2000);
await clickText('Mermaid');
await page.waitForTimeout(3000);
await clickIn(/^Use this template$/);
await page.waitForTimeout(3000);
await shot('01b-editor-mermaid');
await clickIn(/^Got it$/);
await page.waitForTimeout(1000);
saved = await clickIn(/^Publish$/);
log('editor saved', saved);
await page.waitForTimeout(8000);
await shot('02-after-save');

// 4. Publish the page.
step = 'publish';
await page.getByRole('button', { name: /^(Publish|Update)$/ }).first().click({ timeout: 20000 }).catch((e) => log('publish failed', e.message));
await page.waitForTimeout(8000);

// 5. View the page: render (macro_viewed), then viewer controls.
step = 'view';
await page.goto(`https://${site}/wiki/spaces/${encodeURIComponent(spaceKey)}/pages/${pageId}`);
await page.waitForTimeout(20000);
await shot('03-view');
step = 'viewer-controls';
const viewerFrame = () => frames().find((f) => f.locator('.viewer-frame').count().then((n) => n > 0).catch(() => false)) ;
let vf = null;
for (const f of frames()) if (await f.locator('.viewer-frame').count().catch(() => 0)) { vf = f; break; }
log('viewer frame', !!vf);
if (vf) {
  await vf.locator('.viewer-frame').first().hover().catch(() => {});
  await page.waitForTimeout(800);
  await vf.locator('.viewer-act-more button').first().click({ timeout: 5000 }).then(() => log('clicked More')).catch((e) => log('More failed', e.message.split('\n')[0]));
  await page.waitForTimeout(1000);
  log('More actions menu visible', await vf.getByRole('menu').first().isVisible().catch(() => false));
  await shot('04a-more-menu');
  await page.keyboard.press('Escape').catch(() => {});
  for (const name of [/zoom in/i, /zoom out/i]) {
    await vf.locator('.viewer-frame').first().hover().catch(() => {});
    const b = vf.getByRole('button', { name });
    if (await b.count().catch(() => 0)) { await b.first().click({ timeout: 5000 }).then(() => log('clicked', String(name))).catch((e) => log('click failed', String(name))); await page.waitForTimeout(1500); }
  }
  // Fullscreen: a Mermaid diagram reports its Magic assessment there.
  step = 'fullscreen';
  await vf.locator('.viewer-frame').first().hover().catch(() => {});
  await vf.getByRole('button', { name: 'Fullscreen' }).first().click({ timeout: 5000 }).then(() => log('clicked Fullscreen')).catch((e) => log('Fullscreen failed', e.message.split('\n')[0]));
  await page.waitForTimeout(15000);
  for (const f of frames()) {
    const t = f.getByTestId('magic-toggle');
    if (await t.count().catch(() => 0)) { await t.first().click({ timeout: 5000 }).then(() => log('clicked Refined')).catch(() => log('Refined disabled')); await page.waitForTimeout(8000); break; }
  }
  await shot('04b-fullscreen');
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(3000);
}
await shot('04-viewer-controls');
step = 'edit';
// 6. Open the macro editor again from the viewer (edit path).
step = 'edit';
for (const f of frames()) {
  const b = f.getByRole('button', { name: /^Edit$/ });
  if (await b.count().catch(() => 0)) { log('edit in', f.url().slice(0, 60)); await b.first().click().catch(() => {}); break; }
}
await page.waitForTimeout(15000);
await shot('05-edit');
for (const f of frames()) {
  const b = f.getByRole('button', { name: /^(Cancel|Close|Save)$/ });
  if (await b.count().catch(() => 0)) { await b.first().click().catch(() => {}); break; }
}
await page.waitForTimeout(10000);

// 7. A second page whose macro points at a custom content id that does not
// exist: the viewer reports a load error.
step = 'broken-page';
const storage = await page.evaluate(async (id) => (await (await fetch(`/wiki/rest/api/content/${id}?expand=body.storage`)).json()).body.storage.value, pageId);
fs.writeFileSync(path.join(outDir, 'storage.xml'), storage);
const broken = storage.replace(/((?:custom[-_]?content[-_]?id|contentId)[^>]*>)(\d+)/gi, '$1990000001');
log('broken storage changed', broken !== storage);
const created2 = await page.evaluate(async ({ spaceKey, title, value }) => {
  const r = await fetch('/wiki/rest/api/content', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
    body: JSON.stringify({ type: 'page', title, space: { key: spaceKey }, body: { storage: { value, representation: 'storage' } } }),
  });
  return r.json();
}, { spaceKey, title: title + ' broken', value: broken });
log('broken page', created2.id);
await page.goto(`https://${site}/wiki/spaces/${encodeURIComponent(spaceKey)}/pages/${created2.id}`);
await page.waitForTimeout(25000);
await shot('06-broken-view');

// Let Mixpanel flush its batch queue.
step = 'flush';
await page.waitForTimeout(8000);
out.end();
log('frames', page.frames().map((f) => f.url().slice(0, 80)).join('\n'));
await browser.close();
