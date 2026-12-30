import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
const callRemote = vi.fn()
vi.mock('@/utils/requestUtil', () => ({ callRemote: (...a: unknown[]) => callRemote(...a) }))
const forge = vi.hoisted(() => ({ forgeContext: {} as { accountId?: string } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forge }))
import BylineHiddenNotice from './BylineHiddenNotice.vue'

async function text(productType = 'lite') {
  const w = mount(BylineHiddenNotice, { props: { productType } })
  await flushPromises()
  return w.text()
}

describe('BylineHiddenNotice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    forge.forgeContext = { accountId: 'acc-1' }
  })

  it('names both hidden links and who can bring them back, and offers no control', async () => {
    callRemote.mockResolvedValue({ hidden: true })
    expect(await text()).toBe('“Diagrams Lite” and “View as diagram” are hidden on this site. To show them again, contact ZenUML support.')
    expect(callRemote.mock.calls).toEqual([['/api/byline-visibility']])
    expect(trackAnalyticsEvent).toHaveBeenCalledOnce()
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('byline_hidden_notice_shown', expect.anything())
  })

  it.each([['shown', async () => ({ hidden: false })], ['unknown', async () => ({})], ['unreadable', async () => { throw new Error('502') }]])(
    'says nothing while the state is %s', async (_name, answer) => {
      callRemote.mockImplementation(answer)
      expect(await text()).toBe('')
      expect(trackAnalyticsEvent).not.toHaveBeenCalled()
    })

  it('asks nothing for other products and anonymous viewers', async () => {
    expect(await text('full')).toBe('')
    forge.forgeContext = {}
    expect(await text()).toBe('')
    expect(callRemote).not.toHaveBeenCalled()
  })
})
