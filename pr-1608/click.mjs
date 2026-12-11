// 10 fresh loads: click Edit as soon as it exists in the viewer header, check the editor opens.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const require = createRequire("/Users/pengxiao/orca/workspaces/conf-app/porgy/package.json");
const { chromium } = require("@playwright/test");
const [, , url, outDir, loads = "10"] = process.argv;
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const res = [];
for (let i = 1; i <= Number(loads); i++) {
  const ctx = await browser.newContext({ storageState: "<playwright storageState of the test user>", viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  let edit = null;
  while (!edit && Date.now() - t0 < 60000) {
    for (const f of page.frames()) { if (!/atlassian-dev\.net/.test(f.url())) continue; const l = f.locator(".viewer-edge-top .viewer-act-edit"); if (await l.count().catch(() => 0)) { edit = l; break; } }
    if (!edit) await page.waitForTimeout(25);
  }
  if (!edit) throw new Error("no Edit in 60 s");
  const tFound = Date.now() - t0;
  const info = await edit.evaluate((e) => { const r = e.getBoundingClientRect(); const f = e.closest(".viewer-frame"); return { x: Math.round(r.left), stage: f?.dataset.stage, spill: f?.dataset.spill ?? null, W: document.documentElement.clientWidth }; });
  await page.screenshot({ path: `${outDir}/load-${i}-before-click.png` });
  await edit.click({ timeout: 5000 });
  const tClick = Date.now() - t0;
  // The editor opens in a Forge modal: a new dialog on the host page.
  let opened = false;
  try { await page.locator('[role="dialog"] iframe, [data-testid*="modal"] iframe').first().waitFor({ state: "visible", timeout: 30000 }); opened = true; } catch {}
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${outDir}/load-${i}-after-click.png` });
  res.push({ load: i, tFound, tClick, ...info, editorOpened: opened });
  console.log(JSON.stringify(res.at(-1)));
  await ctx.close();
}
writeFileSync(`${outDir}/clicks.json`, JSON.stringify(res, null, 1));
await browser.close();
