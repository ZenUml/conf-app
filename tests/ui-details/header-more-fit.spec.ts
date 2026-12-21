import { expect, test, type Page } from '@playwright/test'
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

const mermaidStory = '/iframe.html?id=viewer-mermaidhighlightintegration--more-frame&viewMode=story'

async function openMermaidFrame(page: Page, width: number, height: number, embed = false) {
  // Use a real browsing context, so standalone-only Debug chrome consumes none
  // of the 146 pixels that Forge gives to the viewer.
  await page.route('**/more-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><iframe title="Macro" style="border:0" width="${width}" height="${height}"
      src="${mermaidStory}${embed ? '&args=autoResize:!false' : ''}"></iframe>`,
  }))
  await page.goto('/more-fixture')
  return page.frameLocator('iframe[title="Macro"]')
}

test('686 × 146 Mermaid More retains its natural width and shows every label without wrapping', async ({ page }) => {
  const frame = await openMermaidFrame(page, 686, 146)
  const menu = frame.getByRole('menu', { name: 'More actions' })
  await frame.getByRole('button', { name: 'More', exact: true }).click()
  const highlight = menu.getByRole('menuitemcheckbox', { name: 'Relationship highlights' })
  await expect(highlight).toBeVisible()
  await expect(menu.locator('..')).toHaveCSS('opacity', '1')
  await evidence(page, 'mermaid-more-686x146')
  const geometry = await menu.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const labels = [...el.querySelectorAll('button > span:not(.overflow-menu-item-icon)')]
    return {
      width: bounds.width,
      lines: labels.map(label => {
        const text = document.createRange()
        text.selectNodeContents(label)
        return [...text.getClientRects()].map(rect => rect.bottom)
      }),
      bottom: bounds.top + el.clientTop + el.clientHeight,
    }
  })
  expect((await menu.getByRole('menuitem').allTextContents()).map(label => label.trim())).toEqual(['Copy diagram link', 'Export PNG', 'Download debug info'])
  expect(geometry.width).toBeGreaterThan(210)
  expect(geometry.lines.map(lines => lines.length)).toEqual([1, 1, 1, 1])
  expect(Math.max(...geometry.lines.flat())).toBeLessThanOrEqual(geometry.bottom)
})

test('99 px Mermaid More keeps whole words reachable above the Feedback dock', async ({ page }) => {
  const frame = await openMermaidFrame(page, 99, 260, true)
  const feedback = frame.getByRole('button', { name: 'Send feedback' })
  await expect(feedback).toBeVisible()
  await frame.getByRole('button', { name: 'More', exact: true }).click()
  const menu = frame.getByRole('menu', { name: 'More actions' })
  const debug = menu.getByRole('menuitem', { name: 'Download debug info' })
  await expect(menu.locator('..')).toHaveCSS('opacity', '1')
  await menu.evaluate(el => { el.scrollTop = el.scrollHeight })
  await evidence(page, 'mermaid-more-99px')
  const words = await debug.locator('span').last().evaluate(label => {
    const node = label.firstChild!
    return [...node.textContent!.matchAll(/\S+/g)].map(match => {
      const range = document.createRange()
      range.setStart(node, match.index!)
      range.setEnd(node, match.index! + match[0].length)
      const rects = [...range.getClientRects()]
      return {
        word: match[0],
        lines: rects.length,
        unobstructed: rects.every(rect => {
          const item = label.closest('button')!
          return item.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        }),
      }
    })
  })
  expect.soft(words.map(word => word.lines)).toEqual([1, 1, 1])
  expect(words.filter(word => !word.unobstructed)).toEqual([])
  await expect(feedback).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(feedback).toBeVisible()
})
