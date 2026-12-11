import { expect, test } from '@playwright/test'
import { evidence } from './story'

// The Storybook column alone is not the clipping boundary. In Forge a
// fit-content Embed can scroll horizontally inside a much narrower iframe.
for (const width of [99, 197]) {
  test(`Sequence Embed More fits its ${width} px iframe`, async ({ page }) => {
    const story = 'viewer-genericviewer--staged-header-embed-sequence'
    // Storybook's standalone preview is the browsing context that clips the macro.
    await page.setViewportSize({ width, height: 450 })
    await page.goto(`/iframe.html?id=${story}&viewMode=story&args=columnWidth:${width}`)
    await page.getByRole('button', { name: 'More', exact: true }).click()
    const menu = page.getByRole('menu', { name: 'More actions', exact: true })
    await expect(menu).toBeVisible()
    // The menu fades in with the header actions. Capture the painted state.
    await expect(menu.locator('..')).toHaveCSS('opacity', '1')
    await evidence(page, `header-more-embed-${width}`)

    const bounds = await menu.evaluate(element => {
      const { left, right } = element.getBoundingClientRect()
      return { left, right, viewport: document.documentElement.clientWidth }
    })
    expect(bounds.left, JSON.stringify(bounds)).toBeGreaterThanOrEqual(0)
    expect(bounds.right, JSON.stringify(bounds)).toBeLessThanOrEqual(bounds.viewport)

    const clippedLabels = await menu.getByRole('menuitem').evaluateAll(items =>
      items.filter(item => {
        const range = document.createRange()
        const label = item.lastElementChild
        if (!label) return false
        range.selectNodeContents(label)
        const { left, right } = item.closest('[role="menu"]')!.getBoundingClientRect()
        return Array.from(range.getClientRects()).some(text => text.left < left || text.right > right)
      }).map(item => item.textContent?.trim()),
    )
    expect(clippedLabels).toEqual([])

    // Wrapped items can make the menu taller than this card. The last
    // action must remain reachable inside the scrollable menu.
    await page.keyboard.press('End')
    const last = menu.getByRole('menuitem').last()
    await expect(last).toBeFocused()
    const lastActionFits = await last.evaluate(item =>
      item.getBoundingClientRect().bottom <= item.closest('[role="menu"]')!.getBoundingClientRect().bottom,
    )
    expect(lastActionFits).toBe(true)
  })
}
