// usage: node loads.js <profileDir> <label> <count> [delayMs]
const L = require('./lib'); const fs = require('fs'); const { pageId, ccId } = require('/tmp/pc.work/ids.json');
const [dir, label, count, delay = '0', seedFile] = process.argv.slice(2);
const target = process.env.PAGE || pageId;
(async () => {
  const context = await L.profile(dir, seedFile && fs.readFileSync(seedFile, 'utf8'));
  try {
    if (+delay) await context.route(u => u.href.includes(`/custom-content/${ccId}`), async (route) => { await new Promise(r => setTimeout(r, +delay)); await route.continue(); });
    for (let i = 0; i < +count; i++) {
      const p = await context.newPage();
      // The content fetch, seen from outside the page: any frame of this tab.
      let answered = 0;
      p.on('response', r => { if (!answered && r.request().method() === 'GET' && r.url().includes('/custom-content/' + ccId)) answered = Date.now(); });
      const start = Date.now();
      await p.goto(`${L.BASE}/wiki/spaces/WHIMET6/pages/${target}`, { waitUntil: 'commit' });
      let row = { label, error: null };
      try {
        const f = await L.macroFrame(p, '[data-testid="diagram-comment-pin"]', 120000);
        while (!answered && Date.now() - start < 120000) await p.waitForTimeout(200);
        await p.waitForTimeout(5000);
        const r = await f.evaluate(() => ({ ...window.__rec, final: [...document.querySelectorAll('[data-testid="diagram-comment-pin"]')].map(e => e.classList.contains('dc-pin--stale') ? 'amber' : 'current').join(',') }));
        const drawn = r.timeline.find(t => t[2] !== '-');
        row = { label, cachedVersion: r.cached ? r.cached.version : 'no entry', drawnBeforeFetch: !!(drawn && answered && drawn[0] < answered), firstShown: drawn && drawn[2],
          fetchMs: answered ? answered - start : null, pins: r.timeline.filter(t => t[1] !== 'none').map(t => [t[0] - start, t[1], t[2]]), final: r.final };
      } catch (e) { row.error = e.message.slice(0, 150); }
      fs.appendFileSync('/tmp/pc.work/loads.jsonl', JSON.stringify(row) + '\n');
      console.log(JSON.stringify(row));
      await p.close();
    }
  } finally { await context.close(); }
})().catch(e => { console.log(e.message.slice(0, 400)); process.exit(1); });
