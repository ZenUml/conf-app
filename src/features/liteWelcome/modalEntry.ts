import { view } from '@forge/bridge'
import { createApp, h, nextTick, reactive } from 'vue'
import { getContext } from '@/model/globals/forgeGlobal'
import { startClarityReplayFor, trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import WelcomeDialog from './WelcomeDialog.vue'
import { WELCOME_EXPERIMENT } from './pilot'
import { welcomeTabs, type WelcomeClose, type WelcomeTab } from './events'
import { createGalleryHandoff, rememberWelcomeShown, welcomeIdentity } from './navigation'
import { readModalExposure, saveModalExposure } from './modalExposure'

export async function mountWelcome() {
  const context = await getContext()
  const identity = context && welcomeIdentity(context)
  const modal = context?.extension?.modal
  const container = document.getElementById('app')
  if (!identity || !container || modal?.macroMode !== 'lite-welcome'
    || typeof modal.galleryPath !== 'string' || typeof modal.returnPath !== 'string'
    || typeof modal.displayKey !== 'string') {
    await view.close()
    return
  }

  const { displayKey, galleryPath, returnPath } = modal
  const telemetry = {
    feature_area: 'lite_welcome', surface: 'welcome_dialog',
    welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: 'welcome', cloud_id: identity.cloudId, user_account_id: identity.accountId,
  } as const
  const state = reactive({ busy: false, error: '' })
  let shownAt: number | undefined
  let interacted = false
  const lifetime = new AbortController()
  let observer: IntersectionObserver | undefined
  const observe = () => {
    observer?.disconnect()
    observer?.takeRecords()
    if (!lifetime.signal.aborted && document.visibilityState === 'visible') observer?.observe(container)
  }
  const stopObserving = () => {
    observer?.disconnect()
    document.removeEventListener('visibilitychange', observe)
  }
  const endExposure = () => {
    lifetime.abort()
    stopObserving()
  }

  const show = () => {
    if (shownAt !== undefined || lifetime.signal.aborted) return
    stopObserving()
    shownAt = Date.now()
    rememberWelcomeShown(identity)
    saveModalExposure(displayKey, { shownAt, interacted })
    startClarityReplayFor('welcome', lifetime.signal)
    void trackBeforeCommit('welcome_shown', telemetry)
  }
  const close = async (options: { method: WelcomeClose } | { gallery: string }) => {
    if (state.busy) return
    const firstClose = !lifetime.signal.aborted
    endExposure()
    state.busy = true
    state.error = ''
    readModalExposure(displayKey)
    if (firstClose && shownAt !== undefined) {
      if ('gallery' in options) {
        await trackBeforeCommit('welcome_gallery_clicked', telemetry)
      } else {
        await trackBeforeCommit('welcome_dismissed', {
          ...telemetry,
          welcome_close_method: options.method,
          welcome_visible_ms: Math.max(0, Date.now() - shownAt),
          welcome_interacted: interacted,
        })
      }
    }
    try {
      await view.close({ handled: true, ...options })
    } catch {
      state.error = 'Confluence could not close this dialog. Try again.'
      state.busy = false
    }
  }

  createApp({ render: () => h(WelcomeDialog, {
    busy: state.busy,
    error: state.error,
    onSelect: (tab: WelcomeTab) => {
      if (shownAt === undefined || lifetime.signal.aborted) return
      interacted = true
      saveModalExposure(displayKey, { shownAt, interacted })
      void trackBeforeCommit('welcome_tab_changed', {
        ...telemetry, welcome_tab: tab, welcome_selection: `Preview · ${welcomeTabs[tab]}`,
      })
    },
    onDismiss: (method: WelcomeClose) => void close({ method }),
    onGallery: () => void close({ gallery: createGalleryHandoff(identity, galleryPath, returnPath) }),
  }) }).mount(container)

  await nextTick()
  // Geometry alone cannot see transparent or occluded cross-origin frames.
  // If the browser cannot attest visibility, neither event nor replay starts.
  if (typeof IntersectionObserverEntry === 'undefined' || !('isVisible' in IntersectionObserverEntry.prototype)
    || lifetime.signal.aborted) return
  const options: IntersectionObserverInit & { trackVisibility: boolean; delay: number } = { trackVisibility: true, delay: 100 }
  observer = new IntersectionObserver(entries => {
    const entry = entries.at(-1) as (IntersectionObserverEntry & { isVisible: boolean }) | undefined
    if (entry?.isVisible && entry.intersectionRatio > 0 && document.visibilityState === 'visible') show()
  }, options)

  window.addEventListener('pagehide', endExposure, { once: true })
  // Register the native close notification before observing. The dialog
  // already renders even if Forge never confirms the registration.
  void view.onClose(async () => endExposure()).then(() => {
    if (lifetime.signal.aborted) return
    document.addEventListener('visibilitychange', observe)
    observe()
  }).catch(endExposure)
}
