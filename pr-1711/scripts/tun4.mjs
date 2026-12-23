import fs from 'node:fs'; import { chromium, T } from './lib.mjs'
const { page } = JSON.parse(fs.readFileSync(T + '/page.json')); const b = await chromium.connectOverCDP('http://127.0.0.1:9333'); const c = b.contexts()[0]; await c.route((u) => /mixpanel\.com$/.test(u.hostname), (r) => r.fulfill({ status: 200, body: '1' }))
const p = await c.newPage(); await p.setViewportSize({ width: 1728, height: 1117 })
const find = async (fn) => { for (let i = 0; i < 60; i++) { for (const f of p.frames()) if (/localhost:8000/.test(f.url()) && await f.evaluate(fn).catch(() => false)) return f; await p.waitForTimeout(500) } throw new Error('no frame ' + fn) }
await p.goto(`https://diagramly.atlassian.net/wiki/spaces/TB/pages/${page}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
const f = await find(() => document.body.innerText.includes('sequence check') && !!document.querySelector('.zenuml .participant')); await p.waitForTimeout(2500)
const box = await (await f.frameElement()).boundingBox(); console.log('macro box', JSON.stringify(box)); await p.screenshot({ path: T + '/shots/t1728-page.png' })
const m = await find(() => !!document.querySelector('.mermaid svg, svg[id^=mermaid], svg[aria-roledescription]')).catch(() => null); if (m) { const e = await m.frameElement(); await e.scrollIntoViewIfNeeded(); await p.waitForTimeout(1200); await e.screenshot({ path: T + '/shots/t1728-mermaid.png' }); console.log('mermaid ok') }
await f.locator('.viewer-surface').first().hover(); await f.getByRole('button', { name: 'Fullscreen', exact: true }).first().click({ timeout: 8000 }); await find(() => !!document.querySelector('.viewer-frame--fullscreen .zenuml .participant')); await p.waitForTimeout(1500); await p.screenshot({ path: T + '/shots/t1728-fullscreen.png' })
await p.close(); console.log('OK'); process.exit(0)
