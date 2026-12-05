import { createRequire } from 'node:module'; import os from 'node:os'; import path from 'node:path';
const { chromium } = createRequire(process.cwd() + '/package.json')('@playwright/test');
const [site, ...pages] = process.argv.slice(2);
const b = await chromium.launch(); const ctx = await b.newContext({ storageState: path.join(os.homedir(), '.agent-browser/sessions/stg-conf-app.json') });
const p = await ctx.newPage(); await p.goto(`https://${site}/wiki/`, { waitUntil: 'domcontentloaded' });
for (const pid of pages) {
  const r = await p.evaluate(async (pid) => {
    const types = ['ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence', 'ac:com.zenuml.confluence-addon-lite:zenuml-content-graph'];
    const out = [];
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now(); let n = 0; let bytes = 0; let reqs = 0;
      for (const t of types) {
        let url = `/wiki/api/v2/pages/${pid}/custom-content?type=${encodeURIComponent(t)}&body-format=raw&limit=100`;
        while (url) { reqs++; const res = await fetch(url); const txt = await res.text(); bytes += txt.length; const j = JSON.parse(txt); n += (j.results || []).length; url = j._links?.next ? j._links.next.replace(/^\/wiki/, '/wiki') : null; if (url && !url.startsWith('/wiki')) url = '/wiki' + url; }
      }
      out.push({ ms: Math.round(performance.now() - t0), n, kb: Math.round(bytes / 1024), reqs });
    }
    return out;
  }, pid);
  const ms = r.map(x => x.ms).sort((a, b) => a - b);
  console.log(`page ${pid}: contents=${r[0].n} requests=${r[0].reqs} size=${r[0].kb}KB median=${ms[2]}ms min=${ms[0]} max=${ms[4]}`);
}
await b.close();
