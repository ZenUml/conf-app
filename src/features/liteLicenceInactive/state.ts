/**
 * Lite licence inactive notice on the macro (item 236).
 *
 * A Lite site whose free subscription was cancelled while the app is still
 * installed loses the app when Atlassian uninstalls it, and its diagrams stop
 * displaying. The uninstall-risk patrol writes `lite-licence-inactive:<cloudId>`
 * into KV_FEATURE_FLAGS with the predicted uninstall date; /api/space-status,
 * which every Lite macro render already calls, returns it as
 * `liteLicenceInactive` (functions/service/liteLicenceInactive.ts). The macro
 * viewer shows it in LicenseNoticeStrip (basis `lite_licence_inactive`).
 *
 * This module holds the pure parts: record validation, the per-site 3-day
 * dismissal, and the copy.
 */
import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'

export interface LiteLicenceInactiveRecord {
  /** YYYY-MM-DD (UTC) Atlassian is expected to remove the app. */
  predictedUninstall: string
}

const DISMISS_PREFIX = 'zenuml.liteLicenceInactiveDismissedAt'

const DAY_MS = 86_400_000
export const DISMISS_MS = 3 * DAY_MS

function siteKey(): string | null {
  const domain = getClientDomain()
  return domain ? domain.toLowerCase() : null
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function utcDateMs(date: string): number | null {
  const m = DATE_RE.exec(date)
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null
}

/** The record from the API, or null when absent or malformed. */
export function parseLiteLicenceInactive(value: unknown): LiteLicenceInactiveRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const date = (value as { predictedUninstall?: unknown }).predictedUninstall
  if (typeof date !== 'string' || utcDateMs(date) === null) return null
  return { predictedUninstall: date }
}

/** True while this browser's dismissal for this site is younger than DISMISS_MS. */
export function isLiteLicenceInactiveDismissed(now: number = Date.now()): boolean {
  try {
    const site = siteKey()
    if (!site) return false
    const at = Number(localStorage.getItem(`${DISMISS_PREFIX}:${site}`))
    return Number.isFinite(at) && at > 0 && now - at < DISMISS_MS
  } catch {
    return false
  }
}

export function dismissLiteLicenceInactive(now: number = Date.now()): void {
  try {
    const site = siteKey()
    if (site) localStorage.setItem(`${DISMISS_PREFIX}:${site}`, String(now))
  } catch {
    // Without storage the notice returns on the next load.
  }
}

/** Whole UTC days from today to the date: 0 on the day, negative after. */
export function daysToUninstall(date: string, now: number = Date.now()): number {
  const target = utcDateMs(date)
  if (target === null) return NaN
  const today = Date.parse(new Date(now).toISOString().slice(0, 10))
  return Math.round((target - today) / DAY_MS)
}

/** "around 13 December", or "at any time" once the date has passed. */
export function uninstallPhrase(date: string, now: number = Date.now()): string {
  const target = utcDateMs(date)
  if (target === null || daysToUninstall(date, now) < 0) return 'at any time'
  const label = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(target)
  return `around ${label}`
}

/** The one-row notice text shown on the macro. */
export function noticeText(phrase: string): string {
  return `This diagram may stop displaying ${phrase}: the free ZenUML Lite subscription for this site was cancelled. `
    + 'Ask your site admin to reactivate it.'
}

/** Short English message a reader can paste to their site admin. */
export function adminMessage(siteHost: string, phrase: string): string {
  const site = siteHost || 'our Confluence site'
  return `Hi, the free ZenUML Lite subscription on ${site} has been cancelled, but the app is still installed. `
    + `Atlassian may remove the app ${phrase}, and then the ZenUML diagrams on our Confluence pages will stop displaying. `
    + 'Could you reactivate the free subscription at admin.atlassian.com (Billing → Subscriptions)? Thank you.'
}
