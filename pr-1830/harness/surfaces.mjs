import { harness } from './lib.mjs'
const { browser, page, errors, line } = await harness(5830)
const kinds = ['sequence', 'mermaid', 'graph', 'openapi']
for (const k of kinds) await page.evaluate((k) => window.__show(k, 480), k)
for (const k of kinds) console.log('page', k, '|', await line(k).catch((e) => 'FAIL ' + e.message.slice(0, 80)))
await page.waitForTimeout(1000); await page.screenshot({ path: 'page.png', fullPage: true })
for (const k of kinds) {
  await page.frameLocator(`iframe[name="${k}"]`).locator('button[aria-label="Fullscreen"]').first().click({ force: true })
  const name = await page.waitForFunction(() => document.querySelector('dialog')?.id).then((h) => h.jsonValue())
  console.log('fullscreen', k, '|', await line(name).catch((e) => 'FAIL ' + e.message.slice(0, 80)))
  await page.waitForTimeout(1200); await page.screenshot({ path: `fullscreen-${k}.png` })
  await page.evaluate((n) => window.__close(n), name)
}
await page.evaluate(() => window.__clear())
for (const k of kinds) await page.evaluate((k) => window.__embed(k, 480), k)
for (const k of kinds) console.log('embed', k, '|', await line(`embed-${k}`).catch((e) => 'FAIL ' + e.message.slice(0, 80)))
await page.waitForTimeout(1000); await page.screenshot({ path: 'embed.png', fullPage: true })
console.log([...new Set(errors)].slice(0, 12))
await browser.close()
