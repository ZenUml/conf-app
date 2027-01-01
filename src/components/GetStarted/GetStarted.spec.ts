import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/components/AppPage/BylineHiddenNotice.vue', () => ({ default: { name: 'BylineHiddenNotice', template: '<p data-testid="byline-hidden-notice" />' } }))
const surface = vi.hoisted(() => ({ value: 'apps_page' }))
vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: { forgeContext: { cloudId: 'cloud-a' } }, openUrl: vi.fn() }))
const tracker = { setFacts: vi.fn(), viewed: vi.fn(), sectionShown: vi.fn(), actionClicked: vi.fn() }
const observeAppPageSections = vi.fn((_root: HTMLElement, _cb: (s: string) => void) => () => {})
vi.mock('@/utils/analytics/appPage', () => ({
  createAppPageTracker: vi.fn(() => tracker),
  currentAppPageSurface: () => surface.value,
  trackAppPageViewed: vi.fn(async () => {}),
  observeAppPageSections: (root: HTMLElement, cb: (s: string) => void) => observeAppPageSections(root, cb),
}))
import { trackEvent } from '@/utils/window'
import { openUrl } from '@/model/globals/forgeGlobal'
import { createAppPageTracker, trackAppPageViewed } from '@/utils/analytics/appPage'
import GetStarted from './GetStarted.vue'
import { appPageArm } from '@/utils/appPageArm'

describe('GetStarted analytics', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sends the app page view with the get_started layout and watches the four sections', async () => {
    const w = mount(GetStarted)
    await flushPromises()
    expect(createAppPageTracker).toHaveBeenCalledWith('apps_page', 'get_started')
    expect(trackAppPageViewed).toHaveBeenCalledWith(tracker)
    const root = observeAppPageSections.mock.calls[0][0]
    expect(Array.from(root.querySelectorAll('[data-app-page-section]')).map((el) => el.getAttribute('data-app-page-section')))
      .toEqual(['hero', 'features', 'tutorial', 'resources'])
    observeAppPageSections.mock.calls[0][1]('tutorial')
    expect(tracker.sectionShown).toHaveBeenCalledWith('tutorial')
    w.unmount()
  })

  it.each([
    ['View Documentation', 'docs', 'https://zenuml.atlassian.net/wiki/spaces/Doc/overview'],
    ['Watch Videos', 'video', 'https://www.youtube.com/watch?v=cqQLyOwAZ0A'],
    ['Join Community', 'community', 'https://community.atlassian.com'],
    ['Report Issue', 'report_issue', 'https://zenuml.atlassian.net/servicedesk'],
  ])('%s sends app_page_action_clicked %s and opens the link', async (label, action, url) => {
    const w = mount(GetStarted)
    const link = w.findAll('a').find((a) => a.text().includes(label))!
    await link.trigger('click')
    await flushPromises()
    expect(tracker.actionClicked).toHaveBeenCalledWith(action, 'resources')
    expect(openUrl).toHaveBeenCalledWith(url)
  })

  it('ends with the hidden-links notice on the Apps page, and has none on the admin page', () => {
    expect(mount(GetStarted).element.lastElementChild?.getAttribute('data-testid')).toBe('byline-hidden-notice')
    surface.value = 'admin_get_started'
    const admin = mount(GetStarted)
    surface.value = 'apps_page'
    expect(admin.find('[data-testid="byline-hidden-notice"]').exists()).toBe(false)
  })

  it('keeps the legacy docs event, and the never-bound create methods are gone', async () => {
    const w = mount(GetStarted)
    await w.findAll('a').find((a) => a.text().includes('View Documentation'))!.trigger('click')
    expect(trackEvent).toHaveBeenCalledWith('', 'get_started_view_docs', 'forge_get_started', { app_page_arm: appPageArm('cloud-a') })
    expect((w.vm as any).createSequenceDiagram).toBeUndefined()
    expect((w.vm as any).createFirstDiagram).toBeUndefined()
  })
})
