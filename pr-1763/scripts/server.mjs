// 本地服务器：按条件供给模块、记录每次请求；页面自己跑、自己回传，不需要自动化控制。
import http from 'node:http'; import https from 'node:https'; import http2 from 'node:http2'; import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const files = new Map();
const V = process.env.VENDOR;
files.set('mermaid.esm.min.mjs', fs.readFileSync(`${V}/mermaid.esm.min.mjs`));
for (const f of fs.readdirSync(`${V}/chunks/mermaid.esm.min`)) if (f.endsWith('.mjs')) files.set('chunks/mermaid.esm.min/' + f, fs.readFileSync(`${V}/chunks/mermaid.esm.min/${f}`));
const app = fs.readFileSync(process.env.APPJS || `${HERE}/../frame.js`);
const plan = JSON.parse(process.env.PLAN);         // [{cond, rounds, ...}]
const out = process.env.OUT;
const queue = [];
for (const c of plan) for (let i = 0; i < c.rounds; i++) queue.push({ ...c, round: i, hash: c.warm ? `h${c.cond}` : `h${c.cond}-${i}` });
const byHash = new Map(); for (const q of queue) if (!byHash.has(q.hash)) byHash.set(q.hash, { q, n: 0, hit: null, log: [] });
// SRI=<构建出的 index.html>：直接取产品构建里的 import map
const IMPORTMAP = process.env.SRI?.endsWith('.html') ? fs.readFileSync(process.env.SRI, 'utf8').match(/<script type="importmap">.*?<\/script>/s)[0] : `<script type="importmap">${JSON.stringify({ integrity: Object.fromEntries([...files].map(([k, b]) => ['./vendor/mermaid/' + k, 'sha384-' + createHash('sha384').update(b).digest('base64')])) })}</script>`;
const rows = [], beacons = []; let cur = 0;
const TOP = fs.readFileSync(`${HERE}/top.html`), HOST = fs.readFileSync(`${HERE}/host.html`);
const T0 = Date.now(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function handle(req, res) {
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  const send = (b, t, h = {}) => { res.writeHead(200, { 'content-type': t, ...h }); res.end(b); };
  if (p === '/ext-alive') console.error('extension active');
  if (p === '/top') return send(TOP, 'text/html');
  if (p === '/host') return send(HOST, 'text/html');
  if (p === '/next') { while (process.env.GATE && !fs.existsSync(process.env.GATE)) await sleep(100); const q = queue[cur++]; return send(JSON.stringify(q || null), 'application/json', { 'cache-control': 'no-store' }); }
  if (p === '/beacon') { let b = ''; for await (const c of req) b += c; beacons.push(JSON.parse(b)); return send('', 'text/plain'); }
  if (p === '/slow') { await sleep(1200); return send(`<script>parent.postMessage({ id: ${JSON.stringify(u.searchParams.get('id'))}, out: [] }, '*')</script>`, 'text/html', { 'cache-control': 'no-store' }); }
  if (p === '/result') {
    let b = ''; for await (const c of req) b += c;
    const r = JSON.parse(b); const h = byHash.get(r.q.hash);
    rows.push({ ...r, fault: h.hit, vendorRequests: h.log.length, importsOfFaulted: (h.imports || []).filter((x) => x === h.hit?.key).length, enc: h.enc, ver: h.ver }); h.log = []; h.imports = [];
    send('ok', 'text/plain');
    if (rows.length === queue.length) { fs.writeFileSync(out, JSON.stringify({ ua: rows[0].ua, seconds: (Date.now() - T0) / 1000, rows, beacons })); setTimeout(() => process.exit(0), 300); }
    return;
  }
  const m = p.match(/^\/b\/([^/]+)\/(.*)$/);
  if (!m) { res.writeHead(404); return res.end(); }
  const h = byHash.get(m[1]);
  const cache = { 'cache-control': 'max-age=1728000, s-maxage=1728000, stale-while-revalidate=86400, immutable' };
  if (m[2] === 'index.html') return send('<!doctype html><meta charset=utf-8>' + (process.env.SRI ? IMPORTMAP : '') + '<body><script type=module src="app.js"></script>', 'text/html', { 'cache-control': 'no-store', ...(process.env.CSP ? { 'content-security-policy': process.env.CSP } : {}) });
  if (m[2] === 'app.js') return send(app, 'text/javascript', cache);
  const key = m[2].replace('vendor/mermaid/', ''); const body = files.get(key);
  if (!body) { res.writeHead(404); return res.end(); }
  const q = h.q; const k = h.n++; h.log.push(key); if (req.headers['sec-fetch-dest'] === 'script') (h.imports ??= []).push(key); h.enc = req.headers['accept-encoding']; h.ver = req.httpVersion;
  if (q.jitter) await sleep(Math.random() * q.jitter);
  const head = { 'content-type': 'text/javascript', 'access-control-allow-origin': '*', ...cache };
  const f = q.fault;
  const target = f && !h.hit && (f.match ? key.includes(f.match) : k >= f.at0 + Math.floor((q.round * 7919) % f.span));
  if (target || (f?.sticky && h.hit?.key === key)) {
    h.hit = { key, kind: f.kind, size: body.length };
    if (f.kind.startsWith('w-')) {   // w-<gz|id>-<cl|nocl>-<字节数|half>-<rst|end>：线上字节流在第 N 字节处中断或「干净」结束
      const [, enc, cl, at, how] = f.kind.split('-'); const w = enc === 'gz' ? gz(key, body) : body; const hd = { ...head };
      if (enc === 'gz') hd['content-encoding'] = process.env.GZ === 'br' ? 'br' : 'gzip'; if (cl === 'cl') hd['content-length'] = w.length;
      res.writeHead(200, hd); const part = w.subarray(0, at === 'half' ? w.length >> 1 : +at); if (part.length) res.write(part); else res.flushHeaders?.();
      return setTimeout(() => { if (how === 'end') { if (cl === 'cl' && !res.stream) res.destroy(); else (res.stream || res).end(); } else (res.stream ? res.stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR) : res.destroy()); }, 40);
    }
    if (f.kind === '503') { res.writeHead(503); return res.end(); }
    if (f.kind === 'empty200') { res.writeHead(200, { ...head, 'content-length': 0 }); return res.end(); }
    const kill = () => (res.stream ? res.stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR) : res.destroy());
    if (f.kind === 'reset') return kill();                                              // 未发响应头就断
    if (f.kind === 'cut0') { res.writeHead(200, { ...head, 'content-length': body.length }); res.flushHeaders?.(); return setTimeout(kill, 30); } // 响应头到了，正文 0 字节
    if (f.kind === 'cutHalf') { res.writeHead(200, { ...head, 'content-length': body.length }); res.write(body.subarray(0, body.length >> 1)); return setTimeout(kill, 30); }
  }
  let bodyOut = body; if (process.env.GZ) { bodyOut = gz(key, body); head['content-encoding'] = process.env.GZ === 'br' ? 'br' : 'gzip'; }
  if (q.drip) {                                                                          // 正文分段慢发，便于中途离开
    res.writeHead(200, { ...head, 'content-length': bodyOut.length });
    const mid = bodyOut.length >> 1; res.write(bodyOut.subarray(0, mid)); await sleep(Math.random() * q.drip);
    return res.end(bodyOut.subarray(mid));
  }
  res.writeHead(200, { ...head, 'content-length': bodyOut.length }); res.end(bodyOut);
}
const gzc = new Map(); function gz(k, b) { if (!gzc.has(k)) gzc.set(k, process.env.GZ === 'br' ? zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : zlib.gzipSync(b)); return gzc.get(k); }
const dup = (l) => { const c = {}; for (const x of l) c[x] = (c[x] || 0) + 1; return Object.fromEntries(Object.entries(c).filter(([, v]) => v > 1)); };
const safe = (a, b) => handle(a, b).catch(() => { try { b.destroy(); } catch {} });
const port = +process.env.PORT;
const tls = () => ({ key: fs.readFileSync(`${HERE}/../key.pem`), cert: fs.readFileSync(`${HERE}/../cert.pem`) });
if (process.env.H2 === 'h1tls') https.createServer(tls(), safe).listen(port, () => console.log('up'));
else if (process.env.H2) http2.createSecureServer({ key: fs.readFileSync(`${HERE}/../key.pem`), cert: fs.readFileSync(`${HERE}/../cert.pem`), allowHTTP1: true }, safe).listen(port, () => console.log('up'));
else http.createServer(safe).listen(port, () => console.log('up'));
setTimeout(() => { fs.writeFileSync(out, JSON.stringify({ incomplete: true, done: rows.length, planned: queue.length, rows, beacons })); process.exit(3); }, +(process.env.LIMIT || 100) * 1000);
