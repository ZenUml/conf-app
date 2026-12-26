import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evidence } from './story';

// #1600 round 4 (A1, A2): the inline viewer header across column widths.
//
// - A1: from 199 px up, no header control sits past the macro's right edge,
//   and More is always in the row.
// - A2: wherever main's row fits, this branch's row is main's row, control
//   for control, to the pixel (±1 px).
//
// - A3 (#1608 F1): a control a reader can reach on main stays where it is.
//   Inline macros and Graph, OpenAPI and Markdown embeds have a 100% frame
//   that clips the row at the column (`clips`): what runs past it is lost,
//   so there controls may move into More. Sequence, Mermaid and PlantUML
//   embeds have a fit-content frame that grows with the row while the page
//   scrolls sideways (2- and 3-column layouts): every control main shows is
//   reachable, so the row is main's at every width.
//
// The golden (header-sweep.main.json) was measured on `main` (7e87fb385)
// with the same stories. Positions depend on the fonts, so the golden holds
// for Chromium on macOS, where it was recorded; on another platform measure
// a main Storybook again first. `fits` is false where main's own row ran
// past the frame's edge; there only the edge rule applies.

interface Control { l: string; x: [number, number] }
interface Row { story: string; w: number; clips: boolean; frameW: number; fits: boolean; title: [number, number] | null; btns: Control[] }

const golden: Row[] = JSON.parse(readFileSync(resolve(__dirname, 'header-sweep.main.json'), 'utf8'));

async function measure(page: Page, story: string, w: number) {
  await page.goto(`/iframe.html?id=viewer-genericviewer--${story}&viewMode=story&args=columnWidth:${w}`);
  await page.locator('.viewer-frame').first().waitFor();
  // The header measures, moves controls and measures again: wait until three
  // samples 100 ms apart agree.
  let last = '';
  let same = 0;
  let row: Omit<Row, 'story' | 'w' | 'fits' | 'clips'> & { stage?: string; spill?: string } = { frameW: 0, title: null, btns: [] };
  for (let i = 0; i < 60 && same < 3; i++) {
    await page.waitForTimeout(100);
    row = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame') as HTMLElement;
      const fr = frame.getBoundingClientRect();
      const edge = frame.querySelector('.viewer-edge-top') as HTMLElement;
      const vis = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
      const btns = [...edge.querySelectorAll('button, a[role=button]')].filter(vis).map((e) => {
        const r = e.getBoundingClientRect();
        return { l: (e.getAttribute('aria-label') || e.textContent?.trim() || '').slice(0, 24), x: [Math.round(r.left - fr.left), Math.round(r.right - fr.left)] as [number, number] };
      });
      const t = edge.querySelector('.viewer-title');
      const tr = t && vis(t) ? t.getBoundingClientRect() : null;
      return {
        frameW: Math.round(fr.width),
        stage: frame.dataset.stage, spill: frame.dataset.spill ?? '0',
        title: tr ? [Math.round(tr.left - fr.left), Math.round(tr.right - fr.left)] as [number, number] : null,
        btns,
      };
    });
    const key = JSON.stringify(row);
    same = key === last ? same + 1 : 0;
    last = key;
  }
  return row;
}

const close = (a: [number, number] | null, b: [number, number] | null) =>
  a === b || (!!a && !!b && Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1);

for (const want of golden) {
  test(`${want.story} at ${want.w} px: nothing past the edge${want.fits ? ', same as main' : ''}`, async ({ page }) => {
    const got = await measure(page, want.story, want.w);
    await evidence(page, `header-${want.story}-${want.w}`);
    // A clipping frame ends at the column; a fit-content frame where it grew to.
    const edge = want.clips ? want.w : got.frameW;
    const past = got.btns.filter((c) => c.x[1] > edge + 0.5 || c.x[0] < -0.5).map((c) => c.l);
    expect(past, 'controls past the frame edge').toEqual([]);
    expect(got.btns.map((c) => c.l)).toContain('More');
    if (!want.fits) return;
    expect(got.btns.map((c) => c.l), 'controls, left to right').toEqual(want.btns.map((c) => c.l));
    got.btns.forEach((c, i) => expect(close(c.x, want.btns[i].x), `${c.l} at ${c.x} vs main ${want.btns[i].x}`).toBe(true));
    expect(close(got.title, want.title), `title at ${got.title} vs main ${want.title}`).toBe(true);
  });
}
