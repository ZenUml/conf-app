import { createRequire } from 'node:module'
import fs from 'node:fs'
import zlib from 'node:zlib'
const { chromium } = createRequire(process.cwd()+'/package.json')('@playwright/test')
const URL_ = process.argv[2], DIR = '/tmp/azhu_589/shots/'
const s = JSON.parse(fs.readFileSync(process.env.HOME+'/.agent-browser/sessions/stg-conf-app.json'))
const cookies = s.cookies.map(({name,value,domain,path,expires,httpOnly,secure,sameSite})=>({name,value,domain,path,expires:expires??-1,httpOnly:!!httpOnly,secure:!!secure,sameSite:sameSite||'Lax'}))
const b = await chromium.launch()
async function ctx(draw, force = true) {
  const c = await b.newContext({ storageState: { cookies, origins: [] }, viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' })
  const log = { events: [], record: 0, forcedStatus: 0 }
  // Mixpanel stays local: every call is answered here, nothing reaches the project.
  await c.route(/https:\/\/(api-js|api)\.mixpanel\.com\//, async r => {
    const q = r.request(), h = { 'Access-Control-Allow-Origin': q.headers().origin ?? '*', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': q.headers()['access-control-request-headers'] ?? 'content-type' }
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h })
    if (new URL(q.url()).pathname.startsWith('/record')) log.record++
    else { try { let t = q.postData() ?? ''; const v = new URLSearchParams(t).get('data') ?? t; let j; try { j = JSON.parse(v) } catch { j = JSON.parse(Buffer.from(v,'base64').toString()) } for (const e of [].concat(j)) if (e.event) log.events.push({ event: e.event, ...e.properties }) } catch (e) { log.events.push({ event: 'UNPARSED ' + q.url().slice(0,60) }) } }
    return r.fulfill({ status: 200, body: '1', contentType: 'text/plain', headers: h })
  })
  if (force) await c.route('**/gateway/api/graphql**', async r => {
    let d = null; try { d = r.request().postDataJSON() } catch {}
    const call = d?.variables?.input?.payload?.call
    if (typeof call?.path !== 'string' || new URL(call.path, 'https://x.invalid').pathname !== '/api/space-status') return r.fallback()
    const res = await r.fetch(); const j = await res.json(); const body = j?.data?.invokeExtension?.response?.body?.payload?.body
    if (!body || typeof body !== 'object') return r.fulfill({ response: res })
    body.enforcement = { stage: 'watermark', effectiveAt: '2026-12-08T00:00:00Z', count: 150, limit: 100, effects: { datedBanner: true, watermark: true, blockCreate: false, requestEdit: false } }
    log.forcedStatus++; return r.fulfill({ response: res, json: j })
  })
  // Force only the draw that directly follows the day claim.
  if (draw !== null) await c.addInitScript(v => {
    let armed = false; const set = Storage.prototype.setItem, rnd = Math.random
    Storage.prototype.setItem = function (k, x) { set.call(this, k, x); if (String(k).startsWith('zenuml.licenseNoticeReplayDay')) armed = true }
    Math.random = () => { if (armed) { armed = false; return v } return rnd() }
  }, draw)
  return { c, log }
}
async function visit(c, p, shot, expectNotice = true) {
  await p.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const count = async () => { let n = 0; for (const f of p.frames()) n += await f.getByTestId('license-notice-strip').count().catch(() => 0); return n }
  const t = Date.now(); let n = 0
  while (Date.now() - t < 45000) { n = await count(); if (n >= 3) break; if (!expectNotice && Date.now() - t > 20000) break; await p.waitForTimeout(500) }
  await p.waitForTimeout(9000)
  if (shot) await p.screenshot({ path: DIR + shot, fullPage: false })
  return await count()
}
const inApp = async (p, fn) => { for (const f of p.frames()) if (await f.getByTestId('license-notice-strip').count().catch(() => 0)) return f.evaluate(fn); return 'no app frame' }
const sum = l => ({ notice: l.events.filter(e => e.event === 'license_notice_shown').map(e => ({ outcome: e.session_replay_start_call_outcome, source: e.session_replay_source, percent: e.session_replay_percent, basis: e.license_notice_basis, app_version: e.app_version })), feedback: l.events.filter(e => e.event === 'feedback_report_opened').map(e => ({ outcome: e.session_replay_start_call_outcome, source: e.session_replay_source })), viewed: l.events.filter(e => e.event === 'macro_viewed').length, totalEvents: l.events.length, record: l.record, forcedStatus: l.forcedStatus })
const reset = l => { l.events.length = 0; l.record = 0; l.forcedStatus = 0 }
const out = (k, v) => console.log(k, JSON.stringify(v))
async function A() {
  const { c, log } = await ctx(0.99); const p = await c.newPage()
  out('A draw 0.99', { strips: await visit(c, p, 'pr-lost-draw.png'), ...sum(log) })
  reset(log)
  await inApp(p, () => Object.keys(localStorage).filter(k => k.startsWith('zenuml.licenseNoticeShownToday')).forEach(k => localStorage.removeItem(k))).then(r => r && out('reset', r))
  out('B same day, second viewer record cleared', { strips: await visit(c, p), ...sum(log) })
  reset(log)
  await inApp(p, () => { for (const k of Object.keys(localStorage)) { if (k.startsWith('zenuml.licenseNoticeShownToday')) localStorage.removeItem(k); if (k.startsWith('zenuml.licenseNoticeReplayDay')) localStorage.setItem(k, '2026-01-01') } })
  out('C day record is older, draw 0.99 again', { strips: await visit(c, p), ...sum(log) })
  reset(log)
  let clicked = false
  for (const f of p.frames()) { const g = f.getByRole('button', { name: /feedback|report a problem/i }).first(); if (await g.count().catch(() => 0)) { await g.click({ timeout: 5000 }).then(() => clicked = true).catch(e => out('click', e.message.slice(0, 200))); if (clicked) break } }
  await p.waitForTimeout(12000); await p.screenshot({ path: DIR + 'pr-feedback.png' })
  out('E feedback after lost draw', { clicked, ...sum(log) }); await c.close()
}
async function W() { const { c, log } = await ctx(0.01); const p = await c.newPage(); const strips = await visit(c, p, 'pr-won-draw.png'); await p.mouse.move(600, 500); await p.waitForTimeout(15000); out('D draw 0.01', { strips, ...sum(log) }); await c.close() }
async function N() { const { c, log } = await ctx(null, false); const p = await c.newPage(); out('F no override', { strips: await visit(c, p, null, false), ...sum(log) }); await c.close() }
await Promise.all([A(), W()].map(x => x.catch(e => out('ERR', e.message.slice(0, 500)))))
await b.close()
