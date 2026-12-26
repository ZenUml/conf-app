import { resolveAppPageAssignment } from '@/utils/appPageExperiment'
import type { PageBannerChoice } from '@/routes/pageBanner'

// The app's own page in the Apps menu: /wiki/apps/<appId>/<envId>/zenuml-dashboard.
const APP_DASHBOARD_PATH = /^\/wiki\/apps\/[^/]+\/[^/]+\/zenuml-dashboard(?:[/?#]|$)/

/** True when a page-banner iframe's `extension.location` is the app's own page. */
export function isAppDashboardLocation(location: unknown): boolean {
  if (typeof location !== 'string') return false
  try {
    return APP_DASHBOARD_PATH.test(new URL(location).pathname)
  } catch {
    return false
  }
}

/**
 * The paywall warning strip yields on the app's own page when this site is
 * shown the redesigned page: its usage block already shows the over-limit spaces with their
 * purchase buttons, and the strip's "this space" names a space the app page is
 * not in (the banner iframe keeps the space of the last page visited). Other
 * banners are unaffected. On every other page this returns false without a
 * flag lookup.
 */
export async function paywallYieldsToAppPage(choice: PageBannerChoice, location: unknown): Promise<boolean> {
  if (choice !== 'paywall' && choice !== 'paywall-admin') return false
  if (!isAppDashboardLocation(location)) return false
  // Only where this site is shown the new page (its half, while the test runs).
  return (await resolveAppPageAssignment().catch(() => null))?.showWorkspace === true
}
