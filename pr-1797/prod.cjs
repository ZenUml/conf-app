const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const fs = require('fs');
const URL_ = process.env.URL_ || 'http://127.0.0.1:6331/zz-scroll-harness.html';
const H = +(process.env.H || 850);
const n = (k, f) => Array.from({ length: k }, (_, i) => f(i)).join('\n');
const DOCS = {
  Mermaid: 'flowchart TD\n' + n(80, i => `    S${i} --> S${i + 1}`),
  Sequence: n(81, i => `A.step${i}()`),
  PlantUML: '@startuml\n' + n(79, i => `A -> B: step ${i}`) + '\n@enduml',
};
const [engine, out] = process.argv.slice(2);
(async () => {
  const b = await pw[engine].launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const results = {};
  for (const [lang, doc] of Object.entries(DOCS)) {
    const c = await b.newContext({ viewport: { width: 1440, height: H } });
    await c.route('**/ai-generate-title', r => r.fulfill({ status: 500, body: '' }));
    const k = await c.newPage(); await k.setContent('<textarea></textarea>');
    const clip = async (t) => { await k.fill('textarea', t); await k.press('textarea', 'Control+a'); await k.press('textarea', 'Control+c'); };
    await c.addInitScript("window.__bridge={callBridge:async(n)=>n==='getContext'?{moduleKey:'',extension:{},environmentType:'DEVELOPMENT'}:{}};");
    const p = await c.newPage(); await p.goto(URL_);
    await p.waitForSelector('.cm-content', { timeout: 20000 }); await p.waitForTimeout(2000);
    if (await p.locator('[data-testid="template-gallery"]').isVisible()) await p.locator('[data-testid="template-gallery-close"]').dispatchEvent('click');
    await p.getByText(lang, { exact: true }).click(); await p.waitForTimeout(800);
    const settle = () => p.waitForTimeout(350);
    const visible = () => p.evaluate(() => {
      const el = document.querySelector('.cm-content'); const view = (el.cmTile || el.cmView).root?.view || (el.cmTile || el.cmView).view;
      const r = view.coordsAtPos(view.state.selection.main.head);
      if (!r) return false;
      const hit = document.elementFromPoint(r.left + 1, (r.top + r.bottom) / 2);
      return !!hit && !!hit.closest('.cm-editor') && r.bottom <= innerHeight + 1;
    });
    const scrollAll = (to) => p.evaluate((to) => {
      for (const e of document.querySelectorAll('.code-pane-scroll, .code-pane-scroll *'))
        if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = to === 'end' ? 1e7 : 0;
    }, to).then(settle);
    const key = async (x, times = 1) => { for (let i = 0; i < times; i++) await p.keyboard.press(x); await settle(); };
    const paste = async (t) => { await clip(t); await p.bringToFront(); await p.keyboard.press('Control+v'); await p.waitForTimeout(700); };
    const reset = async () => { await p.locator('.cm-content').focus(); await key('Control+a'); await paste(doc); };
    const r = {};
    await reset(); r['paste long doc'] = await visible();
    await reset(); await key('Control+End'); await scrollAll('end'); await key('Enter', 4); r['Enter at end'] = await visible();
    await reset(); await key('Control+End'); await scrollAll('end'); await key('Enter', 4); await p.keyboard.type('%% x', { delay: 40 }); await settle(); r['Enter then type'] = await visible();
    // the coordinator's case: a big paste at the end of the untouched text
    await p.locator('.cm-content').focus(); await key('Control+a'); await paste('A.first()'); await key('Control+End'); await key('Enter'); await scrollAll('start'); await paste(doc); r['big paste after first line'] = await visible();
    await reset(); await key('Control+Home'); await scrollAll('start'); await key('ArrowDown', 60); r['ArrowDown from top'] = await visible();
    await reset(); await key('Control+End'); await scrollAll('end'); await paste('\n' + n(12, i => `%% more ${i}`)); r['paste lines at end'] = await visible();
    await reset(); await key('Control+Home'); await scrollAll('start'); await p.keyboard.type('x'); await p.waitForTimeout(700); await scrollAll('end'); await key('Control+z'); r['Ctrl+Z back to top edit'] = await visible();
    await reset(); await scrollAll('start'); await key('Control+End'); r['jump Ctrl+End'] = await visible();
    await reset(); await scrollAll('end'); await key('Control+Home'); r['jump Ctrl+Home'] = await visible();
    await reset(); await key('Control+End'); await scrollAll('end'); await key('ArrowUp', 60); r['ArrowUp from end'] = await visible();
    results[lang] = r;
    await reset(); await key('Control+End'); await scrollAll('end'); await key('Enter', 4);
    await p.screenshot({ path: `${out}/${engine}-${H}-${lang}-enter-at-end.png` });
    await c.close();
  }
  fs.writeFileSync(`${out}/results-${engine}-${H}.json`, JSON.stringify(results, null, 1));
  console.log(engine, H, JSON.stringify(results));
  await b.close();
})();
