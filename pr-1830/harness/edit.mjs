import { harness } from './lib.mjs'
const { browser, page, errors, line } = await harness(5830)
const only = process.argv[2]?.split(',') ?? ['sequence', 'mermaid', 'graph', 'openapi']
const modal = () => page.waitForFunction(() => document.querySelector('dialog')?.id, null, { timeout: 30000 }).then((h) => h.jsonValue())
const nodes = async () => (await page.frameLocator('iframe[name="mermaid"]').locator('svg .node').allTextContents()).join(',')
const gone = () => page.waitForFunction(() => !document.querySelector('dialog'), null, { timeout: 30000 })
const stored = (k) => page.evaluate((k) => { const c = window.__site.contents[window.__shown()[k]]; const b = JSON.parse(c.body); return { id: c.id, version: c.version, by: c.versionAuthorId, title: b.title, liteSource: b.liteSource, text: (b.code || b.mermaidCode || b.graphXml || '').slice(-90) } }, k)
for (const k of only) try {
  await page.evaluate((k) => window.__show(k, 480), k)
  if (only.includes('mermaid') && k !== 'mermaid' && k !== 'sequence') console.log('  mermaid now', await nodes())
  console.log(k, 'before |', await line(k))
  await page.frameLocator(`iframe[name="${k}"]`).locator('button[aria-label="Edit"]').first().click({ force: true })
  const name = await modal(); await page.waitForTimeout(8000)
  const f = page.frameLocator(`iframe[name="${name}"]`)
  if (k === 'graph') {
    const d = page.frames().find((x) => x !== page.frame({ name }) && x.parentFrame() === page.frame({ name })) ?? page.frame({ name })
    console.log('  editor frame', d.url().slice(0, 90))
    const box = d.getByText('Payment', { exact: true }).first(); await box.dblclick(); await page.keyboard.press('Control+A'); await page.keyboard.type('Refund'); await page.keyboard.press('Escape')
    await page.waitForTimeout(800); await page.screenshot({ path: `edit-${k}.png` })
    await d.getByText('Publish', { exact: true }).first().click()
  } else if (k === 'openapi') {
    await page.screenshot({ path: `edit-${k}.png` }); console.log('  frames', page.frames().map((x) => x.url().slice(0, 80)))
    const d = page.frames().find((x) => x.parentFrame() === page.frame({ name })) ?? page.frame({ name })
    await d.locator('.ace_content, .monaco-editor, .cm-content').first().click(); await page.keyboard.press('Control+End'); await page.keyboard.type('# reviewed')
    await page.waitForTimeout(800); await page.screenshot({ path: `edit-${k}.png` })
    await d.getByText(/^(Publish|Save)$/).first().click()
  } else {
    const got = f.getByText('Got it', { exact: true }); if (await got.count()) await got.first().click()
    await f.locator('.cm-content').first().click(); await page.keyboard.press('Control+End'); await page.keyboard.type(k === 'sequence' ? '\nServer->Audit.log()' : '-->Refund')
    await page.waitForTimeout(1500); await page.screenshot({ path: `edit-${k}.png` })
    await f.getByRole('button', { name: 'Publish' }).first().click()
  }
  await gone(); await page.waitForTimeout(2500)
  console.log(k, 'after  |', await line(k).catch((e) => 'FAIL ' + e.message.slice(0, 80)))
  console.log('  ', JSON.stringify(await stored(k)))
} catch (e) { console.log(k, 'STOPPED', e.message.slice(0, 300)); await page.screenshot({ path: `stop-${k}.png` }); await page.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.remove())) }
console.log('mermaid at end', await nodes()); await page.waitForTimeout(1000); await page.screenshot({ path: 'saved.png', fullPage: true })
if (only.includes('mermaid')) try {
  await page.frameLocator('iframe[name="mermaid"]').locator('button[aria-label="Fullscreen"]').first().click({ force: true })
  let name = await modal(); await line(name)
  const f = page.frameLocator(`iframe[name="${name}"]`)
  await page.waitForTimeout(1500)
  await f.locator('.viewer-more-btn, button[aria-label*="More"]').first().click()
  await page.waitForTimeout(400); await page.screenshot({ path: 'menu.png' })
  await f.getByText('Version history').first().click(); await page.waitForTimeout(4000); await page.screenshot({ path: 'history.png' })
  await f.locator('[data-testid="version-menu-1"]').click(); await page.waitForTimeout(400)
  await f.getByText(/^Restore/).first().click(); await page.waitForTimeout(400); await page.screenshot({ path: 'restore.png' })
  await f.locator('[data-testid="version-confirm-restore"]').click(); await page.waitForTimeout(3000)
  await page.screenshot({ path: 'restored-toast.png' }); await f.locator('.version-notice button').last().click(); await page.waitForTimeout(500)
  console.log('restored fullscreen |', await line(name)); await page.screenshot({ path: 'restored.png' })
  console.log('  ', JSON.stringify(await stored('mermaid')))
} catch (e) { console.log('restore STOPPED', e.message.slice(0, 300)); await page.screenshot({ path: 'stop-restore.png' }) }
console.log([...new Set(errors)].slice(0, 12))
await browser.close()
