// Crawl a deployed build from its HTML entries and list library versions found in each JS file.
const base = process.argv[2]; const seen = new Set(); const files = new Map(); let bad = 0
const queue = ['/index.html', '/prefetch-manifest.json', '/mcp-app/view.html', '/forge-swagger-ui.html', '/'].map(p => new URL(p, base).href)
const get = async u => { for (let i = 0; i < 3; i++) try { const r = await fetch(u); if (r.ok) return { t: await r.text(), h: r.headers.get('content-type') || '' }; if (r.status === 404) return null } catch {} bad++; return null }
async function visit(u) {
  const r = await get(u); if (!r) return
  const isJs = /\.m?js($|\?)/.test(u)
  if (isJs && /html/.test(r.h)) return
  if (isJs) files.set(u.replace(base, ''), r.t)
  for (const m of r.t.matchAll(/["'`(=]((?:\.{0,2}\/)?(?:[\w@.-]+\/)*[\w@.-]+\.m?js)["'`)\s>]/g)) {
    for (const b of [u, base + '/']) { let n; try { n = new URL(m[1], b) } catch { continue }
      if (n.origin === new URL(base).origin && /assets|vendor|mcp-app/.test(n.pathname) && !seen.has(n.href)) { seen.add(n.href); queue.push(n.href) } }
  }
}
for (const q of queue) seen.add(q)
while (queue.length) await Promise.all(queue.splice(0, 24).map(visit))
const out = {}
const add = (k, f) => ((out[k] ??= []).push(f))
for (const [f, t] of files) {
  for (const m of t.matchAll(/@license DOMPurify (\d[\d.]+)/g)) add('DOMPurify licence ' + m[1], f)
  if (/removeAllHooks|isValidAttribute/.test(t)) for (const m of t.matchAll(/\.version\s*=\s*["'`]([23]\.\d+\.\d+)["'`]/g)) add('DOMPurify version ' + m[1], f)
  if (/@@__IMMUTABLE_ITERABLE__@@/.test(t)) add('immutable 3.x ' + (/Invalid List size/.test(t) ? 'has the 3.8.4 size check' : 'without the 3.8.4 size check (older)'), f)
  for (const v of ['5.32.1', '5.32.8']) if (t.includes(`"${v}"`)) add('string ' + v, f)
}
console.log('js files', files.size, 'failed', bad); for (const k of Object.keys(out).sort()) console.log(k, '\n   ', [...new Set(out[k])].join('\n    '))
const idx = await get(base + '/index.html'); console.log((idx?.t.match(/[0-9a-f]{9,40}/g) || []).slice(0, 3))
