// ADR-0013 release 3 recordings on staging (rec4: FLAG=none by default = the real Forge flag decides).
// Request-override method of docs/adr/0013-assets/forced-failure-recording.md.
// Usage: node rec3.mjs <scenario> <outDir> [pageId]
//   create-fail  : new page, insert ZenUML (code) macro, Publish with forced failure, publish page,
//                  author view with forcing on -> icon + tooltip. Writes state.json {pageId}.
//   graph-fail   : same with the Graph (draw.io) macro.
//   view         : author view of pageId with no override (sync).  [AUTHOR]
//   other        : other account (support profile) views pageId.     [OTHER]
//   edit-fail    : author opens Edit on the existing diagram, forced PUT/POST failure.
//   transient    : new page, first 2 create POSTs 404, then real -> closes, no icon.
//   e1           : new page; publish committed with a transient-shape failure, then view with
//                  probe answering "page readable, no create permission" -> Failed tooltip.
//   cleanup      : delete pageId (and its draft).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const { chromium } = createRequire(process.cwd() + '/package.json')('@playwright/test');

const [scenario, outDir, pageArg] = process.argv.slice(2);
const SITE = process.env.SITE || 'lite-dev.atlassian.net';
const SPACE = process.env.SPACE || 'SD';
const PARENT = process.env.PARENT || '196866';
fs.mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
const log = (...a) => { const l = `[${new Date().toISOString().slice(11, 19)} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${a.join(' ')}`; console.log(l); fs.appendFileSync(path.join(outDir, 'run.log'), l + '\n'); };
const NOT_FOUND = JSON.stringify({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }] });

const other = scenario === 'other';
const browser = other ? null : await chromium.launch({ headless: true });
const ctxOpts = { viewport: { width: 1440, height: 900 }, recordVideo: { dir: outDir, size: { width: 1440, height: 900 } } };
const context = other
  ? await chromium.launchPersistentContext(path.join(os.homedir(), '.agent-browser/profiles/atlassian'), { headless: true, ...ctxOpts })
  : await browser.newContext({ storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json'), ...ctxOpts });

// Release 3 is behind local-first-sync-enabled; PR environments use the
// documented localStorage override inside the Forge iframe origin.
const FLAG = process.env.FLAG || 'none';
if (FLAG !== 'none') await context.addInitScript((flag) => {
  try { if (/atlassian-dev\.net/.test(location.host) && !localStorage.getItem('zenuml.localFirstSync')) localStorage.setItem('zenuml.localFirstSync', flag); } catch {}
}, FLAG);

if (process.env.BREAK_DRAFTS) await context.addInitScript(() => {
  try {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (/atlassian-dev\.net/.test(location.host) && String(k).startsWith('zenuml.draft.')) throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      return orig.call(this, k, v);
    };
  } catch {}
});
if (process.env.NO_AI_TITLE) await context.route('**/ai-generate-title*', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));

// ---- override --------------------------------------------------------------
const force = { create: false, put: false, probe: false, e1: false, createFailCount: Infinity, delayCreateMs: 0, createStatus: 404, listing503: false };
let createFails = 0;
const hits = [];
await context.route(/\/api\/v2\/(custom-content|pages\/\d+)(\?|$|\/)/, async (route) => {
  const req = route.request();
  const url = req.url();
  const m = req.method();
  const isCreate = m === 'POST' && /\/api\/v2\/custom-content(\?|$)/.test(url);
  const isPut = m === 'PUT' && /\/api\/v2\/custom-content\/\d+/.test(url);
  const isProbe = m === 'GET' && /\/api\/v2\/pages\/\d+\?.*include-operations=true/.test(url);
  if (isCreate && force.create && createFails < force.createFailCount) {
    createFails++; hits.push(`${m} ${url}`); log(`OVERRIDE ${force.createStatus}`, m, url.slice(0, 140));
    if (force.createStatus !== 404) {
      return route.fulfill({ status: force.createStatus, contentType: 'application/json', body: JSON.stringify({ errors: [{ status: force.createStatus, code: 'INVALID_REQUEST_PARAMETER', title: 'Bad Request' }] }) });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND });
  }
  if (force.listing503 && m === 'GET' && /\/api\/v2\/pages\/\d+\/custom-content\?/.test(url)) {
    log('OVERRIDE 503 listing', url.slice(0, 140));
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ errors: [{ status: 503, code: 'SERVICE_UNAVAILABLE', title: 'Service Unavailable' }] }) });
  }
  if (isPut && force.put) { hits.push(`${m} ${url}`); log('OVERRIDE 404', m, url.slice(0, 140)); return route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND }); }
  if (isProbe && force.e1) {
    const id = (url.match(/pages\/(\d+)/) || [])[1];
    log('OVERRIDE probe: readable, no create permission', url.slice(0, 140));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id, status: 'current', title: 'x', operations: { results: [{ operation: 'read', targetType: 'page' }, { operation: 'update', targetType: 'page' }] } }) });
  }
  if (isProbe && force.probe) { log('OVERRIDE 404 probe', url.slice(0, 140)); return route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND }); }
  if (isCreate && force.delayCreateMs) { log('delay create', force.delayCreateMs); await new Promise((r) => setTimeout(r, force.delayCreateMs)); }
  if (isCreate || isPut) log('pass', m, url.slice(0, 140));
  return route.continue();
});

const page = await context.newPage();
let shotN = 0;
const shot = async (name) => { const f = `${String(++shotN).padStart(2, '0')}-${name}.png`; await page.screenshot({ path: path.join(outDir, f) }); log('shot', f); };
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(outDir, '..', 'state.json'), 'utf8')); } catch { return {}; } };
const saveState = (s) => fs.writeFileSync(path.join(outDir, '..', 'state.json'), JSON.stringify({ ...state(), ...s }, null, 1));

// ---- helpers ------------------------------------------------------------------
async function newPage(title) {
  await page.goto(`https://${SITE}/wiki/create-content/page?spaceKey=${SPACE}&parentPageId=${PARENT}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="ak-editor-fp-content-area"] .ProseMirror', { timeout: 90000 });
  await page.waitForTimeout(2500);
  const draftPageId = (page.url().match(/edit-v2\/(\d+)/) || [])[1] || '';
  log('draft page', draftPageId, page.url());
  const t = page.locator('textarea[data-test-id="editor-title"], [data-testid="editor-title"] textarea, textarea[placeholder="Give this page a title"]').first();
  if (await t.count()) { await t.click(); await page.keyboard.type(title); }
  const idx = await page.evaluate(() => {
    const area = document.querySelector('[data-testid="ak-editor-fp-content-area"]');
    const pms = [...area.querySelectorAll('.ProseMirror')];
    const body = pms.find((p) => (p.getAttribute('aria-label') || '').startsWith('Page editing area')) || pms[pms.length - 1];
    body.setAttribute('data-ab-body', '1');
    const kids = [...body.children];
    const empty = kids.filter((k) => k.tagName === 'P' && k.textContent.replace(/​/g, '').trim() === '').pop() || kids[kids.length - 1];
    return kids.indexOf(empty) + 1;
  });
  await page.click(`[data-ab-body] > :nth-child(${idx})`);
  return draftPageId;
}

async function insertMacro(kind /* 'zenuml' | 'graph' */) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.keyboard.type('/');
  await page.getByText('View more').first().click({ timeout: 20000 });
  const dlg = page.locator('[role=dialog][aria-label="Browse"]');
  const search = dlg.locator('input:visible').first();
  await page.waitForTimeout(3500);
  const bb = await search.boundingBox();
  await page.mouse.click(bb.x + 100, bb.y + bb.height / 2);
  await page.keyboard.type(kind === 'graph' ? (process.env.GRAPH_SEARCH || 'graph') : (process.env.SEARCH || 'zenuml'), { delay: 120 });
  let opt = '';
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(700);
    opt = await page.evaluate(([kind, must, optRe]) => {
      const d = document.querySelector('[role=dialog][aria-label="Browse"]');
      const opts = [...d.querySelectorAll('[role=option], [role=gridcell] button')].filter((o) => !must || new RegExp(must, 'i').test(o.textContent));
      const m = kind === 'graph'
        ? opts.find((o) => optRe ? new RegExp(optRe, 'i').test(o.textContent) : (/graph/i.test(o.textContent) && /(draw|graph)/i.test(o.textContent) && !/sequence/i.test(o.textContent)))
        : opts.find((o) => new RegExp(optRe || 'diagram.*zenuml|zenuml.*diagram', 'i').test(o.textContent));
      if (!m) return 'NONE: ' + opts.map((o) => o.textContent.slice(0, 50)).join(' | ');
      m.setAttribute('data-ab-pick', '1'); return m.textContent.slice(0, 80);
    }, [kind, process.env.MACRO_MATCH || '', kind === 'graph' ? (process.env.GRAPH_OPT_RE || '') : (process.env.OPT_RE || '')]);
    if (!opt.startsWith('NONE')) break;
  }
  log('option', opt);
  await page.click('[data-ab-pick]');
  await page.waitForTimeout(800);
  const insertBtn = page.locator('[role=dialog][aria-label="Browse"] button', { hasText: /^Insert$/ });
  if (await insertBtn.count()) await insertBtn.first().click();
  await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ timeout: 60000 });
  return page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
}

async function authorCode(fr, title, line) {
  await fr.locator('text=Publish').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(3000);
  const gal = fr.locator('[data-testid="template-gallery-backdrop"]');
  if (await gal.count()) { await fr.getByRole('button', { name: 'Use this template' }).nth(1).click(); await page.waitForTimeout(1500); }
  const ti = fr.locator('input[placeholder="Untitled diagram"]').first();
  await ti.click(); await ti.fill(''); await page.keyboard.type(title, { delay: 50 });
  const code = fr.locator('.cm-content, .CodeMirror-code, .monaco-editor .view-lines').first();
  await code.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type(`\n${line}`, { delay: 30 });
  await page.waitForTimeout(1200);
}

async function authorGraph(fr) {
  // Wait for DrawIO, draw one labelled shape by double-clicking the canvas.
  await page.waitForTimeout(9000);
  const inner = fr.frameLocator('iframe').first();
  const canvas = inner.locator('.geDiagramContainer').first();
  await canvas.waitFor({ timeout: 60000 });
  const box = await canvas.boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 3);
  await page.waitForTimeout(1500);
  await shot('graph-picker');
  // Pick the first shape in the quick picker, then type a label.
  const firstShape = inner.locator('.geToolbarContainer a, .geDialog a').first();
  if (await firstShape.count()) await firstShape.click().catch(() => {});
  await page.waitForTimeout(800);
  await page.keyboard.type('Order service');
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
  await page.waitForTimeout(2500);
}

async function publishMacro(fr, waitClose = 90000) {
  const publish = fr.getByRole('button', { name: /Publish/ }).first();
  await publish.click({ timeout: 30000 });
  log('clicked Publish');
  const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: waitClose }).then(() => true).catch(() => false);
  log('editor closed:', closed);
  return closed;
}

async function publishPage() {
  const btn = page.locator('[data-testid="publish-button"], button:has-text("Publish"), button:has-text("Update")').first();
  await btn.click({ timeout: 30000 });
  await page.waitForTimeout(1500);
  const dlgBtn = page.locator('[role=dialog] button:has-text("Publish")').last();
  if (await dlgBtn.count()) { await shot('page-publish-dialog'); await dlgBtn.click({ timeout: 15000 }).catch((e) => log('dialog publish click failed', e.message.split('\n')[0])); }
  await page.waitForURL(/\/pages\/\d+/, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const id = (page.url().match(/pages\/(\d+)/) || [])[1];
  log('published page', id, page.url());
  return id;
}

function macroFrame() {
  return page.frameLocator('iframe[data-testid="hosted-resources-iframe"], iframe[src*="atlassian-dev.net"]').first();
}

async function findInFrames(selector, timeout = 45000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    for (const f of page.frames()) {
      const h = await f.$(selector).catch(() => null);
      if (h) return { frame: f, handle: h };
    }
    await page.waitForTimeout(700);
  }
  return null;
}

async function iconCount() {
  let n = 0;
  for (const f of page.frames()) n += await f.$$('[data-testid="sync-status-icon"]').then((x) => x.length).catch(() => 0);
  return n;
}

async function hoverIcon(label, timeout = 45000) {
  const found = await findInFrames('[data-testid="sync-status-icon"]', timeout);
  log('icon present:', !!found, found ? await found.handle.getAttribute('data-sync-state') : '');
  if (!found) { await shot(`${label}-no-icon`); return false; }
  await found.handle.scrollIntoViewIfNeeded().catch(() => {});
  await found.handle.hover();
  await page.waitForTimeout(800);
  const tip = await found.frame.$eval('[data-testid="sync-status-tooltip"]', (e) => e.innerText).catch(() => '');
  log('tooltip:', JSON.stringify(tip));
  await shot(`${label}-tooltip`);
  return true;
}

async function viewPage(pageId) {
  await page.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/${pageId}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
}

async function localCopies() {
  // Read from the macro iframe origin.
  const keys = new Set();
  for (const f of page.frames()) {
    if (!/atlassian-dev\.net/.test(f.url())) continue;
    try { (await f.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('zenuml.sync.')))).forEach((k) => keys.add(k)); } catch { /* next */ }
  }
  return [...keys];
}

async function overrideValue() {
  const vals = [];
  for (const f of page.frames()) {
    if (!/atlassian-dev\.net/.test(f.url())) continue;
    try { vals.push(await f.evaluate(() => String(localStorage.getItem('zenuml.localFirstSync')))); } catch { /* next */ }
  }
  log('CAPTION localStorage zenuml.localFirstSync in macro iframes:', JSON.stringify(vals));
}
async function guestParams(id) {
  const adf = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
  const all = adf.match(/"guestParams":\{[^}]*\}/g) || [];
  log('CAPTION macro config (guestParams):', JSON.stringify(all), 'draftKey present:', all.some((g) => /draftKey/.test(g)));
  return all;
}

async function deletePage(id) {
  if (!id) return;
  const r = await page.evaluate(async (id) => {
    const h = { 'X-Atlassian-Token': 'no-check' };
    const cc = await fetch(`/wiki/api/v2/pages/${id}/custom-content?type=${encodeURIComponent('x')}`).then(() => null).catch(() => null);
    const a = (await fetch(`/wiki/api/v2/pages/${id}`, { method: 'DELETE', headers: h })).status;
    const b = (await fetch(`/wiki/api/v2/pages/${id}?purge=true`, { method: 'DELETE', headers: h })).status;
    const c = (await fetch(`/wiki/api/v2/pages/${id}?draft=true`, { method: 'DELETE', headers: h })).status;
    const g = (await fetch(`/wiki/api/v2/pages/${id}`)).status;
    return { trash: a, purge: b, draft: c, getAfter: g };
  }, id);
  log('delete page', id, JSON.stringify(r));
}

// ---- scenarios ----------------------------------------------------------------
try {
  if (scenario === 'create-fail' || scenario === 'graph-fail' || scenario === 'e1') {
    const graph = scenario === 'graph-fail';
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 ${scenario} ${new Date().toISOString().slice(0, 16)}`);
    saveState({ [`${scenario}Draft`]: draft });
    const fr = await insertMacro(graph ? 'graph' : 'zenuml');
    if (graph) await authorGraph(fr); else await authorCode(fr, 'Checkout sequence', '// retry the order if the API times out');
    await shot('editor-before-publish');
    if (scenario === 'e1') {
      force.create = true; force.e1 = true;
      log('CAPTION E1 at Publish: create 404 and the probe proves the page is readable but the author cannot create');
      await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
      await page.waitForTimeout(6000);
      await shot('e1-publish-stays-open-with-cause');
      const open = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').count();
      const toastText = await fr.locator('body').innerText().then((t) => t.split('\n').filter((l) => /attachments|admin/i.test(l)).join(' | ')).catch(() => '');
      log('CAPTION editor still open:', open > 0, 'cause shown:', JSON.stringify(toastText));
      force.e1 = false;
      log('CAPTION now the transient shape (probe 404): Publish commits; the later view proves E1');
    }
    force.create = true; force.probe = true; force.put = true;
    log('forcing on: create POST 404 + page probe 404');
    const pub = fr.getByRole('button', { name: /Publish/ }).first();
    await pub.click({ timeout: 30000 });
    await page.waitForTimeout(3000); await shot('publishing-retrying');
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 }).then(() => true).catch(() => false);
    log('editor closed:', closed);
    await page.waitForTimeout(6000); await shot('editor-closed-macro-on-page');
    await hoverIcon('page-editor-not-synced');
    const id = await publishPage();
    saveState({ [`${scenario}PageId`]: id });
    if (scenario === 'e1') { force.probe = false; force.e1 = true; log('probe now proves: readable page, no create permission'); }
    await viewPage(id);
    await shot('author-view');
    await hoverIcon('author-not-synced');
    log('local copies', JSON.stringify(await localCopies()));
    if (scenario === 'e1') {
      log('CAPTION waiting 315 s real time for the next background attempt (at most once per 5 minutes)');
      await page.waitForTimeout(315000);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(12000);
      await shot('e1-later-view');
      await hoverIcon('e1-failed');
    }
  } else if (scenario === 'view') {
    const id = pageArg;
    force.delayCreateMs = Number(process.env.DELAY_CREATE_MS || 4000);
    await viewPage(id);
    await page.waitForTimeout(1000);
    await shot('author-view-syncing');
    await hoverIcon('author-syncing');
    await page.waitForTimeout(12000);
    await shot('author-view-after-sync');
    const still = await iconCount();
    log('icon after sync count:', still);
    log('local copies', JSON.stringify(await localCopies()));
  } else if (scenario === 'other') {
    await viewPage(pageArg);
    await page.waitForTimeout(3000);
    await shot('other-account-view');
    const icons = await iconCount();
    log('other: icon count', icons);
    const body = await page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => `${f.getBoundingClientRect().height}`).join(','));
    log('iframe heights', body);
  } else if (scenario === 'edit-fail') {
    await viewPage(pageArg);
    await shot('before-edit');
    await macroFrame().getByRole('button', { name: 'Edit' }).first().click({ timeout: 30000 });
    const fr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    await fr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    const code = fr.locator('.cm-content').first();
    await code.click(); await page.keyboard.press('Meta+End');
    await page.keyboard.type('\n// edited while Confluence refuses writes', { delay: 30 });
    await page.waitForTimeout(1500);
    await shot('edit-before-publish');
    force.put = true; force.create = true; force.probe = true;
    log('forcing on: PUT + POST 404');
    await fr.getByRole('button', { name: /Publish/ }).first().click();
    await page.waitForTimeout(3000); await shot('edit-publishing');
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 }).then(() => true).catch(() => false);
    log('editor closed:', closed);
    await page.waitForTimeout(9000);
    await shot('edit-after-close');
    await hoverIcon('edit-not-synced');
    log('local copies', JSON.stringify(await localCopies()));
  } else if (scenario === 'transient') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 transient ${new Date().toISOString().slice(0, 16)}`);
    saveState({ transientDraft: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Refund sequence', '// transient failure test');
    force.create = true; force.probe = true; force.createFailCount = 2;
    log('forcing on: first 2 create POSTs 404, then real');
    await fr.getByRole('button', { name: /Publish/ }).first().click();
    await page.waitForTimeout(3000); await shot('transient-publishing');
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 }).then(() => true).catch(() => false);
    log('editor closed:', closed);
    const id = await publishPage();
    saveState({ transientPageId: id });
    await viewPage(id);
    await shot('transient-author-view');
    const icons = await iconCount();
    log('icon count (expect 0):', icons);
    log('local copies', JSON.stringify(await localCopies()));
  } else if (scenario === 'flow') {
    // One browser = one author: the local copy lives in this context's iframe storage.
    const graph = process.env.KIND === 'graph';
    const waitMs = Number(process.env.WAIT_MS || 5 * 60 * 1000 + 15000);
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 ${graph ? 'graph' : 'code'} flow ${new Date().toISOString().slice(0, 16)}`);
    saveState({ [`flow${graph ? 'Graph' : 'Code'}Draft`]: draft });
    const fr = await insertMacro(graph ? 'graph' : 'zenuml');
    if (graph) await authorGraph(fr); else await authorCode(fr, 'Checkout sequence', '// retry the order if the API times out');
    await shot('A1-editor-before-publish');
    force.create = true; force.probe = true; force.put = true;
    log('CAPTION forcing ON: create POST + page probe answer 404 (production signature)');
    if (graph) {
      log('CAPTION Graph title left empty: Publish names it automatically');
      await fr.frameLocator('iframe').first().getByText('Publish', { exact: true }).first().click({ timeout: 30000 });
    } else {
      await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
    }
    await page.waitForTimeout(3000); await shot('A2-publishing-silent-retries');
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 }).then(() => true).catch(() => false);
    log('CAPTION editor closed after retries:', closed);
    await page.waitForTimeout(6000); await shot('A3-editor-closed-macro-on-page');
    const id = await publishPage();
    saveState({ [`flow${graph ? 'Graph' : 'Code'}PageId`]: id });
    await guestParams(id);
    await viewPage(id);
    await overrideValue();
    await shot('A4-author-view');
    await hoverIcon('A5-author-not-synced');
    log('local copies', JSON.stringify(await localCopies()));

    // Another browser (same robot account, fresh storage) = anyone without the local copy.
    const ctx2 = process.env.OTHER_PROFILE
      ? await chromium.launchPersistentContext(path.join(os.homedir(), process.env.OTHER_PROFILE), { headless: true, viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(outDir, 'other'), size: { width: 1440, height: 900 } } })
      : await browser.newContext({ storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json'), viewport: { width: 1440, height: 900 } });
    if (process.env.OTHER_PROFILE) log('CAPTION other account: support@ (org admin profile), separate browser');
    const p2 = ctx2.pages()[0] ?? await ctx2.newPage();
    await p2.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/${id}`, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(12000);
    await p2.screenshot({ path: path.join(outDir, 'B1-other-browser-before-sync.png') });
    log('shot B1-other-browser-before-sync.png');

    if (process.env.FLAG_OFF_AFTER) {
      for (const f of page.frames()) {
        if (/atlassian-dev\.net/.test(f.url())) await f.evaluate(() => localStorage.setItem('zenuml.localFirstSync', 'off')).catch(() => {});
      }
      log('CAPTION flag switched OFF in this browser (localStorage override): the existing copy must still sync');
    }
    log(`CAPTION waiting ${Math.round(waitMs / 1000)} s real time (sync runs at most once per 5 minutes per diagram per browser)`);
    await page.waitForTimeout(waitMs);
    force.create = false; force.probe = false; force.put = false; force.delayCreateMs = 4000;
    log('CAPTION forcing OFF (Confluence accepts writes; create answer delayed 4 s so Syncing… is visible)');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    await shot('C1-author-later-view');
    await hoverIcon('C2-author-syncing', 20000);
    await page.waitForTimeout(12000);
    await shot('C3-author-synced');
    log('icon count after sync (expect 0):', await iconCount());
    log('local copies after sync', JSON.stringify(await localCopies()));

    await p2.reload({ waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(14000);
    await p2.screenshot({ path: path.join(outDir, 'B2-other-browser-after-sync.png') });
    log('shot B2-other-browser-after-sync.png');
    await ctx2.close();

    if (process.env.EXPORT) {
      // Export the page to PDF while the macro is still unbound (draftKey only).
      const adf = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
      log('CAPTION macro config at export:', (adf.match(/"guestParams":\{[^}]*\}/) || [''])[0]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(15000); // the view writes the backup PNG
      await page.locator('button:has-text("More actions")').first().click();
      await page.waitForTimeout(1200);
      await page.getByText(/^Export$/).first().click();
      await page.waitForTimeout(1200);
      await shot('X1-export-menu');
      const dl = page.waitForEvent('download', { timeout: 180000 }).catch(() => null);
      await page.getByText('Export to PDF').first().click();
      const d = await dl;
      if (d) {
        const f = path.join(outDir, 'export.pdf');
        await d.saveAs(f);
        log('CAPTION PDF downloaded', f);
      } else {
        log('no download event; screenshot of whatever opened');
        await shot('X2-export-after');
      }
    }
    if (!graph && !process.env.SKIP_EDIT) {
      // Failed edit of the now-synced diagram.
      force.delayCreateMs = 0;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(9000);
      const edit = await findInFrames('button[aria-label="Edit"]', 30000);
      await edit.handle.click();
      const efr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
      await efr.locator('text=Publish').first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(3000);
      const code = efr.locator('.cm-content').first();
      await code.click(); await page.keyboard.press('Meta+End');
      await page.keyboard.type('\n// edited while Confluence refuses writes', { delay: 30 });
      await page.waitForTimeout(1500);
      await shot('D1-edit-before-publish');
      force.put = true; force.create = true; force.probe = true;
      log('CAPTION forcing ON: PUT + POST custom-content answer 404');
      await efr.getByRole('button', { name: /Publish/ }).first().click();
      await page.waitForTimeout(3000); await shot('D2-edit-publishing');
      const c2 = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 }).then(() => true).catch(() => false);
      log('CAPTION edit dialog closed:', c2);
      await page.waitForTimeout(10000);
      await shot('D3-edit-after-close-last-synced-version');
      await hoverIcon('D4-edit-not-synced');
      log('local copies', JSON.stringify(await localCopies()));
    }
  } else if (scenario === 'flow2') {
    const waitMs = Number(process.env.WAIT_MS || 5 * 60 * 1000 + 15000);
    let id = pageArg;
    if (!id) {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 bind+edit ${new Date().toISOString().slice(0, 16)}`);
    saveState({ flow2Draft: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Payment sequence', '// first version');
    force.create = true; force.probe = true;
    log('CAPTION forcing ON: create 404');
    await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    id = await publishPage();
    saveState({ flow2PageId: id });
    force.create = false; force.probe = false;
    log(`CAPTION waiting ${Math.round(waitMs / 1000)} s; then the author's view syncs the create`);
    await page.waitForTimeout(waitMs);
    }
    await viewPage(id);
    await page.waitForTimeout(8000);
    log('icon count after create sync (expect 0):', await iconCount());
    const adf1 = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
    const params1 = (adf1.match(/"guestParams":\{[^}]*\}/) || [''])[0];
    log('CAPTION macro config before Bound:', params1);

    if (!process.env.SKIP_BIND) {
    // Bound: open the macro in the page editor and Publish.
    await page.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/edit-v2/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="ak-editor-fp-content-area"] .ProseMirror', { timeout: 90000 });
    await page.waitForTimeout(9000);
    // The macro's own config button (beside its label in the page editor).
    const label = page.getByText(/Diagram \(Mermaid, PlantUML & ZenUML\)/).first();
    await label.scrollIntoViewIfNeeded().catch(() => {});
    await label.click().catch(() => {});
    await page.waitForTimeout(1200);
    await shot('bind-01-macro-selected');
    // Selecting the macro shows Confluence's extension toolbar; its Edit opens
    // the native macro-config editor (configuring = submittable).
    const tbEdit = page.locator('[data-testid="extension-toolbar-edit-button"]').first();
    await tbEdit.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(800);
    await shot('bind-01b-toolbar');
    await tbEdit.click({ timeout: 15000 }).catch((e) => log('toolbar edit failed', e.message.split('\n')[0]));
    const bfr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    await bfr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await shot('bind-02-editor-on-found-content');
    await bfr.getByRole('button', { name: /Publish/ }).first().click();
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    await page.waitForTimeout(2000);
    await publishPage();
    const adf2 = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
    const params2 = (adf2.match(/"guestParams":\{[^}]*\}/) || [''])[0];
    log('CAPTION macro config after Bound:', params2);
    await shot('bind-03-after-publish');
    }

    // Failed edit through the viewer, fullscreen shot, then sync.
    await viewPage(id);
    const edit = await findInFrames('button[aria-label="Edit"]', 30000);
    await edit.handle.click();
    const efr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    await efr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await efr.locator('.cm-content').first().click(); await page.keyboard.press('Meta+End');
    await page.keyboard.type('\nPaymentService -> Ledger: record(refund)', { delay: 30 });
    await page.waitForTimeout(1500);
    force.put = true; force.create = true; force.probe = true;
    log('CAPTION forcing ON: PUT + POST 404 for the edit');
    await efr.getByRole('button', { name: /Publish/ }).first().click();
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    await page.waitForTimeout(10000);
    await hoverIcon('edit-01-not-synced');
    const fs = await findInFrames('button[aria-label="Fullscreen"], button:has-text("Fullscreen")', 20000);
    if (fs) {
      await fs.handle.click();
      await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(8000);
      await shot('fullscreen-01-author-not-synced');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(4000);
    } else log('no Fullscreen button found');
    force.put = false; force.create = false; force.probe = false; force.delayCreateMs = 0;
    log(`CAPTION waiting ${Math.round(waitMs / 1000)} s; override OFF; the next view PUTs the edit`);
    await page.waitForTimeout(waitMs);
    await viewPage(id);
    await page.waitForTimeout(2000);
    await shot('edit-02-later-view');
    await page.waitForTimeout(15000);
    await shot('edit-03-after-sync-reloaded');
    log('icon count after edit sync (expect 0):', await iconCount());
    const fresh = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}/custom-content?type=${encodeURIComponent('x')}`)).status), id);
    const ctx2 = await browser.newContext({ storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json'), viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    await p2.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/${id}`, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(14000);
    await p2.screenshot({ path: path.join(outDir, 'edit-04-other-browser-new-version.png') });
    log('shot edit-04-other-browser-new-version.png');
    await ctx2.close();
  } else if (scenario === 'r2' || scenario === 'e1c' || scenario === 'refused' || scenario === 'lookupfail') {
   sc: {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 ${scenario} ${new Date().toISOString().slice(0, 16)}`);
    saveState({ [`${scenario}Draft`]: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Checkout sequence', `// ${scenario}`);
    await shot('01-editor-before-publish');
    if (scenario === 'refused') { force.create = true; force.createStatus = 400; log('CAPTION flag ON; create answers 400 (permanent refusal)'); }
    else if (scenario === 'e1c') { force.create = true; force.e1 = true; log('CAPTION flag ON; create 404 and the probe proves no create permission (E1)'); }
    else if (scenario === 'r2') { force.create = true; force.probe = true; log('CAPTION flag OFF (release 2); create + probe 404'); }
    else { force.create = true; force.probe = true; log('CAPTION flag ON; create + probe 404'); }
    await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
    await page.waitForTimeout(3000); await shot('02-publishing');
    let closed = false;
    for (let i = 0; i < 45; i++) {
      if (!(await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').count())) { closed = true; break; }
      const line = await fr.locator('body').innerText().catch(() => '');
      if (/Couldn't sync|Failed to save/.test(line)) { await shot('02b-line-shown'); log('CAPTION line:', JSON.stringify(line.split('\n').find((l) => /Couldn't sync|Failed to save/.test(l)))); break; }
      await page.waitForTimeout(1000);
    }
    log('CAPTION editor closed:', closed);
    await shot(closed ? '03-closed' : '03-still-open');
    const text = await fr.locator('body').innerText().then((t) => t.split('\n').filter((l) => /sync|Confluence|browser|attachments|admin|refused|Failed/i.test(l)).slice(0, 4).join(' | ')).catch(() => '');
    const top = await page.locator('body').innerText().then((t) => t.split('\n').filter((l) => /sync|Confluence|browser/i.test(l)).slice(0, 4).join(' | ')).catch(() => '');
    log('CAPTION visible text:', JSON.stringify(text || top));
    if (!closed) {
      await page.keyboard.press('Escape').catch(() => {});
      break sc;
    }
    const id = await publishPage();
    saveState({ [`${scenario}PageId`]: id });
    await guestParams(id);
    if (scenario === 'lookupfail') {
      const ctx2 = await browser.newContext({ storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json'), viewport: { width: 1440, height: 900 } });
      await ctx2.route(/\/api\/v2\/pages\/\d+\/custom-content\?/, (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        log('OVERRIDE 503 listing (other browser)');
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ errors: [{ status: 503, code: 'SERVICE_UNAVAILABLE', title: 'Service Unavailable' }] }) });
      });
      const p2 = await ctx2.newPage();
      await p2.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/${id}`, { waitUntil: 'domcontentloaded' });
      await p2.waitForTimeout(14000);
      await p2.screenshot({ path: path.join(outDir, '04-other-browser-lookup-failed.png') });
      log('shot 04-other-browser-lookup-failed.png');
      await ctx2.close();
      break sc;
    }
    await viewPage(id);
    await shot('04-author-view');
    await hoverIcon('05-author');
   }
  } else if (scenario === 'conflict') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 r3 conflict ${new Date().toISOString().slice(0, 16)}`);
    saveState({ conflictDraft: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Order sequence', '// v1');
    await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    const id = await publishPage();
    saveState({ conflictPageId: id });
    await guestParams(id);
    await viewPage(id);
    await overrideValue();
    const adf = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
    const ccId = (adf.match(/"customContentId":"(\d+)"/) || [])[1];
    log('content id', ccId);
    const edit = await findInFrames('button[aria-label="Edit"]', 30000);
    await edit.handle.click();
    const efr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    await efr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    // Someone else publishes a newer version while the author edits.
    const put = await page.evaluate(async (ccId) => {
      const cur = await (await fetch(`/wiki/api/v2/custom-content/${ccId}?body-format=raw`)).json();
      const body = JSON.parse(cur.body.raw.value);
      body.code = (body.code || '') + '\n// published by someone else';
      const r = await fetch(`/wiki/api/v2/custom-content/${ccId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' }, body: JSON.stringify({ id: ccId, type: cur.type, status: 'current', pageId: cur.pageId, title: cur.title, body: { value: JSON.stringify(body), representation: 'raw' }, version: { number: cur.version.number + 1 } }) });
      return `${r.status} v${cur.version.number + 1}`;
    }, ccId);
    log('CAPTION another person published a newer version meanwhile:', put);
    await efr.locator('.cm-content').first().click(); await page.keyboard.press('Meta+End');
    await page.keyboard.type('\n// my edit', { delay: 30 });
    force.put = true; force.create = true; force.probe = true;
    log('CAPTION forcing ON: the author\'s PUT + POST answer 404');
    await efr.getByRole('button', { name: /Publish/ }).first().click();
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    force.put = false; force.create = false; force.probe = false;
    log('CAPTION forcing OFF; the background sync finds the newer version');
    await page.waitForTimeout(12000);
    await hoverIcon('01-conflict-tooltip');
    const edit2 = await findInFrames('button[aria-label="Edit"]', 30000);
    await edit2.handle.click();
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ timeout: 60000 });
    await page.waitForTimeout(8000);
    await shot('02-editor-conflict-banner');
    const efr2 = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    const bannerText = await efr2.locator('[data-zenuml-draft-banner]').innerText().catch(() => '');
    log('CAPTION banner:', JSON.stringify(bannerText));
  } else if (scenario === 'discover') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 discover ${new Date().toISOString().slice(0, 16)}`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await page.keyboard.type('/');
    await page.getByText('View more').first().click({ timeout: 20000 });
    const dlg = page.locator('[role=dialog][aria-label="Browse"]');
    const search = dlg.locator('input:visible').first();
    await page.waitForTimeout(3500);
    const bb = await search.boundingBox();
    await page.mouse.click(bb.x + 100, bb.y + bb.height / 2);
    await page.keyboard.type(process.env.SEARCH || 'diagram', { delay: 120 });
    await page.waitForTimeout(4000);
    const opts = await page.evaluate(() => [...document.querySelectorAll('[role=dialog][aria-label="Browse"] [role=option], [role=dialog][aria-label="Browse"] [role=gridcell] button')].map((o) => o.textContent.slice(0, 90)));
    log('options', JSON.stringify(opts));
    await shot('discover');
    await page.keyboard.press('Escape');
    if (draft) { const r = await page.evaluate(async (id) => (await fetch('/wiki/api/v2/pages/' + id + '?draft=true', { method: 'DELETE', headers: { 'X-Atlassian-Token': 'no-check' } })).status, draft); log('delete draft', draft, r); }
  } else if (scenario === 'anon') {
    const ab = await chromium.launch({ headless: true });
    const actx = await ab.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(outDir, 'anon'), size: { width: 1440, height: 900 } } });
    const ap = await actx.newPage();
    await ap.goto(`https://${SITE}/wiki/spaces/${SPACE}/pages/${pageArg}`, { waitUntil: 'domcontentloaded' });
    await ap.waitForTimeout(12000);
    log('CAPTION anonymous reader URL after load:', ap.url());
    await ap.screenshot({ path: path.join(outDir, 'anon-01-view.png') });
    log('anon frames:', ap.frames().filter((f) => /atlassian-dev\.net/.test(f.url())).length);
    await actx.close();
    await ab.close();
  } else if (scenario === 'notitle') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 gate notitle ${new Date().toISOString().slice(0, 16)}`);
    saveState({ notitleDraft: draft });
    const fr = await insertMacro('zenuml');
    await fr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    const gal = fr.locator('[data-testid="template-gallery-backdrop"]');
    if (await gal.count()) { await fr.getByRole('button', { name: 'Use this template' }).nth(1).click(); await page.waitForTimeout(1500); }
    const ti = fr.locator('input[placeholder="Untitled diagram"]').first();
    await ti.click(); await ti.fill(''); await page.keyboard.press('Tab');
    await page.waitForTimeout(2500);
    await overrideValue();
    const pub = fr.getByRole('button', { name: /Publish/ }).first();
    log('CAPTION title empty, AI title unavailable. Publish disabled:', await pub.isDisabled());
    const hint = await fr.locator('body').innerText().then((t) => t.split('\n').filter((l) => /title to publish/i.test(l)).join(' | ')).catch(() => '');
    log('CAPTION hint:', JSON.stringify(hint));
    await shot('notitle-01-empty-title');
    await pub.click({ timeout: 5000, force: true }).catch((e) => log('click', e.message.split('\n')[0]));
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 20000 }).then(() => true).catch(() => false);
    log('CAPTION after clicking Publish, editor closed:', closed);
    await shot('notitle-02-after-publish-click');
    if (closed) {
      const id = await publishPage();
      saveState({ notitlePageId: id });
      await guestParams(id);
    }
  } else if (scenario === 'graph-notitle') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 gate graph notitle ${new Date().toISOString().slice(0, 16)}`);
    saveState({ graphNotitleDraft: draft });
    const fr = await insertMacro('graph');
    await page.waitForTimeout(9000);
    await overrideValue();
    await shot('graph-notitle-01-empty');
    log('CAPTION empty Graph, no title: Publish');
    await fr.frameLocator('iframe').first().getByText('Publish', { exact: true }).first().click({ timeout: 30000 });
    const closed = await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 15000 }).then(() => true).catch(() => false);
    log('CAPTION editor closed:', closed);
    await shot('graph-notitle-02-after-publish');
    if (closed) {
      const id = await publishPage();
      saveState({ graphNotitlePageId: id });
      const adf = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
      log('CAPTION page has the macro; title shown on view follows');
      await viewPage(id); await shot('graph-notitle-03-view');
    } else {
      const err = await fr.locator('body').innerText().then((t) => t.split('\n').filter((l) => /title/i.test(l)).slice(0, 3).join(' | ')).catch(() => '');
      log('CAPTION editor text about title:', JSON.stringify(err));
    }
  } else if (scenario === 'olddraft') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 gate old draft ${new Date().toISOString().slice(0, 16)}`);
    saveState({ olddraftDraft: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Order sequence', '// saved version');
    await fr.getByRole('button', { name: /Publish/ }).first().click({ timeout: 30000 });
    await page.locator('[data-testid="custom-ui-fullscreen-modal-dialog"]').waitFor({ state: 'detached', timeout: 90000 });
    const id = await publishPage();
    saveState({ olddraftPageId: id });
    await viewPage(id);
    const adf = await page.evaluate(async (id) => (await (await fetch(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`)).json()).body.atlas_doc_format.value, id);
    const ccId = (adf.match(/"customContentId":"(\d+)"/) || [])[1];
    const cloudId = await page.evaluate(async () => (await (await fetch('/_edge/tenant_info')).json()).cloudId);
    const key = `zenuml.draft.${cloudId}.edit:${ccId}`;
    let wrote = false;
    for (const f of page.frames()) {
      if (!/atlassian-dev\.net/.test(f.url())) continue;
      wrote = await f.evaluate(([k]) => { localStorage.setItem(k, JSON.stringify({ code: 'title Order sequence\nA -> B: unsaved change from last month', title: 'Order sequence', savedAt: Date.now() - 31 * 24 * 3600 * 1000 })); return true; }, [key]).catch(() => false);
      if (wrote) break;
    }
    log('CAPTION a 31-day-old unsaved draft is in this browser for content', ccId, 'written:', wrote);
    await overrideValue();
    const edit = await findInFrames('button[aria-label="Edit"]', 30000);
    await edit.handle.click();
    const efr = page.frameLocator('[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]');
    await efr.locator('text=Publish').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(6000);
    await shot('olddraft-01-editor-open');
    const banner = await efr.locator('[data-zenuml-draft-banner]').innerText().catch(() => '');
    const anyBanner = banner || await page.locator('body').innerText().then((t) => t.split('\n').filter((l) => /newer version was published|Unsaved changes from/i.test(l)).join(' | ')).catch(() => '');
    log('CAPTION restore banner on open:', JSON.stringify(anyBanner || '(none)'));
    let left = null;
    for (const f of page.frames()) {
      if (!/atlassian-dev\.net/.test(f.url())) continue;
      left = await f.evaluate(([k]) => localStorage.getItem(k) !== null, [key]).catch(() => null);
      if (left !== null) break;
    }
    log('CAPTION old draft still stored after open:', left);
  } else if (scenario === 'p3') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    const draft = await newPage(`ADR-0013 gate p3 ${new Date().toISOString().slice(0, 16)}`);
    saveState({ p3Draft: draft });
    const fr = await insertMacro('zenuml');
    await authorCode(fr, 'Order sequence', '// typed while this browser cannot store drafts');
    await page.waitForTimeout(2500);
    await overrideValue();
    const text = await page.locator('body').innerText().catch(() => '');
    const inner = await fr.locator('body').innerText().catch(() => '');
    const hit = (text + '\n' + inner).split('\n').filter((l) => /keeping a copy/i.test(l));
    log('CAPTION P3 notice visible:', JSON.stringify(hit.length ? hit[0] : '(none)'));
    await shot('p3-01-after-typing');
    await page.keyboard.press('Escape').catch(() => {});
  } else if (scenario === 'cleanup') {
    await page.goto(`https://${SITE}/wiki`, { waitUntil: 'domcontentloaded' });
    for (const id of process.argv.slice(4)) await deletePage(id);
  }
} catch (e) {
  log('ERROR', e.message.split('\n')[0]);
  await shot('error').catch(() => {});
} finally {
  log('override hits', hits.length);
  await context.close();
  if (browser) await browser.close();
  const vids = fs.readdirSync(outDir).filter((f) => f.endsWith('.webm'));
  log('video', vids.join(','));
}
