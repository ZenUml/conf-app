/**
 * Lite licence inactive page banner (item 236).
 *
 * A Lite site whose free subscription was cancelled while the app is still
 * installed loses the app when Atlassian uninstalls it, and its diagrams stop
 * displaying. The uninstall-risk patrol writes `lite-licence-inactive:<site>`
 * into KV_FEATURE_FLAGS with the predicted uninstall date; /feature-flags
 * returns it as LITE_LICENCE_INACTIVE (functions/service/liteLicenceInactive.ts).
 *
 * The page-banner host decides synchronously from localStorage, so no other
 * banner ever waits on this lookup:
 *
 *   load N    cache empty/negative-expired -> other banners decide as usual;
 *             on the `none` path the host refreshes (<= 2.5 s, fails closed)
 *   load N+1  cached positive -> this banner, above every other one
 *
 * So the banner first shows one load late. A cached negative is trusted for
 * NEGATIVE_TTL_MS, so a healthy Lite site pays one lookup per browser per 12
 * hours, never one per load. A cached positive is kept until the banner itself
 * refreshes it on mount (it is open anyway); a reactivated site's banner closes
 * on that refresh and the negative is cached. An error or timeout caches
 * nothing.
 */
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'

export interface LiteLicenceInactiveRecord {
  /** YYYY-MM-DD (UTC) Atlassian is expected to remove the app. */
  predictedUninstall: string
}

interface CacheEntry {
  checkedAt: number
  record: LiteLicenceInactiveRecord | null
}

const CACHE_PREFIX = 'zenuml.liteLicenceInactive'
const DISMISS_PREFIX = 'zenuml.liteLicenceInactiveDismissedAt'
// Distinct from the in-macro notice's zenuml.licenseNoticeShownToday record.
const SHOWN_PREFIX = 'zenuml.liteLicenceInactiveShownToday'

const DAY_MS = 86_400_000
export const NEGATIVE_TTL_MS = 12 * 3_600_000
export const DISMISS_MS = 3 * DAY_MS
export const LOOKUP_TIMEOUT_MS = 2500

function isLite(): boolean {
  return import.meta.env.PRODUCT_TYPE === 'lite'
}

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

function validRecord(value: unknown): LiteLicenceInactiveRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const date = (value as { predictedUninstall?: unknown }).predictedUninstall
  if (typeof date !== 'string' || utcDateMs(date) === null) return null
  return { predictedUninstall: date }
}

function readCache(site: string): CacheEntry | null {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}:${site}`)
    if (!raw) return null
    const value = JSON.parse(raw) as { checkedAt?: unknown; record?: unknown }
    if (typeof value?.checkedAt !== 'number' || !Number.isFinite(value.checkedAt)) return null
    if (value.record === null) return { checkedAt: value.checkedAt, record: null }
    const record = validRecord(value.record)
    return record ? { checkedAt: value.checkedAt, record } : null
  } catch {
    return null
  }
}

function writeCache(site: string, entry: CacheEntry): void {
  try {
    localStorage.setItem(`${CACHE_PREFIX}:${site}`, JSON.stringify(entry))
  } catch {
    // No storage: the banner cannot show, and the next load asks again.
  }
}

function isDismissed(site: string, now: number): boolean {
  try {
    const at = Number(localStorage.getItem(`${DISMISS_PREFIX}:${site}`))
    return Number.isFinite(at) && at > 0 && now - at < DISMISS_MS
  } catch {
    return false
  }
}

/** The record to show now, or null. Synchronous: localStorage only. */
export function liteLicenceInactiveCandidate(now: number = Date.now()): LiteLicenceInactiveRecord | null {
  if (!isLite()) return null
  try {
    const site = siteKey()
    if (!site) return null
    const record = readCache(site)?.record ?? null
    if (!record || isDismissed(site, now)) return null
    return record
  } catch {
    return null
  }
}

/** Whether the host should look the site up on this load (`none` path only). */
export function lookupDue(now: number = Date.now()): boolean {
  if (!isLite()) return false
  try {
    const site = siteKey()
    if (!site) return false
    const entry = readCache(site)
    if (!entry) return true
    if (entry.record) return false
    return now - entry.checkedAt >= NEGATIVE_TTL_MS
  } catch {
    return false
  }
}

/**
 * Ask /feature-flags for this site and cache the answer. Returns the record,
 * null for "not inactive", or undefined when unavailable (off Lite, no site,
 * HTTP or network error): unavailable caches nothing.
 */
export async function refreshLiteLicenceInactive(
  now: number = Date.now(),
): Promise<LiteLicenceInactiveRecord | null | undefined> {
  if (!isLite()) return undefined
  const site = siteKey()
  if (!site) return undefined
  try {
    const response = await fetch(
      `${forgeGlobal.zenumlRemoteBaseUrl}/feature-flags?client=${encodeURIComponent(site)}&features=LITE_LICENCE_INACTIVE`,
    )
    if (!response.ok) return undefined
    const body = (await response.json()) as { LITE_LICENCE_INACTIVE?: unknown }
    const record = validRecord(body?.LITE_LICENCE_INACTIVE)
    writeCache(site, { checkedAt: now, record })
    return record
  } catch {
    return undefined
  }
}

async function withinDeadline<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

/**
 * Host `none` path: refresh when due, at most LOOKUP_TIMEOUT_MS. Awaited
 * before view.close(), which would abort the request. Never throws.
 */
export async function maybeRefreshLiteLicenceInactive(now: number = Date.now()): Promise<void> {
  try {
    if (!lookupDue(now)) return
    await withinDeadline(refreshLiteLicenceInactive(now), LOOKUP_TIMEOUT_MS)
  } catch {
    // fail closed: no banner
  }
}

export function dismissLiteLicenceInactive(now: number = Date.now()): void {
  try {
    const site = siteKey()
    if (site) localStorage.setItem(`${DISMISS_PREFIX}:${site}`, String(now))
  } catch {
    // Without storage the banner returns on the next load.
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

export const BANNER_TITLE = 'ZenUML Lite is no longer active on this site'

export function bannerBody(phrase: string): string {
  return `The free ZenUML Lite subscription for this site has been cancelled. Atlassian may remove the app ${phrase}. `
    + 'After that, ZenUML diagrams on this page will stop displaying. Ask your site admin to reactivate the free subscription '
    + 'at admin.atlassian.com (Billing → Subscriptions).'
}

/** Short English message a reader can paste to their site admin. */
export function adminMessage(siteHost: string, phrase: string): string {
  const site = siteHost || 'our Confluence site'
  return `Hi, the free ZenUML Lite subscription on ${site} has been cancelled, but the app is still installed. `
    + `Atlassian may remove the app ${phrase}, and then the ZenUML diagrams on our Confluence pages will stop displaying. `
    + 'Could you reactivate the free subscription at admin.atlassian.com (Billing → Subscriptions)? Thank you.'
}

/** True on the first banner display per browser x site x UTC day. */
export function shownOfDay(now: number = Date.now()): boolean {
  try {
    const site = siteKey() || '-'
    const key = `${SHOWN_PREFIX}:${site}`
    const today = new Date(now).toISOString().slice(0, 10)
    if (localStorage.getItem(key) === today) return false
    localStorage.setItem(key, today)
    return true
  } catch {
    return true
  }
}
