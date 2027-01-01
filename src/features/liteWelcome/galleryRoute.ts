import { router } from '@forge/bridge'
import { createApp, h, nextTick, ref } from 'vue'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import loading from './galleryLoading.html?raw'
import { galleryTitles, type WelcomeExample } from './events'
import { claimGalleryVisit, readGalleryEntry, sawWelcome, welcomeIdentity } from './navigation'
import { WELCOME_EXPERIMENT } from './pilot'

interface GalleryContext {
  cloudId?: string
  accountId?: string
  extension?: { location?: string }
}

export async function mountGallery(context: GalleryContext) {
  const container = document.getElementById('app')
  if (!container) return
  container.innerHTML = loading
  const cards = container.querySelector('ul')!
  while (cards.children.length < 6) cards.appendChild(cards.firstElementChild!.cloneNode())
  const { default: Gallery } = await import('./Gallery.vue')
  const identity = welcomeIdentity(context)
  const entry = readGalleryEntry(identity, context.extension?.location)
  const error = ref('')
  const attributed = entry.source === 'welcome' || (!entry.welcomeLink && identity && sawWelcome(identity))
  const telemetry: AnalyticsProperties = {
    feature_area: 'lite_welcome', surface: 'diagram_gallery',
    welcome_experiment: WELCOME_EXPERIMENT, welcome_arm: 'welcome',
    welcome_source: entry.source,
    cloud_id: identity?.cloudId,
    user_account_id: identity?.accountId,
  }
  const measured = new Set<WelcomeExample>()
  createApp({
    setup: () => () => h(Gallery, {
      canReturn: !!entry.returnPath,
      error: error.value,
      onReturn: async () => {
        if (!entry.returnPath) return
        try {
          await router.navigate(entry.returnPath)
        } catch {
          error.value = 'Confluence could not open the original page. Try again.'
        }
      },
      onExample: (example: WelcomeExample) => {
        if (!attributed || measured.has(example)) return
        measured.add(example)
        void trackBeforeCommit('welcome_example_opened', {
          ...telemetry, welcome_example: example, welcome_selection: `Gallery · ${galleryTitles[example]}`,
        })
      },
    }),
  }).mount(container)
  await nextTick()
  if (!attributed || !identity || !container.firstElementChild || document.visibilityState !== 'visible') return
  const returnVisit = await claimGalleryVisit(identity, entry)
  if (returnVisit === null) return
  void trackBeforeCommit('welcome_gallery_viewed', { ...telemetry, welcome_return_visit: returnVisit })
}
