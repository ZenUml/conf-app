import { WELCOME_EXPERIMENT } from './pilot'
import type { WelcomeSource } from './events'
import type { WelcomeSkipReason } from './skipReasons'

export interface WelcomeIdentity {
  cloudId: string
  accountId: string
}

export function welcomeIdentity(ctx: { cloudId?: string; accountId?: string }): WelcomeIdentity | null {
  return ctx.cloudId && ctx.accountId ? { cloudId: ctx.cloudId, accountId: ctx.accountId } : null
}

export function originalPagePath(location: unknown, pageId: unknown): string | null {
  if (typeof location !== 'string' || typeof pageId !== 'string' || !/^\d+$/.test(pageId)) return null
  try {
    const url = new URL(location)
    const path = /^\/wiki\/spaces\/[\w~%.-]+\/pages\/(\d+)(?:\/[^/]*)?\/?$/.exec(url.pathname)
    return path?.[1] === pageId ? url.pathname : null
  } catch {
    return null
  }
}

const HANDOFF_PARAM = 'welcomeVisit'
const PREFIX = 'zenuml.liteWelcome.v1'
const HANDOFF_MS = 60 * 60_000

function scopedKey(identity: WelcomeIdentity, kind: string): string {
  return `${PREFIX}:${kind}:${encodeURIComponent(identity.cloudId)}:${encodeURIComponent(identity.accountId)}`
}

// A successful claim can still fail to open. Only a visible modal establishes attribution.
export function rememberWelcomeShown(identity: WelcomeIdentity) {
  try { localStorage.setItem(scopedKey(identity, WELCOME_EXPERIMENT), 'welcome') } catch { /* Attribution is optional. */ }
}

export function sawWelcome(identity: WelcomeIdentity): boolean {
  try { return localStorage.getItem(scopedKey(identity, WELCOME_EXPERIMENT)) === 'welcome' } catch { return false }
}

export function createGalleryHandoff(identity: WelcomeIdentity, galleryPath: string, returnPath: string): string {
  const token = crypto.randomUUID()
  try {
    sessionStorage.setItem(scopedKey(identity, 'handoff'), JSON.stringify({
      token, returnPath, until: Date.now() + HANDOFF_MS,
    }))
  } catch {
    // Keep the token in the URL so storage denial cannot turn this into a return visit.
  }
  return `${galleryPath}?${HANDOFF_PARAM}=${token}`
}

export function readGalleryEntry(identity: WelcomeIdentity | null, location: string | undefined): {
  source: WelcomeSource; returnPath?: string; welcomeLink: boolean
} {
  try {
    const url = new URL(location ?? '')
    if (!url.searchParams.has(HANDOFF_PARAM)) return { source: 'direct', welcomeLink: false }
    if (!identity) return { source: 'direct', welcomeLink: true }
    const handoff = JSON.parse(sessionStorage.getItem(scopedKey(identity, 'handoff')) ?? 'null')
    if (handoff?.token !== url.searchParams.get(HANDOFF_PARAM) || !(handoff.until > Date.now())
      || !/^\/wiki\/spaces\/[\w~%.-]+\/pages\/\d+(?:\/[^/?#]*)?\/?$/.test(handoff.returnPath)) {
      return { source: 'direct', welcomeLink: true }
    }
    return { source: 'welcome', returnPath: handoff.returnPath, welcomeLink: true }
  } catch {
    return { source: 'direct', welcomeLink: true }
  }
}

/** Returns null when this browser visit cannot be safely identified as new. */
export async function claimGalleryVisit(
  identity: WelcomeIdentity,
  entry: ReturnType<typeof readGalleryEntry>,
  now = Date.now(),
): Promise<boolean | null> {
  try {
    const sessionKey = scopedKey(identity, entry.source === 'welcome' ? 'welcome-session' : 'session')
    // A copied, expired or foreign welcome link is never a measured visit.
    if (entry.welcomeLink && entry.source !== 'welcome') return null
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (navigation?.type !== 'navigate' || sessionStorage.getItem(sessionKey) || !navigator.locks) return null
    sessionStorage.setItem(sessionKey, '1')
    if (entry.source === 'welcome') sessionStorage.setItem(scopedKey(identity, 'session'), '1')
    const key = scopedKey(identity, 'day')
    return await navigator.locks.request(key, () => {
      const today = new Date(now).toISOString().slice(0, 10)
      const previous = localStorage.getItem(key)
      // A genuine click from the welcome can follow an independent visit that
      // same day. Count that conversion separately; its handoff stays scoped.
      if (previous === today && entry.source !== 'welcome') return null
      localStorage.setItem(key, today)
      return entry.source === 'direct' && previous !== null && /^\d{4}-\d{2}-\d{2}$/.test(previous) && previous < today
    })
  } catch {
    return null
  }
}

export function welcomeAttemptState(identity: WelcomeIdentity): 'available' | 'already_attempted' | 'attempt_storage_failed' {
  try {
    return localStorage.getItem(scopedKey(identity, 'attempted')) === '1' ? 'already_attempted' : 'available'
  } catch {
    return 'attempt_storage_failed'
  }
}

export function welcomeAttempted(identity: WelcomeIdentity): boolean {
  return welcomeAttemptState(identity) !== 'available'
}

// Serialize the pending attempt across same-origin tabs. Different browsers
// have different random IDs, so only the D1 winner can recover a late reply.
export async function claimOnce(identity: WelcomeIdentity, submit: (attemptId: string) => Promise<'claimed' | WelcomeSkipReason>): Promise<'claimed' | WelcomeSkipReason> {
  if (!navigator.locks) return 'claim_locks_unavailable'
  const key = scopedKey(identity, 'attempted')
  try {
    return await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock) return 'claim_lock_busy'
      if (document.visibilityState !== 'visible') return 'claim_background_before_request'
      const state = welcomeAttemptState(identity)
      if (state !== 'available') return state
      try {
        let attemptId = localStorage.getItem(key)
        if (attemptId === null) {
          try { attemptId = crypto.randomUUID() } catch { return 'claim_attempt_id_failed' }
        }
        localStorage.setItem(key, attemptId)
        const result = await submit(attemptId)
        if (result !== 'claimed') return result
        if (document.visibilityState !== 'visible') return 'claim_background_after_response'
        // Replace the token before opening so no other tab can replay the reply.
        localStorage.setItem(key, '1')
        return 'claimed'
      } catch {
        return 'attempt_storage_failed'
      }
    })
  } catch {
    return 'claim_lock_failed'
  }
}
