import { harness } from './lib.mjs'
const [port, n, load] = process.argv.slice(2)
const { browser, page, line } = await harness(port, port === '5831' ? '?cleanDraft' : '')
const text = async () => (await page.frameLocator('iframe[name="mermaid"]').locator('svg .node').allTextContents()).join(',')
if (load) for (const k of ['sequence', 'graph', 'openapi']) await page.evaluate((k) => window.__show(k), k)
await page.evaluate(() => window.__show('mermaid')); await line('mermaid')
let stale = 0
for (let i = 1; i <= +n; i++) {
  await page.evaluate((i) => { const c = window.__site.contents[window.__shown().mermaid]; const b = JSON.parse(c.body); b.mermaidCode = `graph LR; Order-->N${i}`; c.body = JSON.stringify(b); c.version++; c.versionAuthorId = 'full-editor'; document.querySelector('iframe[name=mermaid]').contentWindow.location.reload(); if (document.querySelector('#graph')) for (const f of document.querySelectorAll('section:not(#mermaid) iframe')) f.contentWindow.location.reload() }, i)
  await page.waitForTimeout(300); await line('mermaid').catch(() => {}); await page.waitForTimeout(2000)
  const t = await text(); if (t !== `Order,N${i}`) { stale++; console.log(i, t || '(nothing)', '| after 5s more:', (await page.waitForTimeout(5000), await text())) }
}
console.log(port, load ?? '', 'stale', stale, 'of', n)
await browser.close()
