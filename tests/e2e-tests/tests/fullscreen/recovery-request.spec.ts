import path from 'node:path';
import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import { expectModalClosed, modalContentFrame, modalDialog } from '../../helpers/FullscreenModalHelper.js';
import { openFullscreenViewer, viewerFrame } from '../../helpers/ViewerActionsHelper.js';
import { PageCreator } from '../../utils/page-creator.js';

test.use({ serviceWorkers: 'block' });

test('Lite Fullscreen access request fits wide and narrow viewports and returns to the diagram', { tag: [
  '@test:viewer-actions', '@variant:lite', '@viewer', '@fullscreen', '@sequence', '@paywall',
  '@feature:fullscreen-access-recovery', '@interface:fullscreen-recovery', '@scenario:fullscreen-access-recovery:fullscreen-recovery',
] }, async ({ page, context }, testInfo) => {
  test.skip(!testConfig.isForge || !testConfig.isLite || testConfig.isProd, 'Requires a Lite test installation');
  if (!['lite-dev.atlassian.net', 'lite-stg.atlassian.net'].includes(testConfig.domain)) {
    throw new Error('Fullscreen recovery fixtures are limited to Lite test sites');
  }
  test.setTimeout(90_000);

  const origin = `https://${testConfig.domain}`;
  const creator = new PageCreator(page);
  const { appId, environmentId } = await creator.forgeIdentity();
  const prefix = `/${appId}/${environmentId}/`;
  await context.route(url => url.hostname.endsWith('.zenuml.com') && url.pathname === '/feature-flags'
    && url.searchParams.get('features') === 'PAYWALL_EXEMPT', route =>
    route.fulfill({ json: { PAYWALL_EXEMPT: false }, headers: { 'access-control-allow-origin': '*' } }));
  await context.addInitScript(({ origin, prefix, spaceKey }) => {
    if (window === window.top || !Array.from(location.ancestorOrigins).includes(origin)
      || !location.pathname.startsWith(prefix) || !location.hostname.endsWith('.atlassian-dev.net')) return;

    type Payload = { invokeType?: string; path?: string; method?: string };
    type Bridge = { callBridge(operation: string, payload?: Payload): Promise<unknown> };
    let bridge: Bridge | undefined;
    const response = (body: unknown) => ({ success: true, payload: { status: 200, headers: {}, body } });

    Object.defineProperty(window, '__bridge', {
      configurable: true,
      get: () => bridge,
      set(value: Bridge) {
        const call = value.callBridge.bind(value);
        bridge = {
          ...value,
          async callBridge(operation, payload) {
            if (operation !== 'invoke' || payload?.invokeType !== 'ui-remote-fetch') return call(operation, payload);
            const url = new URL(payload.path ?? '/', origin);
            if (url.pathname === '/metrics-cache/update') return response({});
            if (url.pathname === '/api/fullscreen-recovery' && payload.method !== 'GET') {
              throw new Error('This fixture does not submit or activate Fullscreen requests');
            }
            if (payload.method === 'GET') {
              if (url.pathname === '/metrics-cache/query') {
                return response({ mode: 'legacy', metrics: { total: 100 } });
              }
              if (url.pathname === '/api/space-status') return response({ isPaid: false, decisionKnown: true });
              if (url.pathname === '/api/fullscreen-recovery' && url.searchParams.get('spaceKey') === spaceKey) {
                return response({ snapshot: {
                  state: 'not_requested', limit: 100, serverNow: '2026-12-22T00:00:00Z', policyVersion: 'fullscreen-contact-v1',
                } });
              }
            }
            return call(operation, payload);
          },
        };
      },
    });
  }, { origin, prefix, spaceKey: testConfig.spaceKey });

  const pageId = await creator.createTestPage({ sequence: true });
  try {
    await page.goto(`${origin}/wiki/spaces/${testConfig.spaceKey}/pages/${pageId}`);
    for (const width of [1440, 800]) {
      await test.step(`Fullscreen request at ${width} × 900`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await openFullscreenViewer(page, 'sequence');
        const gate = modalContentFrame(page, 'fullscreen-viewer').getByTestId('fullscreen-recovery-gate');
        await expect(gate.getByRole('heading', { name: 'Fullscreen needs temporary access', exact: true })).toBeVisible();
        const lead = gate.locator('.recovery__lead');
        await expect(lead).toHaveJSProperty('innerText',
          'This space has reached the free limit of 100 diagrams. Request temporary access below. Your 7 days start when you first open a diagram successfully in Fullscreen.\n'
          + 'To zoom in on the page, select Back to diagram and use + if available.');
        await expect(gate.getByRole('group', { name: 'Choose one or more' })).toBeVisible();
        await expect(gate.getByRole('checkbox')).toHaveCount(4);
        for (const name of ['Inspect details on my own', 'Present this diagram to others', 'Discuss it with colleagues', 'Something else']) {
          await expect(gate.getByRole('checkbox', { name, exact: true })).toBeVisible();
        }
        await expect(gate.getByText('Additional context (optional)', { exact: true })).toBeVisible();
        await expect(gate.getByRole('button', { name: 'Request temporary access', exact: true })).toBeDisabled();
        await expect(gate.getByRole('button', { name: 'Plan and usage', exact: true })).toBeVisible();
        const back = gate.getByRole('button', { name: 'Back to diagram', exact: true });
        await expect(back).toBeVisible();

        const layout = await gate.evaluate(el => {
          const heading = el.querySelector('h1')!;
          const copy = el.querySelector('.recovery__lead')!;
          const controls = [...el.querySelectorAll('fieldset, summary, button')];
          const bounds = el.getBoundingClientRect();
          const copyBottom = copy.getBoundingClientRect().bottom;
          const fits = (element: Element) => element.scrollWidth <= element.clientWidth + 1
            && element.scrollHeight <= element.clientHeight + 1;
          return {
            gateFitsFrame: bounds.left >= -1 && bounds.right <= window.innerWidth + 1
              && bounds.top >= -1 && bounds.bottom <= window.innerHeight + 1,
            textFits: fits(heading) && fits(copy),
            bodyAboveControls: controls.every(control => control.getBoundingClientRect().top >= copyBottom),
          };
        });
        await expect(gate).toBeInViewport({ ratio: 0.99 });
        expect(layout).toEqual({ gateFitsFrame: true, textFits: true, bodyAboveControls: true });

        const screenshot = `lite-fullscreen-recovery-${width}.png`;
        const screenshotPath = path.resolve('screenshots', screenshot);
        await modalDialog(page, 'fullscreen-viewer').screenshot({ path: screenshotPath, animations: 'disabled' });
        await testInfo.attach(screenshot, { path: screenshotPath, contentType: 'image/png' });
        await back.click();
        await expectModalClosed(page, 'fullscreen-viewer');
        await expect(viewerFrame(page, 'sequence').getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible();
      });
    }
  } finally {
    await creator.deletePage(pageId);
  }
});
