const pw = require('@playwright/test');
const fs = require('fs');
const OUT = '.';
const PASTED = 'flowchart LR\n    A[Order] --> B[Ship]\n    B --> C[Done]';
const PORT = { before: 6321, after: 6322 };
const STORY = '/iframe.html?id=editor-diagram-workspacenewdiagram--new-diagram&viewMode=story';
const [engine, which, only] = process.argv.slice(2);
const scenarios = ['noclick', 'click-line1-end', 'click-blank', 'edited', 'partial', 'undo-key', 'undo-toast', 'title-focused', 'tab', 'iframe-noclick'];

(async () => {
  const browser = await pw[engine].launch(engine === 'firefox' ? {} : {});
  const results = [];
  for (const sc of scenarios.filter(s => !only || only.split(',').includes(s))) {
    const video = sc === 'click-line1-end' || sc === 'noclick';
    const context = await browser.newContext({ viewport: { width: 1440, height: 850 },
      ...(video ? { recordVideo: { dir: `${OUT}/video`, size: { width: 1440, height: 850 } } } : {}) });
    // Put text on the real clipboard with a real Ctrl+C, on a separate page.
    const copy = async (text) => {
      const p = await context.newPage();
      await p.setContent('<textarea></textarea>');
      await p.fill('textarea', text);
      await p.press('textarea', 'Control+a');
      await p.press('textarea', 'Control+c');
      await p.close();
    };
    await copy(sc === 'partial' ? '    A --> B\n    B --> C' : PASTED);
    const page = await context.newPage();
    const inFrame = sc === 'iframe-noclick';
    let root = page;
    if (inFrame) {
      await page.goto(`http://127.0.0.1:6330/#${PORT[which]}`);
      root = page.frame({ url: /iframe\.html/ }) || await (await page.waitForSelector('#f')).contentFrame();
    } else await page.goto(`http://localhost:${PORT[which]}${STORY}`);
    await root.waitForSelector('.cm-content', { timeout: 180000 });
    await page.waitForTimeout(3000);
    const state = () => root.evaluate(() => {
      const a = document.activeElement;
      const toast = document.querySelector('[data-testid="toast"]');
      return {
        lines: [...document.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'),
        focus: document.querySelector('.cm-content').contains(a) ? 'code editor' : a.tagName + (a.getAttribute('placeholder') ? `[${a.getAttribute('placeholder')}]` : a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''),
        frameHasFocus: document.hasFocus(),
        toast: toast && toast.textContent,
        error: (document.querySelector('#syntax-error-box').innerText.match(/[^\n]*(error|Error)[^\n]*/) || [''])[0],
      };
    });
    const r = { engine, which, sc };
    r.galleryOpen = await root.locator('[data-testid="template-gallery"]').isVisible();
    r.focusWhileGalleryOpen = r.galleryOpen ? (await state()).focus : null;
    if (r.galleryOpen) { await root.locator('[data-testid="template-gallery-close"]').click(); await page.waitForTimeout(700); }
    r.focusAfterClose = (await state()).focus;
    const example = (await state()).lines;
    const clickLineEnd = async () => { const bb = await root.locator('.cm-line').first().boundingBox(); await page.mouse.click(bb.x + bb.width - 3, bb.y + bb.height / 2); await page.keyboard.press('End'); };
    if (sc === 'click-line1-end' || sc.startsWith('undo') || sc === 'partial') await clickLineEnd();
    if (sc === 'click-blank') { const bb = await root.locator('.cm-editor').boundingBox(); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height - 60); }
    if (sc === 'edited') { await clickLineEnd(); await page.keyboard.press('Enter'); await page.keyboard.type('%% mine'); }
    if (sc === 'title-focused') await root.locator('input[placeholder="Untitled diagram"]').click();
    if (sc === 'tab') {
      await page.keyboard.press('Tab'); await page.waitForTimeout(300);
      r.afterTab = (await state()).focus; r.docUnchangedByTab = (await state()).lines === example;
    } else {
      await page.screenshot({ path: `${OUT}/shots/${which}-${engine}-${sc}-0.png` });
      await page.keyboard.press('Control+v');
      await page.waitForTimeout(3500);
      const after = await state();
      r.pasteResult = after.lines === PASTED ? 'only the pasted diagram' : after.lines === example ? 'unchanged' : 'pasted into the example';
      r.toast = after.toast; r.error = after.error; r.focus = after.focus;
      if (sc !== 'title-focused' && r.pasteResult === 'pasted into the example') r.head = after.lines.split('\n').slice(0, 2).join(' / ');
      await page.screenshot({ path: `${OUT}/shots/${which}-${engine}-${sc}-1.png` });
      if (sc === 'undo-key') { await page.keyboard.press('Control+z'); await page.waitForTimeout(2000); r.afterUndoIsExample = (await state()).lines === example; }
      if (sc === 'undo-toast') {
        const b = root.locator('[data-testid="toast-action"]');
        if (await b.count()) { await b.click(); await page.waitForTimeout(2000); r.afterUndoIsExample = (await state()).lines === example; }
      }
      if (sc.startsWith('undo')) await page.screenshot({ path: `${OUT}/shots/${which}-${engine}-${sc}-2.png` });
    }
    results.push(r); console.log(JSON.stringify(r));
    const v = page.video();
    await context.close();
    if (video && v) fs.renameSync(await v.path(), `${OUT}/video/${which}-${engine}-${sc}.webm`);
  }
  fs.writeFileSync(`${OUT}/results-${which}-${engine}.json`, JSON.stringify(results, null, 1));
  await browser.close();
})();
