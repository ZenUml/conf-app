import { test, expect, type Frame } from '../../fixtures/mixpanel-test.js';
import { installLocalWelcomeHost, installWelcomeFixture, publishedChild } from '../../fixtures/lite-welcome.js';
import { testConfig } from '../../config/test-config.js';
import { PageCreator } from '../../utils/page-creator.js';

const local = process.env.E2E_LITE_WELCOME_LOCAL_ORIGIN;
// The scheduled insert project runs without variant tag filtering.
test.skip(
  testConfig.isProd || !['lite', 'full'].includes(testConfig.productType) || (!local && !testConfig.isForge),
  'The survey requires a local host or a non-production Lite or Full Forge installation',
);
test.use({ serviceWorkers: 'block' });
if (local) test.use({ storageState: { cookies: [], origins: [] } });

test('Survey keeps priority, supports multiple choices and retries a rejected submission', { tag: [
  '@test:page-actions', '@feedback', '@variant:lite', '@variant:full', '@page-banner',
  '@feature:targeted-survey', '@interface:page-banner', '@scenario:targeted-survey:page-banner',
] }, async ({ page, context }) => {
  const origin = new URL(local ?? `https://${testConfig.domain}`).origin;
  const allowed = local ? ['localhost', '127.0.0.1'] : ['lite-dev.atlassian.net', 'lite-stg.atlassian.net', 'full-stg.atlassian.net'];
  if (!allowed.includes(new URL(origin).hostname)) throw new Error('Survey fixture requires an isolated test site');
  const identity = local ? { appId: 'test-app', environmentId: 'test-env' } : await new PageCreator(page).forgeIdentity();
  const target = { ...identity, origin, local: !!local, survey: true };
  const calls = await installWelcomeFixture(context, target);
  const path = local ? '/wiki/spaces/DEMO/pages/42' : await publishedChild(page, origin);
  if (local) await installLocalWelcomeHost(context, target, path);
  await page.goto(origin + path);
  const prefix = `/${identity.appId}/${identity.environmentId}/`;
  const survey = (frame: Frame) =>
    frame.getByRole('region', { name: 'ZenUML feedback survey' });
  let host: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (frame.url().includes(prefix) && await survey(frame).isVisible().catch(() => false)) {
        host = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 35000 }).toBe(true);
  const banner = survey(host!);
  await banner.getByRole('button', { name: 'Share feedback' }).click();
  const send = banner.getByRole('button', { name: 'Send feedback' });
  await expect(send).toBeDisabled();
  for (const name of ['Editing', 'Display']) await banner.getByRole('checkbox', { name }).check();
  await banner.getByRole('textbox').fill('Test response');
  await send.click();
  await expect(banner.getByRole('alert')).toContainText('Please try again');
  await send.click();
  await expect(banner).toContainText('Thank you');
  await expect.poll(() => calls.closedBanners, { timeout: 10000 }).toBeGreaterThan(0);
  expect(calls.claims).toBe(0);
});
