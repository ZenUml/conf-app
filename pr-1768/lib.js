const { chromium } = require('/tmp/pc.work/pw/node_modules/playwright');
process.env.PLAYWRIGHT_BROWSERS_PATH = '/tmp/pc.work/browsers';
const BASE = 'https://whimet6.atlassian.net';
const STATE = '/home/orca/.config/conf-app-test/whimet6-state.json';
exports.BASE = BASE;
exports.open = async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState: STATE, viewport: { width: 1400, height: 1000 } });
  return { browser, context };
};
exports.api = async (context, method, path, body) => {
  const res = await context.request.fetch(BASE + '/wiki' + path, {
    method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
    ...(body ? { data: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok()) throw new Error(`HTTP ${res.status()} ${method} ${path} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
};
exports.ENV = 'd603538f-27ba-43da-9ce6-bbf64333ca6d';
exports.macroFrame = async (page, sel = '[data-testid="comment-trigger"]', ms = 90000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const f of page.frames()) {
      if (!f.url().includes(exports.ENV)) continue;
      if (await f.locator(sel).count().catch(() => 0)) return f;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('macro frame not found for ' + sel);
};
exports.testids = (frame) => frame.evaluate(() => [...document.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid') + (e.offsetParent ? '' : '(hidden)')));
exports.shot = async (frame, path) => { const el = await frame.frameElement(); await el.scrollIntoViewIfNeeded(); await el.screenshot({ path }); };
exports.pins = (frame) => frame.evaluate(() => [...document.querySelectorAll('[data-testid="diagram-comment-pin"]')].map(e => e.classList.contains('dc-pin--stale') ? 'amber' : 'current'));
// A persistent profile: its content cache survives from script to script.
exports.profile = async (dir, seed) => {
  const context = await chromium.launchPersistentContext(dir, { headless: true, viewport: { width: 1400, height: 1000 } });
  await context.addCookies(require(STATE).cookies);
  const { ccId } = require('/tmp/pc.work/ids.json');
  // Forced loads only: put an older cache entry back before the app reads it.
  if (seed) await context.addInitScript(([ccId, env, entry]) => {
    if (location.href.includes(env)) localStorage.setItem('zenuml:ccache:' + ccId, entry);
  }, [ccId, exports.ENV, seed]);
  // Runs before the app in every frame: what the cache held when the document
  // started, and every state a pin was drawn in.
  await context.addInitScript(([ccId, env]) => {
    if (!location.href.includes(env)) return;
    let cached = null;
    try { const v = JSON.parse(localStorage.getItem('zenuml:ccache:' + ccId)); cached = v ? { version: v.attribution?.version ?? null } : null; } catch {}
    const t0 = performance.now();
    window.__rec = { cached, timeline: [] };
    let last = '';
    const look = () => {
      const s = [...document.querySelectorAll('[data-testid="diagram-comment-pin"]')].map(e => e.classList.contains('dc-pin--stale') ? 'amber' : 'current').join(',') || 'none';
      const text = document.body ? document.body.textContent : '';
      const shown = (text.match(/audit/g) || []).length > 1 && !text.includes('notify') ? 'v4' : text.includes('audit') ? 'v3' : text.includes('cancelOrder') ? 'v2' : text.includes('createOrder') ? 'v1' : '-';
      if (s + shown !== last) { last = s + shown; window.__rec.timeline.push([Date.now(), s, shown]); }
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  }, [ccId, exports.ENV]);
  return context;
};
