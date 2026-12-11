// Headless recorder for the live viewer header in Forge macro iframes (PR #1608 preview).
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
const require = createRequire("/Users/pengxiao/orca/workspaces/conf-app/porgy/package.json");
const { chromium } = require("@playwright/test");
const [, , url, outDir, loads = "1", vw = "1440", mode = "record"] = process.argv;
mkdirSync(outDir, { recursive: true });
const recorder = () => {
  if (!/atlassian-dev\.net/.test(location.host)) return;
  const w = window; w.__rows = []; let start = -1;
  const ch = new MessageChannel(); ch.port1.onmessage = () => read();
  const tick = () => { ch.port2.postMessage(0); if (start < 0 || performance.now() - start < 6000) requestAnimationFrame(tick); };
  const read = () => {
    const frame = document.querySelector(".viewer-frame"); const edge = frame?.querySelector(".viewer-edge-top");
    if (!frame || !edge) return;
    if (start < 0) start = performance.now();
    const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).display !== "none";
    const all = [...edge.querySelectorAll("button")].filter(vis);
    const label = (e) => (e.getAttribute("aria-label") || e.textContent?.trim() || "").slice(0, 24);
    const W = document.documentElement.clientWidth;
    const past = all.filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 0.5 || r.left < -0.5; }).map(label);
    const ed = edge.querySelector(".viewer-act-edit"); let editHit = false;
    if (ed) { const r = ed.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); editHit = !!h && (ed === h || ed.contains(h)); }
    w.__rows.push({ t: Math.round(performance.now() - start), W, stage: frame.dataset.stage, spill: frame.dataset.spill, edit: !!ed, editHit, btns: all.map(label), past,
      pos: all.map((e) => Math.round(e.getBoundingClientRect().left)).join(","), title: edge.querySelector(".viewer-title, h2, [class*=title]")?.textContent?.trim().slice(0, 40) });
  };
  requestAnimationFrame(tick);
};
const browser = await chromium.launch({ headless: true });
const results = [];
for (let i = 0; i < Number(loads); i++) {
  const ctx = await browser.newContext({ storageState: "<playwright storageState of the test user>", viewport: { width: Number(vw), height: 1000 } });
  await ctx.addInitScript(recorder);
  const page = await ctx.newPage();
  const assets = new Set();
  page.on("response", (r) => { const u = r.url(); if (/atlassian-dev\.net\/.*\/assets\/index-[^/]*\.js$/.test(u)) assets.add(u.replace(/^https:\/\/[^/]+/, "")); });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const deadline = Date.now() + 60000; let appFrames = [];
  while (Date.now() < deadline) {
    appFrames = [];
    for (const f of page.frames()) { if (!/atlassian-dev\.net/.test(f.url())) continue; try { const ok = await f.evaluate(() => (window.__rows || []).length && window.__rows.at(-1).t >= 5000); if (ok) appFrames.push(f); } catch {} }
    const total = page.frames().filter((f) => /atlassian-dev\.net/.test(f.url())).length;
    if (appFrames.length && appFrames.length >= (mode === "narrow" ? 3 : 1)) break;
    await page.waitForTimeout(500);
  }
  const perFrame = [];
  for (const f of appFrames) {
    const rows = await f.evaluate(() => window.__rows);
    const el = await f.frameElement(); const box = await el.boundingBox();
    perFrame.push({ iframeWidth: box && Math.round(box.width), rows });
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/load-${i + 1}.png`, fullPage: false });
  let n = 0; for (const f of appFrames) { const el = await f.frameElement(); await el.screenshot({ path: `${outDir}/load-${i + 1}-frame-${++n}.png` }).catch(() => {}); await el.hover().catch(() => {}); await page.waitForTimeout(600); await el.screenshot({ path: `${outDir}/load-${i + 1}-frame-${n}-hover.png` }).catch(() => {}); await page.mouse.move(0, 0); }
  results.push({ load: i + 1, assets: [...assets], perFrame });
  await ctx.close();
}
await browser.close();
writeFileSync(`${outDir}/rows.json`, JSON.stringify(results, null, 1));
for (const r of results) for (const [k, pf] of r.perFrame.entries()) {
  const rows = pf.rows.filter((x) => x.btns.length);
  const keys = [...new Set(rows.map((x) => JSON.stringify([x.stage, x.spill, x.btns.filter((b) => b !== "Connect MCP"), x.pos])))];
  const first = rows[0], last = rows.at(-1);
  console.log(`load ${r.load} frame ${k + 1} iframe=${pf.iframeWidth} W=${last?.W} samples=${rows.length} firstT=${first?.t} distinctRows=${keys.length} noEdit=${rows.filter((x) => !x.edit).length} editNotHit=${rows.filter((x) => x.edit && !x.editHit).length} pastFrames=${rows.filter((x) => x.past.length).length} last=${JSON.stringify([last?.stage, last?.spill, last?.btns])} assets=${r.assets.join(" ")}`);
}
