import { createRequire } from 'node:module';
const require = createRequire('/Users/pengxiao/orca/workspaces/conf-app/seadragon/package.json');
const { chromium } = require('@playwright/test');
const [,, label = 'before'] = process.argv;
const out = `${process.env.HOME}/workspaces/.evidence/viewer-zoom-export`;
const browser = await chromium.launch();
const stories = {
  sequence: 'viewer-genericviewer--sequence-fullscreen-wide-tall-at-rest',
  mermaid: 'viewer-genericviewer--mermaid-fullscreen-pan-zoom',
  graph: 'viewer-forgegraphviewer--real-wide-graph-export',
};
for (const [kind, id] of Object.entries(stories)) {
  const page = await browser.newPage({ viewport: { width: 900, height: 420 }, acceptDownloads: true });
  await page.goto(`http://localhost:6006/iframe.html?id=${id}&viewMode=story`);
  await page.getByRole('button', { name: 'Export PNG' }).waitFor();
  await page.waitForTimeout(2500);
  const exportPng = async (name) => {
    await page.getByRole('button', { name: 'Export PNG' }).first().click();
    const img = page.locator('img[alt="Diagram preview"]');
    await img.waitFor();
    await page.waitForTimeout(1200);
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download image', exact: true }).click();
    const file = `${out}/${label}-${kind}-${name}.png`;
    await (await dl).saveAs(file);
    const buf = require('node:fs').readFileSync(file);
    console.log(kind, name, buf.readUInt32BE(16), 'x', buf.readUInt32BE(20));
    await page.getByRole('button', { name: 'Download image' }).waitFor({ state: 'detached' }); await page.waitForTimeout(500);
  };
  if (kind === 'graph') {
    // The story's play function opens the dialog itself; let it finish, then close.
    await page.locator('img[alt="Diagram preview"]').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Close export' }).click();
  }
  await exportPng('rest');
  const zoom = page.getByRole('button', { name: /^Zoom in/i }).first();
  for (let i = 0; i < 4 && await zoom.isEnabled(); i++) await zoom.click();
  // Drag so the pan is off-centre as well.
  await page.mouse.move(450, 250); await page.mouse.down(); await page.mouse.move(250, 130, { steps: 5 }); await page.mouse.up();
  await page.screenshot({ path: `${out}/${label}-${kind}-screen-zoomed.png` });
  await exportPng('zoomed');
  await page.screenshot({ path: `${out}/${label}-${kind}-screen-after-export.png` });
  await page.close();
}
await browser.close();
