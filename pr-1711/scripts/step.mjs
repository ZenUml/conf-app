import { T, V, chromium, serve, ctx, open } from './lib.mjs'
const { bombs } = await import(process.env.HOME + '/.cache/conf-app/core-upgrade-eval/scripts/cases.mjs')
for (const v of V) { const S = await serve(v)
  for (const [id, code] of bombs.slice(1)) { const b = await chromium.launch({ headless: true, args: ['--js-flags=--max-old-space-size=512'] }); const c = await ctx(b, { viewport: { width: 1200, height: 420 } }); const p = await open(c, S.url, 'editor', { type: 'sequence', code: 'A->B: hi' }); let crashed = false; p.on('crash', () => { crashed = true })
    const doc = () => Promise.race([p.evaluate(() => [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\\n')), new Promise((f) => setTimeout(() => f(null), 5000))]).catch(() => null)
    await p.waitForSelector('.zenuml .participant'); await p.locator('.cm-content').click(); await p.keyboard.press('Meta+a'); await p.keyboard.press('Backspace'); let last = '', step = 'typing'
    const press = async (k, t) => { await Promise.race([(t ? p.keyboard.type(k) : p.keyboard.press(k)).catch(() => {}), new Promise((f) => setTimeout(f, 3000))]); await new Promise((f) => setTimeout(f, 700)); const d = crashed ? null : await doc(); if (d === null) { await new Promise((f) => setTimeout(f, 2500)); return false } last = d; return true }
    let ok = true; for (const ch of code) { if (ch === '\n') { await p.keyboard.press('Escape'); ok = await press('Enter') } else ok = await press(ch, true); if (!ok) { step = 'typing ' + JSON.stringify(ch); break } }
    if (ok) for (let i = 0; i < 2 && ok; i++) { step = 'delete auto-closed bracket'; const before = last; ok = await press('Delete'); if (ok && before === last) break }
    if (ok && id === 'newnew') { await p.waitForTimeout(1200); await p.screenshot({ path: `${T}/shots/typing-after--editor--${v}.png` }) }
    console.log(v, id.padEnd(7), crashed ? 'CRASH at: ' + step : ok ? 'alive' : 'HUNG at ' + step, '| last text', JSON.stringify(last)); await Promise.race([b.close(), new Promise((f) => setTimeout(f, 1500))]) } }
process.exit(0)
