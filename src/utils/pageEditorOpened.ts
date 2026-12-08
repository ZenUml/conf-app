import forgeGlobal from '@/model/globals/forgeGlobal'
import { isEditLocation } from '@/utils/teamShare'
import { getLocalStorageKey } from '@/utils/window'
import { trackAnalyticsEventBeforeUnload } from '@/utils/analytics/trackAnalyticsEvent'
import { userCohortSample } from '@/lib/decemberEmergencySampling.js'

/**
 * `page_editor_opened`: "this person opened the Confluence page editor" on a
 * Lite site. The shared starting point of the insert-hint experiment, so it is
 * sent from the page-banner host BEFORE any banner decision or feature-flag
 * check, on banner sites and control sites alike. Once per account per site per
 * browser per 30-day cycle (localStorage `page_editor_opened-<site>`).
 *
 * Best-effort: any storage failure means "do not send", never an exception. The
 * send is awaited (the host calls view.close() next, which would abort an XHR)
 * but bounded by PAGE_EDITOR_OPENED_DEADLINE_MS so a slow network cannot hold
 * the banner.
 */
export const PAGE_EDITOR_OPENED_STATE_KEY = 'page_editor_opened'
export const PAGE_EDITOR_OPENED_CYCLE_DAYS = 30
export const PAGE_EDITOR_OPENED_DEADLINE_MS = 1500
const CYCLE_MS = PAGE_EDITOR_OPENED_CYCLE_DAYS * 24 * 60 * 60 * 1000

interface PageEditorOpenedState {
  users: Record<string, { cycleStart?: string }>
}

function readState(key: string): PageEditorOpenedState {
  const raw = window.localStorage.getItem(key)
  if (!raw) return { users: {} }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && parsed.users && typeof parsed.users === 'object'
      ? parsed
      : { users: {} }
  } catch {
    return { users: {} }
  }
}

/**
 * Starts a new cycle for the account when none is open, and returns its start;
 * returns null when this cycle was already counted or storage failed.
 */
function claimCycle(accountId: string, now: number): string | null {
  try {
    const key = getLocalStorageKey(PAGE_EDITOR_OPENED_STATE_KEY)
    const state = readState(key)
    const prev = state.users[accountId]?.cycleStart
    const prevMs = prev ? Date.parse(prev) : NaN
    if (Number.isFinite(prevMs) && now - prevMs < CYCLE_MS) return null
    const cycleStart = new Date(now).toISOString()
    window.localStorage.setItem(
      key,
      JSON.stringify({ users: { ...state.users, [accountId]: { cycleStart } } }),
    )
    return cycleStart
  } catch (e) {
    console.warn('[page-editor-opened] storage unavailable, not sending', e)
    return null
  }
}

export async function maybeSendPageEditorOpened(): Promise<void> {
  try {
    if (import.meta.env.PRODUCT_TYPE !== 'lite') return
    const context = forgeGlobal.forgeContext
    const accountId = context?.accountId
    if (!accountId) return
    if (!isEditLocation(context?.extension?.location)) return
    const cycleStart = claimCycle(accountId, Date.now())
    if (!cycleStart) return
    // December 2026 emergency window: after the 30-day dedupe, only the stable
    // 10% user cohort sends, the same selection as macro_viewed
    // (src/lib/decemberEmergencySampling.js), so an insert-hint analysis reads
    // one denominator for both arms. A user outside the cohort still claims the
    // cycle: the sample is a pure filter on the events the dedupe lets through,
    // so January does not get a burst of re-opened cycles.
    const cohort = userCohortSample(accountId)
    if (!cohort.keep) return

    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PAGE_EDITOR_OPENED_DEADLINE_MS)
    })
    try {
      await Promise.race([
        trackAnalyticsEventBeforeUnload('page_editor_opened', {
          feature_area: 'insert_hint',
          surface: 'page_banner',
          editor_cycle_start: cycleStart,
          ...(cohort.rate < 1 ? { sample_rate: cohort.rate } : {}),
        }),
        deadline,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  } catch (e) {
    console.warn('[page-editor-opened] failed', e)
  }
}
