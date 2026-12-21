import { router, view } from '@forge/bridge'
import forgeGlobal, { buildAppPageUrl, openModal } from '@/model/globals/forgeGlobal'
import globals from '@/model/globals'
import { withDeadline } from '@/lib/withTimeout'
import { deriveUnplacedIdentity } from '@/utils/byline/unplacedMarker'
import { readUnplacedProperty } from '@/utils/byline/unplacedProperty'
import { isHostPageInEditor } from '@/utils/byline/hostEditor'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { originalPagePath, rememberWelcomeAttempt, welcomeAttempted, welcomeIdentity } from './navigation'
import { WELCOME_EXPERIMENT, WELCOME_GALLERY_ROUTE } from './pilot'
import { readWelcomePilot, requestWelcomeClaim, WELCOME_DEADLINE_MS } from './transport'
import { hasOnlyInstallSamples } from './savedContent'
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

    const pilot = await readWelcomePilot()
    if (pilot?.arm !== 'welcome') return false
    await globals.apWrapper.initializeContext()
    const types = globals.apWrapper.getMacroContentTypes()
    if (!types.length) return false
    // Only shortlisted sites get these bounded reads. V2 returns the small
    // custom-content candidates, including each sample marker and parent ID.
    // No Confluence page body is needed.
    const unplaced = deriveUnplacedIdentity()
    if (!unplaced) return false
    const [property, ...listings] = await Promise.all([
      withDeadline(readUnplacedProperty(unplaced.pageId), WELCOME_DEADLINE_MS, null),
      ...types.map(type => withDeadline(hasOnlyInstallSamples(type), WELCOME_DEADLINE_MS, false)),
    ])
    if (property?.status !== 'absent' || !listings.every(Boolean)
      || document.visibilityState !== 'visible') return false
    if (!await requestWelcomeClaim()) return false
    rememberWelcomeAttempt(identity)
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
    return false
  }
}
