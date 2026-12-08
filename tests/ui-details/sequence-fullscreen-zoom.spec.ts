import { test, expect, type Page } from '@playwright/test';
import { evidence, openStory } from './story';

// Fullscreen ZenUML after Zoom in. 2026-12-03 Clarity replay: the Fullscreen
// diagram column is capped at 1000px, and the pan/zoom viewport inside it
// clipped the zoomed diagram to that column, so on a wide window the diagram
// was cut off at the column's edges while the canvas beside it stayed empty.
// About 2200px wide at natural size, so it passes the column by a margin no font change erases.
const STORY = 'viewer-genericviewer--sequence-fullscreen-very-wide-at-rest';
const WINDOW = { width: 1600, height: 600 };

/** Rect of the 1000px column and of the zoomed diagram, in window pixels. */
async function geometry(page: Page) {
  return page.evaluate(() => {
    const rect = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return {
      column: rect('.viewer-frame--fullscreen .screen-capture-content'),
      canvas: rect('.viewer-frame--fullscreen .viewer-canvas'),
      diagram: rect('.transform-viewport .zenuml > div'),
    };
  });
}

/** True when a real hit test at (x, y) lands on the diagram, i.e. it is painted there. */
async function diagramShownAt(page: Page, x: number, y: number) {
  return page.evaluate(([px, py]) => {
    const hit = document.elementFromPoint(px, py);
    return !!hit?.closest(".zenuml");
  }, [x, y]);
}

test('zoomed-in ZenUML diagram is shown beyond the 1000px column', async ({ page }) => {
  await page.setViewportSize(WINDOW);
  await openStory(page, STORY);
  const zoomIn = page.getByRole('button', { name: 'Zoom in' });
  await expect(zoomIn).toBeEnabled({ timeout: 15000 });

  const atRest = await geometry(page);
  // The bug needs a window wider than the column; otherwise this test is vacuous.
  expect(atRest.canvas.right - atRest.canvas.left).toBeGreaterThan(1100);

  while (await zoomIn.isEnabled()) await zoomIn.click();
  const zoomed = await geometry(page);
  await evidence(page, 'sequence-fullscreen-zoomed');

  // Zoomed about the centre, the diagram reaches past both edges of the column.
  // A row inside the window where the diagram has lifelines and messages.
  const y = Math.min(zoomed.column.top + 250, WINDOW.height - 50);
  const pastRight = zoomed.diagram.right > zoomed.column.right + 40;
  const pastLeft = zoomed.diagram.left < zoomed.column.left - 40;
  expect(pastRight && pastLeft).toBe(true);
  if (pastRight) expect(await diagramShownAt(page, zoomed.column.right + 30, y)).toBe(true);
  if (pastLeft) expect(await diagramShownAt(page, zoomed.column.left - 30, y)).toBe(true);
});
