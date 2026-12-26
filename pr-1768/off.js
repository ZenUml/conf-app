// Comments off by a browser-only override: the day-saved flag answer in the app origin.
const L = require('./lib');
const ids = require('/tmp/pc.work/ids.json'); const embed = require('/tmp/pc.work/embed.json');
(async () => {
  const context = await L.profile('/tmp/pc.work/prof1');
  await context.addInitScript((env) => {
    if (!location.href.includes(env)) return;
    const real = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      if (String(k).startsWith('zenuml.flagsOfDay:')) return JSON.stringify({ d: new Date().toISOString().slice(0, 10), f: { 'diagram-comments-enabled': false } });
      return real.call(this, k);
    };
  }, L.ENV);
  for (const [name, id] of [['embed', embed.pageId]]) {
    for (let i = 0; i < 3; i++) {
      const p = await context.newPage();
      let comments = 0;
      p.on('request', r => { if (r.frame().url().includes(L.ENV) && /footer-comments|diagram-comment|zenuml-comment/i.test(r.url())) comments++; });
      await p.goto(`${L.BASE}/wiki/spaces/WHIMET6/pages/${id}`, { waitUntil: 'commit' });
      let f;
      const end = Date.now() + 90000;
      while (Date.now() < end && !f) {
        for (const x of p.frames()) if (x.url().includes(L.ENV) && await x.getByText('createOrder').count().catch(() => 0)) f = x;
        await p.waitForTimeout(300);
      }
      if (!f) throw new Error('diagram not drawn');
      await p.waitForTimeout(12000);
      const r = await f.evaluate(() => ({
        saved: localStorage.getItem('zenuml.flagsOfDay:x') !== null,
        pins: document.querySelectorAll('[data-testid="diagram-comment-pin"]').length,
        trigger: document.querySelectorAll('[data-testid="comment-trigger"]').length,
        entry: document.querySelectorAll('[data-testid="comment-entry"]').length,
        commentTestids: [...document.querySelectorAll('[data-testid*="comment"]')].length,
        commentButton: [...document.querySelectorAll('button')].some(b => /^\s*Comment/.test(b.textContent)),
        audit: document.body.textContent.includes('audit'),
      }));
      console.log(name, i, JSON.stringify({ ...r, commentRequests: comments }));
      if (i === 2) await L.shot(f, `/tmp/pc.work/out/off-${name}.png`);
      await p.close();
    }
  }
  await context.close();
})().catch(e => { console.log(e.message.slice(0, 300)); process.exit(1); });
