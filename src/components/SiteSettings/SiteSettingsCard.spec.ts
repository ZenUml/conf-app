import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
const callRemote = vi.fn()
vi.mock('@/utils/requestUtil', () => ({ callRemote: (...a: unknown[]) => callRemote(...a) }))
const forge = vi.hoisted(() => ({ forgeContext: { accountId: 'acc-1' } as { accountId?: string } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forge }))

import SiteSettingsCard from './SiteSettingsCard.vue'

type Read = { hidden: unknown; canManage?: boolean | null } | Error
let reads: Read[]
let write: () => Promise<unknown>
const httpError = (status: number) => Object.assign(new Error(String(status)), { status })

beforeEach(() => {
  vi.clearAllMocks()
  forge.forgeContext = { accountId: 'acc-1' }
  reads = [{ hidden: false, canManage: true }]
  write = async () => { throw new Error('no write expected') }
  callRemote.mockImplementation(async (path: string, method = 'GET') => {
    expect(path).toBe('/api/byline-visibility')
    if (method === 'POST') return write()
    const next = reads.length > 1 ? reads.shift()! : reads[0]
    if (next instanceof Error) throw next
    return next
  })
})

async function card(surface: 'apps_page' | 'admin_get_started' = 'apps_page', productType = 'lite') {
  const w = mount(SiteSettingsCard, { props: { surface, productType } })
  await flushPromises()
  return w
}
const view = (w: any) => w.find('[data-testid="site-settings"]').exists() ? w.get('[data-testid="site-settings"]').attributes('data-view') : 'none'
const sw = (w: any) => w.get('[data-testid="site-settings-switch"]')
const events = () => vi.mocked(trackAnalyticsEvent).mock.calls.map(([n, p]) => [n, p])
const BOTH = ['apps_page', 'admin_get_started'] as const

describe('SiteSettingsCard: who sees what', () => {
  it.each(BOTH)('an admin sees the switch on %s', async (surface) => {
    const w = await card(surface)
    expect(view(w)).toBe('switch')
    expect(sw(w).attributes('aria-checked')).toBe('true')
    expect(w.text()).toContain('Only admins see this')
    expect(events()).toEqual([['byline_setting_shown', expect.objectContaining({ byline_setting_view: 'switch', is_byline_hidden: false, entry_point_surface: surface })]])
  })

  it('others see nothing while the links are shown, and one line once they are off', async () => {
    reads = [{ hidden: false, canManage: false }]
    expect(view(await card())).toBe('none')
    expect(events()).toEqual([])
    reads = [{ hidden: true, canManage: false }]
    const w = await card()
    expect(view(w)).toBe('notice')
    expect(w.text()).toContain('A Confluence admin turned them off.')
    expect(w.find('button').exists()).toBe(false)
  })

  it.each(['full', 'diagramly', 'asyncapi'])('%s has no card and asks nothing', async (productType) => {
    for (const s of BOTH) expect(view(await card(s, productType))).toBe('none')
    expect(callRemote).not.toHaveBeenCalled()
  })

  it('asks nothing for an anonymous viewer', async () => {
    forge.forgeContext = {}
    expect(view(await card())).toBe('none')
    expect(callRemote).not.toHaveBeenCalled()
  })

  it.each<[string, Read]>([['a failed read', httpError(502)], ['an answer without a state', { hidden: undefined }]])(
    'shows no switch and no "turned off" line after %s', async (_n, read) => {
      reads = [read]
      expect(view(await card('apps_page'))).toBe('none')
      const admin = await card('admin_get_started')
      expect(view(admin)).toBe('load_failed')
      expect(admin.text()).not.toContain('turned them off')
      expect(admin.find('[role="switch"]').exists()).toBe(false)
      reads = [{ hidden: true, canManage: true }]
      await admin.get('button').trigger('click')
      await flushPromises()
      expect(sw(admin).attributes('aria-checked')).toBe('false')
    })

  it('offers no switch when the admin check failed', async () => {
    reads = [{ hidden: false, canManage: null }]
    expect(view(await card('apps_page'))).toBe('none')
    expect(view(await card('admin_get_started'))).toBe('load_failed')
  })
})

describe('SiteSettingsCard: saving', () => {
  it('turns the links off, blocking a second click while saving, and says what still works', async () => {
    let done!: (v: unknown) => void
    write = () => new Promise((r) => { done = r })
    const w = await card()
    await sw(w).trigger('click')
    expect(w.get('[data-testid="site-settings-status"]').text()).toBe('Saving…')
    expect(sw(w).attributes('aria-checked')).toBe('false')
    expect(w.find('[data-testid="site-settings-off-info"]').exists()).toBe(false)
    await sw(w).trigger('click')
    done({ hidden: true })
    await flushPromises()
    expect(callRemote.mock.calls.filter(([, m]) => m === 'POST')).toEqual([['/api/byline-visibility', 'POST', { hidden: true }]])
    expect(w.get('[data-testid="site-settings-status"]').text()).toBe('Off')
    expect(w.get('[data-testid="site-settings-off-info"]').text()).toContain('Existing diagrams are not affected.')
    expect(events().at(-1)).toEqual(['byline_setting_changed', expect.objectContaining({ is_byline_hidden: true })])
  })

  it.each([[false, 'true', 'still shown'], [true, 'false', 'still hidden']])('a failed save (hidden=%s) puts the switch back', async (hidden, checked, text) => {
    reads = [{ hidden, canManage: true }]
    write = async () => { throw httpError(502) }
    const w = await card()
    await sw(w).trigger('click')
    await flushPromises()
    expect(sw(w).attributes('aria-checked')).toBe(checked)
    expect(w.get('[data-testid="site-settings-save-failed"]').text()).toContain(text)
    expect(events().at(-1)).toEqual(['byline_setting_change_failed', expect.objectContaining({ http_status: 502, is_byline_hidden: !hidden })])
    write = async () => ({ hidden: !hidden })
    await w.get('[data-testid="site-settings-save-failed"] button').trigger('click')
    await flushPromises()
    expect(sw(w).attributes('aria-checked')).toBe(checked === 'true' ? 'false' : 'true')
    expect(w.find('[data-testid="site-settings-save-failed"]').exists()).toBe(false)
  })

  it('shows the real state when the write landed but its answer was lost', async () => {
    reads = [{ hidden: false, canManage: true }, { hidden: true, canManage: null }]
    write = async () => { throw new Error('timeout') }
    const w = await card()
    await sw(w).trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="site-settings-status"]').text()).toBe('Off')
    expect(w.find('[data-testid="site-settings-save-failed"]').exists()).toBe(false)
  })

  it.each(BOTH)('on %s claims no state when neither the write nor the read answers', async (surface) => {
    reads = [{ hidden: false, canManage: true }, new Error('down')]
    write = async () => { throw new Error('down') }
    const w = await card(surface)
    await sw(w).trigger('click')
    await flushPromises()
    expect(view(w)).toBe('load_failed')
    expect(w.text()).toContain('We couldn’t confirm your change')
    expect(w.find('[role="switch"]').exists()).toBe(false)
  })

  it('tells someone who lost admin rights why, without a retry', async () => {
    write = async () => { throw httpError(403) }
    const w = await card()
    await sw(w).trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="site-settings-save-failed"]').text()).toContain('Only Confluence admins')
    expect(w.find('[data-testid="site-settings-save-failed"] button').exists()).toBe(false)
  })
})
