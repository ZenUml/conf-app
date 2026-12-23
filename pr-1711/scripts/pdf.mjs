import fs from 'node:fs'; import { chromium, T } from './lib.mjs'
const { page } = JSON.parse(fs.readFileSync(T + '/page.json')); const b = await chromium.connectOverCDP('http://127.0.0.1:9333'); const c = b.contexts()[0]; await c.route((u) => /mixpanel\.com$/.test(u.hostname), (r) => r.fulfill({ status: 200, body: '1' }))
const run = async (kind) => { const p = await c.newPage(); await p.setViewportSize({ width: 1440, height: 900 }); try {
  await p.goto(`https://diagramly.atlassian.net/wiki/spaces/TB/pages/${page}`, { waitUntil: 'domcontentloaded', timeout: 45000 }); await p.waitForTimeout(9000)
  await p.mouse.click(1406, 84); await p.waitForTimeout(800)
  const ex = p.getByRole('menuitem', { name: /export/i }).first(); await ex.click({ timeout: 8000 }); await p.waitForTimeout(800)
  console.log(kind, 'items', JSON.stringify((await p.getByRole('menuitem').allInnerTexts()).slice(-14)))
  if (kind === 'word') { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.getByRole('menuitem', { name: /word/i }).first().click()]); await d.saveAs(T + '/export.doc') }
  else { await p.getByRole('menuitem', { name: /pdf/i }).first().click(); const k = p.getByRole('dialog').getByText('Download', { exact: true }).last(); await k.waitFor({ timeout: 60000 }); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), k.click()]); await d.saveAs(T + '/export.pdf') }
  console.log(kind, 'OK') } catch (e) { console.log(kind, 'FAIL', String(e).slice(0, 90)); await p.screenshot({ path: `${T}/shots/export-${kind}-fail.png` }) } await p.close() }
await run('pdf'); process.exit(0)
