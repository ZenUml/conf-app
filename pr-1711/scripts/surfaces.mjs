import fs from 'node:fs'; import { T, V, chromium, serve, ctx, open, structure, pool, blocked } from './lib.mjs'
const { cases } = await import(process.env.HOME + '/.cache/conf-app/core-upgrade-eval/scripts/cases.mjs')
const only = process.argv[2]?.split(',')
const list = cases.filter((c) => (!only || only.includes(c.id)))
const S = {}; for (const v of V) S[v] = await serve(v)
const browser = await chromium.launch({ headless: true, args: ['--js-flags=--max-old-space-size=1024'] }); const out = {}
const shot = async (p, sel, f) => { await p.waitForTimeout(400); await p.locator(sel).first().screenshot({ path: f }) }
await pool(6, V.flatMap((v) => list.map((k) => async () => {
  const o = ((out[k.id] ??= {})[v] = { errs: [] }); const f = (n) => `${T}/shots/${k.id}--${n}--${v}.png`; const c = await ctx(browser); const data = { type: k.type, code: k.code }; const ready = k.type === 'mermaid' ? '.mermaid-diagram svg, .diagram-viewport svg' : '.zenuml .participant'
  for (const s of ['page', 'fullscreen', 'version', 'editor']) try {
    const p = await open(c, S[v].url, s, data)
    if (s === 'version') { await p.waitForFunction(() => document.querySelector('.version-diagram img')?.naturalWidth > 0, null, { timeout: 20000 }); o.version = await p.evaluate(() => { const i = document.querySelector('.version-diagram img'); const d = new DOMParser().parseFromString(decodeURIComponent(i.src.split(',').slice(1).join(',')), 'image/svg+xml'); return { size: [i.naturalWidth, i.naturalHeight], texts: [...d.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) } }) }
    else { await p.waitForSelector(ready, { timeout: 20000 }); await p.waitForTimeout(500); o[s] = k.type === 'mermaid' ? await p.evaluate(() => { const s = [...document.querySelectorAll('svg')].find((x) => x.querySelectorAll('text').length > 1); return { vb: s?.getAttribute('viewBox'), texts: [...(s?.querySelectorAll('text') ?? [])].map((t) => t.textContent.trim()).filter(Boolean) } }) : await p.evaluate(structure) }
    await shot(p, 'body', f(s))
    if (s === 'fullscreen') { await p.getByRole('button', { name: 'Export PNG', exact: true }).click({ timeout: 8000 }); await p.waitForSelector('img[alt="Diagram preview"]', { timeout: 15000 }); await p.waitForTimeout(400); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.getByRole('button', { name: /download/i }).first().click()]); await d.saveAs(f('png')); const b = fs.readFileSync(f('png')); o.png = [b.readUInt32BE(16), b.readUInt32BE(20)] }
    o.errs.push(...p.errs); await p.close()
  } catch (e) { o.errs.push(s + ': ' + String(e).slice(0, 250)) }
  await c.close()
})))
fs.writeFileSync(`${T}/surfaces.json`, JSON.stringify(out, null, 1))
for (const [id, o] of Object.entries(out)) for (const v of V) if (o[v].errs.length) console.log(id, v, o[v].errs)
console.log('cases', list.length, 'blocked', [...blocked]); await browser.close(); process.exit(0)
