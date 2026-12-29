import { createRequire } from 'node:module'
const R = '/home/orca/orca/workspaces/conf-app/lite-to-full-1830'
const { chromium } = createRequire(R + '/package.json')('@playwright/test')
export async function harness(port, query = '') {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
  await page.goto(`http://127.0.0.1:${port}/harness${query}`)
  await page.waitForFunction(() => window.__ready, null, { timeout: 60000 })
  const line = async (name) => {
    const el = page.frameLocator(`iframe[name="${name}"]`).locator('[data-testid=attribution-full]')
    await el.waitFor({ timeout: 45000 })
    return (await el.textContent()).trim()
  }
  return { browser, page, errors, line }
}
