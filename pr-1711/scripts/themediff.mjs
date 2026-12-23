import { V, chromium, serve, ctx, open, structure, pool } from './lib.mjs'
const { cases } = await import(process.env.HOME + '/.cache/conf-app/core-upgrade-eval/scripts/cases.mjs'); const F = cases.find((c) => c.id === 'fragments').code
const b = await chromium.launch({ headless: true }); const S = {}; for (const v of V) S[v] = await serve(v)
const css = () => [...document.querySelectorAll('.zenuml *')].map((e) => { const s = getComputedStyle(e); return e.tagName + ' ' + [s.color, s.backgroundColor, s.borderColor, s.stroke, s.fill].join('|') }).sort()
const jobs = []; const R = {}
for (const [n, code] of [['fragments', F], ['fragments+create', F + '\nA.run() {\n  validate()\n  new Order()\n}']]) for (const t of ['theme-default', 'theme-dark', 'theme-neon']) for (const v of V) jobs.push(async () => { const c = await ctx(b); const p = await open(c, S[v].url, 'page', { type: 'sequence', code }, t); await p.waitForSelector('.zenuml .participant'); await p.waitForTimeout(700); (R[n + ' ' + t] ??= {})[v] = [await p.evaluate(structure), await p.evaluate(css)]; await c.close() })
await pool(4, jobs)
const count = (a) => a.reduce((m, x) => (m[x] = (m[x] ?? 0) + 1, m), {})
for (const [k, o] of Object.entries(R)) { const [A, B] = V.map((v) => o[v]); console.log(k, 'structure', JSON.stringify(A[0]) === JSON.stringify(B[0])); if (JSON.stringify(A[0]) !== JSON.stringify(B[0])) for (const q of ['participants', 'messages']) A[0][q].forEach((x, i) => { if (JSON.stringify(x) !== JSON.stringify(B[0][q][i])) console.log('   ', JSON.stringify(x), '->', JSON.stringify(B[0][q][i])) })
  const x = count(A[1]), y = count(B[1]); for (const z of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[z] !== y[z]) console.log('   css', z.slice(0, 170), x[z] ?? 0, '->', y[z] ?? 0) }
await b.close(); process.exit(0)
