// Real key presses into the editor, one character at a time, then a repair. Each run has its own 512 MB-heap browser, one at a time.
import { T, V, chromium, serve, ctx, open } from './lib.mjs'
const { bombs } = await import(process.env.HOME + '/.cache/conf-app/core-upgrade-eval/scripts/cases.mjs')
for (const v of V) { const S = await serve(v)
  for (const [id, code] of bombs) { const b = await chromium.launch({ headless: true, args: ['--js-flags=--max-old-space-size=512'] }); const c = await ctx(b); let typed = '', r
    const p = await open(c, S.url, 'editor', { type: 'sequence', code: 'A->B: hi' }); const crash = new Promise((f) => p.on('crash', () => f('TAB CRASH')))
    const run = (async () => { await p.waitForSelector('.zenuml .participant'); await p.locator('.cm-content').click(); await p.keyboard.press('Meta+a'); await p.keyboard.press('Backspace')
      for (const ch of code) { if (ch === '\n') { await p.keyboard.press('Escape'); await p.keyboard.press('Enter') } else await p.keyboard.type(ch); typed += ch; await p.waitForTimeout(350); await p.evaluate(() => 1) }
      await p.keyboard.press('Delete'); await p.keyboard.press('Delete'); await p.waitForTimeout(1500)
      const st = await p.evaluate(() => ({ doc: [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n'), lint: document.querySelectorAll('.cm-lintRange-error').length, box: [...document.querySelectorAll('[class*=error i],[data-testid*=error i]')].map((e) => e.textContent.trim()).filter(Boolean)[0]?.slice(0, 90) }))
      if (id === 'newnew') await p.screenshot({ path: `${T}/shots/typing--editor--${v}.png` })
      await p.keyboard.press('Escape'); await p.keyboard.press('Meta+a'); await p.keyboard.press('Backspace'); await p.keyboard.type('Client->Server: ok'); await p.waitForTimeout(1500)
      st.afterRepair = await p.evaluate(() => [...new Set([...document.querySelectorAll('.zenuml [data-participant-id]')].map((e) => e.getAttribute('data-participant-id')))].join()); return JSON.stringify(st) })().catch((e) => 'ERR ' + String(e).slice(0, 120))
    r = await Promise.race([crash, run, new Promise((f) => setTimeout(() => f('NO RESPONSE 25s'), 25000))]); console.log(v, id, 'typed', JSON.stringify(typed), '=>', r, p.errs)
    await Promise.race([b.close(), new Promise((f) => setTimeout(f, 3000))]) } }
process.exit(0)
