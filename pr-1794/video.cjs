const pw = require('/home/orca/orca/workspaces/conf-app/dolphin/node_modules/@playwright/test');
const fs = require('fs');
const PASTED = 'flowchart LR\n    A[Order] --> B[Ship]\n    B --> C[Done]';
(async () => {
  const b = await pw.chromium.launch();
  const c = await b.newContext({ viewport: { width: 1440, height: 850 }, recordVideo: { dir: __dirname, size: { width: 1440, height: 850 } } });
  const k = await c.newPage(); await k.setContent('<textarea></textarea>'); await k.fill('textarea', PASTED);
  await k.press('textarea', 'Control+a'); await k.press('textarea', 'Control+c'); await k.close();
  const p = await c.newPage(); await p.goto('http://localhost:6322/iframe.html?id=editor-diagram-workspacenewdiagram--new-diagram&viewMode=story');
  await p.waitForSelector('.cm-content', { timeout: 180000 }); await p.waitForTimeout(2500);
  if (await p.locator('[data-testid="template-gallery"]').isVisible()) await p.locator('[data-testid="template-gallery-close"]').click();
  await p.waitForTimeout(700);
  await p.keyboard.press('Control+v'); await p.waitForTimeout(2000);
  await p.locator('[data-testid="toast-action"]').click(); await p.waitForTimeout(2000);
  await p.keyboard.press('Control+v'); await p.waitForTimeout(2000);
  const v = p.video(); await c.close(); fs.renameSync(await v.path(), __dirname + '/after-undo-paste.webm'); await b.close();
})();
