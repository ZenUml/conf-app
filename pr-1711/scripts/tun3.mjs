import fs from 'node:fs'; import { chromium, T } from './lib.mjs'
const { page } = JSON.parse(fs.readFileSync(T + '/page.json')); const b = await chromium.connectOverCDP('http://127.0.0.1:9333'); const c = b.contexts()[0]; await c.route((u) => /mixpanel\.com$/.test(u.hostname), (r) => r.fulfill({ status: 200, body: '1' }))
const p = await c.newPage(); await p.setViewportSize({ width: 1440, height: 900 })
const find = async (fn) => { for (let i = 0; i < 60; i++) { for (const f of p.frames()) if (/localhost:8000/.test(f.url()) && await f.evaluate(fn).catch(() => false)) return f; await p.waitForTimeout(500) } throw new Error('frame not found ' + fn) }
try {
await p.goto(`https://diagramly.atlassian.net/wiki/spaces/TB/pages/${page}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
const f = await find(() => document.body.innerText.includes('sequence check') && !!document.querySelector('.zenuml .participant'))
await f.locator('.viewer-surface').first().hover(); await f.getByRole('button', { name: 'Fullscreen', exact: true }).first().click({ timeout: 8000 })
const g = await find(() => !!document.querySelector('.viewer-frame--fullscreen .zenuml .participant'))
await g.getByRole('button', { name: 'Export PNG', exact: true }).click()
const h = await find(() => document.querySelector('img[alt="Diagram preview"]')?.naturalWidth > 0)
const src = await h.evaluate(() => { const i = document.querySelector('img[alt="Diagram preview"]'); const k = document.createElement('canvas'); k.width = i.naturalWidth; k.height = i.naturalHeight; k.getContext('2d').drawImage(i, 0, 0); return k.toDataURL('image/png').split(',')[1] })
fs.writeFileSync(T + '/shots/tunnel-export.png', Buffer.from(src, 'base64')); await p.screenshot({ path: T + '/shots/tunnel-export-dialog.png' }); console.log('OK export', src.length)
} catch (e) { console.log('FAIL', String(e).slice(0, 300)); await p.screenshot({ path: T + '/shots/tunnel-export-dialog.png' }) }
await p.close(); process.exit(0)
