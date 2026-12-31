import { router, view } from '@forge/bridge'
import forgeGlobal, { buildAppPageUrl, openModal } from '@/model/globals/forgeGlobal'
import globals from '@/model/globals'
import { withDeadline } from '@/lib/withTimeout'
import { deriveUnplacedIdentity } from '@/utils/byline/unplacedMarker'
import { readUnplacedProperty } from '@/utils/byline/unplacedProperty'
import { isHostPageInEditor } from '@/utils/byline/hostEditor'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { originalPagePath, welcomeAttemptState, welcomeIdentity } from './navigation'
import { WELCOME_EXPERIMENT, WELCOME_GALLERY_ROUTE, type WelcomePilot } from './pilot'
import { requestWelcomeClaim, WELCOME_DEADLINE_MS } from './transport'
import { checkWelcomeCreator } from './creatorEligibility'
import { claimModalDiagnostic, readModalExposure } from './modalExposure'
import type { ReadRetry, ReportWelcomeSkip, WelcomeSkipReason } from './skipReasons'

export async function maybeOpenLiteWelcome(
  reportSkip: ReportWelcomeSkip, pilot?: WelcomePilot, fullStatusMs?: number, lookupRetries?: ReadRetry[],
): Promise<boolean> {
  let failure: WelcomeSkipReason = 'context_init_failed'
  let displayKey: string | undefined
  try {
    const context = forgeGlobal.forgeContext
    const identity = context && welcomeIdentity(context)
    const extension = context?.extension
    if (!identity || !extension) return reportSkip('context_unavailable')
    if (isHostPageInEditor(context)) return reportSkip('page_editor')
    const attempt = welcomeAttemptState(identity)
    if (attempt !== 'available') return reportSkip(attempt)
    if (document.visibilityState !== 'visible') return reportSkip('page_background')
    const returnPath = originalPagePath(extension.location, extension.content?.id)
    const galleryPath = buildAppPageUrl(WELCOME_GALLERY_ROUTE, context)
    if (!returnPath) return reportSkip('page_location_invalid')
    if (!galleryPath) return reportSkip('gallery_unavailable')

    await globals.apWrapper.initializeContext()
    const unplaced = deriveUnplacedIdentity()
    if (!unplaced) return reportSkip('page_identity_missing')
    failure = 'creator_failed'
    const [property, creator] = await Promise.all([
      withDeadline(readUnplacedProperty(unplaced.pageId), WELCOME_DEADLINE_MS, { status: 'timeout' } as const),
      withDeadline(checkWelcomeCreator(globals.apWrapper.buildTypesClauseFilter()), WELCOME_DEADLINE_MS, 'creator_timeout' as const),
    ])
    if (property.status === 'ok') return reportSkip('page_property_present')
    if (property.status === 'timeout') return reportSkip('page_property_timeout')
    if (property.status === 'forbidden') return reportSkip('page_property_forbidden')
    if (property.status !== 'absent') return reportSkip('page_property_failed')
    if (creator !== 'eligible') return reportSkip(creator)
    if (document.visibilityState !== 'visible') return reportSkip('page_background_after_checks')
    failure = 'claim_failed'
    let claimRetries: ReadRetry[] | undefined
    const claim = await requestWelcomeClaim(identity, retries => { claimRetries = retries })
    const skipAfterClaim = (reason: WelcomeSkipReason) => claimRetries ? reportSkip(reason, undefined, claimRetries) : reportSkip(reason)
    if (claim !== 'claimed') return skipAfterClaim(claim)
    if (document.visibilityState !== 'visible') return skipAfterClaim('page_background_before_open')
    const readRetries = (lookupRetries || claimRetries) && [...lookupRetries ?? [], ...claimRetries ?? []]

    failure = 'modal_open_failed'
    displayKey = crypto.randomUUID()
    const key = displayKey
    await openModal({
      resource: 'main',
      size: { width: '950px', height: '460px' },
      closeOnEscape: true,
      closeOnOverlayClick: false,
      context: {
        macroMode: 'lite-welcome', returnPath, galleryPath, displayKey, welcomeSkipPilot: pilot, welcomeFullStatusMs: fullStatusMs, welcomeReadRetries: readRetries,
      },
      onClose: async (result?: { handled?: boolean; gallery?: string }) => {
        try {
          const exposure = readModalExposure(key)
          if (!result?.handled && exposure) {
            await trackBeforeCommit('welcome_dismissed', {
              feature_area: 'lite_welcome', surface: 'welcome_dialog',
              welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: 'welcome', cloud_id: identity.cloudId, user_account_id: identity.accountId,
              welcome_visible_ms: Math.max(0, Date.now() - exposure.shownAt),
              welcome_interacted: exposure.interacted, welcome_close_method: 'host_close',
            })
          }
          if (result?.gallery?.startsWith(`${galleryPath}?welcomeVisit=`)) {
            await router.navigate(result.gallery)
          }
        } catch {
          // Navigation failure leaves the original Confluence page open.
        } finally {
          await view.close().catch(() => {})
        }
      },
    })
    return true
  } catch {
    if (displayKey && !claimModalDiagnostic(displayKey)) return false
    return reportSkip(failure)
  }
}
