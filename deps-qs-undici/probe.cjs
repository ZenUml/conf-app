// Resolve each package from its real parent, then use it for real.
const { createRequire } = require('module');
const fs = require('fs'), path = require('path');
const root = process.argv[2];
const from = (parent) => createRequire(fs.realpathSync(parent) + '/package.json');
const version = (req, name) => { let d = path.dirname(req.resolve(name)); while (!fs.existsSync(d + '/package.json') || require(d + '/package.json').name !== name) d = path.dirname(d); return require(d + '/package.json').version; };
(async () => {
  const wrangler = from(root + '/node_modules/wrangler');
  const mf = from(path.dirname(wrangler.resolve('miniflare/package.json')));
  const { Miniflare, Response } = wrangler('miniflare');
  console.log('miniflare runs on undici', version(mf, 'undici'));
  const m = new Miniflare({ modules: true, compatibilityDate: '2024-11-11', kvNamespaces: ['KV'], d1Databases: ['DB'],
    outboundService: (r) => new Response('outbound ok ' + new URL(r.url).pathname),
    script: `export default { async fetch(req, env) {
      const u = new URL(req.url);
      if (u.pathname === '/ws') { const [c, s] = Object.values(new WebSocketPair()); s.accept(); s.addEventListener('message', e => s.send('echo ' + e.data)); return new Response(null, { status: 101, webSocket: c }); }
      if (u.pathname === '/out') return fetch('https://example.invalid/hello');
      await env.KV.put('k', await req.text()); await env.DB.exec('CREATE TABLE IF NOT EXISTS t (v TEXT)');
      await env.DB.prepare('INSERT INTO t VALUES (?)').bind(await env.KV.get('k')).run();
      return Response.json(await env.DB.prepare('SELECT v FROM t').all().then(r => r.results), { headers: { 'content-encoding': 'gzip' } });
    } }` });
  console.log('KV+D1 (gzip response):', await (await m.dispatchFetch('http://x/', { method: 'POST', body: 'stored' })).text());
  console.log('outbound service:', await (await m.dispatchFetch('http://x/out')).text());
  const ws = (await m.dispatchFetch('http://x/ws', { headers: { Upgrade: 'websocket' } })).webSocket;
  ws.accept();
  console.log('websocket:', await new Promise((ok) => { ws.addEventListener('message', (e) => ok(e.data)); ws.send('hi'); }));
  ws.close(); await m.dispose();

  const cli = from(root + '/node_modules/@forge/cli');
  const tunnelDir = path.dirname(path.dirname(cli.resolve('@forge/tunnel')));
  const express = from(tunnelDir)('express'), ex = from(path.dirname(from(tunnelDir).resolve('express')));
  console.log('@forge/tunnel express', version(from(tunnelDir), 'express'), 'qs', version(ex, 'qs'));
  const app = express(); app.use(express.urlencoded({ extended: true }));
  app.all('/', (req, res) => res.json({ query: req.query, body: req.body }));
  const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const u = 'http://127.0.0.1:' + srv.address().port + '/';
  const { fetch, FormData } = cli('undici');
  console.log('@forge/cli undici', version(cli, 'undici'));
  const r = await fetch(u + '?a[0]=1&a[1]=2&b[c]=d', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'x[y]=z' });
  console.log('express round trip:', r.status, await r.text());
  srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
