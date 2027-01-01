import { isBrowserAnalyticsMuted } from '@/utils/analytics/browserAnalyticsGate'
import { decideSample, isStoppedInPreviewBuild } from '@/utils/analytics/eventSampling'
import { welcomeIdentity } from './navigation'
import { parseWelcomePilot, WELCOME_EXPERIMENT, type WelcomePilot } from './pilot'
import type { ReadRetry, ReportWelcomeSkip, VerificationRead, WelcomeSkipReason } from './skipReasons'

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000
const MAX_PENDING = 12
const EVENT = 'welcome_skipped'

type Surface = 'page_banner' | 'welcome_dialog'
interface Observation {
  reason: WelcomeSkipReason
  at: number
  id: string
  surface: Surface
  pendingReads?: VerificationRead[]
  fullStatusMs?: number
  readRetries?: ReadRetry[]
  trackTime?: number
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
  let fullStatusMs: number | undefined
  let lookupRetries: ReadRetry[] | undefined

  const remember = (confirmed: WelcomePilot, ms?: number, retries?: ReadRetry[]) => {
    pilot = confirmed
    fullStatusMs = ms
    lookupRetries = retries
  }
  const forget = () => { pilot = null; unassigned = true }

  const flush = (reason?: WelcomeSkipReason, pendingReads?: VerificationRead[], claimRetries?: ReadRetry[]) => {
    if (!identity || !scope) return
    try {
      const now = Date.now()
      const assignment = parseWelcomePilot(pilot, now)
      if (unassigned || (pilot && !assignment)) {
        localStorage.removeItem(pendingKey)
        return
      }
      const { reported = [] } = JSON.parse(localStorage.getItem(sentKey) ?? '{}') as { reported?: WelcomeSkipReason[] }
      const previous = JSON.parse(localStorage.getItem(pendingKey) ?? '[]') as Observation[]
      const pending = previous.filter(row => now - row.at < RETENTION_MS && row.at <= now && !reported.includes(row.reason))
      const readRetries = (lookupRetries || claimRetries) && [...lookupRetries ?? [], ...claimRetries ?? []]
      const current = reason && !reported.includes(reason) && !pending.some(row => row.reason === reason)
        ? { reason, at: now, id: now.toString(36) + Math.random().toString(36).slice(2), surface, pendingReads, fullStatusMs, readRetries } : undefined
      if (!pending.length && !current) {
        if (previous.length) localStorage.removeItem(pendingKey)
        return
      }

      const token = import.meta.env.VITE_MIXPANEL_TOKEN
      if (assignment && token && !isBrowserAnalyticsMuted(context?.environmentType) && !isStoppedInPreviewBuild(EVENT) && decideSample(EVENT).keep) {
        const domain = /^https:\/\/([a-z0-9-]+)\.atlassian\.net\/?$/i.exec(context?.siteUrl ?? '')?.[1]
        const submit = (rows: Observation[]) => {
          // Track accepts timestamps from the last five days. Keep the first submission
          // time stable for deduplication and send the occurrence time separately.
          for (const row of rows) row.trackTime ??= Math.floor(now / 1000)
          localStorage.setItem(pendingKey, JSON.stringify(rows))
          const data = rows.map(row => ({
            event: EVENT,
            properties: {
              token, distinct_id: identity.accountId, time: row.trackTime,
              $insert_id: row.id,
              feature_area: 'lite_welcome', surface: row.surface, product_type: 'lite',
              welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: assignment.arm,
              cloud_id: identity.cloudId, user_account_id: identity.accountId, client_domain: domain,
              environment_type: context?.environmentType,
              app_version: import.meta.env.VITE_APP_VERSION, app_commit: import.meta.env.VITE_APP_COMMIT,
              reason: row.reason, welcome_pending_reads: row.pendingReads, welcome_full_status_ms: row.fullStatusMs, welcome_read_retries: row.readRetries, welcome_skip_backfilled: row !== current, welcome_skip_occurred_at_ms: row.at,
            },
          }))
          // A synchronous beacon can queue before Forge closes a cold iframe.
          const queued = navigator.sendBeacon?.('https://api-js.mixpanel.com/track/?ip=0', 'data=' + encodeURIComponent(JSON.stringify(data)))
          if (!queued) return false
          reported.push(...rows.map(row => row.reason))
          localStorage.setItem(sentKey, JSON.stringify({ reported }))
          localStorage.removeItem(pendingKey)
          return true
        }

        // Persist at most 12 records. Drain a full queue before storing a new reason.
        if (current && pending.length === MAX_PENDING) {
          if (submit(pending)) submit([current])
        } else {
          if (current) pending.push(current)
          submit(pending)
        }
        return
      }
      if (current && (!assignment || pending.length < MAX_PENDING)) pending.push(current)
      localStorage.setItem(pendingKey, JSON.stringify(pending.slice(-MAX_PENDING)))
    } catch { /* Telemetry never participates in admission. */ }
  }

  const report: ReportWelcomeSkip = (reason, pendingReads, claimRetries) => {
    flush(reason, pendingReads, claimRetries)
    return false
  }
  return { remember, forget, report, flush: () => flush() }
}
