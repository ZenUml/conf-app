const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const O = '/home/orca/.local/state/conf-app-checks/plantuml-paste/shots-impl';
require('fs').mkdirSync(O, { recursive: true });
const [engine, renderer] = process.argv.slice(2);
const PASTE = '@startuml\nactor Customer\nCustomer -> Shop: Order\nShop --> Customer: Receipt\n@enduml';
const view = 'const el=document.querySelector(".cm-content"); const v=(el.cmTile||el.cmView).root?.view||(el.cmTile||el.cmView).view;';
(async () => {
  const b = await pw[engine].launch();
  for (const [name, how, n] of [['A','lineEnd',2],['B','lineMid',2],['C','lineStart',3],['D','below'],['E','lineEnd',1],['F','empty',2],['G','select',2]]) {
    const c = await b.newContext({ viewport: { width: 1440, height: 850 } });
    await c.route('**/ai-generate-title', r => r.fulfill({ status: 500, body: '' }));
    await c.addInitScript(`window.__bridge={callBridge:async(n)=>n==='getContext'?{moduleKey:'',extension:{},environmentType:'DEVELOPMENT'}:{}}; localStorage.plantumlRenderer='${renderer}';`);
    const k = await c.newPage(); await k.setContent('<textarea></textarea>'); await k.fill('textarea', PASTE); await k.press('textarea', 'Control+a'); await k.press('textarea', 'Control+c');
    const p = await c.newPage(); await p.goto('http://127.0.0.1:6340/zz-scroll-harness.html'); await p.waitForSelector('.cm-content', { timeout: 60000 }); await p.waitForTimeout(2000);
    if (await p.locator('[data-testid="template-gallery"]').isVisible()) await p.locator('[data-testid="template-gallery-close"]').dispatchEvent('click');
    await p.getByText('PlantUML', { exact: true }).click(); await p.waitForTimeout(1000);
    const code = () => p.evaluate(`(()=>{${view} return v.state.doc.toString()})()`);
    const example = await code();
    if (how === 'empty') await p.evaluate(`(()=>{${view} v.dispatch({changes:{from:0,to:v.state.doc.length,insert:'@startuml\\n\\n@enduml'}})})()`);
    const line = (i) => p.locator('.cm-line').nth(i - 1).boundingBox();
    if (how === 'lineEnd') { const r = await line(n); await p.mouse.click(r.x + r.width - 5, r.y + r.height / 2); }
    if (how === 'lineMid') { const r = await line(n); await p.mouse.click(r.x + 90, r.y + r.height / 2); }
    if (how === 'lineStart' || how === 'empty') { const r = await line(n); await p.mouse.click(r.x + 2, r.y + r.height / 2); }
    if (how === 'below') { const r = await line(5); await p.mouse.click(r.x + 60, r.y + 150); }
    if (how === 'select') { await p.locator('.cm-content').focus(); await p.evaluate(`(()=>{${view} const l=v.state.doc.line(${n}); v.dispatch({selection:{anchor:l.from,head:l.to}})})()`); }
    await p.bringToFront(); await p.keyboard.press('Control+v'); await p.waitForTimeout(7000);
    const after = await code();
    const sel = await p.evaluate(`(()=>{${view} const s=v.state.selection.main; return [s.empty, v.state.doc.lineAt(s.head).number, s.head===v.state.doc.line(v.state.doc.lines-1).to]})()`);
    const toast = await p.locator('[data-testid="toast"]').count() ? (await p.locator('[data-testid="toast"]').first().innerText()).replace(/\s+/g, ' ') : '';
    const svg = await p.evaluate(() => [...document.querySelectorAll('.plantuml-render svg text')].map(e => e.textContent).join('|'));
    await p.screenshot({ path: `${O}/${engine}-${renderer}-${name}.png` });
    let undone = '';
    if (toast) { await p.locator('[data-testid="toast-action"]').click(); await p.waitForTimeout(600); undone = (await code()) === example; }
    else { await p.keyboard.press('Control+z'); await p.waitForTimeout(400); undone = await code() === '@startuml\n\n@enduml'; }
    let key = '';
    if (how !== 'empty') { await p.locator('.cm-content').focus(); await p.keyboard.press('Control+a'); await p.keyboard.press('Control+v'); await p.waitForTimeout(700); await p.keyboard.type('Z'); await p.waitForTimeout(300); const t = await code(); await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); key = t === PASTE.replace('Receipt', 'ReceiptZ'); }
    console.log(engine, renderer, name, 'onlyP', after === PASTE, 'cursor', JSON.stringify(sel), 'undo', undone, 'typeAfter', key, 'toast', toast || '-', 'svg', svg);
    await c.close();
  }
  await b.close();
})();
