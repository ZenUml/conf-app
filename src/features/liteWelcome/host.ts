import { router, view } from '@forge/bridge'
import forgeGlobal, { buildAppPageUrl, openModal } from '@/model/globals/forgeGlobal'
import globals from '@/model/globals'
import { withDeadline } from '@/lib/withTimeout'
import { deriveUnplacedIdentity } from '@/utils/byline/unplacedMarker'
import { readUnplacedProperty } from '@/utils/byline/unplacedProperty'
import { isHostPageInEditor } from '@/utils/byline/hostEditor'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { originalPagePath, rememberWelcomeShown, welcomeAttempted, welcomeIdentity } from './navigation'
import { WELCOME_EXPERIMENT, WELCOME_GALLERY_ROUTE } from './pilot'
import { requestWelcomeClaim, WELCOME_DEADLINE_MS } from './transport'
import { hasNoCreatedDiagrams } from './creatorEligibility'
import { readModalExposure } from './modalExposure'

export async function maybeOpenLiteWelcome(): Promise<boolean> {
  try {
    const context = forgeGlobal.forgeContext
    const identity = context && welcomeIdentity(context)
    const extension = context?.extension
    if (!identity || !extension || isHostPageInEditor(context) || welcomeAttempted(identity)
      || document.visibilityState !== 'visible') return false
    const returnPath = originalPagePath(extension.location, extension.content?.id)
    const galleryPath = buildAppPageUrl(WELCOME_GALLERY_ROUTE, context)
    if (!returnPath || !galleryPath) return false

    await globals.apWrapper.initializeContext()
    const unplaced = deriveUnplacedIdentity()
    if (!unplaced) return false
    const [property, noCreatedDiagrams] = await Promise.all([
      withDeadline(readUnplacedProperty(unplaced.pageId), WELCOME_DEADLINE_MS, null),
      withDeadline(hasNoCreatedDiagrams(globals.apWrapper.buildTypesClauseFilter()), WELCOME_DEADLINE_MS, false),
    ])
    if (property?.status !== 'absent' || !noCreatedDiagrams
      || document.visibilityState !== 'visible') return false
    if (!await requestWelcomeClaim(identity)) return false
    if (document.visibilityState !== 'visible') return false

    const displayKey = crypto.randomUUID()
    await openModal({
      resource: 'main',
      size: { width: '950px', height: '460px' },
      closeOnEscape: true,
      closeOnOverlayClick: false,
      context: {
        macroMode: 'lite-welcome', returnPath, galleryPath, displayKey,
      },
      onClose: async (result?: { handled?: boolean; gallery?: string }) => {
        try {
          const exposure = readModalExposure(displayKey)
          if (!result?.handled && exposure) {
            const telemetry = {
              feature_area: 'lite_welcome', surface: 'welcome_dialog',
              welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: 'welcome', cloud_id: identity.cloudId, user_account_id: identity.accountId,
            } as const
            if (exposure.shownAt === null) {
              rememberWelcomeShown(identity)
              await trackBeforeCommit('welcome_shown', telemetry)
            }
            await trackBeforeCommit('welcome_dismissed', {
              ...telemetry,
              welcome_visible_ms: exposure.shownAt === null ? 0 : Math.max(0, Date.now() - exposure.shownAt),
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
    return false
  }
}
