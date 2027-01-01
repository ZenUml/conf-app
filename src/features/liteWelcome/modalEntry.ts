import { view } from '@forge/bridge'
import { createApp, h, nextTick, reactive } from 'vue'
import { getContext } from '@/model/globals/forgeGlobal'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import WelcomeDialog from './WelcomeDialog.vue'
import { WELCOME_EXPERIMENT } from './pilot'
import { welcomeTabs, type WelcomeClose, type WelcomeTab } from './events'
import { createGalleryHandoff, rememberWelcomeShown, welcomeIdentity } from './navigation'
import { readModalExposure, saveModalExposure } from './modalExposure'
import type { ReportWelcomeSkip } from './skipReasons'
import { createWelcomeReplay } from './welcomeReplay'

export async function mountWelcome(reportSkip: ReportWelcomeSkip = () => false) {
  const context = await getContext()
  const identity = context && welcomeIdentity(context)
  const modal = context?.extension?.modal
  const container = document.getElementById('app')
  if (!identity || !container || modal?.macroMode !== 'lite-welcome'
    || typeof modal.galleryPath !== 'string' || typeof modal.returnPath !== 'string'
    || typeof modal.displayKey !== 'string') {
    reportSkip('modal_context_invalid')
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
  let wasForeground = document.visibilityState === 'visible'
  const reportUnshown = () => {
    // Before the observer reports, a foreground document may already have painted.
    if (shownAt === undefined && !wasForeground && document.visibilityState === 'hidden') {
      reportSkip('modal_closed_before_shown')
    }
  }
  const show = () => {
    if (shownAt !== undefined) return
    shownAt = Date.now()
    window.removeEventListener('pagehide', reportUnshown)
    rememberWelcomeShown(identity)
    saveModalExposure(displayKey, { shownAt, interacted })
    void trackBeforeCommit('welcome_shown', {
      ...telemetry, welcome_full_status_ms: modal.welcomeFullStatusMs,
      welcome_read_retries: modal.welcomeReadRetries,
    })
  }
  const close = async (options: { method: WelcomeClose } | { gallery: string }) => {
    if (state.busy) return
    replay.close()
    if (document.visibilityState === 'visible') show()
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

  // Wait for a painted frame with visible document content. Hidden/background
  // tabs do not count. A visible user action can also prove exposure.
  await nextTick()
  const observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting && document.visibilityState === 'visible') {
      show()
      observer.disconnect()
      document.removeEventListener('visibilitychange', observe)
    }
  })
  const observe = () => {
    observer.disconnect()
    if (document.visibilityState === 'visible') {
      wasForeground = true
      observer.observe(container)
    }
  }
  document.addEventListener('visibilitychange', observe)
  observe()
  if (shownAt === undefined) window.addEventListener('pagehide', reportUnshown, { once: true })
  void replay.observe(container)
}
