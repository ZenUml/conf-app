const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const LONG = 'flowchart TD\n' + Array.from({ length: 60 }, (_, i) => `    S${i}[Step ${i}] --> S${i + 1}[Step ${i + 1}]`).join('\n');
const URL_ = 'http://localhost:6322/iframe.html?id=editor-diagram-workspacenewdiagram--new-diagram&viewMode=story';
const [engine, tag, out] = process.argv.slice(2);
(async () => {
  const b = await pw[engine].launch();
  const c = await b.newContext({ viewport: { width: 1440, height: 850 } });
  const k = await c.newPage(); await k.setContent('<textarea></textarea>'); await k.fill('textarea', LONG);
  await k.press('textarea', 'Control+a'); await k.press('textarea', 'Control+c'); await k.close();
  const p = await c.newPage(); await p.goto(URL_);
  await p.waitForSelector('.cm-content', { timeout: 180000 }); await p.waitForTimeout(2500);
  if (await p.locator('[data-testid="template-gallery"]').isVisible()) await p.locator('[data-testid="template-gallery-close"]').click();
  const tab = async (n) => { await p.getByText(n, { exact: true }).click(); await p.waitForTimeout(900); };
  const cursor = () => p.evaluate(() => {
    const s = getSelection(), el = document.activeElement;
    const line = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('.cm-line');
    const r = line && line.getBoundingClientRect();
    return { focus: document.querySelector('.cm-content').contains(el), line: line && line.textContent.trim(),
      visible: !!r && r.top >= 0 && r.bottom <= innerHeight, toast: !!document.querySelector('[data-testid="toast"]') };
  });
  await tab('Sequence');
  await p.locator('.cm-content').click(); await p.keyboard.press('Control+End'); await p.keyboard.press('Enter');
  await p.keyboard.press('Control+v'); await p.waitForTimeout(1500);
  console.log(engine, 'moved', JSON.stringify(await cursor()));
  await p.screenshot({ path: `${out}/${tag}-${engine}-moved.png` });
  await p.keyboard.type('; S60 --> S61'); await p.waitForTimeout(3000);
  console.log(engine, 'syntax-error', await p.getByText('Syntax error').count());
  const lines = async () => p.evaluate(() => [...document.querySelectorAll('.cm-line')].map(l => l.textContent));
  const l = await lines();
  console.log(engine, 'typed', JSON.stringify({ last: l[l.length - 1], brokeFirstLine: l[0] !== undefined && /S61/.test(l[0]), ...(await cursor()) }));
  await p.screenshot({ path: `${out}/${tag}-${engine}-typed.png` });
  // A tab switch by hand keeps the cursor where the user left it.
  await tab('Sequence'); await tab('Mermaid'); await p.locator('.cm-content').focus(); await p.waitForTimeout(400);
  console.log(engine, 'switched-back', JSON.stringify(await cursor()));
  await b.close();
})();
