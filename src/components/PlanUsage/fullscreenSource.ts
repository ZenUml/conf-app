import { FULLSCREEN_RECOVERY_SCENARIOS } from '../../../shared/fullscreenRecovery'
import type { RecoveryScenario } from '../../../shared/fullscreenRecovery'

export interface FullscreenSource {
  scenarios: RecoveryScenario[]
  pageId?: string
  spaceKey?: string
}

/** Forge global-page location is supplied in extension.location, not the iframe URL. */
export function parseFullscreenSource(location: unknown): FullscreenSource | null {
  if (typeof location !== 'string') return null
  let url: URL
  try { url = new URL(location) } catch { return null }
  if (url.searchParams.get('source') !== 'fullscreen_recovery') return null
  const allowed = new Set<string>(FULLSCREEN_RECOVERY_SCENARIOS)
  const scenarios = [...new Set((url.searchParams.get('scenes') || '').split(',').filter(code => allowed.has(code)))] as RecoveryScenario[]
  const pageId = url.searchParams.get('page_id')
  const spaceKey = url.searchParams.get('space_key')
  return { scenarios, ...(spaceKey && spaceKey.length <= 128 ? { spaceKey } : {}), ...(pageId && /^\d+$/.test(pageId) ? { pageId } : {}) }
}

export function diagramReturnPath(source: FullscreenSource): string | null {
  return source.pageId ? `/wiki/pages/viewpage.action?pageId=${source.pageId}` : null
}

/**
 * The app page's deep links into this page: `?view=request_full|locations&source=app_page`
 * (AppPage.vue). Anything else opens the usage view as before.
 */
export function parseAppPageView(location: unknown): 'request_full' | 'locations' | null {
  if (typeof location !== 'string') return null
  let url: URL
  try { url = new URL(location) } catch { return null }
  if (url.searchParams.get('source') !== 'app_page') return null
  const view = url.searchParams.get('view')
  return view === 'request_full' || view === 'locations' ? view : null
}
