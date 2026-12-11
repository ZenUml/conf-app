import { test, expect, type Page } from '@playwright/test';
import { evidence } from './story';

// #1600 redo, #1605: the inline header settles in its first painted frame and
// never moves again by itself.
//
// - A header that fits its column keeps every control in the row from the
//   first frame on, also when the diagram is wider than the column (an embed
//   macro's fit-content frame then grows past the column; on 2c2af1dab the
//   row was measured against the column there and Edit, Fullscreen and zoom
//   left for More, so E2E could not find Edit).
// - Where the row must move controls into More, the result does not depend on
//   a scrolled row or on a click in the first frames (#1605).

interface Sample { t: number; stage?: string; spill?: string; edit: boolean; btns: string[]; past: string[] }

/** Records the header row on every animation frame from the first one. */
async function recordFrames(page: Page, options: { focusLastEarly?: boolean } = {}) {
  await page.addInitScript(({ focusLastEarly }) => {
    const w = window as unknown as { __rows: unknown[] };
    w.__rows = [];
    // The clock starts at the first frame with a header in it.
    let start = -1;
    let focused = 0;
    // Read after the frame has painted: a message posted from inside a
    // requestAnimationFrame callback runs once that frame's rendering is done,
    // so what it reads is what the reader saw, not a state Vue is about to
    // replace in the same frame.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => read();
    const tick = () => {
      channel.port2.postMessage(0);
      if (start < 0 || performance.now() - start < 2500) requestAnimationFrame(tick);
    };
    const read = () => {
      const frame = document.querySelector('.viewer-frame') as HTMLElement | null;
      const edge = frame?.querySelector('.viewer-edge-top');
      if (frame && edge) {
        if (start < 0) start = performance.now();
        // The story's fixed-width page column (renderStagedColumn).
        const column = (document.querySelector('#storybook-root > div') ?? frame.parentElement) as HTMLElement;
        const cr = column.getBoundingClientRect();
        const vis = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none';
        const all = [...edge.querySelectorAll('button')].filter(vis);
        const label = (e: Element) => (e.getAttribute('aria-label') || e.textContent?.trim() || '').slice(0, 24);
        // A control off the column's right edge (or scrolled off its left).
        const past = all.filter((e) => { const r = e.getBoundingClientRect(); return r.right > cr.right + 0.5 || r.left < cr.left - 0.5; }).map(label);
        w.__rows.push({
          t: Math.round(performance.now() - start),
          stage: frame.dataset.stage, spill: frame.dataset.spill,
          edit: !!edge.querySelector('.viewer-act-edit'),
          btns: all.map(label), past,
        });
        // #1605: a reader clicks (focuses) a control past the edge in the
        // first frames, which scrolls the clipped frame sideways. Focus the
        // last control and scroll the frame as far as it goes, as that
        // focus can, for the first frames.
        if (focusLastEarly && focused < 10 && all.length) {
          focused++;
          (all[all.length - 1] as HTMLElement).focus();
          frame.scrollLeft = frame.scrollWidth;
        }
      }
    };
    requestAnimationFrame(tick);
  }, { focusLastEarly: !!options.focusLastEarly });
}

async function frames(page: Page): Promise<Sample[]> {
  await page.waitForFunction(() => {
    const rows = (window as unknown as { __rows: Array<{ t: number }> }).__rows;
    return rows.length > 0 && rows[rows.length - 1].t >= 2000;
  }, null, { timeout: 25000 });
  return page.evaluate(() => (window as unknown as { __rows: Sample[] }).__rows);
}

// Connect MCP ("Use with AI") moves to the right end once the stubbed
// page-permission check answers. That is a content change main makes too, not
// the header layout, so the row is compared without it.
const key = (s: Sample) => JSON.stringify([s.stage, s.spill, s.btns.filter((b) => b !== 'Connect MCP')]);

test('embed with a diagram wider than the column: Edit stays in the row from the first frame', async ({ page }) => {
  await recordFrames(page);
  await page.goto('/iframe.html?id=viewer-genericviewer--staged-header-embed-wide-content&viewMode=story&args=columnWidth:760');
  const rows = await frames(page);
  await evidence(page, 'header-settle-embed-wide-760');
  const withRow = rows.filter((r) => r.btns.length > 0);
  expect(withRow.length).toBeGreaterThan(10);
  expect(withRow.filter((r) => !r.edit).map((r) => `${r.t}ms stage ${r.stage} spill ${r.spill}`), 'frames without Edit in the row').toEqual([]);
  expect(withRow.filter((r) => r.spill).map((r) => `${r.t}ms spill ${r.spill}`), 'frames with a spill').toEqual([]);
  expect(new Set(withRow.map(key)).size, `distinct rows: ${[...new Set(withRow.map(key))].join(' | ')}`).toBe(1);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeAttached();
});

for (const w of [760, 560, 440]) {
  test(`sequence-like row at ${w} px, where it fits: one row from the first frame on`, async ({ page }) => {
    await recordFrames(page);
    await page.goto(`/iframe.html?id=viewer-genericviewer--staged-header-source-zoom&viewMode=story&args=columnWidth:${w}`);
    const rows = (await frames(page)).filter((r) => r.btns.length > 0);
    const distinct = [...new Set(rows.map(key))];
    expect(distinct, 'rows seen').toHaveLength(1);
    expect(rows.flatMap((r) => r.past), 'controls past the edge').toEqual([]);
  });
}

// #1605: an early click or focus on a control past the edge scrolls the
// clipped row; the settled row must still keep every control inside the
// column and match the row reached without the click.
for (const [story, w] of [['staged-header-graph-pages-zoom', 199], ['staged-header-graph-pages-zoom', 221], ['staged-header-source-zoom', 260], ['staged-header-graph-zoom', 199]] as const) {
  test(`${story} at ${w} px: an early focus past the edge does not change where it settles`, async ({ browser }) => {
    const settled: string[] = [];
    for (const focusLastEarly of [false, true]) {
      // A Forge macro iframe is as wide as its column.
      const page = await browser.newPage({ viewport: { width: w + 32, height: 600 } });
      await recordFrames(page, { focusLastEarly });
      await page.goto(`/iframe.html?id=viewer-genericviewer--${story}&viewMode=story&args=columnWidth:${w}`);
      const rows = (await frames(page)).filter((r) => r.btns.length > 0);
      const last = rows[rows.length - 1];
      await evidence(page, `header-settle-${story}-${w}${focusLastEarly ? '-early-focus' : ''}`);
      // Read the final row once more with the scroll undone, as a reader sees it after the focus leaves.
      expect(last.past, `controls past the edge at the end (early focus ${focusLastEarly})`).toEqual([]);
      settled.push(key(last));
      await page.close();
    }
    expect(settled[1], 'row after an early focus').toBe(settled[0]);
  });
}
