#!/usr/bin/env node
// Render a corpus of Mermaid sources with one or more Mermaid builds ("arms")
// through the app's own loadMermaid + renderMermaid, in headless Chromium.
//
// An arm is a Mermaid package directory (the folder that holds dist/), e.g.
// node_modules/mermaid, or an unpacked `npm pack mermaid@<version>` with the
// app's patch applied. An optional JSON file overrides MERMAID_CONFIG for that
// arm (merged one level deep), e.g. configs/classic-look.json.
//
// Output: <out>/<label>/<id>.svg, <out>/<label>/results.json ({ id: { ok, err, ms } }),
//         <out>/<label>/config.json (the effective Mermaid config) and version.txt.
//
// usage: node scripts/mermaid-render-compare/render.mjs --corpus <json> --out <dir>
//          --arm <label>=<package dir>[,<config override json>] [--arm ...] [--width 1200]
// The corpus is a JSON array of { id, code } (also accepted: n / mermaidCode).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const corpusPath = opt('--corpus'), out = opt('--out');
const width = Number(opt('--width') || 1200);
const arms = args.flatMap((a, i) => (a === '--arm' ? [args[i + 1]] : [])).map((spec) => {
  const [label, rest] = spec.split('=');
  const [dir, config] = rest.split(',');
  return { label, dir: path.resolve(dir), config: config ? JSON.parse(fs.readFileSync(config, 'utf8')) : null };
});
if (!corpusPath || !out || !arms.length) {
  console.error('usage: render.mjs --corpus <json> --out <dir> --arm <label>=<package dir>[,<config json>] [--arm ...] [--width 1200]');
  process.exit(2);
}
const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8')).map((d) => ({ id: String(d.id ?? d.n), code: d.code ?? d.mermaidCode }));

const armDirs = new Map(arms.map((a) => [a.label, a.dir]));
const server = await createServer({
  configFile: false,
  root: path.join(here, 'harness'),
  logLevel: 'error',
  resolve: { alias: { '@': path.join(repo, 'src') } },
  server: { port: 0, fs: { allow: [repo, ...arms.map((a) => a.dir)] } },
  plugins: [{
    name: 'mermaid-arms',
    configureServer(s) {
      s.middlewares.use((req, res, next) => {
        const m = /^\/__arm\/([^/]+)\/(.+)$/.exec((req.url || '').split('?')[0]);
        if (!m || !armDirs.has(m[1])) return next();
        const file = path.join(armDirs.get(m[1]), m[2]);
        if (!file.startsWith(armDirs.get(m[1])) || !fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
        res.setHeader('Content-Type', file.endsWith('.mjs') || file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
  }],
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  for (const arm of arms) {
    const dir = path.join(out, arm.label);
    fs.mkdirSync(dir, { recursive: true });
    const results = {};
    let next = 0, wroteConfig = false;
    const worker = async () => {
      while (next < corpus.length) {
        const d = corpus[next++];
        const ctx = await browser.newContext({ viewport: { width: width + 100, height: 900 }, deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        try {
          const q = new URLSearchParams({ arm: arm.label, width: String(width) });
          if (arm.config) q.set('config', JSON.stringify(arm.config));
          await page.goto(`${base}index.html?${q}`);
          const info = await page.evaluate(() => window.__ready);
          if (!wroteConfig) {
            wroteConfig = true;
            fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(info.config, null, 1));
            let pkgVersion = null;
            try { pkgVersion = JSON.parse(fs.readFileSync(path.join(arm.dir, 'package.json'), 'utf8')).version; } catch { /* no package.json */ }
            fs.writeFileSync(path.join(dir, 'version.txt'), String(info.version ?? pkgVersion) + '\n');
          }
          const r = await Promise.race([
            page.evaluate((src) => window.__render(src), d.code),
            new Promise((res) => setTimeout(() => res({ ok: false, err: 'TIMEOUT 30s' }), 30000)),
          ]);
          if (r.ok) { fs.writeFileSync(path.join(dir, d.id + '.svg'), r.svg); delete r.svg; }
          results[d.id] = r;
        } catch (e) {
          results[d.id] = { ok: false, err: 'HARNESS ' + String(e?.message || e).slice(0, 300) };
        } finally {
          await ctx.close();
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results, null, 1));
    const ok = Object.values(results).filter((r) => r.ok).length;
    console.log(`${arm.label}: ${ok}/${corpus.length} rendered`);
  }
} finally {
  await browser.close();
  await server.close();
}
