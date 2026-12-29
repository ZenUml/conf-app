// Usage: node capture.mjs <repo root> <label> <out dir>
// Real CsatBanner.vue, pageBanner.ts, client, API handler and D1 migration (SQLite). Synthetic data, delayed local requests.
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
const [root, label, out] = process.argv.slice(2);
const req = createRequire(root + '/package.json');
const vite = await import(req.resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
const vue = (await import(req.resolve('@vitejs/plugin-vue'))).default;
const { chromium } = req('@playwright/test');
mkdirSync(out, { recursive: true });
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(root + '/functions/migrations/0046_csat_conversation.sql', 'utf8'));
function reset() {
  db.exec("DELETE FROM CsatMessage; DELETE FROM CsatConversation");
  db.exec("INSERT INTO CsatConversation(id,reference,cloudId,accountId,product,score) VALUES (1,'CSF-0123456789AB','synthetic-site','synthetic-user','lite',2)");
  db.exec("INSERT INTO CsatMessage(conversationId,submissionId,author,body) VALUES (1,'s1','team','We fixed the export of large diagrams. Could you try again?')");
}
const count = () => db.prepare('SELECT showCount FROM CsatConversation').get().showCount;
let delay = { GET: 0, PUT: 0 };
const V = { '/@v/globals': `export default { apWrapper: { initializeContext: async () => {} } }`,
  '/@v/forgeGlobal': `export default { forgeContext: { cloudId: 'synthetic-site', accountId: 'synthetic-user' } }`,
  '/@v/requestUtil': `export async function callRemote(url, method = 'GET', body) { const r = await fetch('/remote' + url, { method, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }`,
  '/@v/track': `export const trackAnalyticsEvent = (name, props) => { (window.__events ??= []).push([name, props]); }`,
  '/@v/bridge': `export const view = { close: async () => { window.__closed = true; } }`,
  '/@v/none': `export const higherPriorityBannerPending = () => null; export const resolveHigherPriorityBanner = async () => ({}); export const whatsNewCandidate = () => null; export const isInsertHintPendingNow = () => false; export const deriveUnplacedIdentity = () => undefined; export const isUnplacedBannerCandidate = () => false; export default () => ({});`,
  '/@v/entry': `
    import { maybeHandleCsatReply } from '/src/routes/pageBanner.ts';
    const t0 = performance.now();
    setInterval(() => { document.getElementById('clock').textContent = ((performance.now() - t0) / 1000).toFixed(1) + ' s'; }, 50);
    setInterval(async () => { document.getElementById('count').textContent = await (await fetch('/count')).text(); }, 100);
    const reply = await maybeHandleCsatReply('none');
    const shown = reply === true || reply.shown || (reply.showLate ? await reply.showLate() : false);
    if (!shown) window.__closed = true;` };
const alias = { '@/model/globals/forgeGlobal': 'forgeGlobal', '@/model/globals': 'globals', '@/utils/requestUtil': 'requestUtil',
  '@/utils/analytics/trackAnalyticsEvent': 'track', '@forge/bridge': 'bridge', '@/utils/banners/priority': 'none', '@/utils/whatsNew/state': 'none',
  '@/utils/insertHint': 'none', '@/utils/byline/unplacedMarker': 'none', '@/hooks/useCSATState': 'none' };
const html = get => `<!doctype html><meta charset=utf8><style>body{margin:0;font:14px DejaVu Sans,sans-serif;color:#172B4D}#app{min-height:46px}.pg{padding:18px 28px}.bar{height:12px;border-radius:3px;background:#EBECF0;margin:12px 0}code{background:#F1F2F4;padding:2px 5px}.st{position:fixed;bottom:0;left:0;right:0;background:#172B4D;color:#fff;padding:9px 20px;font-size:13px}</style>
<div id=app></div><div class=pg><h2>Synthetic page</h2><div class=bar style=width:80%></div><div class=bar style=width:65%></div></div>
<div class=st>${label} · synthetic data, local run · GET ${delay.GET} ms, PUT ${delay.PUT} ms · visit ${get} · <b id=clock>0.0 s</b> after open · showCount <b id=count>…</b></div><script type=module src="/@v/entry"></script>`;
let visit = 0;
const server = await vite.createServer({ root, configFile: false, envFile: false, logLevel: 'error', cacheDir: out + '/.vite', server: { port: 0, host: '127.0.0.1' }, appType: 'custom',
  define: { 'import.meta.env.PRODUCT_TYPE': '"lite"' }, optimizeDeps: { noDiscovery: true, include: ['vue'] },
  plugins: [vue(), { name: 'v', enforce: 'pre', resolveId(id) { if (id in V) return id; if (alias[id]) return '/@v/' + alias[id]; if (id.startsWith('@/')) return this.resolve(root + '/src/' + id.slice(2)); }, load(id) { return V[id]; },
    configureServer(s) { s.middlewares.use(async (rq, rs, next) => {
      if (rq.url === '/count') return rs.end(String(count()));
      if (rq.url === '/page') { rs.setHeader('content-type', 'text/html'); return rs.end(html(visit)); }
      if (!rq.url.startsWith('/remote')) return next();
      let body = ''; for await (const c of rq) body += c;
      const api = await s.ssrLoadModule('/functions/api/csat-followup.ts');
      const { LITE_APP_ID } = await s.ssrLoadModule('/functions/metrics-cache/snapshot/common.ts');
      const r = await api[rq.method === 'GET' ? 'onRequestGet' : 'onRequestPut']({ request: new Request('http://x' + rq.url.slice(7), { method: rq.method, body: body || undefined }),
        env: { KV_FEATURE_FLAGS: { get: async () => 'on' }, DB: { prepare: q => ({ bind: (...a) => ({ first: async () => db.prepare(q).get(...a) ?? null }) }) } },
        data: { forgeContext: { cloudId: 'synthetic-site', accountId: 'synthetic-user', installationId: 'i', forgeAppId: LITE_APP_ID } } });
      const text = await r.text(); await new Promise(f => setTimeout(f, delay[rq.method])); rs.statusCode = r.status; rs.end(text);
    }); } }] });
await server.listen();
const base = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = await chromium.launch();
const viewport = { width: 1440, height: 300 };
const warm = await browser.newPage({ viewport }); reset(); await warm.goto(base + '/page'); await warm.waitForTimeout(4000); await warm.close();
const rows = [];
for (const [GET, PUT] of [[100, 100], [100, 1600], [800, 800], [1600, 1600]]) {
  reset(); delay = { GET, PUT };
  const ctx = await browser.newContext({ viewport, ...(GET === 1600 ? { recordVideo: { dir: out, size: viewport } } : {}) });
  const page = await ctx.newPage(); const visits = [];
  for (visit = 1; visit <= 4; visit++) {
    await page.goto(base + '/page');
    const opened = Date.now();
    const shot = async at => { if (visit === 1 && GET === 1600) { await page.waitForTimeout(Math.max(0, at - (Date.now() - opened))); await page.screenshot({ path: `${out}/${label.toLowerCase()}-${at}ms.png` }); } };
    await shot(1000); await shot(2500);
    await page.waitForFunction(() => window.__closed || document.body.textContent.includes('replied to your feedback'), null, { timeout: 12000 });
    await page.waitForTimeout(PUT + 150);
    visits.push({ shown: await page.evaluate(() => document.body.textContent.includes('replied to your feedback')), showCount: count(), events: await page.evaluate(() => window.__events ?? []) });
    await page.waitForTimeout(800);
  }
  const video = page.video(); await ctx.close(); if (video) await video.saveAs(`${out}/${label.toLowerCase()}-slow.webm`);
  rows.push({ GET, PUT, shown: visits.filter(v => v.shown).length, counted: count(), visits });
}
writeFileSync(`${out}/${label.toLowerCase()}.json`, JSON.stringify(rows, null, 1));
console.log(label, rows.map(r => `${r.GET}/${r.PUT}: counted ${r.counted}, shown ${r.shown}, per visit ${r.visits.map(v => +v.shown)}`).join('\n'), JSON.stringify(rows.at(-1).visits[0].events));
await browser.close(); await server.close(); process.exit(0);
