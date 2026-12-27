const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const fs = require('fs');
const URL_ = 'http://127.0.0.1:6331/zz-scroll-harness.html';
const BR = "window.__bridge={callBridge:async(n)=>n==='getContext'?{moduleKey:'',extension:{},environmentType:'DEVELOPMENT'}:{}};";
const [engine, out] = process.argv.slice(2);
const doc = (k) => 'flowchart TD\n' + Array.from({ length: k }, (_, i) => `    S${i}[${i % 5 ? 'Step' : 'A very long step label that must wrap onto a second visual row in the code pane '.repeat(2)}] --> S${i + 1}`).join('\n');
(async () => {
  const b = await pw[engine].launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const all = {};
  for (const [name, vp, text, extra] of [
    ['short', [1440, 850], doc(6)], ['long', [1440, 850], doc(80)], ['long-error', [1440, 850], doc(80) + '\n    ((('], ['short-window', [1440, 500], doc(80)], ['dragged', [1440, 850], doc(80), 'drag'],
    ['dragged', [1440, 850], doc(80), 'drag'],
  ]) {
    const c = await b.newContext({ viewport: { width: vp[0], height: vp[1] } });
    await c.route('**/ai-generate-title', r => r.fulfill({ status: 500, body: '' }));
    await c.addInitScript(BR);
    const p = await c.newPage(); await p.goto(URL_);
    await p.waitForSelector('.cm-content', { timeout: 180000 }); await p.waitForTimeout(1500);
    const g = p.locator('[data-testid="template-gallery-close"]'); if (await g.isVisible()) await g.dispatchEvent('click');
    await p.locator('.cm-content').focus(); await p.keyboard.press('Control+a'); await p.keyboard.insertText(text);
    await p.keyboard.press('Control+Home'); await p.waitForTimeout(2500);
    if (extra === 'drag') {
      const bb = await p.locator('#workspace-left').boundingBox();
      const g2 = await p.locator('.gutter.gutter-horizontal').last().boundingBox(); await p.mouse.move(g2.x + g2.width / 2, g2.y + 300); await p.mouse.down(); await p.mouse.move(g2.x - 300, g2.y + 300, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(800);
    }
    const m = await p.evaluate(() => {
      const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
      const content = document.querySelector('.cm-content');
      return { pane: box('.code-pane-scroll'), textWidth: Math.round(content.getBoundingClientRect().width), gutters: box('.cm-gutters')?.slice(0, 3),
        firstLineHeight: Math.round(document.querySelectorAll('.cm-line')[1].getBoundingClientRect().height), errorPanel: box('#syntax-error-box'),
        bars: [...document.querySelectorAll('.code-pane-scroll *')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.offsetWidth - e.clientWidth > 0).map(e => [e.className.slice(0, 20), e.offsetWidth - e.clientWidth]) };
    });
    await p.screenshot({ path: `${out}/layout-${engine}-${name}.png` });
    const bb = await p.locator('#workspace-left').boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + 200); await p.mouse.wheel(0, 600); await p.waitForTimeout(500);
    m.wheelScrolls = await p.evaluate(() => [...document.querySelectorAll('.code-pane-scroll, .code-pane-scroll *')].some(e => e.scrollTop > 0));
    all[name] = m; console.log(engine, name, JSON.stringify(m));
    await c.close();
  }
  fs.writeFileSync(`${out}/layout-${engine}.json`, JSON.stringify(all, null, 1));
  await b.close();
})();
