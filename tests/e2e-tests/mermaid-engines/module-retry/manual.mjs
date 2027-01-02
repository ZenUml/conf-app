// The same cases for a real browser (Safari, Chrome, Firefox). From the repo root:
//   node tests/e2e-tests/mermaid-engines/module-retry/manual.mjs
// Open each printed URL once; the page loads itself twice
// and shows PASS or FAIL. MODULE_RETRY_ROOT=<other checkout> measures that tree.
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The e2e package is CommonJS, so plain Node cannot import server.ts; Vite can.
const vite = await createServer({ configFile: false, logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } });
const { serveModuleRetry } = await vite.ssrLoadModule(fileURLToPath(new URL('./server.ts', import.meta.url)));

const STATIC = { victim: 'chunk-VHEAKMU3.mjs', bytes: 923 };
const LAZY = { victim: 'chunk-H3Y7VZGV.mjs', bytes: 15735 };
const CASES = [
  ['normal', {}, true],
  ['static chunk cached cut off', STATIC, true],
  ['lazy chunk cached cut off', LAZY, true],
  ['static chunk 503 once', { ...STATIC, fail: '503' }, true],
  ['lazy chunk 503 once', { ...LAZY, fail: '503' }, true],
  ['static chunk always cut off', { ...STATIC, cut: 'always' }, false],
  ['lazy chunk always cut off', { ...LAZY, cut: 'always' }, false],
];

const script = (name, shouldDraw) => `
const load = Number(new URLSearchParams(location.search).get('load') || 1);
while (!window.draw) await new Promise((r) => setTimeout(r, 20));
const results = [await window.draw(), await window.draw()];
const ok = results.every((r) => (r === 'drawn') === ${shouldDraw});
const seen = JSON.parse(sessionStorage.getItem('seen') || '[]').concat({ load, ok, results });
sessionStorage.setItem('seen', JSON.stringify(seen));
if (load === 1) location.search = 'load=2';
else {
  const pass = seen.every((s) => s.ok);
  document.body.innerText = (pass ? 'PASS ' : 'FAIL ') + ${JSON.stringify(name)} + '\\n' + JSON.stringify(seen, null, 2) + '\\n' + navigator.userAgent;
  await fetch('/report', { method: 'POST', body: JSON.stringify({ pass, seen }) });
}`;

for (const [name, options, shouldDraw] of CASES) {
  const app = await serveModuleRetry({ ...options, script: script(name, shouldDraw), root: process.env.MODULE_RETRY_ROOT ?? process.cwd() });
  console.log(`${name}: ${app.origin}/`);
  const report = setInterval(() => {
    if (!app.reports.length) return;
    const [{ pass }] = app.reports.splice(0);
    const victim = options.victim ? `, ${options.victim} requested ${app.victimRequests()} time(s)` : '';
    const second = [...app.requests.keys()].filter((k) => k.startsWith('retry/')).length;
    console.log(`  ${pass ? 'PASS' : 'FAIL'} ${name}${victim}, second-copy files ${second}`);
    clearInterval(report);
  }, 500);
}
console.log('Ctrl+C to stop.');
