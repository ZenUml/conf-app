// usage: node mermaid-check.mjs <static dir> <ids file> <out json> <shot dir>
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
import http from 'http'; import fs from 'fs'; import path from 'path';
const [dir, idsFile, out, shots] = process.argv.slice(2);
const ids = JSON.parse(fs.readFileSync(idsFile, 'utf8'));
const types = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp' };
const srv = http.createServer((q, r) => { let p = path.join(dir, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
await new Promise(ok => srv.listen(0, ok)); const base = `http://localhost:${srv.address().port}`;
fs.mkdirSync(shots, { recursive: true });
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const res = {};
for (const id of ids) {
  const p = await ctx.newPage(); const errs = [];
  p.on('console', m => { if (m.type() === 'error' && /mermaid|Failed to fetch/i.test(m.text())) errs.push(m.text().slice(0, 160)); });
  await p.goto(`${base}/iframe.html?id=${id}&viewMode=story`);
  await p.waitForFunction(() => { const r = window.__STORYBOOK_PREVIEW__?.storyRenders?.[0]; return r && ['finished','completed','errored'].includes(r.phase); }, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const mermaidSvgs = await p.evaluate(() => [...document.querySelectorAll('svg[aria-roledescription]')].map(s => s.getAttribute('aria-roledescription')));
  res[id] = { mermaidSvgs, consoleErrors: [...new Set(errs)] };
  if (['editor-diagram-mermaidinlineedit--flowchart-edit-node', 'viewer-viewportwheel--mermaid-viewer'].includes(id)) await p.screenshot({ path: path.join(shots, id + '.png') });
  await p.close();
}
await b.close(); srv.close();
fs.writeFileSync(out, JSON.stringify(res, null, 1));
const n = Object.values(res).filter(v => v.mermaidSvgs.length > 0).length;
console.log(ids.length, 'stories; with a Mermaid SVG:', n, '; with mermaid fetch console errors:', Object.values(res).filter(v => v.consoleErrors.length).length);
console.log('no Mermaid SVG:', Object.entries(res).filter(([, v]) => !v.mermaidSvgs.length).map(([k]) => k).join(', '));
