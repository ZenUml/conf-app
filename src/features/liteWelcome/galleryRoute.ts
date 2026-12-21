import { router } from '@forge/bridge'
import { createApp, h, nextTick, ref } from 'vue'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import Gallery from './Gallery.vue'
import { galleryTitles, type WelcomeExample } from './events'
import { claimGalleryVisit, readGalleryEntry, welcomeIdentity } from './navigation'
import { WELCOME_EXPERIMENT } from './pilot'
import { readBannerOffers } from '../targetedSurvey/survey'

interface GalleryContext {
  cloudId?: string
  accountId?: string
  extension?: { location?: string }
}

export async function mountGallery(context: GalleryContext) {
  const container = document.getElementById('app')
  if (!container) return
  const identity = welcomeIdentity(context)
  const entry = readGalleryEntry(identity, context.extension?.location)
  const error = ref('')
  const telemetry = async (): Promise<AnalyticsProperties> => ({
    feature_area: 'lite_welcome', surface: 'diagram_gallery',
    welcome_experiment: WELCOME_EXPERIMENT,
    welcome_arm: entry.source === 'welcome' ? 'welcome' : (await pilot)?.arm ?? 'unassigned',
    welcome_source: entry.source,
    cloud_id: identity?.cloudId,
    user_account_id: identity?.accountId,
  })
  const pilot = identity && entry.source !== 'welcome' ? readBannerOffers().then(offers => offers?.pilot) : null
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
      onExample: async (example: WelcomeExample) => {
        if (!identity || measured.has(example)) return
        measured.add(example)
        void trackBeforeCommit('welcome_example_opened', {
          ...await telemetry(), welcome_example: example, welcome_selection: `Gallery · ${galleryTitles[example]}`,
        })
      },
    }),
  }).mount(container)
  await nextTick()
  if (!identity || !container.firstElementChild || document.visibilityState !== 'visible') return
  const returnVisit = await claimGalleryVisit(identity, entry)
  if (returnVisit === null) return
  void trackBeforeCommit('welcome_gallery_viewed', { ...await telemetry(), welcome_return_visit: returnVisit })
}
