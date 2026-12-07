// usage: node shot.mjs <base url | static dir> <out png> <id> <viewMode>
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
import http from 'http'; import fs from 'fs'; import path from 'path';
const [target, out, id, mode] = process.argv.slice(2);
let base = target, srv;
if (!/^https?:/.test(target)) {
  const types = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp' };
  srv = http.createServer((q, r) => { let p = path.join(target, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
  await new Promise(ok => srv.listen(0, ok)); base = `http://localhost:${srv.address().port}`;
}
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await p.goto(`${base}/iframe.html?id=${id}&viewMode=${mode}`);
await p.waitForTimeout(6000);
await p.screenshot({ path: out });
await b.close(); srv?.close();
