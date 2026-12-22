import { view } from '@forge/bridge'
import { createApp, h, nextTick, reactive } from 'vue'
import { getContext } from '@/model/globals/forgeGlobal'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import WelcomeDialog from './WelcomeDialog.vue'
import { WELCOME_EXPERIMENT } from './pilot'
import { welcomeTabs, type WelcomeClose, type WelcomeTab } from './events'
import { createGalleryHandoff, rememberWelcomeShown, welcomeIdentity } from './navigation'
import { readModalExposure, saveModalExposure } from './modalExposure'
import { createWelcomeReplay } from './welcomeReplay'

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
  const replay = createWelcomeReplay()
  let shownAt: number | undefined
  let interacted = false
  let exposureObserver: IntersectionObserver | undefined
  let pendingExposure = false

  const observe = () => {
    exposureObserver?.disconnect()
    if (document.visibilityState === 'visible') exposureObserver?.observe(container)
  }
  const stopObserving = () => {
    exposureObserver?.disconnect()
    exposureObserver = undefined
    document.removeEventListener('visibilitychange', observe)
  }

  const show = () => {
    if (shownAt !== undefined) return
    stopObserving()
    // A host close can consume a pending impression before Forge unmounts us.
    if (pendingExposure && !readModalExposure(displayKey)) return
    shownAt = Date.now()
    rememberWelcomeShown(identity)
    saveModalExposure(displayKey, { shownAt, interacted })
    void trackBeforeCommit('welcome_shown', telemetry)
  }
  const close = async (options: { method: WelcomeClose } | { gallery: string }) => {
    if (state.busy) return
    replay.close()
    if (document.visibilityState === 'visible') show()
    stopObserving()
    state.busy = true
    state.error = ''
    readModalExposure(displayKey)
    if (shownAt !== undefined) {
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
      if (document.visibilityState === 'visible') show()
      if (shownAt === undefined) return
      interacted = true
      saveModalExposure(displayKey, { shownAt, interacted })
      void trackBeforeCommit('welcome_tab_changed', {
        ...telemetry, welcome_tab: tab, welcome_selection: `Preview · ${welcomeTabs[tab]}`,
      })
    },
    onDismiss: (method: WelcomeClose) => void close({ method }),
    onGallery: () => void close({ gallery: createGalleryHandoff(identity, galleryPath, returnPath) }),
  }) }).mount(container)

  // Forge owns the cross-origin fade. Where the browser can verify visibility,
  // wait for confirmation. Other browsers retain the intersection fallback.
  await nextTick()
  let trackVisibility = typeof IntersectionObserverEntry !== 'undefined'
    && 'isVisible' in IntersectionObserverEntry.prototype
  const onIntersection: IntersectionObserverCallback = entries => {
    const entry = entries.at(-1) as (IntersectionObserverEntry & { isVisible?: boolean }) | undefined
    if (!exposureObserver || !entry?.isIntersecting || document.visibilityState !== 'visible') return
    if (trackVisibility && entry.isVisible === false) {
      if (!pendingExposure) pendingExposure = saveModalExposure(displayKey, { shownAt: null, interacted: false })
      return
    }
    show()
  }
  const options: IntersectionObserverInit & { trackVisibility: boolean; delay: number } = {
    trackVisibility: true,
    delay: 100,
  }
  try {
    exposureObserver = new IntersectionObserver(onIntersection, trackVisibility ? options : undefined)
  } catch {
    trackVisibility = false
    exposureObserver = new IntersectionObserver(onIntersection)
  }
  document.addEventListener('visibilitychange', observe)
  observe()
  void replay.observe(container)
}
