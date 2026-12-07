// usage: node sb-all.mjs <base url | storybook-static dir> <out json> [concurrency]
// Loads every story (viewMode=story) and docs entry (viewMode=docs) from a Storybook
// dev server URL or a static build dir (served on an ephemeral port).
// Per entry: render state, render phase (play completed/errored), error message,
// page errors, every same-origin HTTP >= 400 / failed request, svg count; docs: .sbdocs + argRows.
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
import http from 'http'; import fs from 'fs'; import path from 'path';
const [target, out, conc = '4'] = process.argv.slice(2);
let base = target, srv;
if (!/^https?:/.test(target)) {
  const types = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.png':'image/png','.webp':'image/webp','.wasm':'application/wasm','.ttf':'font/ttf','.xml':'application/xml' };
  srv = http.createServer((q, r) => { let p = path.join(target, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
  await new Promise(ok => srv.listen(0, ok)); base = `http://localhost:${srv.address().port}`;
}
const idx = await (await fetch(base + '/index.json')).json();
const entries = Object.values(idx.entries).map(e => ({ id: e.id, type: e.type }));
const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const res = { base: target, stories: {}, docs: {} };
const origin = new URL(base).origin;
async function probe({ id, type }) {
  const mode = type === 'docs' ? 'docs' : 'story';
  const page = await ctx.newPage(); const pageErrors = []; const http4xx = new Set();
  page.on('pageerror', e => pageErrors.push(String(e.message).slice(0, 200)));
  page.on('response', r => { if (r.url().startsWith(origin) && r.status() >= 400) http4xx.add(r.status() + ' ' + r.url().slice(origin.length).split('?')[0]); });
  page.on('requestfailed', r => { if (r.url().startsWith(origin)) http4xx.add('failed ' + r.url().slice(origin.length).split('?')[0]); });
  page.on('response', r => { const ct = r.headers()['content-type'] || ''; if (r.url().startsWith(origin) && r.request().resourceType() === 'script' && /^image\//.test(ct)) http4xx.add('image-as-script ' + r.url().slice(origin.length)); });
  let rec;
  try {
    await page.goto(`${base}/iframe.html?id=${id}&viewMode=${mode}`, { timeout: 60000 });
    await page.waitForFunction(() => /sb-show-(main|errordisplay|nopreview)/.test(document.body.className), null, { timeout: 60000 });
    let phase = null;
    if (mode === 'story') {
      // Wait for the play function to finish (StoryRender.phase), up to 30 s.
      phase = await page.waitForFunction(() => {
        const r = window.__STORYBOOK_PREVIEW__?.storyRenders?.[0];
        return r && ['completed', 'finished', 'errored', 'aborted'].includes(r.phase) ? r.phase : false;
      }, null, { timeout: 30000 }).then(h => h.jsonValue()).catch(() => 'phase-timeout');
    } else {
      await page.waitForFunction(() => document.querySelector('.sbdocs') || document.body.className.includes('errordisplay'), null, { timeout: 60000 }).catch(() => {});
    }
    await page.waitForTimeout(1000);
    const r = await page.evaluate(() => ({
      cls: document.body.className,
      msg: document.querySelector('#error-message')?.textContent?.slice(0, 300) || undefined,
      svgs: document.querySelectorAll('#storybook-root svg, .sbdocs svg').length,
      sbdocs: !!document.querySelector('.sbdocs'),
      argRows: document.querySelectorAll('.docblock-argstable tbody tr').length,
    }));
    const state = r.cls.includes('sb-show-errordisplay') ? 'error' : r.cls.includes('sb-show-nopreview') ? 'nopreview' : 'ok';
    rec = mode === 'story'
      ? { state, phase, msg: state === 'error' ? r.msg : undefined, svgs: r.svgs, pageErrors, http4xx: [...http4xx].sort() }
      : { state: state === 'ok' && r.sbdocs ? 'ok' : 'error', msg: r.msg, argRows: r.argRows, pageErrors, http4xx: [...http4xx].sort() };
  } catch (e) { rec = { state: 'timeout', msg: String(e.message).slice(0, 200), pageErrors, http4xx: [...http4xx].sort() }; }
  await page.close();
  (type === 'docs' ? res.docs : res.stories)[id] = rec;
}
const queue = [...entries];
await Promise.all(Array.from({ length: +conc }, async () => { while (queue.length) await probe(queue.shift()); }));
await browser.close(); srv?.close();
fs.writeFileSync(out, JSON.stringify(res, null, 1));
const count = (o, k) => { const c = {}; for (const v of Object.values(o)) c[v[k]] = (c[v[k]] || 0) + 1; return c; };
const all = { ...res.stories, ...res.docs };
console.log('stories', Object.keys(res.stories).length, count(res.stories, 'state'), 'phase', count(res.stories, 'phase'));
console.log('docs', Object.keys(res.docs).length, count(res.docs, 'state'));
console.log('not ok:', Object.entries(all).filter(([, v]) => v.state !== 'ok').map(([k, v]) => k + ' :: ' + v.msg));
console.log('play errored:', Object.entries(res.stories).filter(([, v]) => v.phase && v.phase !== 'completed' && v.phase !== 'finished').map(([k, v]) => k + ' :: ' + v.phase));
const fails = {}; for (const [k, v] of Object.entries(all)) for (const u of v.http4xx || []) (fails[u] ||= []).push(k);
console.log('same-origin failures (url -> entry count):'); for (const [u, ks] of Object.entries(fails).sort((a, b) => b[1].length - a[1].length)) console.log('  ', ks.length, u);
