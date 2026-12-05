// usage: node render-stories.mjs <storybook-static dir> <out json> <screenshot dir> [port]
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
import http from 'http'; import fs from 'fs'; import path from 'path';
const [dir, out, shots, port = '6107'] = process.argv.slice(2);
const types = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.wasm':'application/wasm' };
const srv = http.createServer((q, r) => { let p = path.join(dir, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); }).listen(+port);
const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
const ids = Object.values(idx.entries).filter(e => e.type === 'story').map(e => e.id);
const snap = new Set(['editor-diagram-header--sequence-with-title','editor-diagram-aichatpanel--syntax-issue','editor-diagram-diagrampaste--fenced-paste-into-mermaid-tab','viewer-viewportwheel--sequence-editor','viewer-viewportwheel--graph-editor','viewer-genericviewer--mermaid-editor-pan-zoom']);
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const res = {};
for (const id of ids) {
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
  try {
    await page.goto(`http://localhost:${port}/iframe.html?id=${id}&viewMode=story`, { timeout: 30000 });
    await page.waitForFunction(() => /sb-show-(main|errordisplay|nopreview)/.test(document.body.className), null, { timeout: 30000 });
    await page.waitForTimeout(300);
    const cls = await page.evaluate(() => document.body.className);
    const state = cls.includes('sb-show-errordisplay') ? 'error' : cls.includes('sb-show-nopreview') ? 'nopreview' : 'ok';
    const msg = state === 'error' ? await page.evaluate(() => document.querySelector('#error-message')?.textContent?.slice(0, 300)) : undefined;
    res[id] = { state, msg, pageErrors: errs.length };
    if (snap.has(id)) { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(shots, id + '.png') }); }
  } catch (e) { res[id] = { state: 'timeout', msg: String(e.message).slice(0, 200), pageErrors: errs.length }; }
  await page.close();
}
await browser.close(); srv.close();
fs.writeFileSync(out, JSON.stringify(res, null, 1));
const c = {}; for (const v of Object.values(res)) c[v.state] = (c[v.state] || 0) + 1; console.log(ids.length, c);
