import { test as base, type BrowserContext } from '@playwright/test';
import { installMixpanelIsolation } from '../../mixpanel-isolation.js';

export { installMixpanelIsolation } from '../../mixpanel-isolation.js';

/**
 * ADR-0013 release 3 override for E2E. `E2E_LOCAL_FIRST_SYNC=on|off` writes
 * `localStorage['zenuml.localFirstSync']` in every frame before page scripts
 * run, so the Forge macro iframes read local-first-sync-enabled as ON/OFF.
 * The app honours the override in development and staging only, never in
 * production. Unset (CI default) = no init script, the Forge flag decides.
 */
export async function installLocalFirstSyncOverride(
  context: BrowserContext,
  value: string | undefined = process.env.E2E_LOCAL_FIRST_SYNC,
): Promise<boolean> {
  if (value !== 'on' && value !== 'off') return false;
  await context.addInitScript((v) => {
    try {
      localStorage.setItem('zenuml.localFirstSync', v);
    } catch {
      // storage blocked in this frame: nothing to override
    }
  }, value);
  return true;
}

export const test = base.extend<{ mixpanelIsolation: void; localFirstSyncOverride: void }>({
  mixpanelIsolation: [async ({ context }, use) => {
    await installMixpanelIsolation(context);
    await use();
  }, { auto: true }],
  localFirstSyncOverride: [async ({ context }, use) => {
    await installLocalFirstSyncOverride(context);
    await use();
  }, { auto: true }],
});

export * from '@playwright/test';
