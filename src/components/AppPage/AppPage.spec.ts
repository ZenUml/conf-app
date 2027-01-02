import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

const getPlanUsage = vi.fn()
vi.mock('@/apis/planUsage', () => ({ getPlanUsage: (...a: unknown[]) => getPlanUsage(...a) }))
const getSpaceStatuses = vi.fn()
vi.mock('@/apis/spaceStatuses', () => ({ getSpaceStatuses: (...a: unknown[]) => getSpaceStatuses(...a) }))
const getBylineHidden = vi.fn()
vi.mock('@/apis/bylineVisibility', () => ({ getBylineHidden: () => getBylineHidden() }))
const isViewerSiteAdmin = vi.fn()
vi.mock('@/utils/siteAdmin', () => ({ isViewerSiteAdmin: () => isViewerSiteAdmin() }))
const loadMyDiagrams = vi.fn()
const loadSiteRecent = vi.fn()
const loadSiteWeekStats = vi.fn()
vi.mock('./appPageData', () => ({
  RECENT_ROWS: 5,
  loadMyDiagrams: () => loadMyDiagrams(),
  loadSiteRecent: () => loadSiteRecent(),
  loadSiteWeekStats: () => loadSiteWeekStats(),
}))
vi.mock('@/utils/ContextParameters/ContextParameters', () => ({ getClientDomain: () => 'example-tenant' }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { accountId: 'acc-1', cloudId: 'cloud-1', extension: { type: 'confluence:globalPage' } }, zenumlRemoteBaseUrl: 'https://api.example.test' },
  openUrl: vi.fn(),
  openUrlForOutcome: vi.fn(async () => 'opened'),
  navigateToPage: vi.fn(),
  navigateToAppPage: vi.fn(async () => true),
}))
import { navigateToAppPage, navigateToPage, openUrl, openUrlForOutcome } from '@/model/globals/forgeGlobal'
const writeClipboard = vi.fn(async (_text: string) => true)
vi.mock('@/utils/clipboard', () => ({ writeClipboard: (t: string) => writeClipboard(t) }))
vi.mock('@/utils/paywall/useBundleBlackFriday', async () => {
  const { ref } = await import('vue')
  return { useBundleBlackFriday: () => ref(false) }
})
// The real dialog reads backend URLs from forgeGlobal at setup; its own spec covers it.
vi.mock('@/components/AgentLink/ConnectMcpDialog.vue', () => ({
  default: { name: 'ConnectMcpDialog', props: ['visible', 'cloudId', 'prompt'], emits: ['close', 'copy', 'select-client', 'install'], template: '<div data-testid="connect-mcp-dialog" />' },
}))

import AppPage from './AppPage.vue'

const OVER = { totalMacros: 8144, macrosLimit: 100, overLimitSpaces: [{ spaceKey: 'ENG', macroCount: 8144 }], spaces: [{ spaceKey: 'ENG', macroCount: 8144, lastUpdated: null }], isStale: false }
const WITHIN = { totalMacros: 49, macrosLimit: 100, overLimitSpaces: [], spaces: [{ spaceKey: 'HR', macroCount: 12, lastUpdated: null }, { spaceKey: 'ENG', macroCount: 37, lastUpdated: null }], isStale: false }
const hit = (id: string, over: Record<string, string> = {}) => ({ contentId: id, title: `Diagram ${id}`, diagramType: 'sequence', spaceKey: 'ENG', pageId: `9${id}`, excerpt: '', lastModified: '', lastUpdatedBy: 'Alex Kim', friendlyLastModified: '2 hours ago', ...over })

const calls = (name: string) => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === name).map(([, p]) => p)

async function mountPage(opts: { productType?: string; usage?: unknown; mine?: unknown[]; site?: unknown[]; admin?: boolean | null } = {}) {
  getPlanUsage.mockResolvedValue(opts.usage ?? OVER)
  loadMyDiagrams.mockResolvedValue(opts.mine ?? [hit('1'), hit('2', { diagramType: 'OpenAPI' })])
  loadSiteRecent.mockResolvedValue(opts.site ?? [hit('7', { lastUpdatedBy: 'Priya Shah' })])
  isViewerSiteAdmin.mockResolvedValue(opts.admin ?? false)
  const w = mount(AppPage, { props: { productType: opts.productType ?? 'lite' }, attachTo: document.body })
  await flushPromises()
  return w
}

describe('AppPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getBylineHidden.mockResolvedValue(false)
    getSpaceStatuses.mockResolvedValue({ ENG: { isPaid: false, decisionKnown: true, paywallExempt: false } })
    loadSiteWeekStats.mockResolvedValue({ created: 12, updated: 48, mostActiveSpace: 'ENG' })
  })

  it('suppresses the warning and upgrade prompts when the site is server-exempt', async () => {
    getSpaceStatuses.mockResolvedValue({ ENG: { isPaid: false, decisionKnown: true, paywallExempt: true } })
    const wrapper = await mountPage()
    const space = wrapper.get('[data-testid="app-page-over-limit-ENG"]')
    expect(space.text()).toContain('Exempt from the Lite limit')
    expect(space.classes()).not.toContain('space--warn')
    expect(wrapper.find('[data-testid="app-page-usage-badge"]').exists()).toBe(false)
    expect(space.text()).not.toMatch(/blocked|over the Lite limit/)
    expect(wrapper.find('[data-testid="app-page-request-full"]').exists()).toBe(false)
  })

  it('Lite over the limit: usage first, purchase and Request Full on the first screen', async () => {
    const w = await mountPage()
    expect(w.get('h1').text()).toBe('ZenUML Lite')
    expect(w.get('[data-testid="app-page-usage-badge"]').text()).toBe('Over limit')
    expect(w.get('[data-testid="app-page-over-limit-ENG"]').text()).toContain('8,144 / 100 diagrams')
    expect(w.find('button[aria-label="Unlock this space: ENG"]').exists()).toBe(true)
    expect(w.find('[data-testid="app-page-request-full"]').exists()).toBe(true)
  })

  it('a purchasable over-limit space is called over the limit, never blocked', async () => {
    const overLimitSpaces = [{ spaceKey: 'ENG', macroCount: 8144 }, { spaceKey: 'OPS', macroCount: 120 }]
    const unpaid = { isPaid: false, decisionKnown: true, paywallExempt: false }
    getSpaceStatuses.mockResolvedValue({ ENG: unpaid, OPS: unpaid })
    const w = await mountPage({ usage: { ...OVER, overLimitSpaces } })
    for (const key of ['ENG', 'OPS']) {
      const row = w.get(`[data-testid="app-page-over-limit-${key}"]`)
      expect(row.text()).toContain('over the Lite limit')
      expect(row.find(`button[aria-label="Unlock this space: ${key}"]`).exists()).toBe(true)
    }
    expect(w.text()).not.toMatch(/blocked/i)
  })

  it('ends with one line while the title links are hidden, which is not a measured section', async () => {
    getBylineHidden.mockResolvedValue(true)
    const w = await mountPage()
    const notice = w.get('[data-testid="byline-hidden-notice"]')
    expect(w.get('[data-testid="app-page"]').element.lastElementChild).toBe(notice.element)
    expect(notice.attributes('data-app-page-section')).toBeUndefined()
    w.unmount()
    getBylineHidden.mockClear()
    expect((await mountPage({ productType: 'full' })).find('[data-testid="byline-hidden-notice"]').exists()).toBe(false)
    expect(getBylineHidden).not.toHaveBeenCalled()
  })

  it('a space covered by a paid license is not called blocked, and no purchase help shows', async () => {
    getSpaceStatuses.mockResolvedValue({ ENG: { isPaid: true, decisionKnown: true } })
    const w = await mountPage()
    const row = w.get('[data-testid="app-page-over-limit-ENG"]')
    expect(row.text()).toContain('Covered by a paid license')
    expect(row.text()).not.toMatch(/blocked|over the Lite limit/)
    expect(w.find('[data-testid="app-page-usage-badge"]').exists()).toBe(false)
    expect(w.find('[data-testid="app-page-purchase-help"]').exists()).toBe(false)
  })

  it('sends app_page_viewed at mount, then app_page_context_loaded with the loaded facts', async () => {
    await mountPage({ admin: true })
    expect(calls('app_page_viewed')).toEqual([expect.objectContaining({ entry_point_surface: 'apps_page', app_page_layout: 'workspace' })])
    expect(calls('app_page_viewed')[0]).not.toHaveProperty('usage_state')
    expect(calls('app_page_context_loaded')).toEqual([expect.objectContaining({
      entry_point_surface: 'apps_page',
      app_page_layout: 'workspace',
      usage_state: 'over_limit',
      over_limit_space_count: 1,
      site_macro_count: 8144,
      is_site_admin: true,
      has_own_diagrams: true,
    })])
  })

  it('Unlock this space opens the same checkout as Plan and usage, tagged with the app page', async () => {
    const w = await mountPage()
    await w.get('button[aria-label="Unlock this space: ENG"]').trigger('click')
    await flushPromises()
    expect(openUrlForOutcome).toHaveBeenCalledWith(expect.stringContaining('/bundle-checkout?ref=example-tenant__ENG&space=ENG&surface=plan_usage'))
    expect(calls('paywall_bundle_cta_clicked')[0]).toMatchObject({ surface: 'dashboard', entry_point_surface: 'apps_page', space_key: 'ENG', bundle_price_usd: 299 })
    expect(calls('app_page_action_clicked')).toContainEqual(expect.objectContaining({ app_page_action: 'unlock_space', app_page_section: 'usage' }))
  })

  it('Request Full and Open Plan and usage navigate to the Plan and usage page', async () => {
    const w = await mountPage()
    await w.get('[data-testid="app-page-request-full"]').trigger('click')
    await w.get('[data-testid="app-page-open-plan-usage"]').trigger('click')
    await w.get('[data-testid="app-page-view-locations"]').trigger('click')
    await flushPromises()
    expect(vi.mocked(navigateToAppPage).mock.calls.map(([r]) => r)).toEqual([
      'zenuml-plan-usage?view=request_full&source=app_page',
      'zenuml-plan-usage',
      'zenuml-plan-usage?view=locations&source=app_page',
    ])
    expect(calls('app_page_action_clicked').map((p) => p.app_page_action)).toEqual(['request_full', 'open_plan_usage', 'view_locations'])
  })

  it('Lite within the limit shows the busiest spaces, largest first, and no purchase', async () => {
    const w = await mountPage({ usage: WITHIN })
    expect(w.get('[data-testid="app-page-usage-badge"]').text()).toBe('Within limit')
    expect(w.findAll('[data-testid^="app-page-busy-"]').map((x) => x.attributes('data-testid'))).toEqual(['app-page-busy-ENG', 'app-page-busy-HR'])
    expect(w.text()).not.toContain('Unlock this space')
    await w.get('[data-testid="app-page-compare-plans"]').trigger('click')
    expect(openUrl).toHaveBeenCalledWith(expect.stringContaining('marketplace.atlassian.com'))
  })

  it('Full: no usage block, no locations link, and no diagram count is requested or shown', async () => {
    const w = await mountPage({ productType: 'full', usage: { ...WITHIN, totalMacros: 1284 } })
    expect(w.get('h1').text()).toBe('ZenUML')
    expect(w.get('[data-testid="app-page-subtitle"]').text()).toBe('Your diagrams on this site')
    expect(getPlanUsage).not.toHaveBeenCalled()
    expect(w.find('[data-testid="app-page-usage"]').exists()).toBe(false)
    expect(w.find('[data-testid="app-page-view-locations"]').exists()).toBe(false)
    expect(calls('app_page_context_loaded')[0]).toMatchObject({ usage_state: 'no_limit' })
  })

  it('a recent row opens its page and says which tab it came from', async () => {
    const w = await mountPage()
    await w.get('[data-testid="app-page-recent-mine-2"]').trigger('click')
    expect(navigateToPage).toHaveBeenCalledWith('ENG', '92')
    expect(calls('app_page_action_clicked')).toContainEqual(expect.objectContaining({ app_page_action: 'recent_diagram', recent_tab: 'mine', macro_type: 'openapi' }))
  })

  it('no diagrams of my own: Recent on this site opens first, with the reason', async () => {
    const w = await mountPage({ mine: [] })
    expect(w.get('[data-testid="app-page-tab-site"]').attributes('aria-selected')).toBe('true')
    expect(w.find('[data-testid="app-page-site-default-notice"]').exists()).toBe(true)
    expect(w.text()).toContain('Priya Shah')
    expect(calls('app_page_context_loaded')[0]).toMatchObject({ has_own_diagrams: false })
  })

  it('nothing anywhere: examples, and an example opens the create dialog on that type', async () => {
    const w = await mountPage({ mine: [], site: [] })
    expect(w.get('[data-testid="app-page-tab-mine"]').attributes('aria-selected')).toBe('true')
    await w.get('[data-testid="app-page-example-mermaid"]').trigger('click')
    expect(w.get('[data-testid="app-page-create-tab-mermaid"]').attributes('aria-selected')).toBe('true')
    expect(calls('app_page_action_clicked')).toContainEqual(expect.objectContaining({ app_page_action: 'example', macro_type: 'mermaid' }))
  })

  it('site admins see the last-7-days row on Recent on this site; others do not', async () => {
    const admin = await mountPage({ admin: true })
    await admin.get('[data-testid="app-page-tab-site"]').trigger('click')
    await flushPromises()
    expect(admin.get('[data-testid="app-page-site-stats"]').text()).toContain('12 created')
    expect(calls('app_page_action_clicked')).toContainEqual(expect.objectContaining({ app_page_action: 'recent_tab', recent_tab: 'site' }))
    expect(calls('app_page_section_shown')).toContainEqual(expect.objectContaining({ app_page_section: 'site_stats' }))
    admin.unmount()

    loadSiteWeekStats.mockClear()
    const member = await mountPage({ admin: false })
    await member.get('[data-testid="app-page-tab-site"]').trigger('click')
    await flushPromises()
    expect(member.find('[data-testid="app-page-site-stats"]').exists()).toBe(false)
    expect(loadSiteWeekStats).not.toHaveBeenCalled()
  })

  it('the create dialog explains, copies an example, writes nothing, and reports each step', async () => {
    const w = await mountPage()
    await w.get('[data-testid="app-page-create"]').trigger('click')
    expect(w.find('[data-testid="app-page-create-dialog"]').exists()).toBe(true)
    await w.get('[data-testid="app-page-copy-example"]').trigger('click')
    await flushPromises()
    expect(writeClipboard).toHaveBeenCalledWith(expect.stringContaining('OrderService.place(order)'))
    await w.get('[data-testid="app-page-create-tab-graph"]').trigger('click')
    expect(w.find('[data-testid="app-page-copy-example"]').exists()).toBe(false)
    await w.get('[data-testid="app-page-create-done"]').trigger('click')
    expect(w.find('[data-testid="app-page-create-dialog"]').exists()).toBe(false)
    expect(calls('app_page_action_clicked').map((p) => [p.app_page_action, p.macro_type, p.create_dialog_close_source].filter(Boolean))).toEqual([
      ['create'],
      ['copy_example', 'sequence'],
      ['create_dialog_tab', 'graph'],
      ['create_dialog_closed', 'done'],
    ])
  })

  it('Use with AI opens the Connect MCP dialog with the app page placement', async () => {
    const w = await mountPage()
    await w.get('[data-testid="app-page-connect-ai"]').trigger('click')
    expect(w.find('[data-testid="connect-mcp-dialog"]').exists()).toBe(true)
    // The backdrop layer is the fixed, full-iframe one (not a strip at the button).
    expect(w.find('.mcp-layer').attributes('style')).toContain('--mcp-top')
    expect(calls('agent_link_mcp_dialog_opened')[0]).toMatchObject({ mcp_button_placement: 'app_page', entry_point_surface: 'apps_page', mcp_mode: 'headless' })
    w.findComponent({ name: 'ConnectMcpDialog' }).vm.$emit('close', 'done')
    await flushPromises()
    expect(w.find('[data-testid="connect-mcp-dialog"]').exists()).toBe(false)
    expect(calls('agent_link_mcp_dialog_closed')[0]).toMatchObject({ mcp_button_placement: 'app_page', mcp_close_source: 'done' })
    expect(calls('app_page_action_clicked')).toContainEqual(expect.objectContaining({ app_page_action: 'connect_ai', app_page_section: 'use_with_ai' }))
  })

  it('onboarding and help are folded until opened', async () => {
    const w = await mountPage()
    expect(w.find('[data-testid="app-page-getting-started-body"]').exists()).toBe(false)
    await w.get('[data-testid="app-page-getting-started"]').trigger('click')
    expect(w.find('[data-testid="app-page-getting-started-body"]').exists()).toBe(true)
    await w.get('[data-testid="app-page-help"]').trigger('click')
    const report = w.get('[data-testid="app-page-help-body"]').findAll('button').find((b) => b.text().startsWith('Report an issue'))!
    await report.trigger('click')
    expect(openUrl).toHaveBeenCalledWith('https://zenuml.atlassian.net/servicedesk')
    expect(calls('app_page_action_clicked').map((p) => [p.app_page_action, p.is_expanded])).toEqual([
      ['getting_started_toggle', true],
      ['help_toggle', true],
      ['report_issue', undefined],
    ])
  })
})
