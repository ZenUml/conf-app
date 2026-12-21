import { expect, it, vi } from 'vitest'
import { mountGallery } from './galleryRoute'

const track = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackBeforeCommit: track }))
vi.mock('@forge/bridge', () => ({ router: {} }))
vi.mock('./Gallery.vue', () => ({ default: { template: '<button @click="$emit(\'example\', \'payment_to_shipping\')">Open</button>' } }))
vi.mock('./navigation', async importOriginal => ({
  ...await importOriginal<typeof import('./navigation')>(),
  claimGalleryVisit: async () => false,
}))

it('counts a direct Apps visit outside the experiment and skips pilot example events', async () => {
  document.body.innerHTML = '<div id="app"></div>'
  await mountGallery({ cloudId: 'site', accountId: 'viewer', extension: { location: 'https://example.test/wiki/apps/gallery' } })
  document.querySelector('button')!.click()
  await Promise.resolve()
  expect(track.mock.calls).toEqual([['welcome_gallery_viewed', {
    cloud_id: 'site', user_account_id: 'viewer', feature_area: 'lite_welcome', surface: 'diagram_gallery',
    welcome_source: 'direct', welcome_return_visit: false,
  }]])
})
