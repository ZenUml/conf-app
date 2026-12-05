// usage: node dev-check.mjs <baseUrl> <shotDir> <label>
import { createRequire } from 'module'; import fs from 'fs';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const [base, shots, label] = process.argv.slice(2); fs.mkdirSync(shots, { recursive: true });
const idx = await (await fetch(base + '/index.json')).json();
const docs = Object.values(idx.entries).filter(e => e.type === 'docs').map(e => e.id);
const stories = ['editor-diagram-header--sequence-with-title','editor-diagram-diagrampaste--fenced-paste-into-mermaid-tab','viewer-genericviewer--mermaid-editor-pan-zoom','viewer-viewportwheel--sequence-editor','viewer-viewportwheel--graph-editor','editor-diagram-aichatpanel--syntax-issue'];
const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1280, height: 800 } });
const out = { label, manager: null, stories: {}, docs: {} };
const watch = p => { const e = []; p.on('console', m => { if (m.type() === 'error') e.push(m.text().slice(0, 200)); }); p.on('pageerror', x => e.push('pageerror: ' + String(x.message).slice(0, 200))); return e; };
{ const p = await ctx.newPage(); const e = watch(p);
  await p.goto(base + '/?path=/story/editor-diagram-header--sequence-with-title', { waitUntil: 'load' });
  const f = p.frameLocator('#storybook-preview-iframe');
  await f.locator('body.sb-show-main').waitFor({ timeout: 60000 }).catch(err => e.push('manager-wait: ' + err.message.slice(0, 120)));
  await p.waitForTimeout(3000); await p.screenshot({ path: `${shots}/manager.png` }); out.manager = { errors: e }; await p.close(); }
for (const id of stories) { const p = await ctx.newPage(); const e = watch(p);
  await p.goto(`${base}/iframe.html?id=${id}&viewMode=story`);
  await p.waitForFunction(() => /sb-show-(main|errordisplay)/.test(document.body.className), null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(3000);
  const cls = await p.evaluate(() => document.body.className);
  const mermaidErr = await p.evaluate(() => /Failed to fetch dynamically imported module/.test(document.body.innerText));
  const svgs = await p.evaluate(() => document.querySelectorAll('svg').length);
  out.stories[id] = { ok: cls.includes('sb-show-main'), mermaidFetchError: mermaidErr, svgs, errors: e };
  await p.screenshot({ path: `${shots}/${id}.png` }); await p.close(); }
for (const id of docs) { const p = await ctx.newPage(); const e = watch(p);
  await p.goto(`${base}/iframe.html?id=${id}&viewMode=docs`);
  await p.waitForFunction(() => /sb-show-(main|errordisplay)/.test(document.body.className) && document.querySelector('.sbdocs'), null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const r = await p.evaluate(() => ({ cls: document.body.className, docs: !!document.querySelector('.sbdocs'), argRows: document.querySelectorAll('.docblock-argstable tbody tr').length, len: document.body.innerText.length }));
  out.docs[id] = { ok: r.docs && !r.cls.includes('errordisplay'), argRows: r.argRows, textLen: r.len, errors: e.length };
  await p.close(); }
await br.close(); console.log(JSON.stringify(out, null, 1));
