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

interface Sample { t: number; stage?: string; spill?: string; edit: boolean; btns: string[]; past: string[]; menu: string[] }

/** Records the header row on every animation frame from the first one. */
async function recordFrames(page: Page, options: { focusLastEarly?: boolean; clickMoreEarly?: boolean } = {}) {
  await page.addInitScript(({ focusLastEarly, clickMoreEarly }) => {
    const w = window as unknown as { __rows: unknown[] };
    w.__rows = [];
    // The clock starts at the first frame with a header in it.
    let start = -1;
    let focused = 0;
    let clicked = false;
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
        // An open More menu that runs past the column.
        const menu = [...document.querySelectorAll('[role="menu"]')].filter(vis)
          .filter((e) => { const r = e.getBoundingClientRect(); return r.right > cr.right + 0.5 || r.left < cr.left - 0.5; })
          .map((e) => { const r = e.getBoundingClientRect(); return `menu ${Math.round(r.left - cr.left)}..${Math.round(r.right - cr.left)}`; });
        w.__rows.push({
          t: Math.round(performance.now() - start),
          stage: frame.dataset.stage, spill: frame.dataset.spill,
          edit: !!edge.querySelector('.viewer-act-edit'),
          btns: all.map(label), past, menu,
        });
        // #1608 F2: a reader clicks More in the first painted frame.
        if (clickMoreEarly && !clicked) {
          const more = edge.querySelector('button[aria-label="More"]') as HTMLElement | null;
          if (more) { clicked = true; more.click(); }
        }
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
  }, { focusLastEarly: !!options.focusLastEarly, clickMoreEarly: !!options.clickMoreEarly });
}

async function frames(page: Page): Promise<Sample[]> {
  await page.waitForFunction(() => {
    const rows = (window as unknown as { __rows: Array<{ t: number }> }).__rows;
    return rows.length > 0 && rows[rows.length - 1].t >= 2000;
  }, null, { timeout: 25000 });
  return page.evaluate(() => (window as unknown as { __rows: Sample[] }).__rows);
}

// The whole row, Connect MCP included: its treatment-arm place at the right
// end is taken from the first frame, before the stubbed page-permission
// check answers (#1608 F3), so it no longer moves.
const key = (s: Sample) => JSON.stringify([s.stage, s.spill, s.btns]);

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

// #1608 F2: the row is decided before the first paint, so there is no
// unsettled frame to click into. Every painted frame shows the settled row.
for (const [story, w] of [['staged-header-graph-pages-zoom', 199], ['staged-header-graph-pages-zoom', 221], ['staged-header-graph-zoom', 199], ['staged-header-source-zoom', 260], ['staged-header-embed-sequence', 195], ['staged-header-embed-graph-pages', 221]] as const) {
  test(`${story} at ${w} px: the first painted frame is the settled row`, async ({ page }) => {
    await recordFrames(page);
    await page.goto(`/iframe.html?id=viewer-genericviewer--${story}&viewMode=story&args=columnWidth:${w}`);
    const rows = (await frames(page)).filter((r) => r.btns.length > 0);
    const distinct = [...new Set(rows.map((r) => `${r.t}ms ${key(r)}`).map((k) => k.replace(/^\d+ms /, '')))];
    expect(distinct, `rows seen, first at ${rows[0]?.t} ms`).toHaveLength(1);
  });
}

// #1608 F2: a More menu opened in the first painted frame opens from the
// settled row, so it lies inside the column (it stayed 108 px past the edge
// when the row settled after the click).
for (const [story, w] of [['staged-header-graph-pages-zoom', 199], ['staged-header-graph-pages-zoom', 221], ['staged-header-source-zoom', 260]] as const) {
  test(`${story} at ${w} px: More opened in the first frame stays inside the column`, async ({ page }) => {
    await page.setViewportSize({ width: w + 32, height: 600 });
    await recordFrames(page, { clickMoreEarly: true });
    await page.goto(`/iframe.html?id=viewer-genericviewer--${story}&viewMode=story&args=columnWidth:${w}`);
    const rows = (await frames(page)).filter((r) => r.btns.length > 0);
    await evidence(page, `header-settle-${story}-${w}-early-more`);
    await expect(page.getByRole('menu')).toBeVisible();
    expect(rows.flatMap((r) => r.menu.map((m) => `${r.t}ms ${m}`)), 'menu past the column').toEqual([]);
  });
}
