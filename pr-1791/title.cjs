const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const fs = require('fs');
const OUT = __dirname;
const PASTED = 'flowchart LR\n    A[Order] --> B[Ship]\n    B --> C[Done]';
const URL_ = 'http://localhost:6322/iframe.html?id=editor-diagram-workspacenewdiagram--new-diagram&viewMode=story';
const engine = process.argv[2];
(async () => {
  const browser = await pw[engine].launch();
  const results = [];
  for (const sc of ['title', 'at-once', 'undo-toast', 'undo-key', 'typed-title', 'edit-after']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 850 } });
    const copier = await context.newPage();
    await copier.setContent('<textarea></textarea>');
    await copier.fill('textarea', PASTED);
    await copier.press('textarea', 'Control+a'); await copier.press('textarea', 'Control+c'); await copier.close();
    const page = await context.newPage();
    await page.goto(URL_);
    await page.waitForSelector('.cm-content', { timeout: 180000 });
    await page.waitForTimeout(700);
    if (await page.locator('[data-testid="template-gallery"]').isVisible()) await page.locator('[data-testid="template-gallery-close"]').click();
    const input = page.locator('input[placeholder="Untitled diagram"]');
    const toast = page.locator('[data-testid="toast"]');
    const code = () => page.evaluate(() => [...document.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'));
    const example = await code();
    const r = { engine, sc };
    const shot = (n) => page.screenshot({ path: `${OUT}/shots/final-${engine}-${sc}-${n}.png` });
    if (sc === 'typed-title') { await input.fill('My release flow'); await input.press('Tab'); await page.locator('.cm-content').focus(); }
    else if (sc !== 'at-once') await page.waitForTimeout(8000);
    r.titleBeforePaste = await input.inputValue();
    await shot(0);
    const box = await page.locator('.cm-line').first().boundingBox();
    await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(400);
    r.titleRightAfterPaste = await input.inputValue();
    r.pasted = (await code()) === PASTED;
    if (sc === 'title' || sc === 'at-once') await shot('1-just-pasted');
    if (sc === 'edit-after') {
      r.toastBeforeEdit = await toast.count();
      await page.keyboard.press('End'); await page.keyboard.type('x');
      await page.waitForTimeout(700);
      r.toastAfterEdit = await toast.count();
      await shot(1);
    } else if (sc === 'undo-toast' || sc === 'undo-key') {
      await page.waitForTimeout(sc === 'undo-toast' ? 4500 : 6000);
      r.titleBeforeUndo = await input.inputValue();
      if (sc === 'undo-toast') await page.locator('[data-testid="toast-action"]').click();
      else await page.keyboard.press('Control+z');
      await page.waitForTimeout(3500);
      r.exampleBack = (await code()) === example;
      r.titleAfterUndo = await input.inputValue();
      await shot(1);
    } else {
      await page.waitForTimeout(6000);
      r.titleLater = await input.inputValue();
      await shot(1);
    }
    results.push(r); console.log(JSON.stringify(r));
    await context.close();
  }
  fs.writeFileSync(`${OUT}/results-title-${engine}.json`, JSON.stringify(results, null, 1));
  await browser.close();
})();
