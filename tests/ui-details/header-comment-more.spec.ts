import { expect, test, type Page } from '@playwright/test'
import { evidence } from './story'

// Diagram comments (#1575) x the More fit rules (#1615): when the row is too
// narrow, Comment is the first control to move into More as "Comment (N)".
// The whole menu must stay inside the frame, wrap only at word boundaries,
// and Comment in More must start comment mode.
const STORIES = {
  inline: 'viewer-genericviewer--staged-header-comments-inline',
  embed: 'viewer-genericviewer--staged-header-comments-embed',
}

async function open(page: Page, story: string, width: number, comments: string) {
  // Storybook's standalone preview is the browsing context that clips the macro.
  await page.setViewportSize({ width, height: 450 })
  await page.goto(`/iframe.html?id=${story}&viewMode=story&args=columnWidth:${width};comments:${comments}`)
  await expect(page.getByRole('button', { name: 'More', exact: true })).toBeVisible()
}

/** Every word of every menu label sits on one line, inside the menu, and is not covered. */
async function menuGeometry(page: Page) {
  const menu = page.getByRole('menu', { name: 'More actions', exact: true })
  return menu.evaluate(el => {
    const box = el.getBoundingClientRect()
    const items = [...el.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')]
    return {
      left: box.left,
      right: box.right,
      viewport: document.documentElement.clientWidth,
      items: items.map(item => {
        const label = item.lastElementChild as HTMLElement | null
        const node = label?.firstChild
        const words = node?.textContent ? [...node.textContent.matchAll(/\S+/g)].map(match => {
          const range = document.createRange()
          range.setStart(node, match.index!)
          range.setEnd(node, match.index! + match[0].length)
          const rects = [...range.getClientRects()]
          return { word: match[0], lines: rects.length, inside: rects.every(r => r.left >= box.left - 0.5 && r.right <= box.right + 0.5) }
        }) : []
        return { text: item.textContent?.trim() ?? '', words }
      }),
    }
  })
}

for (const [surface, story] of Object.entries(STORIES)) {
  for (const role of ['editor', 'commenter']) {
    for (const width of [99, 197, 261, 400]) {
      test(`${surface} ${role} ${width} px: Comment reachable, whole menu in frame, words unbroken`, async ({ page }) => {
        // The same story with the flag off: how far main's row reaches.
        await open(page, story, width, 'off')
        const mainScroll = await page.evaluate(() => document.documentElement.scrollWidth)
        await open(page, story, width, role)
        const viewerRight = await page.locator('.generic.viewer').first().evaluate(el => el.getBoundingClientRect().right)
        const rowComment = page.locator('.viewer-act-comment')
        const inRow = await rowComment.isVisible().catch(() => false)

        await page.getByRole('button', { name: 'More', exact: true }).click()
        const menu = page.getByRole('menu', { name: 'More actions', exact: true })
        await expect(menu.locator('..')).toHaveCSS('opacity', '1')
        await evidence(page, `comment-more-${surface}-${role}-${width}`)
        const g = await menuGeometry(page)
        expect(g.left, JSON.stringify(g)).toBeGreaterThanOrEqual(0)
        expect(g.right, JSON.stringify(g)).toBeLessThanOrEqual(g.viewport)
        const broken = g.items.flatMap(i => i.words.filter(w => w.lines !== 1 || !w.inside).map(w => `${i.text}: ${w.word}`))
        expect(broken).toEqual([])
        // Edit follows #1607: shown to an editor (row or More), never to a commenter.
        const editAnywhere = g.items.some(i => i.text === 'Edit') || await page.locator('.viewer-act-edit').isVisible()
        expect(editAnywhere).toBe(role === 'editor')
        // The last action stays reachable inside the (scrollable) menu.
        await page.keyboard.press('End')
        const last = menu.getByRole('menuitem').last()
        await expect(last).toBeFocused()
        expect(await last.evaluate(item => item.getBoundingClientRect().bottom <= item.closest('[role="menu"]')!.getBoundingClientRect().bottom)).toBe(true)

        if (!inRow) {
          // Comment is first in More (spill order), with its count.
          expect(g.items[0].text).toBe('Comment (2)')
          await menu.getByRole('menuitem', { name: 'Comment (2)', exact: true }).click()
        } else {
          expect(g.items.some(i => /^Comment/.test(i.text))).toBe(false)
          await page.keyboard.press('Escape')
          const box = (await rowComment.boundingBox())!
          if (surface === 'inline') {
            // A wide frame clips the row at the column: Comment ends inside it.
            expect(box.x + box.width).toBeLessThanOrEqual(viewerRight + 0.5)
          } else {
            // A fit-content Embed row is not clipped (#1608) and scrolls like main's:
            // Comment takes the row end and the row is no wider than with the flag off.
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(mainScroll)
          }
          await rowComment.scrollIntoViewIfNeeded()
          await evidence(page, `comment-row-${surface}-${role}-${width}`)
          await rowComment.click()
        }
        // Comment mode: the hint replaces the title.
        await expect(page.getByTestId('diagram-comments-hint')).toBeVisible()
        await evidence(page, `comment-mode-${surface}-${role}-${width}`)
      })
    }
  }
}

// Flag off: the PR's header must equal main's. Writes the menu per width so the
// same test, run on main against the main-only stories, can be compared.
const MAIN_STORIES = {
  inline: 'viewer-genericviewer--staged-header-graph-pages-zoom',
  embed: 'viewer-genericviewer--staged-header-embed-sequence',
}
for (const [surface, story] of Object.entries(MAIN_STORIES)) {
  for (const width of [99, 197, 261, 400]) {
    test(`flag off ${surface} ${width} px: menu record`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 450 })
      await page.goto(`/iframe.html?id=${story}&viewMode=story&args=columnWidth:${width}`)
      const more = page.getByRole('button', { name: 'More', exact: true })
      await expect(more).toBeVisible()
      await more.click()
      const menu = page.getByRole('menu', { name: 'More actions', exact: true })
      await expect(menu.locator('..')).toHaveCSS('opacity', '1')
      const g = await menuGeometry(page)
      const row = await page.locator('.viewer-header-actions, .viewer-edge-top').first().evaluate(el =>
        [...el.querySelectorAll<HTMLElement>('button')].filter(b => b.offsetParent).map(b => b.getAttribute('aria-label') || b.textContent!.trim()))
        .catch(() => [])
      await info.attach('menu', { body: JSON.stringify({ surface, width, items: g.items.map(i => i.text), left: Math.round(g.left), right: Math.round(g.right), row }), contentType: 'application/json' })
      console.log('MENU', JSON.stringify({ surface, width, items: g.items.map(i => i.text), left: Math.round(g.left), right: Math.round(g.right), row }))
      expect(g.items.some(i => /^Comment/.test(i.text))).toBe(false)
    })
  }
}
