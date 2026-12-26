import { deriveWarningBannerIdentity, shouldShowPaywallBanner } from '@/utils/paywall/warningBanner'
import { isCurrentUserSpaceAdmin } from '@/utils/paywall/spaceAdminProbe'
import { isCsatPendingFresh, isCsatSuppressed } from '@/utils/csat'
import { confirmLiteWarning } from '@/utils/paywall/confirmLiteWarning'
import { isTeamSharePendingNow } from '@/utils/teamShare'

/**
 * Which banner outranks the unplaced-diagram notice on this page load.
 *
 * The page-banner host picks ONE of paywall / CSAT / unplaced, so inside that
 * host the order took care of itself. The unplaced notice then moved to its own
 * Confluence module (`zenuml-unplaced-banner`, gated server-side on a content
 * property), and a second module is a second iframe: Confluence renders both,
 * and the host's priority no longer reaches it. Observed in the wild — the
 * unplaced banner stacked directly above the CSAT survey on one page.
 *
 * So the order has to be asked rather than implied, from both sides. Every
 * predicate here is the same synchronous localStorage read the host already
 * makes, which is what makes this safe across two iframes that cannot talk:
 * they are not coordinating, they are reading the same facts and reaching the
 * same conclusion. No handshake, no race, and a suppressed load costs nothing —
 * the unplaced module stands down before it buys its property read.
 *
 * Why the unplaced notice is the one that yields: it is the only one of the
 * three that keeps. A paywall block is happening to the user right now, and a
 * CSAT trigger is fresh for hours — miss its window and the answer is gone. A
 * diagram saved on a page and placed nowhere on it is still saved and still
 * unplaced tomorrow, and its banner re-arms itself on the next load.
 *
 * A yield still has to be worth something, though. The CSAT branch originally
 * asked only whether a trigger had been ARMED, and a trigger is armed by every
 * save; whether the survey may actually SHOW is a second, per-account question
 * that CsatBanner asked for the first time on mount. For anyone who had
 * dismissed the survey in the past week the two answers disagreed, and the page
 * showed no banner at all for ten minutes after each save — this notice stood
 * down, and the survey it stood down for closed itself. Both questions are
 * asked here now (isCsatSuppressed), off the same record and the same
 * synchronous read as everything else in this cascade.
 *
 * Order: paywall, paywall-admin, team-share, csat. The team-share strip (first
 * diagram on a small Lite/Full site) is read from the same synchronous
 * localStorage facts, so the unplaced iframe stands down for it too.
 */
export type HigherPriorityBanner = 'paywall' | 'paywall-admin' | 'team-share' | 'csat'

export function higherPriorityBannerPending(now: number = Date.now(), skipPaywall = false): HigherPriorityBanner | null {
  const identity = deriveWarningBannerIdentity()
  // The author gate is first: an author who also administers the space keeps
  // the editor audience and copy.
  if (!skipPaywall && shouldShowPaywallBanner(now, identity, false)) return 'paywall'
  // The admin verdict is a third localStorage read, still synchronous.
  if (!skipPaywall && isCurrentUserSpaceAdmin(identity) && shouldShowPaywallBanner(now, identity, true)) {
    return 'paywall-admin'
  }
  // "Share it with your team": armed for THIS page, this account not yet shown,
  // view mode. Above CSAT because a save that arms it skips markCsatPending, so
  // the two are not normally both pending; if they are, the share moment is the
  // one that does not come back.
  if (isTeamSharePendingNow(now)) return 'team-share'
  // Armed AND eligible. The trigger alone is not a reason to yield: a user who
  // dismissed the survey inside the last week has it suppressed, CsatBanner
  // would close itself on mount, and the yield would buy nothing — see
  // isCsatSuppressed for the failure this cost us.
  if (isCsatPendingFresh(now) && !isCsatSuppressed(now)) return 'csat'
  return null
}

/** Resolve only actual paywall candidates, then give the slot to the next eligible banner. */
export async function resolveHigherPriorityBanner(now: number = Date.now()): Promise<{
  choice: HigherPriorityBanner | null; confirmedSpaceKey?: string;
  /** The warning is a candidate and the server gave no usable answer to THIS iframe. */
  paywallUnknown?: true;
}> {
  const choice = higherPriorityBannerPending(now)
  if (choice !== 'paywall' && choice !== 'paywall-admin') return { choice }
  const { spaceKey } = deriveWarningBannerIdentity()
  const confirmed = await confirmLiteWarning(spaceKey)
  if (confirmed) return { choice, confirmedSpaceKey: spaceKey }
  const next = higherPriorityBannerPending(now, true)
  return confirmed === undefined ? { choice: next, paywallUnknown: true } : { choice: next }
}
