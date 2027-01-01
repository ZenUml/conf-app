import { beforeEach, expect, it, vi } from 'vitest'
import { mountGallery } from './galleryRoute'
import { createGalleryHandoff, rememberWelcomeShown } from './navigation'

const { track, claim } = vi.hoisted(() => ({ track: vi.fn(), claim: vi.fn(async () => false) }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackBeforeCommit: track }))
vi.mock('@forge/bridge', () => ({ router: {} }))
vi.mock('./Gallery.vue', () => ({ default: { template: '<button @click="$emit(\'example\', \'payment_to_shipping\')">Open</button>' } }))
vi.mock('./navigation', async importOriginal => ({
  ...await importOriginal<typeof import('./navigation')>(),
  claimGalleryVisit: claim,
}))

const identity = { cloudId: 'site', accountId: 'viewer' }
const direct = 'https://example.test/wiki/apps/gallery'
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>'
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
})

async function visit(location = direct) {
  await mountGallery({ ...identity, extension: { location } })
  document.querySelector('button')!.click()
}

it('does not claim, store or track a new Apps visit', async () => {
  await visit()
  expect.soft(claim).not.toHaveBeenCalled()
  expect(track).not.toHaveBeenCalled()
  expect(localStorage.length + sessionStorage.length).toBe(0)
})

it('attributes a direct visit only after this account saw the welcome on this site', async () => {
  rememberWelcomeShown(identity)
  sessionStorage.clear()
  await visit()
  expect(claim).toHaveBeenCalledOnce()
  expect(track.mock.calls.map(([name]) => name)).toEqual(['welcome_gallery_viewed', 'welcome_example_opened'])
  for (const [, props] of track.mock.calls) {
    expect(props).toMatchObject({ welcome_source: 'direct', welcome_experiment: 'lite-welcome-v1', welcome_arm: 'welcome' })
  }
})

it('rejects another account, another site, an attempted claim and an invalid link', async () => {
  rememberWelcomeShown({ ...identity, cloudId: 'other' })
  rememberWelcomeShown({ ...identity, accountId: 'other' })
  localStorage.setItem('zenuml.liteWelcome.v1:attempted:site:viewer', '1')
  await visit()
  rememberWelcomeShown(identity)
  await visit(direct + '?welcomeVisit=foreign')
  expect(claim).not.toHaveBeenCalled()
  expect(track).not.toHaveBeenCalled()
})

it('accepts a valid handoff even without a persistent marker', async () => {
  await visit(createGalleryHandoff(identity, direct, '/wiki/spaces/DEMO/pages/42'))
  expect(track).toHaveBeenCalledWith('welcome_gallery_viewed', expect.objectContaining({ welcome_source: 'welcome' }))
})
