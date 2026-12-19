import forgeGlobal from '@/model/globals/forgeGlobal'

// The half of the app page A/B test a site is in (see appPageExperiment.ts).
// Kept apart from the flag code so the analytics core can stamp it on every
// event without loading the Forge flag client.
export type AppPageArm = 'new_page' | 'old_page'

// Changing the salt reshuffles every site: only for a new experiment.
export const APP_PAGE_EXPERIMENT_SALT = 'app-page-workspace-ab-v1'

// FNV-1a, 32 bit: stable across browsers, no crypto API needed (sync, so it can
// run inside the analytics enrichment of every event).
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** The half this site is assigned to; undefined without a cloudId. */
export function appPageArm(cloudId: string | undefined | null): AppPageArm | undefined {
  if (!cloudId) return undefined
  return fnv1a(`${APP_PAGE_EXPERIMENT_SALT}:${cloudId}`) % 2 === 0 ? 'new_page' : 'old_page'
}

export function currentAppPageArm(): AppPageArm | undefined {
  return appPageArm(forgeGlobal.forgeContext?.cloudId)
}

/**
 * For the legacy trackEvent path (get_started_* events), which does not run
 * trackAnalyticsEvent's enrichment.
 */
export function appPageArmProp(): { app_page_arm?: AppPageArm } {
  const arm = currentAppPageArm()
  return arm ? { app_page_arm: arm } : {}
}
