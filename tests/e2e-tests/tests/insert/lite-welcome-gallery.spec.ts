import { test, expect, type Frame, type Page } from '../../fixtures/mixpanel-test.js';
import { installLocalWelcomeHost, installWelcomeFixture, publishedChild } from '../../fixtures/lite-welcome.js';
import { testConfig } from '../../config/test-config.js';
import { PageCreator } from '../../utils/page-creator.js';

const local = process.env.E2E_LITE_WELCOME_LOCAL_ORIGIN;
const examples = [
  ['From payment to shipping', 'svg.flowchart .node'],
  ['One login, two apps', 'svg.flowchart .node'],
  ['How store services interact', 'svg g[transformOrigin] text'],
  ['Look up an order', '.sequence-diagram .participant'],
  ['Order status changes', 'svg.statediagram .node'],
  ['Plan a product release', 'svg[aria-roledescription="gantt"] .task'],
];

test.use({ serviceWorkers: 'block' });
if (local) test.use({ storageState: { cookies: [], origins: [] } });

// Confluence can take several seconds to attach a new Forge iframe after the URL changes.
const forgeFrameTimeout = 35000;

async function frameWithHeading(page: Page, path: string, name: string): Promise<Frame> {
  let result: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (!frame.url().includes(path)) continue;
      if (await frame.getByRole('heading', { name, exact: true }).isVisible().catch(() => false)) {
        result = frame;
        return true;
      }
    }
    return false;
  }, { timeout: forgeFrameTimeout, message: `Find "${name}" in the chosen Forge install` }).toBe(true);
  return result!;
}

test('Lite welcome opens when someone else created the diagram, shows the gallery and stays closed on refresh', { tag: [
  '@test:page-actions', '@variant:lite', '@page-banner', '@modal', '@route', '@openapi',
  '@feature:lite-welcome', '@interface:page-banner', '@interface:welcome-dialog', '@interface:diagram-gallery',
  '@scenario:lite-welcome:page-banner', '@scenario:lite-welcome:welcome-dialog', '@scenario:lite-welcome:diagram-gallery',
] }, async ({ page, context }) => {
  test.skip(!local && (!testConfig.isForge || !testConfig.isLite || testConfig.isProd), 'Requires an isolated Lite test installation');

  const origin = new URL(local ?? `https://${testConfig.domain}`).origin;
  const hostname = new URL(origin).hostname;
  if (local ? !['127.0.0.1', 'localhost'].includes(hostname) : !['lite-dev.atlassian.net', 'lite-stg.atlassian.net'].includes(hostname)) {
    throw new Error('Welcome fixture is limited to loopback and Lite test sites');
  }
  const identity = local
    ? { appId: 'test-app', environmentId: 'test-env' }
    : await new PageCreator(page).forgeIdentity();
  const prefix = `/${identity.appId}/${identity.environmentId}/`;
  const returnPath = local ? '/wiki/spaces/DEMO/pages/42' : await publishedChild(page, origin);
  const original = (url: URL) => url.origin === origin &&
    (url.pathname === returnPath || url.pathname.startsWith(`${returnPath}/`));
  const gallery = (url: URL) => url.origin === origin && url.pathname === `/wiki/apps${prefix}zenuml-diagram-gallery`;

  const target = { ...identity, origin, local: !!local, savedDiagram: 'other' as const };
  const calls = await installWelcomeFixture(context, target);
  if (local) await installLocalWelcomeHost(context, target, returnPath);
  expect(returnPath).toMatch(/\/\d+$/);
  await page.goto(origin + returnPath);
  await page.waitForURL(original);

  const welcome = await frameWithHeading(page, prefix, 'Welcome to ZenUML Lite');
  expect(calls.creatorSearches).toBe(1);
  expect(calls.listingReads).toBe(0);
  await expect(welcome.getByRole('tab', { name: 'Mermaid', selected: true })).toBeVisible();
  await expect.soft(welcome.locator('.copy')).toContainText('Keep diagrams and API details on the same page as your team’s decisions.', { timeout: 1000 });
  await expect.soft(welcome.locator('.copy')).toContainText('A macro is a content block.', { timeout: 1000 });
  await expect.soft(welcome.locator('.instruction')).toHaveText('Type /ZenUML in the editor to insert one.', { timeout: 1000 });
  await expect(welcome.locator('kbd')).toHaveText(['/', 'ZenUML']);
  const previewLayout = () => welcome.getByRole('tablist').evaluate(tabs => {
    const dialog = tabs.closest('section')!;
    const panelId = tabs.querySelector('[aria-selected="true"]')!.getAttribute('aria-controls')!;
    const panel = document.getElementById(panelId)!;
    const row = tabs.getBoundingClientRect();
    const card = panel.getBoundingClientRect();
    return {
      tabTop: row.top, tabHeight: row.height, cardTop: card.top, cardHeight: card.height,
      dialogHeight: dialog.getBoundingClientRect().height,
    };
  });
  const tab = welcome.getByRole('tab', { selected: true });
  const primary = welcome.getByRole('button', { name: 'View more diagrams' });
  const close = welcome.getByRole('button', { name: 'Close welcome' });
  const title = welcome.getByRole('heading', { name: 'Welcome to ZenUML Lite', exact: true });
  await expect(title).toBeFocused();
  for (const key of ['Space', 'Enter']) {
    await page.keyboard.press(key);
    await expect(title).toBeVisible();
    await expect(title).toBeFocused();
    await expect(page).toHaveURL(original);
  }
  for (const [key, target] of [
    ['Shift+Tab', tab], ['Tab', primary], ['Tab', close], ['Tab', tab],
    ['Tab', primary], ['Shift+Tab', tab], ['Shift+Tab', close],
  ] as const) {
    await page.keyboard.press(key);
    expect.soft(await target.evaluate(el => el === document.activeElement && el.matches(':focus-visible')
      && getComputedStyle(el).outlineStyle !== 'none'), key).toBe(true);
  }
  // Forge caps the 950 px dialog at viewport width minus 120 px.
  if (local) {
    const iframe = await welcome.frameElement();
    for (const width of [648, 904, 950]) {
      await iframe.evaluate((el, w) => { if (el instanceof HTMLIFrameElement) el.style.width = w + 'px'; }, width);
      await title.focus();
      await page.keyboard.press('Tab');
      await expect(primary).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(tab).toBeFocused();
      for (const name of ['Mermaid', 'draw.io', 'OpenAPI']) {
        await welcome.getByRole('tab', { name }).click();
        const panel = welcome.getByRole('tabpanel');
        await expect(panel.locator('img')).toBeVisible();
        await panel.locator('img').evaluate((image: HTMLImageElement) => image.decode());
        const clipped = await panel.evaluate(panel => {
          const copy = document.querySelector('.copy')!;
          if (copy.scrollHeight > copy.clientHeight || copy.querySelector('.where')!.getBoundingClientRect().bottom > innerHeight) return true;
          const macro = panel.querySelector('.macro')!.getBoundingClientRect();
          const image = panel.querySelector('img');
          if (!image?.complete || !image.naturalWidth) return true;
          const preview = image.getBoundingClientRect();
          return preview.right > macro.right || preview.left < macro.left || preview.bottom > macro.bottom
            || document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth;
        });
        expect.soft(clipped, name + ' at ' + width).toBe(false);
      }
    }
    await welcome.getByRole('tab', { name: 'Mermaid' }).click();
  }
  await expect.soft(welcome.getByRole('tabpanel').locator('h2')).toHaveText('From payment to shipping', { timeout: 500 });
  const mermaid = await previewLayout();
  await welcome.getByRole('tab', { name: 'draw.io' }).click();
  await expect.soft(welcome.getByRole('tabpanel').locator('h2')).toHaveText('How store services interact', { timeout: 500 });
  const drawio = await previewLayout();
  await welcome.getByRole('tab', { name: 'OpenAPI' }).click();
  await expect.soft(welcome.getByRole('tabpanel').locator('h2')).toHaveText('Look up an order', { timeout: 500 });

  expect({ drawio, openapi: await previewLayout() }).toEqual({ drawio: mermaid, openapi: mermaid });

  await welcome.getByRole('button', { name: 'View more diagrams' }).click();
  await page.waitForURL(gallery);
  const galleryFrame = await frameWithHeading(page, prefix, 'ZenUML Diagram Gallery');
  await expect(galleryFrame.getByRole('listitem')).toHaveCount(examples.length);
  for (const [title, output] of examples) {
    const card = galleryFrame.getByRole('button', { name: new RegExp(title) });
    const drawing = card.locator(output).first();
    await expect(drawing).toBeVisible({ timeout: 20000 });
    if (title === 'From payment to shipping') {
      await expect(card.locator('.node.success rect.label-container')).toHaveCSS('fill', 'rgb(220, 255, 241)');
      await expect(card.locator('.edgeLabel p').first()).toHaveCSS('background-color', 'rgb(244, 248, 253)');
    } else if (title === 'One login, two apps') {
      await expect(card.locator('.node.identity rect.label-container').first()).toHaveCSS('fill', 'rgb(243, 240, 255)');
    } else if (title === 'How store services interact') {
      await expect.soft(card.locator('svg path[stroke="#62748e" i]').first()).toBeAttached({ timeout: 1500 });
    } else if (title === 'Order status changes') {
      await expect(card.locator('.node.exception rect.label-container')).toHaveCSS('fill', 'rgb(255, 247, 214)');
    } else if (title === 'Plan a product release') {
      await expect(card.locator('.task.milestone')).toHaveCSS('fill', 'rgb(56, 139, 255)');
    }
    const originalNode = await drawing.elementHandle();
    const viewport = page.viewportSize()!;
    if (local && title === 'Look up an order') {
      await page.setViewportSize({ width: 850, height: 425 });
      await card.press('Enter');
    } else {
      await card.click();
    }
    const dialog = galleryFrame.getByRole('dialog', { name: title, exact: true });
    await expect(dialog).toBeVisible();
    const enlarged = dialog.locator(output).first();
    await expect(enlarged).toBeVisible();
    expect(await enlarged.evaluate((node, original) => node === original, originalNode)).toBe(true);
    if (title === 'Look up an order') {
      expect.soft(await dialog.locator('.theme-purple').count()).toBeGreaterThan(0);
      if (local) {
        await expect.configure({ soft: true }).poll(async () => {
          const box = await dialog.boundingBox();
          return !!box && box.y >= 0 && box.y + box.height <= 425;
        }, { timeout: 2000 }).toBe(true);
        await expect.soft(dialog.getByText('Scroll for more')).toBeVisible({ timeout: 1000 });
        const region = dialog.locator('.viewport');
        await region.press('End');
        await expect(dialog.getByText('Scroll for more')).toBeHidden();
        await page.setViewportSize(viewport);
      }
      let release!: () => void;
      const blocked = new Promise<void>(resolve => { release = resolve; });
      if (local) await page.route(/swagger-ui.*[.]js/, async route => {
        await blocked;
        await route.continue();
      });
      await dialog.getByRole('button', { name: 'OpenAPI docs', exact: true }).click();
      const loading = dialog.getByRole('status');
      if (local) await expect.soft(loading).toHaveText('Loading API documentation…', { timeout: 1500 });
      release();
      const get = dialog.locator('.swagger-ui .opblock-get');
      await expect(get).toContainText('/orders/{id}', { timeout: 20000 });
      await expect(dialog.locator('.swagger-ui .opblock-post')).toContainText('/orders');
      await expect(loading).toBeHidden();
      await get.locator('.opblock-summary-control').click();
      await expect(get.locator('.parameters')).toContainText('id');
      await expect(dialog.getByRole('button', { name: 'Try it out' })).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Sequence', exact: true }).click();
      await expect(enlarged).toBeVisible();
    }
    await dialog.getByRole('button', { name: 'Close example', exact: true }).press('Escape');
    await expect(dialog).toBeHidden();
    await expect(card).toBeFocused();
  }

  const closedBeforeReturn = calls.closedBanners;
  await galleryFrame.getByRole('button', { name: 'Back to page' }).click();
  await page.waitForURL(original);
  await expect.poll(() => calls.closedBanners, { timeout: forgeFrameTimeout }).toBeGreaterThan(closedBeforeReturn);
  const closedBeforeReload = calls.closedBanners;
  await page.reload();
  await page.waitForURL(original);
  // Observe this load's banner finish before asserting absence.
  await expect.poll(() => calls.closedBanners, { timeout: forgeFrameTimeout }).toBeGreaterThan(closedBeforeReload);
  expect(calls.claims).toBe(1);
  for (const frame of page.frames().filter(frame => frame.url().includes(prefix))) {
    await expect(frame.getByRole('heading', { name: 'Welcome to ZenUML Lite' })).toBeHidden();
  }
});

for (const [caseName, reason, fixture] of [
  ['already created', 'already_created', { savedDiagram: 'own' }],
  ['creator timeout', 'creator_timeout', { creatorFailure: 'timeout' }],
  ['creator failure', 'creator_failed', { creatorFailure: 'error' }],
  ['normal display', undefined, { savedDiagram: 'other' }],
] as const) {
  test(`Lite welcome skip telemetry: ${caseName}`, { tag: [
    '@test:page-actions', '@variant:lite', '@page-banner', '@modal', '@feature:lite-welcome',
    '@interface:page-banner', '@scenario:lite-welcome:page-banner',
  ] }, async ({ page, context }, testInfo) => {
    test.skip(!local && (!testConfig.isForge || !testConfig.isLite || testConfig.isProd), 'Requires an isolated Lite test installation');
    const origin = new URL(local ?? `https://${testConfig.domain}`).origin;
    const host = new URL(origin).hostname;
    expect(local ? ['127.0.0.1', 'localhost'] : ['lite-dev.atlassian.net', 'lite-stg.atlassian.net']).toContain(host);
    const identity = local ? { appId: 'test-app', environmentId: 'test-env' } : await new PageCreator(page).forgeIdentity();
    const path = local ? '/wiki/spaces/DEMO/pages/42' : await publishedChild(page, origin);
    const target = { ...identity, ...fixture, origin, local: !!local, coldClose: true };
    const calls = await installWelcomeFixture(context, target);
    if (local) await installLocalWelcomeHost(context, target, path);
    await context.route(/(?:mixpanel\.com|mxpnl\.com|clarity\.ms)\/|stats\.zenuml\.com\/clarity\//i, route => {
      if (new URL(route.request().url()).hostname.endsWith('mixpanel.com')) return route.fallback();
      return route.abort();
    });
    const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
    let skipFrame: import('@playwright/test').Frame | undefined;
    context.on('request', request => {
      const url = new URL(request.url());
      if (!url.hostname.endsWith('mixpanel.com') || url.pathname.replace(/\/$/, '') !== '/track') return;
      const data = new URLSearchParams(request.postData() ?? url.search).get('data');
      if (!data) return;
      const rows = JSON.parse(/^[\[{]/.test(data) ? data : Buffer.from(data, 'base64').toString());
      for (const row of [rows].flat()) {
        if (row.event === 'welcome_skipped') skipFrame = request.frame();
        if (['welcome_skipped', 'welcome_shown'].includes(row.event)) events.push(row);
      }
    });

    await page.goto(origin + path);
    if (reason) {
      await expect.poll(() => events.map(row => [row.event, row.properties.reason]), { timeout: forgeFrameTimeout })
        .toEqual([['welcome_skipped', reason]]);
      expect(calls.claims).toBe(0);
      await expect.poll(() => calls.closedBanners, { timeout: forgeFrameTimeout }).toBeGreaterThan(0);
      await expect.poll(async () => {
        if (!skipFrame || skipFrame.isDetached()) return true;
        const element = await skipFrame.frameElement();
        return !(await element.isVisible());
      }, { timeout: forgeFrameTimeout }).toBe(true);
      const { properties } = events[0];
      expect(properties).toMatchObject({
        welcome_experiment: 'lite-welcome-v1', welcome_arm: 'welcome', welcome_skip_backfilled: false,
      });
      expect(properties.welcome_skip_occurred_at_ms).toEqual(expect.any(Number));
      for (const key of ['page_id', 'content_id', 'custom_content_id', 'macro_uuid', 'confluence_space', '$current_url',
        '$referrer', '$initial_referrer', '$referring_domain', '$initial_referring_domain', '$pathname', '$host', 'title', 'body']) {
        expect(properties).not.toHaveProperty(key);
      }
      // Capture the actual intercepted event without any tenant identifiers.
      await page.evaluate(({ caseName, reason }) => {
        const output = document.createElement('pre');
        output.id = 'welcome-skip-evidence';
        output.style.cssText = 'position:fixed;top:20px;left:20px;z-index:2147483647;padding:24px;background:white;color:#172b4d;font:18px monospace;border:1px solid';
        output.textContent = `Product fixture: ${caseName}\nIntercepted Mixpanel event: welcome_skipped\nreason: ${reason}`;
        document.body.appendChild(output);
      }, { caseName, reason: String(properties.reason) });
      await testInfo.attach('intercepted-telemetry', { body: await page.locator('#welcome-skip-evidence').screenshot(), contentType: 'image/png' });
    } else {
      const iframe = await frameWithHeading(page, `/${identity.appId}/${identity.environmentId}/`, 'Welcome to ZenUML Lite');
      await expect.poll(() => events.map(row => row.event), { timeout: forgeFrameTimeout }).toEqual(['welcome_shown']);
      expect(calls.claims).toBe(1);
      await testInfo.attach('normal-welcome', { body: await (await iframe.frameElement()).screenshot(), contentType: 'image/png' });
    }
    expect(calls.lookups).toBeGreaterThanOrEqual(1);
    expect(calls.creatorSearches).toBeGreaterThanOrEqual(1);
    expect(calls.creatorSearches).toBeLessThanOrEqual(calls.lookups);
    await testInfo.attach('intercepted-events', {
      body: JSON.stringify(events.map(row => ({ event: row.event, reason: row.properties.reason }))),
      contentType: 'application/json',
    });
  });
}

if (local) {
  test('Space on the welcome title keeps an overflowing preview in place', async ({ context, page }) => {
    const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true };
    const path = '/wiki/spaces/DEMO/pages/42';
    await installWelcomeFixture(context, target);
    await installLocalWelcomeHost(context, target, path);
    await page.goto(local + path);

    const welcome = page.frameLocator('.modal');
    const title = welcome.getByRole('heading', { name: 'Welcome to ZenUML Lite', exact: true });
    await expect(title).toBeFocused();
    const probe = await title.evaluateHandle(heading => {
      const dialog = heading.closest('section')!;
      const tabs = dialog.querySelector('[role="tablist"]')!;
      const preview = dialog.querySelector('#preview-panel-mermaid')!;
      // Reproduce the measured CI content height inside the 460 px iframe.
      dialog.style.minHeight = '478.1875px';
      const snapshot = () => ({
        scrollY: window.scrollY,
        tabsTop: tabs.getBoundingClientRect().top,
        previewTop: preview.getBoundingClientRect().top,
      });
      const before = snapshot();
      const samples: ReturnType<typeof snapshot>[] = [];
      window.addEventListener('scroll', () => samples.push(snapshot()));
      return { before, samples, snapshot, overflow: document.documentElement.scrollHeight - innerHeight };
    });
    const { before, overflow } = await probe.evaluate(({ before, overflow }) => ({ before, overflow }));
    expect(overflow).toBeGreaterThan(0);
    expect(before.scrollY).toBe(0);

    await page.keyboard.press('Space');
    const positions = await probe.evaluate(async ({ samples, snapshot }) => {
      // Include intermediate scroll events during Chromium's Space animation.
      await new Promise(resolve => setTimeout(resolve, 300));
      return [...samples, snapshot()];
    });
    expect(positions).toEqual(positions.map(() => before));
    await expect(title).toBeFocused();
  });

  test('an unassigned Lite page uses the existing survey lookup and never claims', async ({ context, page }) => {
    const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true, unassigned: true };
    const path = '/wiki/spaces/DEMO/pages/42';
    const calls = await installWelcomeFixture(context, target);
    await installLocalWelcomeHost(context, target, path);
    await page.goto(local + path);
    await expect.poll(() => calls.closedBanners, { timeout: forgeFrameTimeout }).toBe(1);
    expect(calls.lookups).toBe(1);
    expect(calls.creatorSearches).toBe(0);
    expect(calls.diagramReads).toBe(0);
    expect(calls.listingReads).toBe(0);
    expect(calls.claims).toBe(0);
    await expect(page.locator('.modal')).toHaveCount(0);
  });

  for (const [savedDiagram, shouldShow, expectedDetail] of [
    ['own', false, 1],
    ['edited', true, 0],
    ['sample', true, 1],
  ] as const) {
    test(`creator lookup handles ${savedDiagram} diagrams before claiming`, async ({ page, context }) => {
      const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true, savedDiagram };
      const path = '/wiki/spaces/DEMO/pages/42';
      const calls = await installWelcomeFixture(context, target);
      await installLocalWelcomeHost(context, target, path);
      await page.goto(local + path);
      if (shouldShow) {
        await expect(page.frameLocator('.modal').getByRole('heading', { name: 'Welcome to ZenUML Lite' })).toBeVisible();
      } else {
        await expect.poll(() => calls.closedBanners).toBe(1);
        await expect(page.locator('.modal')).toHaveCount(0);
      }
      expect(calls.creatorSearches).toBe(1);
      expect(calls.diagramReads).toBe(expectedDetail);
      expect(calls.claims).toBe(Number(shouldShow));
    });
  }

  for (const creatorFailure of ['error', 'incomplete', 'timeout'] as const) {
    test(`creator lookup ${creatorFailure} leaves the claim available on reload`, async ({ page, context }) => {
      const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true, creatorFailure };
      const path = '/wiki/spaces/DEMO/pages/42';
      const calls = await installWelcomeFixture(context, target);
      await installLocalWelcomeHost(context, target, path);
      await page.goto(local + path);
      await expect.poll(() => calls.closedBanners).toBe(1);
      expect(calls.creatorSearches).toBe(1);
      expect(calls.claims).toBe(0);
      await expect(page.locator('.modal')).toHaveCount(0);
      await page.reload();
      await expect(page.frameLocator('.modal').getByRole('heading', { name: 'Welcome to ZenUML Lite' })).toBeVisible();
      expect(calls.creatorSearches).toBe(2);
      expect(calls.claims).toBe(1);
    });
  }

  test('ordinary entry does not ship the gallery or call the bridge before bootstrap', async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(window, { __bridge: { callBridge: () => { document.title = 'extra bridge call'; } } });
    });
    await page.route('**/src/forgeIndex.ts*', route => route.abort());
    const result = await page.goto(local + '/index.html?ordinary');
    expect.soft(await page.title()).not.toBe('extra bridge call');
    expect(await result!.text()).not.toMatch(/gallery-loading|Loading examples…/);
  });

  test('Apps gallery paints six placeholders while the viewer loads without survey attribution', async ({ page, context }) => {
    const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true, unassigned: true };
    const calls = await installWelcomeFixture(context, target);
    await installLocalWelcomeHost(context, target, '/wiki/spaces/DEMO/pages/42');
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/liteWelcome/Gallery.vue*', async route => { await pending; await route.continue(); });
    await page.goto(local + '/wiki/apps/test-app/test-env/zenuml-diagram-gallery', { waitUntil: 'commit' });
    const frame = page.frameLocator('.gallery');
    try {
      await expect.soft(frame.locator('[aria-busy=true] li')).toHaveCount(6, { timeout: 5000 });
    } finally { release(); }
    await expect(frame.getByRole('button', { name: /From payment to shipping/ })).toBeVisible({ timeout: 15000 });
    expect(calls.lookups).toBe(0);
  });

  test('two real tabs share a single welcome claim', async ({ page, context }) => {
    const target = { appId: 'test-app', environmentId: 'test-env', origin: local, local: true };
    const calls = await installWelcomeFixture(context, target);
    const path = '/wiki/spaces/DEMO/pages/42';
    await installLocalWelcomeHost(context, target, path);
    const pages = [page, await context.newPage()];
    await Promise.all(pages.map(tab => tab.goto(local + path)));
    await expect.poll(() => calls.lookups).toBe(2);
    await expect.poll(() => calls.closedBanners).toBe(1);
    const dialogs = await Promise.all(pages.map(tab => tab.locator('.modal').count()));
    expect(dialogs.sort()).toEqual([0, 1]);
    expect(calls.claims).toBe(1);
  });
}
