import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalStorageKey } from '@/utils/window'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import type { Surface } from '@/utils/analytics/catalog'

/**
 * `entry_point_exposed` from a browser surface: an iframe that offers our
 * macros was shown to a signed-in person. Exposure, not a click. The
 * slash-menu / macro-browser exposure (`insert_menu`) is sent by the backend
 * icon endpoint instead (functions/macro-icon/[name].ts).
 *
 * Once per account x site x surface x browser per 30-day cycle (localStorage
 * `entry_point_exposed-<site>`), never sampled: a funnel needs every tenant's
 * first exposure, not the volume. Best-effort: a storage failure means "do not
 * send", never an exception.
 */
export type BrowserEntryPointSurface = 'homepage_feed' | 'admin_get_started' | 'apps_page' | 'space_page'

export const ENTRY_POINT_EXPOSED_STATE_KEY = 'entry_point_exposed'
export const ENTRY_POINT_EXPOSED_CYCLE_DAYS = 30
const CYCLE_MS = ENTRY_POINT_EXPOSED_CYCLE_DAYS * 24 * 60 * 60 * 1000

// The existing `surface` vocabulary for each entry point, so the event lines
// up with the other events these iframes already send.
const SURFACE: Record<BrowserEntryPointSurface, Surface> = {
  homepage_feed: 'route',
  admin_get_started: 'get_started',
  apps_page: 'dashboard',
  space_page: 'dashboard',
}

type State = Record<string, Partial<Record<BrowserEntryPointSurface, string>>>

function readState(key: string): State {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Returns the new cycle's start, or null when already counted or storage failed. */
function claimCycle(accountId: string, surface: BrowserEntryPointSurface, now: number): string | null {
  try {
    const key = getLocalStorageKey(ENTRY_POINT_EXPOSED_STATE_KEY)
    const state = readState(key)
    const prev = state[accountId]?.[surface]
    const prevMs = prev ? Date.parse(prev) : NaN
    if (Number.isFinite(prevMs) && now - prevMs < CYCLE_MS) return null
    const cycleStart = new Date(now).toISOString()
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...state, [accountId]: { ...state[accountId], [surface]: cycleStart } }),
    )
    return cycleStart
  } catch (e) {
    console.warn('[entry-point-exposed] storage unavailable, not sending', e)
    return null
  }
}

/** Sends the exposure when this cycle has not been counted yet; returns whether it sent. */
export function trackEntryPointExposed(surface: BrowserEntryPointSurface): boolean {
  try {
    const accountId = forgeGlobal.forgeContext?.accountId
    if (!accountId) return false
    const cycleStart = claimCycle(accountId, surface, Date.now())
    if (!cycleStart) return false
    trackAnalyticsEvent('entry_point_exposed', {
      feature_area: 'entry_point',
      surface: SURFACE[surface],
      entry_point_surface: surface,
      exposure_window: 'account_site_30d',
      exposure_cycle_start: cycleStart,
    })
    return true
  } catch (e) {
    console.warn('[entry-point-exposed] failed', e)
    return false
  }
}
