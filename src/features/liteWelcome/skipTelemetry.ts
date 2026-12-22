import { decideSample, isStoppedInPreviewBuild } from '@/utils/analytics/eventSampling'
import { welcomeIdentity } from './navigation'
import { parseWelcomePilot, WELCOME_EXPERIMENT, type WelcomePilot } from './pilot'
import type { ReportWelcomeSkip, WelcomeSkipReason } from './skipReasons'

const RETENTION_MS = 24 * 60 * 60 * 1000
const MAX_PENDING = 12
const EVENT = 'welcome_skipped'

type Surface = 'page_banner' | 'welcome_dialog'
interface Observation {
  reason: WelcomeSkipReason
  at: number
  id: string
  surface: Surface
}

/** Keep unverified observations local. Only this visit's verified offer can send them. */
export function welcomeSkipTelemetry(context: {
  cloudId?: string; accountId?: string; siteUrl?: string; environmentType?: string
} | undefined, surface: Surface) {
  const identity = context && welcomeIdentity(context)
  const scope = identity && `${encodeURIComponent(identity.cloudId)}:${encodeURIComponent(identity.accountId)}`
  const sentKey = 'zenuml.liteWelcome.skip:v1:' + scope
  const pendingKey = 'zenuml.liteWelcome.skip-pending:v1:' + scope
  let pilot: WelcomePilot | null = null
  let unassigned = false

  const remember = (confirmed: WelcomePilot) => { pilot = confirmed }
  const forget = () => { pilot = null; unassigned = true }

  const flush = (reason?: WelcomeSkipReason) => {
    if (!identity || !scope) return
    try {
      if (unassigned) {
        localStorage.removeItem(pendingKey)
        return
      }
      const now = Date.now()
      const { reported = [] } = JSON.parse(localStorage.getItem(sentKey) ?? '{}') as { reported?: WelcomeSkipReason[] }
      const previous = JSON.parse(localStorage.getItem(pendingKey) ?? '[]') as Observation[]
      const pending = previous.filter(row => now - row.at < RETENTION_MS && row.at <= now && !reported.includes(row.reason))
      const current = reason && !reported.includes(reason) && !pending.some(row => row.reason === reason)
        ? { reason, at: now, id: now.toString(36) + Math.random().toString(36).slice(2), surface } : undefined
      if (current) pending.push(current)
      const bounded = pending.slice(-MAX_PENDING)
      if (bounded.length === 0) {
        if (previous.length) localStorage.removeItem(pendingKey)
        return
      }

      const assignment = parseWelcomePilot(pilot, now)
      const token = import.meta.env.VITE_MIXPANEL_TOKEN
      if (assignment && token && !isStoppedInPreviewBuild(EVENT) && decideSample(EVENT).keep) {
        const domain = /^https:\/\/([a-z0-9-]+)\.atlassian\.net\/?$/i.exec(context?.siteUrl ?? '')?.[1]
        const data = bounded.map(row => ({
          event: EVENT,
          properties: {
            token, distinct_id: identity.accountId, time: Math.floor(row.at / 1000),
            $insert_id: row.id,
            feature_area: 'lite_welcome', surface: row.surface, product_type: 'lite',
            welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: assignment.arm,
            cloud_id: identity.cloudId, user_account_id: identity.accountId, client_domain: domain,
            environment_type: context?.environmentType,
            app_version: import.meta.env.VITE_APP_VERSION, app_commit: import.meta.env.VITE_APP_COMMIT,
            reason: row.reason, welcome_skip_backfilled: row !== current, welcome_skip_occurred_at_ms: row.at,
          },
        }))
        // Use the existing Mixpanel track endpoint and SDK form encoding. A
        // synchronous beacon can queue before Forge closes a cold iframe.
        let queued = false
        try {
          queued = navigator.sendBeacon?.('https://api-js.mixpanel.com/track/?ip=0', 'data=' + encodeURIComponent(JSON.stringify(data)))
        } catch { /* Keep an unqueued event available for a later verified visit. */ }
        if (queued) {
          localStorage.setItem(sentKey, JSON.stringify({ reported: [...reported, ...bounded.map(row => row.reason)] }))
          localStorage.removeItem(pendingKey)
          return
        }
      }
      localStorage.setItem(pendingKey, JSON.stringify(bounded))
    } catch { /* Telemetry never participates in admission. */ }
  }

  const report: ReportWelcomeSkip = reason => { flush(reason); return false }
  return { remember, forget, report, flush: () => flush() }
}
