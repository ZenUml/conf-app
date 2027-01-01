import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import forgeGlobal, { openModal } from '@/model/globals/forgeGlobal'
import { maybeOpenLiteWelcome } from './host'
import type { WelcomeSkipReason } from './skipReasons'

const h = vi.hoisted(() => ({
  gallery: vi.fn(), init: vi.fn(), page: vi.fn(), property: vi.fn(), editor: vi.fn(), claim: vi.fn(), creator: vi.fn(),
}))
vi.mock('@forge/bridge', () => ({ router: {}, view: { close: vi.fn(async () => {}) } }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: {} }, openModal: vi.fn(), buildAppPageUrl: h.gallery,
}))
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { initializeContext: h.init, buildTypesClauseFilter: () => 'types' } },
}))
vi.mock('@/utils/byline/unplacedMarker', () => ({ deriveUnplacedIdentity: h.page }))
vi.mock('@/utils/byline/unplacedProperty', () => ({ readUnplacedProperty: h.property }))
vi.mock('@/utils/byline/hostEditor', () => ({ isHostPageInEditor: h.editor }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackBeforeCommit: vi.fn() }))
vi.mock('./transport', () => ({ requestWelcomeClaim: h.claim, WELCOME_DEADLINE_MS: 1500 }))
vi.mock('./creatorEligibility', () => ({ checkWelcomeCreator: h.creator }))

const context = () => ({
  accountId: 'visitor', cloudId: 'cloud',
  extension: { content: { id: '123' }, location: 'https://example.invalid/wiki/spaces/EX/pages/123' },
})
let visibility: DocumentVisibilityState
const skip = vi.fn((_reason: WelcomeSkipReason) => false as const)
const attemptedKey = 'zenuml.liteWelcome.v1:attempted:cloud:visitor'

beforeEach(() => {
  localStorage.clear()
  skip.mockClear()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  Object.assign(forgeGlobal.forgeContext!, context())
  h.editor.mockReset().mockReturnValue(false)
  h.gallery.mockReset().mockReturnValue('/wiki/apps/gallery')
  h.init.mockReset().mockResolvedValue(undefined)
  h.page.mockReset().mockReturnValue({ pageId: '123' })
  h.property.mockReset().mockResolvedValue({ status: 'absent' })
  h.creator.mockReset().mockResolvedValue('eligible')
  h.claim.mockReset().mockResolvedValue('claimed')
  vi.mocked(openModal).mockReset().mockResolvedValue(undefined)
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

it.each([
  ['context_unavailable', () => Object.assign(forgeGlobal.forgeContext!, { accountId: undefined })],
  ['page_editor', () => h.editor.mockReturnValue(true)],
  ['already_attempted', () => localStorage.setItem(attemptedKey, '1')],
  ['attempt_storage_failed', () => vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })],
  ['page_background', () => { visibility = 'hidden' }],
  ['page_location_invalid', () => Object.assign(forgeGlobal.forgeContext!, { extension: {} })],
  ['gallery_unavailable', () => h.gallery.mockReturnValue(undefined)],
  ['context_init_failed', () => h.init.mockRejectedValue(new Error('failed'))],
  ['page_identity_missing', () => h.page.mockReturnValue(null)],
  ['page_property_present', () => h.property.mockResolvedValue({ status: 'ok' })],
  ['page_property_forbidden', () => h.property.mockResolvedValue({ status: 'forbidden' })],
  ['page_property_failed', () => h.property.mockResolvedValue({ status: 'error' })],
  ['creator_types_missing', () => h.creator.mockResolvedValue('creator_types_missing')],
  ['creator_failed', () => h.creator.mockRejectedValue(new Error('failed'))],
  ['creator_inconclusive', () => h.creator.mockResolvedValue('creator_inconclusive')],
  ['already_created', () => h.creator.mockResolvedValue('already_created')],
  ['page_background_after_checks', () => h.creator.mockImplementation(async () => { visibility = 'hidden'; return 'eligible' })],
  ['page_background_before_open', () => h.claim.mockImplementation(async () => { visibility = 'hidden'; return 'claimed' })],
] as const)('stops with %s without opening', async (reason, arrange) => {
  arrange()
  expect(await maybeOpenLiteWelcome(skip)).toBe(false)
  expect(skip).toHaveBeenCalledExactlyOnceWith(reason)
  expect(openModal).not.toHaveBeenCalled()
})

it.each(['page_property_timeout', 'creator_timeout'] as const)('keeps the legacy 1500 ms deadline for %s', async reason => {
  vi.useFakeTimers()
  const boundary = reason === 'creator_timeout' ? h.creator : h.property
  boundary.mockReturnValue(new Promise(() => {}))
  const opened = maybeOpenLiteWelcome(skip)
  await vi.advanceTimersByTimeAsync(1499)
  expect(skip).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(await opened).toBe(false)
  expect(skip).toHaveBeenCalledExactlyOnceWith(reason)
  expect(h.claim).not.toHaveBeenCalled()
})

it('keeps legacy order, opens normally and emits no skip', async () => {
  expect(await maybeOpenLiteWelcome(skip)).toBe(true)
  expect(skip).not.toHaveBeenCalled()
  const checks = [h.editor, h.gallery, h.init, h.page, h.property, h.creator, h.claim, vi.mocked(openModal)]
  const order = checks.map(check => check.mock.invocationCallOrder[0])
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(h.property).toHaveBeenCalledExactlyOnceWith('123')
  expect(h.creator).toHaveBeenCalledExactlyOnceWith('types')
})

it('reports a Forge open failure and treats missing native close exposure as unknown', async () => {
  vi.mocked(openModal).mockRejectedValueOnce(new Error('denied'))
  expect(await maybeOpenLiteWelcome(skip)).toBe(false)
  expect(skip).toHaveBeenCalledExactlyOnceWith('modal_open_failed')
  skip.mockClear()
  expect(await maybeOpenLiteWelcome(skip)).toBe(true)
  expect(skip).not.toHaveBeenCalled()
  const options = vi.mocked(openModal).mock.lastCall![0]
  await options.onClose()
  expect(skip).not.toHaveBeenCalled()
})

it('carries the second reads of the lookup and the claim into the dialog and a later skip', async () => {
  h.claim.mockImplementation(async (_identity, note) => { note(['claim_full_status:second']); return 'claimed' })
  expect(await maybeOpenLiteWelcome(skip, undefined, undefined, ['full_status:first'])).toBe(true)
  expect(vi.mocked(openModal).mock.lastCall![0].context)
    .toMatchObject({ welcomeReadRetries: ['full_status:first', 'claim_full_status:second'] })
  h.claim.mockImplementation(async (_identity, note) => { note(['claim_full_status:none']); return 'claim_failed' })
  expect(await maybeOpenLiteWelcome(skip)).toBe(false)
  expect(skip).toHaveBeenCalledExactlyOnceWith('claim_failed', undefined, ['claim_full_status:none'])
})
