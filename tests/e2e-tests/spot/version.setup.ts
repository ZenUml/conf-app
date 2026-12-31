// Version gate: create one page with a diagram, open it, and read the version
// that the loaded macro reports about itself. No check runs when it differs.
//
// The source is `app_version` of the macro_viewed event (VITE_APP_VERSION of the
// loaded bundle). Not the debug bar: it shows the git tag at build time, which
// on a release build is the previous release. Mixpanel requests are answered
// locally (tests/mixpanel-isolation.ts), so nothing reaches Mixpanel.
import { test as setup, expect } from '../fixtures/mixpanel-test.js';
import { testConfig, TIMEOUTS } from '../config/test-config.js';
import { captureMixpanelEvents } from '../helpers/macroViewedCapture.js';
import { PageCreator } from '../utils/page-creator.js';
import { moveToPvt } from '../tests/insert/insert-helpers.js';
import { saveFixture, screenshot } from './fixture.js';

setup('loaded build is the expected version', async ({ page, context }) => {
  const expected = process.env.EXPECTED_APP_VERSION;
  expect(expected, 'EXPECTED_APP_VERSION').toBeTruthy();
  const events = captureMixpanelEvents(context);

  const pageId = await new PageCreator(page).createTestPage({ sequence: true });
  expect(pageId, 'the test page was created').toMatch(/^\d+$/);
  saveFixture(pageId);
  if (testConfig.isProd) {
    await moveToPvt(page.request, pageId).catch((e) => console.warn(`PVT move failed for ${pageId}: ${e.message}`));
  }

  await page.goto(testConfig.pageUrl(pageId));
  const versions = () => [...new Set(events.macroViewed().map((e) => e.properties.app_version))];
  await expect
    .poll(() => versions().length, { timeout: 2 * TIMEOUTS.FRAME_LOAD, message: 'the macro reported no macro_viewed event' })
    .toBeGreaterThan(0);
  console.log(`Expected ${expected}, loaded ${versions().join(', ')}`);
  await screenshot(page, '00-version');
  expect(versions()).toEqual([expected]);
});
