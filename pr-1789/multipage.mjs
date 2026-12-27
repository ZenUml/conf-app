import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
// usage: node pages.mjs <label> <repo root> <out dir>
const [, , label, repo, out] = process.argv;
const require = createRequire(`${repo}/package.json`);
const { chromium } = require('@playwright/test');
const browser = await chromium.launch();
for (const turn of ['rest', 'button', 'link']) {
  const page = await browser.newPage({ viewport: { width: 900, height: 420 }, acceptDownloads: true });
  await page.goto('http://localhost:6006/iframe.html?id=evidence-pages--pages&viewMode=story');
  await page.getByRole('button', { name: 'Export PNG' }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500);
  if (turn !== 'rest') {
    const zoom = page.getByRole('button', { name: /^Zoom in/i }).first();
    for (let i = 0; i < (turn === 'link' ? 1 : 3) && await zoom.isEnabled(); i++) await zoom.click();
    const r = await page.locator('.graph-viewer-canvas').boundingBox();
    const y = r.y + r.height / 2;
    if (turn === 'button') { await page.mouse.move(r.x + 300, y); await page.mouse.down();
    await page.mouse.move(r.x + 120, y, { steps: 8 }); await page.mouse.up(); }
  }
  if (turn === 'link') {
    await page.locator('.graph-viewer-canvas').getByText('Go to page 2').click();
  } else {
    await page.getByRole('button', { name: 'Next page' }).click();
  }
  await page.getByText('PAGE 2 LEFT').first().waitFor({ state: 'attached' }); await page.waitForTimeout(1500);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${label}-pages-${turn}-screen.png` });
  await page.getByRole('button', { name: 'Export PNG' }).first().click();
  await page.locator('img[alt="Diagram preview"]').waitFor();
  await page.waitForTimeout(1500);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download image', exact: true }).click();
  const file = `${out}/${label}-pages-${turn}.png`;
  await (await dl).saveAs(file);
  const buf = readFileSync(file);
  console.log(label, turn, buf.readUInt32BE(16), 'x', buf.readUInt32BE(20), createHash('md5').update(buf).digest('hex'));
  await page.close();
}
await browser.close();
