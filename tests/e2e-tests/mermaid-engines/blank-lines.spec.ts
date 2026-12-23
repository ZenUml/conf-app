import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/mixpanel-test.js';

// WebKit measures the zero-width space Mermaid 12 puts on an empty label line
// as 0 x 0, and every engine measures a line of plain spaces as 0 x 0. Mermaid
// reads 0 x 0 as "this document has no layout" and gives up on the diagram.
// patches/mermaid@12.4.1.patch fixes both runtime builds; see patches/README.md.

const HOST = '/tests/e2e-tests/mermaid-engines/host.html';
const NO_LAYOUT = 'svg element not in render tree';

type Build = 'viewer' | 'core';
type HostWindow = typeof window & {
  mermaidHost: { mountViewer(code: string): void; renderCore(code: string): Promise<void> };
};
type Box = { text: string; top: number; bottom: number };

const message = (label: string) => `sequenceDiagram\n  A->>B: ${label}\n  B-->>A: after`;
const note = (label: string) => `sequenceDiagram\n  A->>B: before\n  Note over A,B: ${label}\n  B-->>A: after`;
const participant = (label: string) => `sequenceDiagram\n  participant A as ${label}\n  A->>B: after`;
const loop = (label: string) => `sequenceDiagram\n  loop ${label}\n    A->>B: inside\n  end\n  B-->>A: after`;

/** Opens the host page and collects the messages Mermaid.vue logs when it gives up on a render. */
async function openHost(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', async (entry) => {
    if (entry.type() !== 'error' || !entry.text().startsWith('mermaid render error')) return;
    errors.push(await entry.args()[1].evaluate((error) => String(error.message)));
  });
  await page.goto(HOST);
  await page.waitForFunction(() => 'mermaidHost' in window);
  return errors;
}

/** Draw `code` and return every visible text line, top to bottom, plus the note and arrow positions. */
async function draw(page: Page, build: Build, code: string) {
  const errors = await openHost(page);
  if (build === 'core') {
    await page.evaluate((source) => (window as HostWindow).mermaidHost.renderCore(source), code);
  } else {
    await page.evaluate((source) => (window as HostWindow).mermaidHost.mountViewer(source), code);
    await expect.poll(async () => errors[0]
      ?? (await page.locator('#app svg[aria-roledescription="sequence"]').count() ? 'rendered' : 'pending'),
    ).toBe('rendered');
  }
  return page.locator('#app svg[aria-roledescription="sequence"]').evaluate((svg) => {
    // SVG user units, so the viewer's fit-to-width scale does not matter.
    const box = (el: SVGGraphicsElement) => {
      const { y, height } = el.getBBox();
      return { top: y, bottom: y + height };
    };
    const texts = [...svg.querySelectorAll<SVGTextElement>('text')]
      .filter((el) => el.textContent!.replace(/[\s\u200b]/g, '') !== '')
      .map((el) => ({ text: el.textContent!.trim(), ...box(el) }));
    const rect = svg.querySelector<SVGRectElement>('rect.note');
    const arrows = [...svg.querySelectorAll<SVGLineElement>('line[data-et="message"]')].map((el) => box(el).top);
    const messageLines = [...svg.querySelectorAll('text.messageText')].map((el) => el.textContent);
    return { texts, note: rect && box(rect), arrows, messageLines };
  });
}

const line = (texts: Box[], text: string) => {
  const found = texts.find((item) => item.text === text);
  expect(found, `"${text}" is drawn`).toBeTruthy();
  return found!;
};

// A rendered 16 px line is 17 to 19 units high in the fonts CI and macOS use.
const LINE = 12;

for (const build of ['viewer', 'core'] as const) {
  test.describe(`${build} build`, () => {
    for (const [name, blank, drawn] of [['empty', '<br/><br/>', '\u200b'], ['spaces only', '<br/> <br/>', ' ']] as const) {
      test(`message: ${name} line keeps its height`, async ({ page }) => {
        const plain = await draw(page, build, message('hi<br/>there'));
        const spaced = await draw(page, build, message(`hi${blank}there`));
        expect(line(spaced.texts, 'there').top - line(spaced.texts, 'hi').bottom).toBeGreaterThan(LINE);
        expect(line(spaced.texts, 'there').bottom).toBeLessThanOrEqual(spaced.arrows[0] + 1);
        expect(spaced.arrows[0] - plain.arrows[0]).toBeGreaterThan(LINE);
        // Inline edit compares drawn lines with the source (codec/parity.ts).
        expect(spaced.messageLines.slice(0, 3)).toEqual(['hi', drawn, 'there']);
      });

      test(`note: ${name} line keeps its height and stays inside the box`, async ({ page }) => {
        const plain = await draw(page, build, note('one<br/>two'));
        const spaced = await draw(page, build, note(`one${blank}two`));
        expect(line(spaced.texts, 'two').top - line(spaced.texts, 'one').bottom).toBeGreaterThan(LINE);
        const height = (item: typeof spaced) => item.note!.bottom - item.note!.top;
        expect(height(spaced) - height(plain)).toBeGreaterThan(LINE);
        expect(line(spaced.texts, 'one').top).toBeGreaterThanOrEqual(spaced.note!.top);
        expect(line(spaced.texts, 'two').bottom).toBeLessThanOrEqual(spaced.note!.bottom);
        expect(line(spaced.texts, 'after').top).toBeGreaterThan(spaced.note!.bottom);
      });
    }

    test('message: trailing line break keeps its height', async ({ page }) => {
      const plain = await draw(page, build, message('hi'));
      const spaced = await draw(page, build, message('hi<br/>'));
      expect(spaced.arrows[0] - plain.arrows[0]).toBeGreaterThan(LINE);
    });

    test('participant: trailing line break renders', async ({ page }) => {
      const { texts } = await draw(page, build, participant('Alice<br/>'));
      // Header and mirrored footer.
      expect(texts.filter((item) => item.text === 'Alice')).toHaveLength(2);
    });

    test('loop title: empty line keeps its height', async ({ page }) => {
      const { texts } = await draw(page, build, loop('one<br/><br/>two'));
      expect(line(texts, '[one').top).toBeLessThan(line(texts, 'two]').top - LINE);
      expect(line(texts, 'two]').bottom).toBeLessThan(line(texts, 'inside').top);
    });
  });
}

// The viewer waits for layout and retries because Mermaid throws this exact
// error when nothing can be measured. A blank line must not turn that into a
// zero-size "success".
test.describe('no layout', () => {
  const setBodyDisplay = (page: Page, display: string) =>
    page.evaluate((value) => { document.body.style.display = value; }, display);
  const sources = {
    'plain text': message('hi'),
    'an empty line': message('hi<br/><br/>there'),
    'a line of spaces': note('one<br/> <br/>two'),
    'only empty lines': message('<br/>'),
  };

  for (const [name, code] of Object.entries(sources)) {
    test(`${name}: the core build still reports it`, async ({ page }) => {
      await openHost(page);
      await setBodyDisplay(page, 'none');
      const outcome = await page.evaluate((source) =>
        (window as HostWindow).mermaidHost.renderCore(source).then(() => 'rendered', (error) => String(error.message)), code);
      expect(outcome).toBe(NO_LAYOUT);
    });

    test(`${name}: the viewer waits, then renders once there is layout`, async ({ page }) => {
      const errors = await openHost(page);
      await setBodyDisplay(page, 'none');
      await page.evaluate((source) => (window as HostWindow).mermaidHost.mountViewer(source), code);
      const svg = page.locator('#app svg[aria-roledescription="sequence"]');
      await page.waitForTimeout(1500);
      expect(await svg.count()).toBe(0);
      await setBodyDisplay(page, '');
      await expect(svg).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('a hidden iframe renders an empty line once shown', async ({ page, browserName }) => {
    const errors = await openHost(page);
    await page.evaluate((src) => {
      const iframe = document.createElement('iframe');
      iframe.id = 'hidden';
      iframe.style.cssText = 'display:none;width:800px;height:600px;border:0';
      iframe.src = src;
      document.body.appendChild(iframe);
    }, HOST);
    const frame = (await (await page.waitForSelector('#hidden', { state: 'attached' })).contentFrame())!;
    await expect.poll(() => frame.evaluate(() => 'mermaidHost' in window)).toBe(true);
    await frame.evaluate((source) => (window as HostWindow).mermaidHost.mountViewer(source), sources['an empty line']);
    const svg = frame.locator('#app svg[aria-roledescription="sequence"]');
    await page.waitForTimeout(1500);
    // WebKit lays out a display:none iframe, so it can draw at once; Chromium cannot.
    if (browserName === 'chromium') expect(await svg.count()).toBe(0);
    await page.evaluate(() => { document.querySelector<HTMLElement>('#hidden')!.style.display = 'block'; });
    await expect(svg).toBeVisible();
    expect(errors).toEqual([]);
  });
});
