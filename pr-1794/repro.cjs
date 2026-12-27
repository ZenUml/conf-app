const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const PASTED = 'flowchart LR\n    A[Order] --> B[Ship]\n    B --> C[Done]';
const URL_ = 'http://localhost:6322/iframe.html?id=editor-diagram-workspacenewdiagram--new-diagram&viewMode=story';
const OUT = __dirname;
(async () => {
  const [engine, tag] = process.argv.slice(2);
  const b = await pw[engine].launch();
  const open = async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 850 } });
    const k = await c.newPage(); await k.setContent('<textarea></textarea>'); await k.fill('textarea', PASTED);
    await k.press('textarea', 'Control+a'); await k.press('textarea', 'Control+c'); await k.close();
    const p = await c.newPage(); await p.goto(URL_);
    await p.waitForSelector('.cm-content', { timeout: 180000 }); await p.waitForTimeout(2500);
    if (await p.locator('[data-testid="template-gallery"]').isVisible()) await p.locator('[data-testid="template-gallery-close"]').click();
    await p.waitForTimeout(500);
    return { c, p };
  };
  const st = (p) => p.evaluate(() => {
    const a = document.activeElement, s = getSelection();
    const lines = [...document.querySelectorAll('.cm-line')];
    return { lines: lines.map(l => l.textContent).join('\n'),
      focus: document.querySelector('.cm-content').contains(a) ? 'code editor' : a.tagName + ':' + (a.textContent || '').slice(0, 20),
      cursorLine: s.anchorNode ? lines.findIndex(l => l.contains(s.anchorNode)) : -1, cursorCol: s.anchorOffset,
      toast: !!document.querySelector('[data-testid="toast"]') };
  });
  for (const how of ['click', 'Enter', 'Space']) {
    const { c, p } = await open();
    const original = (await st(p)).lines;
    await p.keyboard.press('Control+v'); await p.waitForTimeout(1200);
    const btn = p.locator('[data-testid="toast-action"]');
    if (how === 'click') await btn.click(); else { await btn.focus(); await p.keyboard.press(how); }
    await p.waitForTimeout(1200);
    const after = await st(p); const example = after.lines;
    await p.screenshot({ path: `${OUT}/${tag}-${engine}-${how}-1-undone.png` });
    await p.keyboard.press('Tab'); await p.waitForTimeout(300);
    const tab = await st(p);
    await p.locator('.cm-content').focus(); 
    let again;
    { // fresh run for the second paste, without the Tab
      const o = await open(); const q = o.p;
      await q.keyboard.press('Control+v'); await q.waitForTimeout(1200);
      const bt = q.locator('[data-testid="toast-action"]');
      if (how === 'click') await bt.click(); else { await bt.focus(); await q.keyboard.press(how); }
      await q.waitForTimeout(1200);
      await q.keyboard.press('Control+v'); await q.waitForTimeout(1200);
      again = (await st(q)).lines === PASTED ? 'replaced again' : (await st(q)).lines === example ? 'nothing' : 'other';
      await q.screenshot({ path: `${OUT}/${tag}-${engine}-${how}-2-pasted.png` });
      await o.c.close();
    }
    console.log(engine, how, JSON.stringify({ focus: after.focus, cursor: [after.cursorLine, after.cursorCol], tabMovesOn: tab.focus !== 'code editor' && tab.lines === example, secondPaste: again, exactExample: example === original }));
    await c.close();
  }
  // Sequence → Mermaid move, then an edit, then Undo on the toast.
  const { c, p } = await open();
  await p.getByText('Sequence', { exact: true }).click(); await p.waitForTimeout(800);
  const box = await p.locator('.cm-line').first().boundingBox();
  await p.mouse.click(box.x + box.width - 3, box.y + box.height / 2); await p.keyboard.press('Control+End'); await p.keyboard.press('Enter');
  await p.keyboard.press('Control+v'); await p.waitForTimeout(1500);
  const moved = await st(p);
  await p.locator('.cm-content').click(); await p.keyboard.press('Control+End'); await p.keyboard.press('Enter'); await p.keyboard.type('C --> D'); await p.waitForTimeout(900);
  const edited = await st(p);
  await p.screenshot({ path: `${OUT}/${tag}-${engine}-move-edited.png` });
  console.log(engine, 'move', JSON.stringify({ moved: moved.lines === PASTED, toastAfterEdit: edited.toast }));
  if (edited.toast) {
    await p.locator('[data-testid="toast-action"]').click(); await p.waitForTimeout(1200);
    await p.getByText('Mermaid', { exact: true }).click(); await p.waitForTimeout(1200);
    const m = await st(p);
    await p.locator('.cm-content').click(); await p.keyboard.press('Control+z'); await p.waitForTimeout(800);
    console.log(engine, 'move-undo', JSON.stringify({ editKept: m.lines.includes('C --> D'), afterCtrlZKept: (await st(p)).lines.includes('C --> D') }));
  }
  await c.close();
  { const { c, p } = await open();
    await p.getByText('Sequence', { exact: true }).click(); await p.waitForTimeout(800);
    await p.locator('.cm-content').click(); await p.keyboard.press('Control+End'); await p.keyboard.press('Enter');
    await p.keyboard.press('Control+v'); await p.waitForTimeout(1500);
    await p.locator('[data-testid="toast-action"]').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(1200);
    const u = await st(p); await p.keyboard.press('Tab'); await p.waitForTimeout(300); const t = await st(p);
    console.log(engine, 'move-undo-unedited', JSON.stringify({ focus: u.focus, tabLeavesCode: t.focus !== 'code editor' && t.lines === u.lines }));
    await c.close(); }
  await b.close();
})();
