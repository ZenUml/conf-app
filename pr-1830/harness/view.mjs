import { harness } from './lib.mjs'
const [port, out, query] = process.argv.slice(2)
const { browser, page, errors, line } = await harness(port, query)
console.log(JSON.stringify(await page.evaluate(() => ({ stats: window.__report.stats, results: window.__report.pageResults, page2Untouched: JSON.stringify(window.__site.pages['2']) === window.__page2, page2Copies: Object.values(window.__site.contents).filter(c => c.pageId === '2' && c.authorId === 'app').length }))))
for (const kind of ['sequence', 'mermaid', 'graph', 'openapi']) {
  await page.evaluate((k) => window.__show(k), kind)
  console.log(kind, '|', await line(kind).catch((e) => 'FAIL ' + e.message.slice(0, 80)))
}
await page.waitForTimeout(1500)
await page.screenshot({ path: `${out}.png`, fullPage: true })
console.log(errors.slice(0, 12))
await browser.close()
