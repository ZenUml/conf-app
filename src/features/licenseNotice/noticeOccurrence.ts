/**
 * Volume control for the license notice events.
 *
 * `license_notice_shown` (licenseNoticeShownOfDay): once per user x site x UTC
 * day. On 2026-12-01..03 it was ~4,050 events a day, 97% from one enforced Lite
 * site, over ~250 user x day pairs: a reader sees the notice on every diagram
 * they open. "Did this person see the notice on this site today" needs one
 * event. The notice itself still shows on every diagram.
 *
 * `license_notice_evaluated` (licenseNoticeOccurrence) keeps the first-vs-repeat
 * sampling described below.
 *
 * Every macro iframe that shows the notice sends `license_notice_evaluated`
 * (outcome `shown`) and `license_notice_shown`. On 2026-11-16 one enforced
 * Lite site sent 15,440 + 15,710 of them, over only 4,905 user x macro x UTC
 * day keys: readers reopen the same pages all day. The first notice per
 * browser x macro x UTC day answers "did this viewer see the notice on this
 * diagram today", so it is always sent; repeats are sampled at
 * LICENSE_NOTICE_REPEAT_SAMPLE_RATE and carry `sample_rate`, like macro_viewed
 * repeats (utils/analytics/macroViewOfDay.ts, whose record this reuses under
 * its own storage key).
 *
 * Cannot remember (no storage, no macro id): send at full rate, unmarked.
 */
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId'
import { LICENSE_NOTICE_REPEAT_SAMPLE_RATE } from '@/utils/analytics/eventSampling'
import { classifyMacroView, defaultStorage, type MacroViewScope } from '@/utils/analytics/macroViewOfDay'

const KEY_PREFIX = 'zenuml.licenseNoticeToday'
const SHOWN_KEY_PREFIX = 'zenuml.licenseNoticeShownToday'

export type LicenseNoticeEventKind = 'shown' | 'evaluated'

export interface LicenseNoticeOccurrenceProps {
  view_of_day?: 'first' | 'repeat'
  sample_rate?: number
}

interface Deps {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  clock?: () => number
  random?: () => number
}

/** Props to send with the event, or null when this repeat is sampled out. */
export function licenseNoticeOccurrence(
  kind: LicenseNoticeEventKind,
  scope: MacroViewScope,
  deps: Deps = {},
): LicenseNoticeOccurrenceProps | null {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage
  const viewOfDay = classifyMacroView(
    { ...scope, surface: `${kind}:${scope.surface}` },
    storage,
    deps.clock ?? Date.now,
    KEY_PREFIX,
  )
  if (viewOfDay === null) return {}
  if (viewOfDay === 'first') return { view_of_day: 'first' }
  if ((deps.random ?? Math.random)() >= LICENSE_NOTICE_REPEAT_SAMPLE_RATE) return null
  return { view_of_day: 'repeat', sample_rate: LICENSE_NOTICE_REPEAT_SAMPLE_RATE }
}

/** The same decision for the macro this iframe renders. */
export function currentLicenseNoticeOccurrence(
  kind: LicenseNoticeEventKind,
  surface: string,
): LicenseNoticeOccurrenceProps | null {
  let scope: MacroViewScope
  try {
    const ctx = forgeGlobal?.forgeContext
    scope = {
      clientDomain: getClientDomain(),
      macroKey: resolveEffectiveCustomContentId(ctx) ?? ctx?.localId,
      surface,
    }
  } catch {
    return {}
  }
  return licenseNoticeOccurrence(kind, scope)
}

/**
 * Stamped on every `license_notice_shown` sent under the once per user x site x
 * UTC day rule, so reports can tell its events (user-days) from older ones
 * (absent: per macro view, first per day plus sampled repeats).
 * See docs/analytics/events-catalog.md.
 */
export const LICENSE_NOTICE_SHOWN_DEDUPE_VERSION = 2

export interface LicenseNoticeViewerScope {
  clientDomain?: string | null
  accountId?: string | null
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Props for `license_notice_shown`, or null when this user already reported the
 * notice on this site today. Keyed by site and account in localStorage, shared
 * by every macro iframe of the app (same origin). No account: one record per
 * browser. Cannot remember: send at full rate, unmarked.
 */
export function licenseNoticeShownOfDay(
  scope: LicenseNoticeViewerScope,
  deps: Pick<Deps, 'storage' | 'clock'> = {},
): LicenseNoticeOccurrenceProps | null {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage
  if (!storage) return {}
  try {
    const key = `${SHOWN_KEY_PREFIX}:${scope.clientDomain || '-'}:${scope.accountId || '-'}`
    const today = utcDay((deps.clock ?? Date.now)())
    if (storage.getItem(key) === today) return null
    storage.setItem(key, today)
    return { view_of_day: 'first' }
  } catch {
    return {}
  }
}

/** The same decision for the viewer of this iframe. */
export function currentLicenseNoticeShownOfDay(): LicenseNoticeOccurrenceProps | null {
  let scope: LicenseNoticeViewerScope
  try {
    scope = {
      clientDomain: getClientDomain(),
      accountId: forgeGlobal?.forgeContext?.accountId,
    }
  } catch {
    return {}
  }
  return licenseNoticeShownOfDay(scope)
}
