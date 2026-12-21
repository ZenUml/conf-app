import { resolveAppPageWorkspaceSwitch, type AppPageWorkspaceSwitch } from '@/apis/aiTitleFeatureFlag'
import { currentAppPageArm, type AppPageArm } from './appPageArm'

export { appPageArm, currentAppPageArm, APP_PAGE_EXPERIMENT_SALT, type AppPageArm } from './appPageArm'

/**
 * App page A/B test (owner decision 2026-12-19): half of the sites see the new
 * app page (AppPage.vue), half keep the old one (GetStarted.vue), compared
 * side by side.
 *
 * The half is a pure function of the site's cloudId, so a site stays in the
 * same half on every load, for every user, in Lite and in Full, and every
 * iframe can stamp it on its events without a lookup (`app_page_arm`). The
 * Forge flag `app-page-workspace-enabled` only decides whether the test runs
 * for a site: off (or absent) shows everyone the old page, and a rule serving
 * false to named sites keeps them out. Bucketing in code rather than in a
 * percentage rule of the flag keeps the assignment known and testable, and
 * keeps it on the events even where the flag is off.
 */
export interface AppPageAssignment {
  arm: AppPageArm | undefined
  /** The flag let the test run for this site (an override counts as not running). */
  experimentOn: boolean
  /** The page to render. */
  showWorkspace: boolean
  switchState: AppPageWorkspaceSwitch
}

export function decideAppPage(arm: AppPageArm | undefined, switchState: AppPageWorkspaceSwitch): AppPageAssignment {
  const experimentOn = switchState === 'on'
  const showWorkspace = switchState === 'override_on' || (experimentOn && arm === 'new_page')
  return { arm, experimentOn, showWorkspace, switchState }
}

let current: AppPageAssignment | null = null

/** Reads the switch (bounded, fail-closed) and decides the page for this site. */
export async function resolveAppPageAssignment(): Promise<AppPageAssignment> {
  const switchState = await resolveAppPageWorkspaceSwitch().catch((): AppPageWorkspaceSwitch => 'off')
  current = decideAppPage(currentAppPageArm(), switchState)
  return current
}

/** The assignment the route resolved before mounting, for the app_page_* events. */
export function currentAppPageAssignment(): AppPageAssignment | null {
  return current
}

export function _resetAppPageAssignmentForTest(): void {
  current = null
}
