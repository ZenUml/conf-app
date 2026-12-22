import { trackAnalyticsEventBeforeUnload } from '@/utils/analytics/trackAnalyticsEvent'
import { welcomeIdentity } from './navigation'
import { parseWelcomePilot, WELCOME_EXPERIMENT, type WelcomePilot } from './pilot'
import type { ReportWelcomeSkip, WelcomeSkipReason } from './skipReasons'

const TTL_MS = 24 * 60 * 60 * 1000

interface SkipState {
  pilot?: WelcomePilot
  confirmedAt?: number
  reported?: WelcomeSkipReason[]
}

/** Separate from the admission marker. No flag lookup, lock, or awaited telemetry. */
export function welcomeSkipTelemetry(context: { cloudId?: string; accountId?: string } | undefined,
  surface: 'page_banner' | 'welcome_dialog') {
  const identity = context && welcomeIdentity(context)
  const key = identity && `zenuml.liteWelcome.skip:v1:${encodeURIComponent(identity.cloudId)}:${encodeURIComponent(identity.accountId)}`
  const read = (key: string): SkipState => JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}
  const remember = (pilot: WelcomePilot) => {
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify({ ...read(key), pilot, confirmedAt: Date.now() }))
    } catch { /* Without storage, telemetry cannot safely deduplicate. */ }
  }
  const forget = () => {
    if (!key) return
    try {
      const { reported, pilot } = read(key)
      if (pilot) localStorage.setItem(key, JSON.stringify({ reported }))
    } catch { /* The next lookup still uses the server, never this cache. */ }
  }
  const report: ReportWelcomeSkip = reason => {
    if (!identity || !key) return false
    try {
      const state = read(key)
      const pilot = parseWelcomePilot(state.pilot)
      if (!pilot || typeof state.confirmedAt !== 'number' || Date.now() - state.confirmedAt >= TTL_MS) return false
      const reported = Array.isArray(state.reported) ? state.reported : []
      if (reported.includes(reason)) return false
      localStorage.setItem(key, JSON.stringify({ ...state, reported: [...reported, reason] }))
      void trackAnalyticsEventBeforeUnload('welcome_skipped', {
        feature_area: 'lite_welcome', surface, welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: pilot.arm,
        cloud_id: identity.cloudId, user_account_id: identity.accountId, reason,
      }).catch(() => {})
    } catch { /* Telemetry never participates in admission. */ }
    return false
  }
  return { remember, forget, report }
}
